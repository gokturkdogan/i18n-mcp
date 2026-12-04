import { lstat } from "node:fs/promises";
import { join } from "node:path";
import type { GitRunner } from "../git/git-runner.js";
import { hiddenFlagsOf, isUndecodablePath, readRepoState, readStatus, readTrackedEntries, trackedIgnored, type RepoState, type StatusSnapshot } from "../scope/git-state.js";
import { LOCKFILES, MINIFIED, relativePathProblem, safeReadRepoFile, SECRET_BASENAME, SECRET_EXTENSION } from "../scope/path-policy.js";
import { decodeSource, sha256 } from "../scope/source-text.js";

/**
 * Repository-wide, read-only discovery inventory (REPOSITORY_INTELLIGENCE §2–§3).
 *
 * Enumeration comes from Git only — tracked entries (`ls-files -z -v`) plus
 * non-ignored untracked files (`status --porcelain=v2 -z --untracked-files=all`) —
 * never from a recursive filesystem walk. Classification is path-based and
 * happens BEFORE any read: secret/credential paths are never opened.
 * Reading this inventory never expands the locked Git scope.
 */

export type FileCategory =
  | "cursor-rule"
  | "agents-md"
  | "claude-md"
  | "cursorrules"
  | "localization-doc"
  | "standards-doc"
  | "manifest"
  | "framework-config"
  | "resource"
  | "unsupported-resource"
  | "script-source"
  | "template-source";

export const RULE_CATEGORIES: ReadonlySet<FileCategory> = new Set(["cursor-rule", "agents-md", "claude-md", "cursorrules", "localization-doc", "standards-doc"]);
/** Categories whose absence from the analysis could hide existing keys or rules (completeness-relevant). */
export const KEY_RELEVANT_CATEGORIES: ReadonlySet<FileCategory> = new Set(["resource", "unsupported-resource", "script-source", "template-source"]);

export type GitFileState = "committed" | "staged" | "unstaged" | "staged+unstaged" | "untracked";

export type DiscoveryExclusionReason =
  | "UNSAFE_PATH"
  | "UNSUPPORTED_PATH_ENCODING"
  | "SECRET_OR_CREDENTIAL_FILE"
  | "MINIFIED_OR_GENERATED"
  | "NESTED_REPOSITORY"
  | "SUBMODULE_OR_DIRECTORY"
  | "SYMLINK"
  | "NOT_REGULAR_FILE"
  | "TRACKED_BUT_IGNORED"
  | "FILE_TOO_LARGE"
  | "BINARY"
  | "UNSUPPORTED_ENCODING"
  | "HIDDEN_INDEX_FLAG_FILE_MISSING";

export interface DiscoveredFile {
  path: string;
  category: FileCategory;
  gitState: GitFileState;
  sha256: string;
  byteSize: number;
  text: string;
  /** Not part of fingerprints: used only for the cheap freshness check. */
  stat: { size: number; mtimeMs: number; ino: number };
}

export interface DiscoveryExclusion {
  path: string;
  category: FileCategory | null;
  reason: DiscoveryExclusionReason;
  detail?: string;
}

export interface InventoryLimits {
  maxInventoryFiles: number;
  maxRelevantFiles: number;
  maxFileBytes: number;
  maxRuleFileBytes: number;
  maxTotalBytes: number;
}

export interface InventoryResult {
  state: RepoState;
  status: StatusSnapshot;
  enumerated: number;
  files: DiscoveredFile[];
  excluded: DiscoveryExclusion[];
  /** Paths enumerated but outside every relevant category (never read), by reason. */
  notRelevant: { excludedDirectory: number; lockfile: number; otherFileTypes: number };
  deletedInWorkingTree: number;
  warnings: string[];
  /** Every enumerated path (for validating rule references). */
  allPaths: ReadonlySet<string>;
}

export class DiscoveryBlocked extends Error {
  constructor(
    readonly code: "LIMIT_EXCEEDED" | "OPERATION_IN_PROGRESS" | "SPARSE_CHECKOUT_UNSUPPORTED" | "NO_HEAD" | "INCONSISTENT_STATE",
    message: string,
  ) {
    super(message);
  }
}

const LOC_DIRS = new Set(["locales", "locale", "i18n", "l10n", "lang", "langs", "languages", "translations", "translation", "messages", "intl", "localization", "localisation", "localizations"]);
const LOC_KEYWORD = /(i18n|l10n|locali[sz]|translat|çeviri|ceviri|lokaliz)/i;
const STANDARDS_NAME = /(convention|guideline|coding[-_ ]?standard|style[-_ ]?guide|contributing|architecture|frontend)/i;
const SCRIPT_EXT = new Set([".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".mts", ".cts"]);
const TEMPLATE_EXT = new Set([".html", ".htm", ".vue", ".svelte"]);
const UNSUPPORTED_RESOURCE_EXT = new Set([".yaml", ".yml", ".po", ".pot", ".properties", ".xlf", ".xliff", ".arb", ".resx", ".ftl", ".toml", ".csv", ".strings"]);
const FRAMEWORK_CONFIG = /^(angular\.json|project\.json|nx\.json|(next|nuxt|vite|svelte|vue|astro|remix|webpack|i18next-parser|next-i18next)\.config\.(js|cjs|mjs|ts|mts|cts|json))$/;

/** ISO 639-1 primary language subtags accepted for path-convention language detection (data, not repository-specific). */
const LANGUAGES = new Set(
  "af ar az be bg bn bs ca cs cy da de el en es et eu fa fi fr ga gl he hi hr hu hy id is it ja ka kk ko lt lv mk ms mt nb nl nn no pl pt ro ru sk sl sq sr sv sw th tr uk ur uz vi zh".split(" "),
);

export function isLanguageTag(s: string): boolean {
  const m = /^([a-z]{2})(?:[-_]([A-Za-z]{2,4})(?:[-_][A-Za-z0-9]{2,8})?)?$/.exec(s);
  return m !== null && LANGUAGES.has(m[1] as string);
}

function extOf(base: string): string {
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot).toLowerCase() : "";
}

export type PathClass = { kind: "category"; category: FileCategory } | { kind: "excluded"; reason: DiscoveryExclusionReason } | { kind: "irrelevant"; why: "excludedDirectory" | "lockfile" | "otherFileTypes" };

/** Path-only classification (no filesystem access). */
export function classifyPath(rel: string, excludedDirectories: readonly string[]): PathClass {
  if (isUndecodablePath(rel)) return { kind: "excluded", reason: "UNSUPPORTED_PATH_ENCODING" };
  if (rel.endsWith("/")) return { kind: "excluded", reason: "NESTED_REPOSITORY" };
  if (relativePathProblem(rel)) return { kind: "excluded", reason: "UNSAFE_PATH" };
  const segments = rel.split("/");
  const dirs = segments.slice(0, -1);
  const base = segments[segments.length - 1] as string;
  const excludedDirs = new Set(excludedDirectories.map((d) => d.toLowerCase()));
  if (dirs.some((d) => excludedDirs.has(d.toLowerCase()))) return { kind: "irrelevant", why: "excludedDirectory" };
  if (SECRET_BASENAME.test(base) || SECRET_EXTENSION.test(base)) return { kind: "excluded", reason: "SECRET_OR_CREDENTIAL_FILE" };
  if (LOCKFILES.has(base.toLowerCase())) return { kind: "irrelevant", why: "lockfile" };
  if (MINIFIED.test(base)) return { kind: "excluded", reason: "MINIFIED_OR_GENERATED" };
  const ext = extOf(base);
  if (base === ".cursorrules") return { kind: "category", category: "cursorrules" };
  const rulesAt = dirs.findIndex((d, i) => d === ".cursor" && dirs[i + 1] === "rules");
  if (rulesAt !== -1 && ext === ".mdc") return { kind: "category", category: "cursor-rule" };
  if (base === "AGENTS.md") return { kind: "category", category: "agents-md" };
  if (base === "CLAUDE.md" || base === "CLAUDE.local.md") return { kind: "category", category: "claude-md" };
  if (base === "package.json") return { kind: "category", category: "manifest" };
  if (FRAMEWORK_CONFIG.test(base)) return { kind: "category", category: "framework-config" };
  if (ext === ".md" || ext === ".mdx") {
    if (LOC_KEYWORD.test(rel)) return { kind: "category", category: "localization-doc" };
    if (STANDARDS_NAME.test(base)) return { kind: "category", category: "standards-doc" };
    return { kind: "irrelevant", why: "otherFileTypes" };
  }
  const stem = base.slice(0, base.length - ext.length);
  const inLocDir = dirs.some((d) => LOC_DIRS.has(d.toLowerCase()));
  const langStem = isLanguageTag(stem);
  if (ext === ".json" && (inLocDir || langStem)) return { kind: "category", category: "resource" };
  if (UNSUPPORTED_RESOURCE_EXT.has(ext) && (inLocDir || langStem)) return { kind: "category", category: "unsupported-resource" };
  if (SCRIPT_EXT.has(ext) && !/\.d\.[cm]?ts$/i.test(base)) return { kind: "category", category: "script-source" };
  if (TEMPLATE_EXT.has(ext)) return { kind: "category", category: "template-source" };
  return { kind: "irrelevant", why: "otherFileTypes" };
}

/** Language/namespace implied by a resource path (`<lng>.json`, `<lng>/<ns>.json`). Path convention, i.e. inferred. */
export function resourcePathContext(rel: string): { language: string | null; namespace: string | null } {
  const segments = rel.split("/");
  const base = segments[segments.length - 1] as string;
  const stem = base.slice(0, base.length - extOf(base).length);
  const parent = segments[segments.length - 2] ?? "";
  if (isLanguageTag(stem)) return { language: stem, namespace: null };
  if (isLanguageTag(parent)) return { language: parent, namespace: stem };
  return { language: null, namespace: null };
}

export function isResourceModulePath(rel: string): boolean {
  const ctx = resourcePathContext(rel);
  return ctx.language !== null && rel.split("/").slice(0, -1).some((d) => LOC_DIRS.has(d.toLowerCase()) || isLanguageTag(d));
}

function gitStateOf(path: string, byPath: ReadonlyMap<string, StatusSnapshot["entries"][number]>): GitFileState {
  const e = byPath.get(path);
  if (!e) return "committed";
  if (e.kind === "untracked") return "untracked";
  return e.staged && e.unstaged ? "staged+unstaged" : e.staged ? "staged" : "unstaged";
}

async function entryKind(root: string, rel: string): Promise<"file" | "missing" | "directory" | "other"> {
  try {
    const st = await lstat(join(root, ...rel.split("/")));
    return st.isFile() || st.isSymbolicLink() ? "file" : st.isDirectory() ? "directory" : "other";
  } catch {
    return "missing";
  }
}

export async function collectInventory(git: GitRunner, root: string, excludedDirectories: readonly string[], limits: InventoryLimits): Promise<InventoryResult> {
  const state = await readRepoState(git, root);
  if (!state.headOid) throw new DiscoveryBlocked("NO_HEAD", "The repository has no valid HEAD commit.");
  if (state.inProgress.length > 0) throw new DiscoveryBlocked("OPERATION_IN_PROGRESS", `Git operation in progress: ${state.inProgress.join(", ")}.`);
  if (state.sparseCheckout) throw new DiscoveryBlocked("SPARSE_CHECKOUT_UNSUPPORTED", "Sparse checkout is not supported (OD-035).");
  const tracked = await readTrackedEntries(git, root);
  const status = await readStatus(git, root, state.hardening, state.headOid);
  const hidden = new Map(hiddenFlagsOf(tracked).map((h) => [h.path, h]));

  const paths = new Set<string>(tracked.map((t) => t.path));
  for (const e of status.entries) if (e.kind === "untracked") paths.add(e.path);
  if (paths.size > limits.maxInventoryFiles) {
    throw new DiscoveryBlocked("LIMIT_EXCEEDED", `${paths.size} enumerated paths exceed intel.maxInventoryFiles (${limits.maxInventoryFiles}); no partial profile is produced.`);
  }
  const sorted = [...paths].sort();
  const notRelevant = { excludedDirectory: 0, lockfile: 0, otherFileTypes: 0 };
  const excluded: DiscoveryExclusion[] = [];
  const candidates: Array<{ path: string; category: FileCategory }> = [];
  for (const p of sorted) {
    const c = classifyPath(p, excludedDirectories);
    if (c.kind === "irrelevant") notRelevant[c.why] += 1;
    else if (c.kind === "excluded") excluded.push({ path: p, category: null, reason: c.reason });
    else candidates.push({ path: p, category: c.category });
  }
  if (candidates.length > limits.maxRelevantFiles) {
    throw new DiscoveryBlocked("LIMIT_EXCEEDED", `${candidates.length} relevant files exceed intel.maxRelevantFiles (${limits.maxRelevantFiles}); no partial profile is produced.`);
  }
  const untracked = new Set(status.entries.filter((e) => e.kind === "untracked").map((e) => e.path));
  // Retained PHASE 02 policy (OD-033): tracked files matching ignore rules are excluded — and reported, because they may hold keys.
  const ignored = await trackedIgnored(git, root, candidates.filter((c) => !untracked.has(c.path)).map((c) => c.path));

  const statusByPath = new Map(status.entries.map((e) => [e.path, e]));
  const files: DiscoveredFile[] = [];
  const warnings: string[] = [];
  let deletedInWorkingTree = 0;
  let totalBytes = 0;
  for (const c of candidates) {
    if (ignored.has(c.path)) {
      excluded.push({ path: c.path, category: c.category, reason: "TRACKED_BUT_IGNORED" });
      continue;
    }
    const kind = await entryKind(root, c.path);
    if (kind === "missing") {
      if (hidden.get(c.path)?.skipWorktree) excluded.push({ path: c.path, category: c.category, reason: "HIDDEN_INDEX_FLAG_FILE_MISSING" });
      else deletedInWorkingTree += 1;
      continue;
    }
    if (kind === "directory") {
      excluded.push({ path: c.path, category: c.category, reason: "SUBMODULE_OR_DIRECTORY" });
      continue;
    }
    const maxBytes = RULE_CATEGORIES.has(c.category) ? limits.maxRuleFileBytes : limits.maxFileBytes;
    const read = await safeReadRepoFile(root, c.path, maxBytes);
    if (!read.ok) {
      if (read.reason === "MISSING") throw new DiscoveryBlocked("INCONSISTENT_STATE", `${c.path} disappeared during discovery.`);
      const reason = (["SYMLINK", "NOT_REGULAR_FILE", "FILE_TOO_LARGE", "UNSAFE_PATH"] as const).find((r) => r === read.reason) ?? "NOT_REGULAR_FILE";
      excluded.push({ path: c.path, category: c.category, reason, detail: read.detail });
      continue;
    }
    totalBytes += read.bytes.length;
    if (totalBytes > limits.maxTotalBytes) {
      throw new DiscoveryBlocked("LIMIT_EXCEEDED", `Relevant files exceed intel.maxTotalBytes (${limits.maxTotalBytes}); no partial profile is produced.`);
    }
    const decoded = decodeSource(read.bytes);
    if (!decoded.ok) {
      excluded.push({ path: c.path, category: c.category, reason: decoded.reason });
      continue;
    }
    files.push({
      path: c.path,
      category: c.category,
      gitState: gitStateOf(c.path, statusByPath),
      sha256: sha256(read.bytes),
      byteSize: read.bytes.length,
      text: decoded.text,
      stat: { size: read.stat.size, mtimeMs: read.stat.mtimeMs, ino: read.stat.ino },
    });
  }
  const flaggedRelevant = files.filter((f) => hidden.has(f.path)).length;
  if (flaggedRelevant > 0) warnings.push(`${flaggedRelevant} relevant file(s) carry assume-unchanged/skip-worktree flags; their working-tree content was read directly (flags are never changed).`);
  if (state.filterDriverCount > 0) warnings.push(`${state.filterDriverCount} configured Git filter driver(s) were neutralized for read-only Git calls.`);
  if (tracked.some((t) => t.path === ".cursorignore" || t.path.endsWith("/.cursorignore")) || untracked.has(".cursorignore")) {
    warnings.push(".cursorignore present: Cursor may hide some files from its own rule loading; it is not interpreted by this engine.");
  }
  excluded.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { state, status, enumerated: sorted.length, files, excluded, notRelevant, deletedInWorkingTree, warnings, allPaths: paths };
}

/** Re-reads cheap identity facts to detect changes during or after collection (no content hashing). */
export async function statUnchanged(root: string, files: ReadonlyArray<Pick<DiscoveredFile, "path" | "stat">>): Promise<string[]> {
  const changed: string[] = [];
  for (const f of files) {
    try {
      const st = await lstat(join(root, ...f.path.split("/")));
      if (!st.isFile() || st.size !== f.stat.size || st.mtimeMs !== f.stat.mtimeMs || st.ino !== f.stat.ino) changed.push(f.path);
    } catch {
      changed.push(f.path);
    }
  }
  return changed;
}
