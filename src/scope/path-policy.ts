import { constants as fsConstants } from "node:fs";
import { lstat, open } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import { containsControlCharacters } from "../security/paths.js";

/**
 * File eligibility policy and safe reading for the Git scope engine
 * (GIT_SCOPE_POLICY §5–§6, SECURITY_POLICY §4.1).
 *
 * Path-based exclusions are evaluated BEFORE any file is opened, so secret
 * and credential files are never read.
 */

export type ExclusionReason =
  | "DELETED"
  | "NO_NET_CHANGE"
  | "MODE_ONLY_CHANGE"
  | "PURE_RENAME"
  | "CONTENT_UNCHANGED"
  | "TYPE_CHANGE"
  | "SYMLINK"
  | "SUBMODULE"
  | "NESTED_REPOSITORY"
  | "NOT_REGULAR_FILE"
  | "UNSAFE_PATH"
  | "UNSUPPORTED_PATH_ENCODING"
  | "EXCLUDED_DIRECTORY"
  | "SECRET_OR_CREDENTIAL_FILE"
  | "LOCKFILE"
  | "MINIFIED_OR_GENERATED"
  | "UNSUPPORTED_FILE_TYPE"
  | "TRACKED_BUT_IGNORED"
  | "BINARY"
  | "UNSUPPORTED_ENCODING"
  | "BASELINE_UNSUPPORTED_ENCODING"
  | "FILE_TOO_LARGE"
  | "AMBIGUOUS_RENAME"
  | "RANGES_UNRESOLVED"
  | "NARROWED_OUT";

export interface EligibilityPolicy {
  sourceExtensions: readonly string[];
  excludedDirectories: readonly string[];
  maxFileBytes: number;
}

export const SECRET_BASENAME = /^(\.env(\..*)?|\.npmrc|\.yarnrc(\.yml)?|\.netrc|\.pgpass|id_(rsa|dsa|ecdsa|ed25519)(\.pub)?|credentials(\..*)?|secrets?(\..*)?)$/i;
export const SECRET_EXTENSION = /\.(pem|key|p12|pfx|jks|keystore|crt|cer|der|asc|gpg|kdbx)$/i;
export const LOCKFILES = new Set(["package-lock.json", "npm-shrinkwrap.json", "pnpm-lock.yaml", "yarn.lock", "bun.lockb", "bun.lock"]);
export const MINIFIED = /\.(min|bundle|chunk)\.[a-z0-9]+$|\.map$/i;

/** Validates a repository-relative path as reported by Git. Returns null if acceptable. */
export function relativePathProblem(rel: string): ExclusionReason | null {
  if (rel.length === 0 || rel.length > 4096) return "UNSAFE_PATH";
  if (containsControlCharacters(rel)) return "UNSAFE_PATH";
  if (isAbsolute(rel) || rel.startsWith("/") || /^[A-Za-z]:/.test(rel)) return "UNSAFE_PATH";
  const segments = rel.split("/");
  if (segments.some((s) => s === "" || s === "." || s === "..")) return "UNSAFE_PATH";
  if (segments[0] === ".git" || segments.includes(".git")) return "UNSAFE_PATH";
  return null;
}

/** Path-only eligibility (no filesystem access). */
export function pathExclusion(rel: string, policy: EligibilityPolicy): ExclusionReason | null {
  const segments = rel.split("/");
  const dirs = segments.slice(0, -1);
  const base = segments[segments.length - 1] ?? "";
  const excludedDirs = new Set(policy.excludedDirectories.map((d) => d.toLowerCase()));
  if (dirs.some((d) => excludedDirs.has(d.toLowerCase()))) return "EXCLUDED_DIRECTORY";
  if (SECRET_BASENAME.test(base) || SECRET_EXTENSION.test(base)) return "SECRET_OR_CREDENTIAL_FILE";
  if (LOCKFILES.has(base.toLowerCase())) return "LOCKFILE";
  if (MINIFIED.test(base)) return "MINIFIED_OR_GENERATED";
  const dot = base.lastIndexOf(".");
  const ext = dot > 0 ? base.slice(dot).toLowerCase() : "";
  if (!policy.sourceExtensions.map((e) => e.toLowerCase()).includes(ext)) return "UNSUPPORTED_FILE_TYPE";
  return null;
}

/** Containment check that is immune to sibling-prefix tricks (/repo vs /repo-backup). */
export function isInside(root: string, candidate: string): boolean {
  const rel = relative(root, candidate);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel) && !rel.split(sep).includes("..");
}

export type SafeReadResult =
  | { ok: true; bytes: Buffer; stat: { size: number; ino: number; dev: number; mtimeMs: number } }
  | { ok: false; reason: ExclusionReason | "MISSING"; detail: string };

/**
 * Reads a repository file without following symlinks anywhere on its path.
 * 1. every intermediate component must be a real directory (lstat),
 * 2. the final entry must be a regular file (lstat), within the size limit,
 * 3. it is opened with O_NOFOLLOW (where the platform provides it) and
 *    O_NONBLOCK (a FIFO swapped in cannot block the read),
 * 4. the opened descriptor must refer to the same inode/device and still be
 *    a regular file of the same size after reading.
 * Portable limitation: a process with write access to the repository can
 * still race between checks on platforms without O_NOFOLLOW; such races are
 * detected by the identity check or by snapshot revalidation, not prevented.
 */
export async function safeReadRepoFile(root: string, rel: string, maxBytes: number): Promise<SafeReadResult> {
  const segments = rel.split("/");
  let current = root;
  for (let i = 0; i < segments.length; i += 1) {
    current = join(current, segments[i] as string);
    let st;
    try {
      st = await lstat(current);
    } catch {
      return { ok: false, reason: "MISSING", detail: "path does not exist" };
    }
    const last = i === segments.length - 1;
    if (st.isSymbolicLink()) return { ok: false, reason: "SYMLINK", detail: last ? "file is a symlink" : "a parent directory is a symlink" };
    if (!last && !st.isDirectory()) return { ok: false, reason: "UNSAFE_PATH", detail: "a parent component is not a directory" };
    if (last) {
      if (!st.isFile()) return { ok: false, reason: "NOT_REGULAR_FILE", detail: "not a regular file" };
      if (st.size > maxBytes) return { ok: false, reason: "FILE_TOO_LARGE", detail: `${st.size} bytes > ${maxBytes}` };
    }
  }
  if (!isInside(root, current)) return { ok: false, reason: "UNSAFE_PATH", detail: "resolves outside the repository" };
  const flags = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0) | (fsConstants.O_NONBLOCK ?? 0);
  let handle;
  try {
    handle = await open(current, flags);
  } catch {
    return { ok: false, reason: "NOT_REGULAR_FILE", detail: "could not be opened safely" };
  }
  try {
    const before = await handle.stat();
    const pre = await lstat(current);
    if (!before.isFile() || before.ino !== pre.ino || before.dev !== pre.dev) {
      return { ok: false, reason: "NOT_REGULAR_FILE", detail: "file identity changed while opening" };
    }
    if (before.size > maxBytes) return { ok: false, reason: "FILE_TOO_LARGE", detail: `${before.size} bytes > ${maxBytes}` };
    const bytes = await handle.readFile();
    const after = await handle.stat();
    if (after.size !== bytes.length || after.size !== before.size) {
      return { ok: false, reason: "NOT_REGULAR_FILE", detail: "file changed while reading" };
    }
    return { ok: true, bytes, stat: { size: bytes.length, ino: before.ino, dev: before.dev, mtimeMs: before.mtimeMs } };
  } finally {
    await handle.close();
  }
}
