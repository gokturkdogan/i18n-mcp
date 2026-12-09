import { closeSync, constants as C, fsyncSync, fstatSync, linkSync, lstatSync, mkdirSync, openSync, readdirSync, readSync, renameSync, unlinkSync, writeSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { MANIFEST_MAX_BYTES, parseManifest, serializeManifest, type ManifestParse, type ManifestStore, type OperationManifest } from "./manifest.js";

/**
 * OWNER-LOCAL STATE DIRECTORY FOUNDATION (PHASE 10, OD-016 / BLK-009) — NOT ACTIVATED IN PRODUCTION.
 *
 * Durable operation metadata (the strict, value-free manifest codec) and an owner-local cross-process repository lock
 * in a private state directory OUTSIDE every target repository (default `~/.config/localization-mcp/state/`, with
 * `operations/` and `locks/`). No production module imports this file (static test): the running server keeps
 * memory-only manifests and in-process coordination until the owner authorizes durable storage of company operation
 * metadata. Tests exercise it only in isolated temporary directories.
 *
 * Safety properties:
 * - Directories are created 0700 and must be real directories (never symlinks) owned by the current user with no group
 *   or other permission bits; anything else is refused (fail closed).
 * - The state directory may never lie inside a target repository: saves for a repository containing it are refused.
 * - Manifest writes are temp-file → fsync → rename → directory fsync INSIDE the state directory (never in a repository).
 *   An interrupted write leaves either the previous record or an ignored, reported temporary file; a torn final file is
 *   detected by the codec checksum and reported CORRUPT — never trusted.
 * - Checksums detect accidental corruption only: a process running as the same user can rewrite any record. A manifest
 *   never authorizes anything and never reconstructs source bytes (it holds hashes, not contents).
 * - Locks are complete records hard-linked into place (atomic exclusive creation). They never expire and are never removed automatically (not even
 *   when the recorded process is gone — PIDs are reused and cannot be verified); only the owner token releases a lock.
 *   An unresolvable lock is reported for manual owner action. A lock does not control editors or other processes.
 */

export const STATE_DIR_NAME = "localization-mcp";

/** Platform convention shared with the config file (`load-config.ts`): XDG_CONFIG_HOME or ~/.config; %APPDATA% on Windows. */
export function defaultStateDirectory(ctx: { platform: NodeJS.Platform; env: NodeJS.ProcessEnv; homedir: string }): string {
  if (ctx.platform === "win32") {
    const appData = ctx.env.APPDATA && isAbsolute(ctx.env.APPDATA) ? ctx.env.APPDATA : join(ctx.homedir, "AppData", "Roaming");
    return join(appData, STATE_DIR_NAME, "state");
  }
  const xdg = ctx.env.XDG_CONFIG_HOME && isAbsolute(ctx.env.XDG_CONFIG_HOME) ? ctx.env.XDG_CONFIG_HOME : join(ctx.homedir, ".config");
  return join(xdg, STATE_DIR_NAME, "state");
}

export interface StateDirectory {
  root: string;
  operations: string;
  locks: string;
}

export type StateDirResult = { ok: true; dir: StateDirectory } | { ok: false; reason: string };

const isInside = (parent: string, child: string): boolean => {
  const rel = relative(resolve(parent), resolve(child));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel) && rel.split(sep)[0] !== "..");
};

function privateDir(path: string, create: boolean): string | null {
  let st;
  try {
    st = lstatSync(path);
  } catch {
    if (!create) return "missing";
    try {
      mkdirSync(path, { mode: 0o700 });
      st = lstatSync(path);
    } catch (error) {
      return `cannot create (${(error as NodeJS.ErrnoException).code ?? "error"})`;
    }
  }
  if (st.isSymbolicLink()) return "is a symbolic link";
  if (!st.isDirectory()) return "is not a directory";
  if (process.platform !== "win32") {
    if (typeof process.getuid === "function" && st.uid !== process.getuid()) return "is not owned by the current user";
    if ((st.mode & 0o077) !== 0) return `permissions ${(st.mode & 0o777).toString(8)} allow group/other access (0700 required)`;
  }
  return null;
}

/**
 * Opens (creating 0700 when absent) a private state directory. `parentMustExist`: the parent of `root` must already
 * exist (nothing is created above it). `forbiddenRoots`: target repositories the directory must not lie in.
 */
export function openStateDirectory(root: string, options: { forbiddenRoots?: readonly string[] } = {}): StateDirResult {
  if (!isAbsolute(root)) return { ok: false, reason: "the state directory must be an absolute path" };
  const abs = resolve(root);
  for (const r of options.forbiddenRoots ?? []) if (isInside(r, abs)) return { ok: false, reason: "the state directory lies inside a target repository (never written)" };
  const problem = privateDir(abs, true);
  if (problem) return { ok: false, reason: `state directory ${problem}` };
  const dir = { root: abs, operations: join(abs, "operations"), locks: join(abs, "locks") };
  for (const sub of [dir.operations, dir.locks]) {
    const p = privateDir(sub, true);
    if (p) return { ok: false, reason: `${sub === dir.locks ? "locks" : "operations"} directory ${p}` };
  }
  return { ok: true, dir };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function readBounded(path: string, max: number): { ok: true; text: string } | { ok: false; reason: "UNSAFE" | "TOO_LARGE" | "UNREADABLE" } {
  let fd: number;
  try {
    fd = openSync(path, C.O_RDONLY | (C.O_NOFOLLOW ?? 0) | (C.O_NONBLOCK ?? 0));
  } catch (error) {
    return { ok: false, reason: (error as NodeJS.ErrnoException).code === "ELOOP" ? "UNSAFE" : "UNREADABLE" };
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) return { ok: false, reason: "UNSAFE" };
    if (st.size > max) return { ok: false, reason: "TOO_LARGE" };
    const buf = Buffer.alloc(st.size);
    let off = 0;
    while (off < st.size) {
      const n = readSync(fd, buf, off, st.size - off, off);
      if (n === 0) break;
      off += n;
    }
    return { ok: true, text: buf.subarray(0, off).toString("utf8") };
  } finally {
    closeSync(fd);
  }
}

function fsyncDir(path: string): void {
  let fd: number | null = null;
  try {
    fd = openSync(path, C.O_RDONLY);
    fsyncSync(fd);
  } catch {
    // Directory fsync is unsupported on some platforms; the record is still checksummed.
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

export interface DurableManifestStore extends ManifestStore {
  /** Temporary files left by interrupted writes (reported, never trusted, never resumed). */
  leftovers(): string[];
  /**
   * Explicit, owner-invoked retention: removes only SETTLED records in COMPLETED or CANCELLED state last updated before
   * `olderThan`. Unresolved, interrupted, corrupt, blocked and recovery records are never removed automatically.
   */
  pruneSettled(olderThan: Date): string[];
}

/** Test-only fault injection (interrupted writes). */
export interface DurableFaults {
  afterTempWrite?: (tempPath: string) => void;
}

export function createDurableManifestStore(dir: StateDirectory, faults: DurableFaults = {}): DurableManifestStore {
  const check = (): void => {
    const p = privateDir(dir.operations, false);
    if (p) throw new Error(`operations directory ${p}`);
  };
  const load = (): Array<{ key: string; result: ManifestParse }> => {
    check();
    const out: Array<{ key: string; result: ManifestParse }> = [];
    for (const name of readdirSync(dir.operations).sort()) {
      if (!name.endsWith(".json")) continue;
      const key = name.slice(0, -5);
      if (!UUID.test(key)) {
        out.push({ key, result: { ok: false, reason: "MALFORMED" } });
        continue;
      }
      const r = readBounded(join(dir.operations, name), MANIFEST_MAX_BYTES);
      if (!r.ok) {
        out.push({ key, result: { ok: false, reason: r.reason === "TOO_LARGE" ? "TOO_LARGE" : "MALFORMED" } });
        continue;
      }
      const parsed = parseManifest(r.text);
      out.push({ key, result: parsed.ok && parsed.manifest.operationId !== key ? { ok: false, reason: "SCHEMA_INVALID" } : parsed });
    }
    return out;
  };
  return {
    durability: "DURABLE_STATE_DIRECTORY_TEST",
    save(m: OperationManifest) {
      check();
      if (isInside(m.repository.root, dir.root) || isInside(m.repository.commonDir, dir.root)) throw new Error("the state directory lies inside the operation's repository; nothing is written");
      const text = serializeManifest(m);
      if (Buffer.byteLength(text, "utf8") > MANIFEST_MAX_BYTES) throw new Error("manifest exceeds the size bound");
      const final = join(dir.operations, `${m.operationId}.json`);
      const temp = join(dir.operations, `.${m.operationId}.${randomUUID()}.tmp`);
      const fd = openSync(temp, C.O_WRONLY | C.O_CREAT | C.O_EXCL | (C.O_NOFOLLOW ?? 0), 0o600);
      try {
        const bytes = Buffer.from(text, "utf8");
        let off = 0;
        while (off < bytes.length) off += writeSync(fd, bytes, off, bytes.length - off, off);
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      faults.afterTempWrite?.(temp);
      renameSync(temp, final);
      fsyncDir(dir.operations);
    },
    loadAll: load,
    leftovers() {
      check();
      return readdirSync(dir.operations).filter((n) => n.endsWith(".tmp")).sort();
    },
    pruneSettled(olderThan: Date) {
      const removed: string[] = [];
      for (const { key, result } of load()) {
        if (!result.ok) continue;
        const m = result.manifest;
        if (m.inProgress !== null || (m.state !== "COMPLETED" && m.state !== "CANCELLED")) continue;
        if (!(Date.parse(m.updatedAt) < olderThan.getTime())) continue;
        unlinkSync(join(dir.operations, `${key}.json`));
        removed.push(key);
      }
      return removed;
    },
  };
}

export interface LockRecord {
  v: 1;
  token: string;
  pid: number;
  host: string;
  operationId: string;
  purpose: "API_SUBMISSION" | "SOURCE_REPLACEMENT";
  since: string;
}

export type LockInspection =
  | { status: "FREE" }
  /** The recorded process exists — or its PID was reused by another process: indistinguishable, so treated as held. */
  | { status: "HELD"; holder: Omit<LockRecord, "token">; ownerProcess: "RUNNING_OR_PID_REUSED" | "NOT_RUNNING" | "OTHER_HOST_UNKNOWN" }
  /** Empty, torn or schema-invalid lock (external tampering, filesystem damage): ownership uncertain, treated as held. */
  | { status: "UNCERTAIN"; reason: string }
  | { status: "UNSAFE"; reason: string };

/** File name of the lock for one repository identity (a hash: no repository path appears in the state directory names). */
export const lockName = (repositoryKey: string): string => `${createHash("sha256").update(repositoryKey, "utf8").digest("hex").slice(0, 40)}.lock`;

function parseLock(text: string): LockRecord | null {
  try {
    const v = JSON.parse(text) as Partial<LockRecord>;
    const keys = Object.keys(v).sort().join(",");
    if (keys !== "host,operationId,pid,purpose,since,token,v" || v.v !== 1 || typeof v.token !== "string" || !UUID.test(v.token) || !Number.isInteger(v.pid) || (v.pid ?? 0) <= 0) return null;
    if (typeof v.host !== "string" || typeof v.operationId !== "string" || (v.purpose !== "API_SUBMISSION" && v.purpose !== "SOURCE_REPLACEMENT") || typeof v.since !== "string") return null;
    return v as LockRecord;
  } catch {
    return null;
  }
}

function processState(pid: number): "RUNNING_OR_PID_REUSED" | "NOT_RUNNING" {
  try {
    process.kill(pid, 0);
    return "RUNNING_OR_PID_REUSED";
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ESRCH" ? "NOT_RUNNING" : "RUNNING_OR_PID_REUSED";
  }
}

export function inspectStateLock(dir: StateDirectory, repositoryKey: string): LockInspection {
  const p = privateDir(dir.locks, false);
  if (p) return { status: "UNSAFE", reason: `locks directory ${p}` };
  const path = join(dir.locks, lockName(repositoryKey));
  let st;
  try {
    st = lstatSync(path);
  } catch {
    return { status: "FREE" };
  }
  if (st.isSymbolicLink() || !st.isFile()) return { status: "UNSAFE", reason: "the lock path is not a regular file (symbolic link or other type); manual owner inspection required" };
  const r = readBounded(path, 4096);
  if (!r.ok) return r.reason === "UNSAFE" ? { status: "UNSAFE", reason: "the lock file could not be opened safely" } : { status: "UNCERTAIN", reason: `the lock file is ${r.reason === "TOO_LARGE" ? "too large" : "unreadable"}` };
  const rec = parseLock(r.text);
  if (!rec) return { status: "UNCERTAIN", reason: r.text.length === 0 ? "empty lock file (interrupted acquisition?)" : "malformed lock record" };
  const holder = { v: rec.v, pid: rec.pid, host: rec.host, operationId: rec.operationId, purpose: rec.purpose, since: rec.since };
  return { status: "HELD", holder, ownerProcess: rec.host !== hostname() ? "OTHER_HOST_UNKNOWN" : processState(rec.pid) };
}

export type LockAcquisition = { ok: true; token: string; path: string } | { ok: false; inspection: Exclude<LockInspection, { status: "FREE" }> | { status: "ERROR"; reason: string } };

/**
 * Exclusive owner-local lock for one repository identity. Never steals, never expires, never removes a foreign lock.
 * The complete record is written to a private temporary file first and then hard-linked to the lock path: `link` fails
 * atomically when the lock exists (and never follows a planted symlink), so contenders only ever observe complete
 * records, and an interrupted acquisition leaves no lock behind (only an ignored temporary file). Filesystems without
 * hard links fail closed (the lock is not acquired).
 */
export function acquireStateLock(dir: StateDirectory, repositoryKey: string, operationId: string, purpose: LockRecord["purpose"], faults: { afterCreate?: () => void } = {}): LockAcquisition {
  const p = privateDir(dir.locks, false);
  if (p) return { ok: false, inspection: { status: "UNSAFE", reason: `locks directory ${p}` } };
  const path = join(dir.locks, lockName(repositoryKey));
  const token = randomUUID();
  const temp = join(dir.locks, `.${token}.tmp`);
  const fd = openSync(temp, C.O_WRONLY | C.O_CREAT | C.O_EXCL | (C.O_NOFOLLOW ?? 0), 0o600);
  try {
    const rec: LockRecord = { v: 1, token, pid: process.pid, host: hostname(), operationId, purpose, since: new Date().toISOString() };
    const bytes = Buffer.from(JSON.stringify(rec), "utf8");
    let off = 0;
    while (off < bytes.length) off += writeSync(fd, bytes, off, bytes.length - off, off);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  faults.afterCreate?.();
  try {
    linkSync(temp, path);
  } catch (error) {
    unlinkSync(temp);
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "EEXIST") {
      const i = inspectStateLock(dir, repositoryKey);
      return { ok: false, inspection: i.status === "FREE" ? { status: "UNCERTAIN", reason: "the lock changed during acquisition" } : i };
    }
    return { ok: false, inspection: { status: "ERROR", reason: `lock creation failed (${code ?? "error"})` } };
  }
  unlinkSync(temp);
  fsyncDir(dir.locks);
  return { ok: true, token, path };
}

/**
 * Releases a lock only when it still carries exactly this token and this process id. Residual limitation: if the owner
 * manually deletes a held lock and another process re-acquires it between the check and the removal, that new lock
 * could be removed — manual deletion of a held lock is outside the supported procedure.
 */
export function releaseStateLock(dir: StateDirectory, repositoryKey: string, token: string): { ok: true } | { ok: false; reason: string } {
  const path = join(dir.locks, lockName(repositoryKey));
  const r = readBounded(path, 4096);
  if (!r.ok) return { ok: false, reason: `lock not readable (${r.reason})` };
  const rec = parseLock(r.text);
  if (!rec || rec.token !== token || rec.pid !== process.pid) return { ok: false, reason: "the lock is not held by this owner token (never released or stolen)" };
  unlinkSync(path);
  fsyncDir(dir.locks);
  return { ok: true };
}
