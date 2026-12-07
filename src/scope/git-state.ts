import { lstat, realpath } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import { EMPTY_TREE, type GitRunner } from "../git/git-runner.js";
import { sha256 } from "./source-text.js";

/**
 * Read-only Git metadata for the scope engine. Only machine-readable,
 * NUL-delimited formats are parsed. Paths are decoded as strict UTF-8;
 * undecodable paths are reported, never silently altered.
 */

export class GitStateError extends Error {
  readonly code: "GIT_COMMAND_FAILED" | "GIT_OUTPUT_INVALID";
  constructor(code: "GIT_COMMAND_FAILED" | "GIT_OUTPUT_INVALID", message: string) {
    super(message);
    this.name = "GitStateError";
    this.code = code;
  }
}

const OID = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
const ZERO_OID = /^0+$/;
const decoder = new TextDecoder("utf-8", { fatal: true });

export function decodePath(bytes: Buffer): string {
  try {
    return decoder.decode(bytes);
  } catch {
    return `<non-utf8:${bytes.toString("hex")}>`;
  }
}

export function isUndecodablePath(path: string): boolean {
  return path.startsWith("<non-utf8:");
}

function splitNul(buf: Buffer): Buffer[] {
  const parts: Buffer[] = [];
  let start = 0;
  for (let i = 0; i < buf.length; i += 1) {
    if (buf[i] === 0) {
      parts.push(buf.subarray(start, i));
      start = i + 1;
    }
  }
  if (start < buf.length) parts.push(buf.subarray(start));
  return parts;
}

/** Hardening required for attribute-sensitive commands (status, diff-index). */
export interface AttributeHardening {
  attrSource: string;
  filterOverrides: readonly string[];
}

async function run(git: GitRunner, root: string, args: string[], hardening?: AttributeHardening, input?: Buffer): Promise<{ exitCode: number; stdout: string; bytes: Buffer }> {
  const r = await git(args, root, { ...(hardening ? { attrSource: hardening.attrSource, filterOverrides: hardening.filterOverrides } : {}), ...(input ? { input } : {}) });
  return { exitCode: r.exitCode, stdout: r.stdout, bytes: r.stdoutBytes };
}

export interface HiddenFlagEntry {
  path: string;
  assumeUnchanged: boolean;
  skipWorktree: boolean;
}

export interface RepoState {
  objectFormat: "sha1" | "sha256";
  emptyTree: string;
  /** Attribute source + neutralization of every configured filter driver. */
  hardening: AttributeHardening;
  filterDriverCount: number;
  /** Index entries flagged assume-unchanged or skip-worktree (their changes are invisible to status/diff-index). */
  hiddenFlags: HiddenFlagEntry[];
  gitDir: string;
  commonDir: string;
  worktreeKind: "main" | "linked";
  headOid: string | null;
  branch: string | null;
  inProgress: string[];
  sparseCheckout: boolean;
}

const IN_PROGRESS_MARKERS: Array<[string, string]> = [
  ["MERGE_HEAD", "merge"],
  ["rebase-merge", "rebase"],
  ["rebase-apply", "rebase-or-am"],
  ["CHERRY_PICK_HEAD", "cherry-pick"],
  ["REVERT_HEAD", "revert"],
  ["BISECT_LOG", "bisect"],
];

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch {
    return false;
  }
}

export async function readRepoState(git: GitRunner, root: string): Promise<RepoState> {
  const info = await run(git, root, ["rev-parse", "--show-object-format", "--absolute-git-dir", "--git-common-dir"]);
  const lines = info.stdout.split("\n").filter((l) => l.length > 0);
  if (info.exitCode !== 0 || lines.length < 3) throw new GitStateError("GIT_COMMAND_FAILED", "git rev-parse failed for repository metadata");
  const objectFormat = lines[0] === "sha256" ? "sha256" : lines[0] === "sha1" ? "sha1" : null;
  if (!objectFormat) throw new GitStateError("GIT_OUTPUT_INVALID", `unsupported object format: ${String(lines[0])}`);
  const gitDir = await realpath(lines[1] as string);
  const commonRaw = lines[2] as string;
  const commonDir = await realpath(isAbsolute(commonRaw) ? commonRaw : resolve(root, commonRaw));

  const head = await run(git, root, ["rev-parse", "--verify", "-q", "HEAD^{commit}"]);
  const headOid = head.exitCode === 0 && OID.test(head.stdout.trim()) ? head.stdout.trim() : null;
  const ref = await run(git, root, ["symbolic-ref", "-q", "--short", "HEAD"]);
  const branch = ref.exitCode === 0 && ref.stdout.trim() ? ref.stdout.trim() : null;

  const markerArgs = [...IN_PROGRESS_MARKERS.map(([m]) => m), "info/sparse-checkout"].flatMap((m) => ["--git-path", m]);
  const paths = await run(git, root, ["rev-parse", ...markerArgs]);
  const resolved = paths.stdout.split("\n").filter((l) => l.length > 0).map((p) => (isAbsolute(p) ? p : resolve(root, p)));
  if (paths.exitCode !== 0 || resolved.length !== IN_PROGRESS_MARKERS.length + 1) throw new GitStateError("GIT_COMMAND_FAILED", "git rev-parse --git-path failed");
  const inProgress: string[] = [];
  for (let i = 0; i < IN_PROGRESS_MARKERS.length; i += 1) if (await exists(resolved[i] as string)) inProgress.push((IN_PROGRESS_MARKERS[i] as [string, string])[1]);
  const sparseCheckout = await exists(resolved[IN_PROGRESS_MARKERS.length] as string);
  const drivers = await readFilterDrivers(git, root);
  const hiddenFlags = await readHiddenFlags(git, root);

  return {
    objectFormat,
    emptyTree: EMPTY_TREE[objectFormat],
    hardening: { attrSource: EMPTY_TREE[objectFormat], filterOverrides: drivers.overrides },
    filterDriverCount: drivers.names.length,
    hiddenFlags,
    gitDir,
    commonDir,
    worktreeKind: gitDir === commonDir ? "main" : "linked",
    headOid,
    branch,
    inProgress,
    sparseCheckout,
  };
}

export interface StatusEntry {
  kind: "ordinary" | "unmerged" | "untracked";
  path: string;
  staged: boolean;
  unstaged: boolean;
  modeHead?: string | undefined;
  modeIndex?: string | undefined;
  modeWorktree?: string | undefined;
  oidHead?: string | undefined;
  oidIndex?: string | undefined;
}

export interface StatusSnapshot {
  entries: StatusEntry[];
  /** SHA-256 of the raw status bytes: any change in staged/unstaged/untracked state changes it. */
  rawSha256: string;
  /** SHA-256 over HEAD + (path, index mode, index oid) of every index entry differing from HEAD or worktree. */
  indexIdentity: string;
}

export async function readStatus(git: GitRunner, root: string, hardening: AttributeHardening, headOid: string): Promise<StatusSnapshot> {
  const r = await run(
    git,
    root,
    ["status", "--porcelain=v2", "-z", "--untracked-files=all", "--no-renames", "--ignore-submodules=dirty"],
    hardening,
  );
  if (r.exitCode !== 0) throw new GitStateError("GIT_COMMAND_FAILED", "git status failed");
  const records = splitNul(r.bytes);
  const entries: StatusEntry[] = [];
  for (let i = 0; i < records.length; i += 1) {
    const rec = records[i] as Buffer;
    const type = String.fromCharCode(rec[0] ?? 0);
    const fieldsWithPath = (count: number): { fields: string[]; path: string } => {
      // `count` space-separated ASCII fields precede the path (which may contain spaces).
      let pos = 0;
      const fields: string[] = [];
      for (let f = 0; f < count; f += 1) {
        const next = rec.indexOf(0x20, pos);
        if (next < 0) throw new GitStateError("GIT_OUTPUT_INVALID", "malformed status record");
        fields.push(rec.subarray(pos, next).toString("latin1"));
        pos = next + 1;
      }
      return { fields, path: decodePath(rec.subarray(pos)) };
    };
    if (type === "1") {
      const { fields, path } = fieldsWithPath(8);
      const xy = fields[1] ?? "..";
      entries.push({
        kind: "ordinary",
        path,
        staged: xy[0] !== ".",
        unstaged: xy[1] !== ".",
        modeHead: fields[3],
        modeIndex: fields[4],
        modeWorktree: fields[5],
        oidHead: fields[6],
        oidIndex: fields[7],
      });
    } else if (type === "2") {
      // Not expected with --no-renames; parsed defensively (the original path follows as its own record).
      const { fields, path } = fieldsWithPath(9);
      const xy = fields[1] ?? "..";
      entries.push({ kind: "ordinary", path, staged: xy[0] !== ".", unstaged: xy[1] !== ".", modeIndex: fields[4], oidIndex: fields[7] });
      i += 1;
    } else if (type === "u") {
      const { path } = fieldsWithPath(10);
      entries.push({ kind: "unmerged", path, staged: true, unstaged: true });
    } else if (type === "?") {
      entries.push({ kind: "untracked", path: decodePath(rec.subarray(2)), staged: false, unstaged: false });
    } else if (type === "#" || type === "!") {
      continue;
    } else {
      throw new GitStateError("GIT_OUTPUT_INVALID", `unexpected status record type ${JSON.stringify(type)}`);
    }
  }
  const indexLines = entries
    .filter((e) => e.kind !== "untracked")
    .map((e) => `${e.kind}\t${e.path}\t${e.modeIndex ?? ""}\t${e.oidIndex ?? ""}`)
    .sort();
  return { entries, rawSha256: sha256(r.bytes), indexIdentity: sha256([headOid, ...indexLines].join("\n")) };
}

export interface RawDiffEntry {
  status: "A" | "M" | "D" | "T" | "R" | "C" | "U" | "X";
  score: number | null;
  srcMode: string;
  dstMode: string;
  srcOid: string | null;
  srcPath: string;
  dstPath: string;
}

/**
 * HEAD → working tree changes for index-known paths, with rename/copy detection.
 * Plumbing `diff-index` does not refresh or rewrite the index. It may report a
 * path whose index differs from HEAD although the working tree equals HEAD
 * again; the engine resolves that by byte comparison (NO_NET_CHANGE).
 */
export async function readNetDiff(git: GitRunner, root: string, hardening: AttributeHardening): Promise<RawDiffEntry[]> {
  const r = await run(
    git,
    root,
    ["diff-index", "--raw", "-z", "--no-abbrev", "--find-renames", "--find-copies", "--no-ext-diff", "--no-textconv", "--ignore-submodules=dirty", "HEAD", "--"],
    hardening,
  );
  if (r.exitCode !== 0) throw new GitStateError("GIT_COMMAND_FAILED", "git diff-index failed");
  const tokens = splitNul(r.bytes);
  const out: RawDiffEntry[] = [];
  for (let i = 0; i < tokens.length; ) {
    const header = (tokens[i] as Buffer).toString("latin1");
    const m = /^:(\d{6}) (\d{6}) ([0-9a-f]+) ([0-9a-f]+) ([AMDTRCUX])(\d*)$/.exec(header);
    if (!m) throw new GitStateError("GIT_OUTPUT_INVALID", "malformed diff --raw header");
    const status = m[5] as RawDiffEntry["status"];
    const two = status === "R" || status === "C";
    const src = tokens[i + 1];
    const dst = two ? tokens[i + 2] : src;
    if (!src || !dst) throw new GitStateError("GIT_OUTPUT_INVALID", "truncated diff --raw record");
    out.push({
      status,
      score: m[6] ? Number(m[6]) : null,
      srcMode: m[1] as string,
      dstMode: m[2] as string,
      srcOid: ZERO_OID.test(m[3] as string) ? null : (m[3] as string),
      srcPath: decodePath(src),
      dstPath: decodePath(dst),
    });
    i += two ? 3 : 2;
  }
  return out;
}

/** Reads a blob by object id (no filters, no textconv). Returns null if larger than maxBytes. */
export async function readBlob(git: GitRunner, root: string, oid: string, maxBytes: number): Promise<Buffer | null> {
  if (!OID.test(oid)) throw new GitStateError("GIT_OUTPUT_INVALID", "invalid object id");
  const size = await run(git, root, ["cat-file", "-s", oid]);
  if (size.exitCode !== 0) throw new GitStateError("GIT_COMMAND_FAILED", "git cat-file -s failed");
  if (Number(size.stdout.trim()) > maxBytes) return null;
  const blob = await run(git, root, ["cat-file", "blob", oid]);
  if (blob.exitCode !== 0) throw new GitStateError("GIT_COMMAND_FAILED", "git cat-file blob failed");
  return blob.bytes;
}

/**
 * Reads `<commit>:<path>` (no filters, no textconv; `cat-file` is allowlisted). Used by PHASE 04 for baseline
 * evidence of files that are not eligible scope files (deleted or narrowed-out files). "MISSING" when the path
 * does not exist in that commit; null when larger than maxBytes.
 */
export async function readBlobAtCommit(git: GitRunner, root: string, commitOid: string, path: string, maxBytes: number): Promise<Buffer | null | "MISSING"> {
  if (!OID.test(commitOid)) throw new GitStateError("GIT_OUTPUT_INVALID", "invalid commit id");
  if (path.length === 0 || path.includes("\0") || path.startsWith("/")) throw new GitStateError("GIT_OUTPUT_INVALID", "invalid path");
  const spec = `${commitOid}:${path}`;
  const size = await run(git, root, ["cat-file", "-s", spec]);
  if (size.exitCode !== 0) return "MISSING";
  if (Number(size.stdout.trim()) > maxBytes) return null;
  const blob = await run(git, root, ["cat-file", "blob", spec]);
  if (blob.exitCode !== 0) throw new GitStateError("GIT_COMMAND_FAILED", "git cat-file blob failed");
  return blob.bytes;
}

/**
 * Enumerates every configured filter driver (any config scope) and returns
 * `-c` overrides that disable its clean/smudge/process commands. Attributes can
 * name a driver from sources `--attr-source` does not cover (.git/info/attributes,
 * core.attributesFile, system attributes); neutralizing the drivers themselves
 * closes all of them. Read-only: `git config -z --get-regexp ^filter\.`.
 */
export async function readFilterDrivers(git: GitRunner, root: string): Promise<{ names: string[]; overrides: string[] }> {
  const r = await run(git, root, ["config", "-z", "--get-regexp", "^filter\\."]);
  if (r.exitCode !== 0 && r.exitCode !== 1) throw new GitStateError("GIT_COMMAND_FAILED", "git config --get-regexp failed");
  const names = new Set<string>();
  for (const rec of splitNul(r.bytes)) {
    const key = rec.toString("utf8").split("\n")[0] ?? "";
    const m = /^filter\.(.+)\.(clean|smudge|process|required)$/i.exec(key);
    if (!m) continue;
    const name = m[1] as string;
    if (/[=\n\0]/.test(name)) throw new GitStateError("GIT_OUTPUT_INVALID", "unsupported filter driver name (cannot be neutralized safely)");
    names.add(name);
  }
  const sorted = [...names].sort();
  return {
    names: sorted,
    overrides: sorted.flatMap((n) => [`filter.${n}.clean=`, `filter.${n}.smudge=`, `filter.${n}.process=`, `filter.${n}.required=false`]),
  };
}

/** Every index entry with its `ls-files -v` tag (`git ls-files -z -v`; read-only, no index refresh). */
export async function readTrackedEntries(git: GitRunner, root: string): Promise<Array<{ path: string; tag: string }>> {
  const r = await run(git, root, ["ls-files", "-z", "-v"]);
  if (r.exitCode !== 0) throw new GitStateError("GIT_COMMAND_FAILED", "git ls-files -v failed");
  const out: Array<{ path: string; tag: string }> = [];
  for (const rec of splitNul(r.bytes)) {
    if (rec[1] !== 0x20) throw new GitStateError("GIT_OUTPUT_INVALID", "malformed ls-files -v record");
    out.push({ path: decodePath(rec.subarray(2)), tag: String.fromCharCode(rec[0] ?? 0) });
  }
  return out;
}

export function hiddenFlagsOf(entries: ReadonlyArray<{ path: string; tag: string }>): HiddenFlagEntry[] {
  const out: HiddenFlagEntry[] = [];
  for (const { path, tag } of entries) {
    const skipWorktree = tag === "S" || tag === "s";
    const assumeUnchanged = tag !== "S" && tag >= "a" && tag <= "z";
    if (skipWorktree || assumeUnchanged) out.push({ path, assumeUnchanged: assumeUnchanged || tag === "s", skipWorktree });
  }
  return out;
}

/** Index entries flagged assume-unchanged (lowercase tag) or skip-worktree ("S"/"s") — `git ls-files -z -v`. */
export async function readHiddenFlags(git: GitRunner, root: string): Promise<HiddenFlagEntry[]> {
  return hiddenFlagsOf(await readTrackedEntries(git, root));
}

/** Returns the subset of tracked paths matched by ignore rules (`check-ignore --no-index`). */
export async function trackedIgnored(git: GitRunner, root: string, paths: readonly string[]): Promise<Set<string>> {
  const ignored = new Set<string>();
  if (paths.length === 0) return ignored;
  // Paths travel NUL-delimited on stdin: no argument-length limits and no option parsing of path values.
  const input = Buffer.concat(paths.map((p) => Buffer.concat([Buffer.from(p, "utf8"), Buffer.from([0])])));
  const r = await run(git, root, ["check-ignore", "--no-index", "--stdin", "-z"], undefined, input);
  if (r.exitCode !== 0 && r.exitCode !== 1) throw new GitStateError("GIT_COMMAND_FAILED", "git check-ignore failed");
  for (const p of splitNul(r.bytes)) ignored.add(decodePath(p));
  return ignored;
}
