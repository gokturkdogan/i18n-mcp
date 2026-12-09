import { constants as fsConstants } from "node:fs";
import { randomUUID } from "node:crypto";
import { lstat, open, readdir, readFile, rename, unlink, type FileHandle } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { safeReadRepoFile } from "../scope/path-policy.js";
import { decodeSource, sha256 } from "../scope/source-text.js";
import { applyEdits, verifyResult } from "./planner.js";
import type { ReplacementPlan } from "./store.js";

/**
 * Guarded internal replacement writer (PHASE 08, REPLACEMENT_POLICY §10–§12).
 *
 * The only module allowed filesystem write primitives for target repositories. Its only importer is the operation
 * executor (`src/operation/executor.ts`), reached only through `localization_execute_source_replacement` after a
 * confirmed bulkupsert response, full revalidation, the owner's writer policy (`activation.sourceWriter`, default
 * DISABLED) and a host-confirmed single-use SOURCE_REPLACEMENT authorization (static + compiled reachability tests).
 *
 * Order: eligibility → full revalidation (injected) → single-use authorization consumption (injected) → prepare EVERY
 * file (safe read, exact before hash, exact original slices, exact resulting hash, structural verification) → per file:
 * re-check identity and content, open the SAME file with O_WRONLY|O_NOFOLLOW (never created), verify the descriptor's
 * identity, write the resulting bytes in place, truncate, fsync, read back and verify. In-place writing follows the
 * owner-approved ADR-012 (same inode and permissions, no temporary files in the target repository); a failure during a
 * single file write can leave that file partially written — this is detected by the read-back and reported, never
 * repaired. The first failure stops the operation; nothing is retried, nothing is rolled back automatically, and every
 * file's known or unknown outcome is reported. Multi-file writes are NOT atomic; a sequence of checks narrows but
 * cannot eliminate filesystem races (TOCTOU).
 */

export interface WriterDeps {
  root: string;
  commonDir: string;
  maxFileBytes: number;
  /** Full revalidation of every evidence layer (scope, profile, extraction, draft, payload plan, replacement plan). */
  revalidate(): Promise<Array<{ code: string; detail: string }>>;
  /** Atomically consumes a single-use SOURCE_REPLACEMENT authorization bound to this plan. */
  authorize(): { ok: true } | { ok: false; reason: string };
  /**
   * Production writer strategy chosen by the OWNER (OD-052; `activation.sourceWriter`): in-place (ADR-012, default) or
   * same-directory atomic replace (temp file next to the exact target, rename; hard-linked files refused).
   */
  mode?: "IN_PLACE" | "ATOMIC_SAME_DIRECTORY";
  /** Test-only fault/race injection points. */
  hooks?: { beforeFileWrite?: (path: string) => Promise<void> | void; beforeOpen?: (path: string) => Promise<void> | void; beforeReadBack?: (path: string) => Promise<void> | void; afterFileOutcome?: (outcome: FileOutcome) => Promise<void> | void };
  /** Test-only fault injection: replaces the in-place byte write, the truncation or the sync. */
  fsOverrides?: { write?: (handle: FileHandle, bytes: Buffer) => Promise<void>; truncate?: (handle: FileHandle, length: number) => Promise<void>; sync?: (handle: FileHandle) => Promise<void> };
}

export type FileOutcomeKind = "WRITTEN_VERIFIED" | "WRITTEN_UNVERIFIED" | "NOT_WRITTEN_EXTERNAL_CHANGE" | "WRITE_FAILED" | "WRITE_FAILED_CONTENT_UNKNOWN" | "NOT_ATTEMPTED";

export interface FileOutcome {
  path: string;
  outcome: FileOutcomeKind;
  detail: string;
  beforeSha256: string;
  expectedAfterSha256: string;
  observedSha256: string | null;
}

export interface ExecutionReport {
  replacementPlanId: string;
  fingerprint: string;
  status: "COMPLETE" | "PARTIAL" | "FAILED_BEFORE_WRITE";
  stage: "ELIGIBILITY" | "REVALIDATION" | "AUTHORIZATION" | "PREPARATION" | "WRITE" | "DONE";
  reasons: string[];
  files: FileOutcome[];
  gitMetadata: { unchanged: boolean | null; changed: string[] };
  /** New directory entries next to written files (the writer creates none; anything here is reported, never removed). */
  unexpectedNewEntries: string[];
  retried: false;
  rollback: "NOT_ATTEMPTED";
  /** For PHASE 09 reconciliation: the exact changes this operation intended, to tell them apart from external edits. */
  expectedChanges: Array<{ path: string; beforeSha256: string; afterSha256: string }>;
}

async function gitMetadataDigest(commonDir: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const add = async (rel: string): Promise<void> => {
    const p = join(commonDir, rel);
    let st;
    try {
      st = await lstat(p);
    } catch {
      return void out.set(rel, "ABSENT");
    }
    if (st.isDirectory()) {
      for (const name of (await readdir(p)).sort()) await add(join(rel, name));
    } else if (st.isFile()) out.set(rel, sha256(await readFile(p)));
    else out.set(rel, `TYPE:${st.mode}`);
  };
  for (const rel of ["HEAD", "index", "packed-refs", "config", "refs"]) await add(rel);
  return out;
}

async function fsyncDirectory(dir: string): Promise<void> {
  const h = await open(dir, fsConstants.O_RDONLY).catch(() => null);
  if (!h) return;
  await h.sync().catch(() => undefined);
  await h.close().catch(() => undefined);
}

async function dirEntries(dir: string): Promise<Set<string>> {
  try {
    return new Set(await readdir(dir));
  } catch {
    return new Set();
  }
}

export async function executeReplacementPlan(plan: ReplacementPlan, deps: WriterDeps): Promise<ExecutionReport> {
  const expectedChanges = plan.files.map((f) => ({ path: f.path, beforeSha256: f.beforeSha256, afterSha256: f.afterSha256 }));
  const files: FileOutcome[] = plan.files.map((f) => ({ path: f.path, outcome: "NOT_ATTEMPTED", detail: "not attempted", beforeSha256: f.beforeSha256, expectedAfterSha256: f.afterSha256, observedSha256: null }));
  const report = (status: ExecutionReport["status"], stage: ExecutionReport["stage"], reasons: string[], git: ExecutionReport["gitMetadata"] = { unchanged: null, changed: [] }, extra: string[] = []): ExecutionReport => ({ replacementPlanId: plan.replacementPlanId, fingerprint: plan.fingerprint, status, stage, reasons, files, gitMetadata: git, unexpectedNewEntries: extra, retried: false, rollback: "NOT_ATTEMPTED", expectedChanges });

  if (plan.eligibility !== "ELIGIBLE" || plan.files.length === 0) return report("FAILED_BEFORE_WRITE", "ELIGIBILITY", [`replacement plan eligibility ${plan.eligibility}; every selected occurrence must have an exact edit`]);
  const stale = await deps.revalidate();
  if (stale.length) return report("FAILED_BEFORE_WRITE", "REVALIDATION", stale.map((r) => `${r.code}: ${r.detail}`));
  const auth = deps.authorize();
  if (!auth.ok) return report("FAILED_BEFORE_WRITE", "AUTHORIZATION", [auth.reason]);

  // Prepare every file before the first write.
  const mode = deps.mode ?? "IN_PLACE";
  const prepared: Array<{ path: string; abs: string; mode: number; ino: number; dev: number; after: Buffer }> = [];
  for (const f of plan.files) {
    const read = await safeReadRepoFile(deps.root, f.path, deps.maxFileBytes);
    if (!read.ok) return report("FAILED_BEFORE_WRITE", "PREPARATION", [`${f.path}: ${read.reason} (${read.detail})`]);
    const decoded = decodeSource(read.bytes);
    if (!decoded.ok || decoded.sha256 !== f.beforeSha256 || decoded.bom !== f.bom) return report("FAILED_BEFORE_WRITE", "PREPARATION", [`${f.path}: current content differs from the plan's original source`]);
    const applied = applyEdits(decoded.text, f.edits);
    if (!applied.ok) return report("FAILED_BEFORE_WRITE", "PREPARATION", [`${f.path}: ${applied.reason}`]);
    const body = Buffer.from(applied.text, "utf8");
    const after = f.bom ? Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), body]) : body;
    if (sha256(after) !== f.afterSha256) return report("FAILED_BEFORE_WRITE", "PREPARATION", [`${f.path}: the resulting content would differ from the plan's expected hash`]);
    if (f.binding) {
      const problems = verifyResult(decoded.text, applied.text, f.edits, f.binding.name);
      if (problems.length) return report("FAILED_BEFORE_WRITE", "PREPARATION", problems.map((p) => `${f.path}: ${p}`));
    }
    const abs = join(deps.root, f.path);
    const st = await lstat(abs);
    if (mode === "ATOMIC_SAME_DIRECTORY" && st.nlink > 1) return report("FAILED_BEFORE_WRITE", "PREPARATION", [`${f.path}: the file has ${st.nlink} hard links; an atomic replace would break them (use the in-place writer or remove the extra links)`]);
    prepared.push({ path: f.path, abs, mode: st.mode & 0o7777, ino: read.stat.ino, dev: read.stat.dev, after });
  }
  const gitBefore = await gitMetadataDigest(deps.commonDir);
  const dirs = [...new Set(prepared.map((p) => dirname(p.abs)))];
  const entriesBefore = new Map<string, Set<string>>();
  for (const d of dirs) entriesBefore.set(d, await dirEntries(d));

  let failure: string | null = null;
  // Each file's final outcome is reported (e.g. to a recovery manifest) before the next file is touched.
  let processed = -1;
  for (let i = 0; i < prepared.length; i += 1) {
    if (processed >= 0) await deps.hooks?.afterFileOutcome?.({ ...(files[processed] as FileOutcome) });
    processed = i;
    const p = prepared[i] as (typeof prepared)[number];
    const out = files[i] as FileOutcome;
    await deps.hooks?.beforeFileWrite?.(p.path);
    const recheck = async (): Promise<{ problem: string } | { problem: null; size: number; mtimeMs: number }> => {
      const r = await safeReadRepoFile(deps.root, p.path, deps.maxFileBytes);
      if (!r.ok) return { problem: `${r.reason}: ${r.detail}` };
      if (r.stat.ino !== p.ino || r.stat.dev !== p.dev) return { problem: "file identity changed (replaced by another file)" };
      if (sha256(r.bytes) !== out.beforeSha256) return { problem: "content changed externally" };
      return { problem: null, size: r.stat.size, mtimeMs: r.stat.mtimeMs };
    };
    const stop = (outcome: FileOutcomeKind, detail: string): void => {
      out.outcome = outcome;
      out.detail = detail;
      failure = `${p.path}: ${detail}`;
    };
    const pre = await recheck();
    if (pre.problem !== null) {
      stop("NOT_WRITTEN_EXTERNAL_CHANGE", `${pre.problem}; the external edit was not overwritten`);
      break;
    }
    await deps.hooks?.beforeOpen?.(p.path);
    const late = await recheck();
    if (late.problem !== null) {
      stop("NOT_WRITTEN_EXTERNAL_CHANGE", `${late.problem} just before the write; the external edit was not overwritten`);
      break;
    }
    let writeError: string | null = null;
    if (mode === "ATOMIC_SAME_DIRECTORY") {
      // Same-directory atomic replace (owner-selectable, OD-052): a narrowly scoped temp file next to the exact target,
      // re-verification of the original immediately before rename, permissions preserved, temp removed on any failure.
      const temp = join(dirname(p.abs), `.${basename(p.abs)}.lmcp-${randomUUID().slice(0, 8)}.tmp`);
      let created = false;
      let renamed = false;
      try {
        const fh = await open(temp, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | (fsConstants.O_NOFOLLOW ?? 0), p.mode);
        created = true;
        try {
          if (deps.fsOverrides?.write) await deps.fsOverrides.write(fh, p.after);
          else await fh.write(p.after, 0, p.after.length, 0);
          if (deps.fsOverrides?.sync) await deps.fsOverrides.sync(fh);
          else await fh.sync();
          await fh.chmod(p.mode);
        } finally {
          await fh.close().catch(() => undefined);
        }
        await deps.hooks?.beforeOpen?.(p.path);
        const final = await recheck();
        if (final.problem !== null) {
          await unlink(temp).catch(() => undefined);
          created = false;
          stop("NOT_WRITTEN_EXTERNAL_CHANGE", `${final.problem} just before the replace; the external edit was not overwritten`);
          break;
        }
        await rename(temp, p.abs);
        renamed = true;
        created = false;
        await fsyncDirectory(dirname(p.abs));
      } catch (error) {
        writeError = error instanceof Error ? error.message : String(error);
        if (created && !renamed) await unlink(temp).catch(() => undefined);
      }
    } else {
      // Open the SAME file (never created, never followed through a symlink) and verify the descriptor before writing.
      let handle: FileHandle | undefined;
      try {
        handle = await open(p.abs, fsConstants.O_WRONLY | (fsConstants.O_NOFOLLOW ?? 0) | (fsConstants.O_NONBLOCK ?? 0));
        const st = await handle.stat();
        if (!st.isFile() || st.ino !== p.ino || st.dev !== p.dev || st.size !== late.size || st.mtimeMs !== late.mtimeMs) {
          await handle.close();
          stop("NOT_WRITTEN_EXTERNAL_CHANGE", "the opened file is not the verified file (identity, size or modification time changed); nothing was written");
          break;
        }
      } catch (error) {
        await handle?.close().catch(() => undefined);
        stop("WRITE_FAILED", `the file could not be opened safely for writing (${error instanceof Error ? error.message : String(error)}); original untouched`);
        break;
      }
      try {
        if (deps.fsOverrides?.write) await deps.fsOverrides.write(handle, p.after);
        else await handle.write(p.after, 0, p.after.length, 0);
        if (deps.fsOverrides?.truncate) await deps.fsOverrides.truncate(handle, p.after.length);
        else await handle.truncate(p.after.length);
        if (deps.fsOverrides?.sync) await deps.fsOverrides.sync(handle);
        else await handle.sync();
      } catch (error) {
        writeError = error instanceof Error ? error.message : String(error);
      } finally {
        await handle.close().catch(() => undefined);
      }
    }
    await deps.hooks?.beforeReadBack?.(p.path);
    const back = await safeReadRepoFile(deps.root, p.path, deps.maxFileBytes);
    out.observedSha256 = back.ok ? sha256(back.bytes) : null;
    if (writeError !== null) {
      if (out.observedSha256 === out.beforeSha256) stop("WRITE_FAILED", `write failed (${writeError}); the original content is intact`);
      else if (out.observedSha256 === out.expectedAfterSha256) stop("WRITTEN_UNVERIFIED", `the content matches the expected result, but the write reported an error (${writeError}); durability is not verified — manual inspection required (PHASE 09 recovery)`);
      else stop("WRITE_FAILED_CONTENT_UNKNOWN", `write failed (${writeError}); the file content is neither the original nor the expected result — manual inspection required (PHASE 09 recovery)`);
      break;
    }
    if (back.ok && out.observedSha256 === out.expectedAfterSha256) {
      const st = await lstat(p.abs);
      // An atomic replace creates a new inode by design; in-place writing must keep the original inode (ADR-012).
      const identityOk = mode === "ATOMIC_SAME_DIRECTORY" ? true : st.ino === p.ino;
      out.outcome = (st.mode & 0o7777) === p.mode && identityOk ? "WRITTEN_VERIFIED" : "WRITTEN_UNVERIFIED";
      out.detail = out.outcome === "WRITTEN_VERIFIED" ? (mode === "ATOMIC_SAME_DIRECTORY" ? "replaced atomically (same directory); content hash and permission bits verified (new inode)" : "written in place; content hash, inode and permission bits verified") : "written; inode or permission bits differ from the original";
    } else {
      out.outcome = "WRITTEN_UNVERIFIED";
      out.detail = back.ok ? "written, but the read-back content differs from the expected result (possible concurrent edit)" : `written, but the read-back failed (${back.reason})`;
    }
    if (out.outcome !== "WRITTEN_VERIFIED") {
      failure = `${p.path}: ${out.detail}`;
      break;
    }
  }
  if (processed >= 0) await deps.hooks?.afterFileOutcome?.({ ...(files[processed] as FileOutcome) });
  const gitAfter = await gitMetadataDigest(deps.commonDir);
  const changed = [...new Set([...gitBefore.keys(), ...gitAfter.keys()])].filter((k) => gitBefore.get(k) !== gitAfter.get(k)).sort();
  const leftovers: string[] = [];
  for (const d of dirs) {
    const before = entriesBefore.get(d) as Set<string>;
    for (const name of await dirEntries(d)) if (!before.has(name)) leftovers.push(join(d, name));
  }
  const written = files.filter((f) => f.outcome === "WRITTEN_VERIFIED" || f.outcome === "WRITTEN_UNVERIFIED" || f.outcome === "WRITE_FAILED_CONTENT_UNKNOWN").length;
  const status: ExecutionReport["status"] = failure === null ? "COMPLETE" : written === 0 ? "FAILED_BEFORE_WRITE" : "PARTIAL";
  return report(status, failure === null ? "DONE" : "WRITE", failure ? [failure] : [], { unchanged: changed.length === 0, changed }, leftovers);
}
