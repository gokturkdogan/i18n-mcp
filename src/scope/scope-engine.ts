import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { GitExecutionError, GitUnavailableError, type GitRunner } from "../git/git-runner.js";
import { readBlob, readNetDiff, readRepoState, readStatus, trackedIgnored, isUndecodablePath, GitStateError, type RawDiffEntry, type RepoState, type StatusEntry, type StatusSnapshot } from "./git-state.js";
import { diffLines } from "./line-diff.js";
import { pathExclusion, relativePathProblem, safeReadRepoFile, type EligibilityPolicy, type ExclusionReason } from "./path-policy.js";
import { decodeSource, lineStartOffsets, sha256, type DecodedSource } from "./source-text.js";

/**
 * Git Scope Isolation Engine (PHASE 02, GIT_SCOPE_POLICY.md).
 *
 * Baseline: working tree vs the exact HEAD commit, including the NET effect
 * of staged, unstaged and non-ignored untracked changes. Produces file- and
 * line-range-level evidence only; occurrence-level eligibility is PHASE 04.
 * Strictly read-only.
 */

export interface ScanLimits {
  maxChangedFiles: number;
  maxFileBytes: number;
  maxTotalBytes: number;
  maxEditDistance: number;
}

export type Classification = "added" | "untracked" | "modified" | "renamed" | "copied" | "recreated" | "deleted" | "type-changed" | "index-only";

export interface ChangedRange {
  kind: "added" | "modified";
  /** Zero-based, half-open current-source line range. */
  startLine: number;
  endLine: number;
  /** Zero-based, half-open UTF-16 offsets into the decoded current text (BOM excluded). */
  startOffset: number;
  endOffset: number;
  /** Zero-based, half-open baseline line range replaced by this range (empty for "added"). */
  baseStartLine: number;
  baseEndLine: number;
}

export interface DeletionHunk {
  baseStartLine: number;
  baseEndLine: number;
  /** Current-source line index before which the deleted lines were located. */
  atCurrentLine: number;
}

export interface ScopeFile {
  path: string;
  baselinePath: string | null;
  classification: "added" | "untracked" | "modified" | "renamed" | "copied" | "recreated";
  renameScore: number | null;
  provenance: { staged: boolean; unstaged: boolean; untracked: boolean };
  baseline: { blobOid: string | null; sha256: string | null; mode: string | null };
  current: { sha256: string; byteSize: number; lineCount: number; encoding: "utf-8"; bom: boolean; eol: "lf" | "crlf" | "mixed" | "none"; finalNewline: boolean };
  /** Trusted current-source ranges. Always exact: files whose ranges cannot be resolved exactly are excluded (RANGES_UNRESOLVED). */
  ranges: ChangedRange[];
  deletions: DeletionHunk[];
  precision: "exact";
  wholeFile: boolean;
  /** How baseline correspondence was established for renames. */
  renameDetection: "git" | "untracked-similarity" | null;
  /**
   * Copies: the file is a NEW path/UI context, so `ranges` cover the whole file; the copy
   * source and the ranges relative to it are kept as evidence for PHASE 04 (never used to
   * exclude genuinely new occurrences).
   */
  copySource: { path: string; blobOid: string; sha256: string; rangesVsSource: ChangedRange[]; precision: "exact" | "coarse" } | null;
}

export interface ScopeExclusion {
  path: string;
  baselinePath: string | null;
  classification: Classification;
  reason: ExclusionReason;
  detail?: string;
}

export interface BlockingCondition {
  code:
    | "NO_HEAD"
    | "UNMERGED_ENTRIES"
    | "OPERATION_IN_PROGRESS"
    | "SPARSE_CHECKOUT_UNSUPPORTED"
    | "LIMIT_EXCEEDED"
    | "GIT_FAILURE"
    | "GIT_UNAVAILABLE"
    | "GIT_UNSUPPORTED"
    | "HIDDEN_INDEX_FLAGS"
    | "INCONSISTENT_STATE";
  message: string;
}

export interface ScopeEvidence {
  repository: { root: string; commonDir: string; worktreeKind: "main" | "linked"; objectFormat: "sha1" | "sha256" };
  baseline: { mode: "WORKING_TREE_VS_HEAD"; headOid: string; branch: string | null; detached: boolean };
  indexIdentity: string;
  /** Every changed path (eligible + excluded), sorted: the authoritative inventory. */
  inventory: Array<{ path: string; classification: Classification }>;
  files: ScopeFile[];
  excluded: ScopeExclusion[];
  warnings: string[];
}

export type ScanOutcome = { kind: "ok"; evidence: ScopeEvidence; status: StatusSnapshot } | { kind: "blocked"; blocking: BlockingCondition[] };

const REGULAR = new Set(["100644", "100755"]);
/** Rename analysis for moves without `git mv` (OD-034). Line-multiset Dice similarity. */
export const POSSIBLE_RENAME_SIMILARITY = 0.3;
export const RELIABLE_RENAME_SIMILARITY = 0.6;
export const MAX_RENAME_PAIRS = 2_500;

function lineBag(lines: readonly string[]): { bag: Map<string, number>; size: number } {
  const bag = new Map<string, number>();
  let size = 0;
  for (const l of lines) {
    const k = l.replace(/\s+$/, "");
    if (k.length === 0) continue;
    bag.set(k, (bag.get(k) ?? 0) + 1);
    size += 1;
  }
  return { bag, size };
}

/** Dice coefficient over multisets of non-blank, right-trimmed lines (repeated lines count with multiplicity). */
export function lineSimilarity(a: readonly string[], b: readonly string[]): number {
  const A = lineBag(a);
  const B = lineBag(b);
  if (A.size + B.size === 0) return 0;
  let common = 0;
  for (const [k, n] of A.bag) common += Math.min(n, B.bag.get(k) ?? 0);
  return (2 * common) / (A.size + B.size);
}
const SYMLINK_MODE = "120000";
const GITLINK_MODE = "160000";

/** Entry-type check for untracked paths (metadata only; never reads content). */
async function untrackedEntryProblem(root: string, rel: string): Promise<ExclusionReason | null> {
  try {
    const st = await lstat(join(root, ...rel.split("/")));
    if (st.isSymbolicLink()) return "SYMLINK";
    if (!st.isFile()) return "NOT_REGULAR_FILE";
    return null;
  } catch {
    return null; // a vanished file is detected later as an inconsistency
  }
}

class Blocked extends Error {
  constructor(readonly condition: BlockingCondition) {
    super(condition.message);
  }
}

function toRanges(current: DecodedSource, baselineLines: readonly string[] | null, maxEditDistance: number) {
  const offsets = lineStartOffsets(current.lines);
  const off = (line: number): number => offsets[line] as number;
  if (baselineLines === null) {
    const ranges: ChangedRange[] =
      current.lines.length === 0
        ? []
        : [{ kind: "added", startLine: 0, endLine: current.lines.length, startOffset: 0, endOffset: off(current.lines.length), baseStartLine: 0, baseEndLine: 0 }];
    return { ranges, deletions: [] as DeletionHunk[], precision: "exact" as const };
  }
  const { hunks, precision } = diffLines(baselineLines, current.lines, maxEditDistance);
  const ranges: ChangedRange[] = [];
  const deletions: DeletionHunk[] = [];
  for (const h of hunks) {
    if (h.curEnd === h.curStart) {
      deletions.push({ baseStartLine: h.baseStart, baseEndLine: h.baseEnd, atCurrentLine: h.curStart });
      continue;
    }
    ranges.push({
      kind: h.baseEnd === h.baseStart ? "added" : "modified",
      startLine: h.curStart,
      endLine: h.curEnd,
      startOffset: off(h.curStart),
      endOffset: off(h.curEnd),
      baseStartLine: h.baseStart,
      baseEndLine: h.baseEnd,
    });
  }
  return { ranges, deletions, precision };
}

interface Candidate {
  path: string;
  baselinePath: string | null;
  classification: ScopeFile["classification"] | "type-changed";
  renameScore: number | null;
  baselineOid: string | null;
  baselineMode: string | null;
  currentMode: string | null;
  tracked: boolean;
}

async function collectOnce(git: GitRunner, root: string, policy: EligibilityPolicy, limits: ScanLimits): Promise<{ evidence: ScopeEvidence; state: RepoState; status: StatusSnapshot; contentHashes: Map<string, string> }> {
  const state = await readRepoState(git, root);
  if (!state.headOid) throw new Blocked({ code: "NO_HEAD", message: "The repository has no valid HEAD commit (unborn branch); an empty-tree baseline is not substituted." });
  if (state.inProgress.length > 0) throw new Blocked({ code: "OPERATION_IN_PROGRESS", message: `Git operation in progress: ${state.inProgress.join(", ")}.` });
  if (state.sparseCheckout) throw new Blocked({ code: "SPARSE_CHECKOUT_UNSUPPORTED", message: "Sparse checkout is not supported (OD-035)." });
  const hiddenEligible = state.hiddenFlags.filter((h) => !isUndecodablePath(h.path) && !relativePathProblem(h.path) && !pathExclusion(h.path, policy));
  if (hiddenEligible.length > 0) {
    throw new Blocked({
      code: "HIDDEN_INDEX_FLAGS",
      message: `${hiddenEligible.length} index entr(y/ies) marked assume-unchanged or skip-worktree (${hiddenEligible.slice(0, 5).map((h) => h.path).join(", ")}); Git hides their working-tree changes, so a complete net scope cannot be established. The MCP never clears these flags.`,
    });
  }

  const status = await readStatus(git, root, state.hardening, state.headOid);
  const unmerged = status.entries.filter((e) => e.kind === "unmerged");
  if (unmerged.length > 0) throw new Blocked({ code: "UNMERGED_ENTRIES", message: `${unmerged.length} unmerged path(s); resolve conflicts first.` });

  const diff = await readNetDiff(git, root, state.hardening);
  const statusByPath = new Map<string, StatusEntry>(status.entries.map((e) => [e.path, e]));
  const untracked = status.entries.filter((e) => e.kind === "untracked").map((e) => e.path);

  const candidates = new Map<string, Candidate>();
  const excluded: ScopeExclusion[] = [];
  const deletedEntries: RawDiffEntry[] = [];
  for (const d of diff) {
    if (d.status === "D") {
      deletedEntries.push(d);
      continue;
    }
    if (d.status === "U" || d.status === "X") throw new Blocked({ code: "UNMERGED_ENTRIES", message: "Unmerged or unknown entry in diff." });
    const classification: Candidate["classification"] =
      d.status === "A" ? "added" : d.status === "M" ? "modified" : d.status === "R" ? "renamed" : d.status === "C" ? "copied" : "type-changed";
    candidates.set(d.dstPath, {
      path: d.dstPath,
      baselinePath: d.status === "A" ? null : d.srcPath,
      classification,
      renameScore: d.status === "R" || d.status === "C" ? d.score : null,
      baselineOid: d.status === "A" ? null : d.srcOid,
      baselineMode: d.status === "A" ? null : d.srcMode,
      currentMode: d.dstMode,
      tracked: true,
    });
  }
  // Deleted from the index but present again as an untracked file: net change is a modification of HEAD content.
  const recreated = new Set<string>();
  for (const d of deletedEntries) {
    if (untracked.includes(d.srcPath)) {
      recreated.add(d.srcPath);
      candidates.set(d.srcPath, { path: d.srcPath, baselinePath: d.srcPath, classification: "recreated", renameScore: null, baselineOid: d.srcOid, baselineMode: d.srcMode, currentMode: null, tracked: false });
    } else {
      excluded.push({ path: d.srcPath, baselinePath: d.srcPath, classification: "deleted", reason: "DELETED" });
    }
  }
  for (const p of untracked) {
    if (recreated.has(p) || candidates.has(p)) continue;
    candidates.set(p, { path: p, baselinePath: null, classification: "untracked", renameScore: null, baselineOid: null, baselineMode: null, currentMode: null, tracked: false });
  }
  // Index-only differences: staged changes whose working-tree content equals HEAD again.
  const renameSources = new Set(diff.filter((d) => d.status === "R").map((d) => d.srcPath));
  for (const e of status.entries) {
    if (e.kind !== "ordinary" || candidates.has(e.path) || renameSources.has(e.path) || deletedEntries.some((d) => d.srcPath === e.path)) continue;
    const gitlink = e.modeHead === GITLINK_MODE || e.modeIndex === GITLINK_MODE || e.modeWorktree === GITLINK_MODE;
    excluded.push({ path: e.path, baselinePath: e.path, classification: "index-only", reason: gitlink ? "SUBMODULE" : "NO_NET_CHANGE" });
  }

  const inventoryCount = candidates.size + excluded.length;
  if (inventoryCount > limits.maxChangedFiles) {
    throw new Blocked({ code: "LIMIT_EXCEEDED", message: `${inventoryCount} changed paths exceed scope.maxChangedFiles (${limits.maxChangedFiles}); no partial scope is produced.` });
  }

  // Path-level exclusions first (no file is opened for these).
  const toRead: Candidate[] = [];
  const exclude = (c: Candidate, reason: ExclusionReason, classification: Classification = c.classification): void => {
    excluded.push({ path: c.path, baselinePath: c.baselinePath, classification, reason });
  };
  for (const c of [...candidates.values()].sort((a, b) => (a.path < b.path ? -1 : 1))) {
    const entryProblem = !c.tracked && !isUndecodablePath(c.path) && !c.path.endsWith("/") && !relativePathProblem(c.path) ? await untrackedEntryProblem(root, c.path) : null;
    if (isUndecodablePath(c.path)) exclude(c, "UNSUPPORTED_PATH_ENCODING");
    else if (c.path.endsWith("/")) exclude(c, "NESTED_REPOSITORY");
    else if (relativePathProblem(c.path)) exclude(c, "UNSAFE_PATH");
    else if (c.currentMode === GITLINK_MODE || c.baselineMode === GITLINK_MODE) exclude(c, "SUBMODULE");
    else if (c.classification === "type-changed") exclude(c, "TYPE_CHANGE");
    else if (c.currentMode === SYMLINK_MODE) exclude(c, "SYMLINK");
    else if (entryProblem) exclude(c, entryProblem);
    else {
      const policyReason = pathExclusion(c.path, policy);
      if (policyReason) exclude(c, policyReason);
      else toRead.push(c);
    }
  }
  const ignored = await trackedIgnored(git, root, toRead.filter((c) => c.tracked).map((c) => c.path));

  const files: ScopeFile[] = [];
  const contentHashes = new Map<string, string>();
  const warnings: string[] = [];
  let totalBytes = 0;
  const untrackedCurrent = new Map<string, { decoded: DecodedSource }>();

  for (const c of toRead) {
    if (ignored.has(c.path)) {
      exclude(c, "TRACKED_BUT_IGNORED");
      continue;
    }
    const read = await safeReadRepoFile(root, c.path, policy.maxFileBytes);
    if (!read.ok) {
      if (read.reason === "MISSING") throw new Blocked({ code: "INCONSISTENT_STATE", message: `${c.path} disappeared during the scan.` });
      exclude(c, read.reason);
      continue;
    }
    totalBytes += read.bytes.length;
    if (totalBytes > limits.maxTotalBytes) {
      throw new Blocked({ code: "LIMIT_EXCEEDED", message: `Eligible source exceeds scope.maxTotalBytes (${limits.maxTotalBytes}); no partial scope is produced.` });
    }
    const decoded = decodeSource(read.bytes);
    if (!decoded.ok) {
      exclude(c, decoded.reason);
      continue;
    }
    contentHashes.set(c.path, decoded.sha256);

    let baselineLines: string[] | null = null;
    let baselineSha: string | null = null;
    if (c.baselineOid && c.baselineMode && REGULAR.has(c.baselineMode)) {
      const blob = await readBlob(git, root, c.baselineOid, policy.maxFileBytes);
      if (blob === null) {
        exclude(c, "FILE_TOO_LARGE");
        continue;
      }
      const base = decodeSource(blob);
      if (!base.ok) {
        exclude(c, "BASELINE_UNSUPPORTED_ENCODING");
        continue;
      }
      baselineLines = base.lines;
      baselineSha = base.sha256;
    } else if (c.baselineOid) {
      exclude(c, "TYPE_CHANGE");
      continue;
    }

    if (baselineSha !== null && baselineSha === decoded.sha256) {
      if (c.classification === "renamed") {
        exclude(c, "PURE_RENAME");
        continue;
      }
      if (c.classification !== "copied") {
        if (c.baselineMode !== c.currentMode && c.currentMode !== null) exclude(c, "MODE_ONLY_CHANGE");
        else if (statusByPath.get(c.path)?.staged) exclude(c, "NO_NET_CHANGE", "index-only");
        else exclude(c, "CONTENT_UNCHANGED");
        continue;
      }
    }

    const st = statusByPath.get(c.path);
    const provenance = { staged: st?.staged ?? false, unstaged: st?.unstaged ?? false, untracked: st?.kind === "untracked" };
    const current = { sha256: decoded.sha256, byteSize: decoded.byteSize, lineCount: decoded.lines.length, encoding: "utf-8" as const, bom: decoded.bom, eol: decoded.eol, finalNewline: decoded.finalNewline };
    if (c.classification === "copied") {
      // A copy is a new path / UI context: whole-file ranges; copy-source comparison kept as evidence only.
      const whole = toRanges(decoded, null, limits.maxEditDistance);
      const vsSource = toRanges(decoded, baselineLines, limits.maxEditDistance);
      files.push({
        path: c.path,
        baselinePath: null,
        classification: "copied",
        renameScore: c.renameScore,
        provenance,
        baseline: { blobOid: null, sha256: null, mode: null },
        current,
        ranges: whole.ranges,
        deletions: [],
        precision: "exact",
        wholeFile: true,
        renameDetection: null,
        copySource: { path: c.baselinePath as string, blobOid: c.baselineOid as string, sha256: baselineSha as string, rangesVsSource: vsSource.ranges, precision: vsSource.precision },
      });
      continue;
    }
    const { ranges, deletions, precision } = toRanges(decoded, baselineLines, limits.maxEditDistance);
    if (precision === "coarse") {
      // Approximate ranges are never trusted localization ranges (fail closed).
      excluded.push({ path: c.path, baselinePath: c.baselinePath, classification: c.classification, reason: "RANGES_UNRESOLVED", detail: `edit distance exceeds scope.maxEditDistance (${limits.maxEditDistance} lines)` });
      continue;
    }
    files.push({
      path: c.path,
      baselinePath: c.baselinePath,
      classification: c.classification as ScopeFile["classification"],
      renameScore: c.renameScore,
      provenance,
      baseline: { blobOid: c.baselineOid, sha256: baselineSha, mode: c.baselineMode },
      current,
      ranges,
      deletions,
      precision: "exact",
      wholeFile: baselineLines === null,
      renameDetection: c.classification === "renamed" ? "git" : null,
      copySource: null,
    });
    if (c.classification === "untracked") untrackedCurrent.set(c.path, { decoded });
  }

  // Rename analysis for untracked files (moves done without `git mv`, OD-034). Bounded and conservative:
  // exact content → PURE_RENAME; one mutually unique strong match → renamed (ranges vs the original path);
  // any other plausible correspondence → AMBIGUOUS_RENAME (excluded, never treated as a new file).
  if (untrackedCurrent.size > 0) {
    const sources: Array<{ path: string; oid: string; mode: string; sha: string; lines: string[] }> = [];
    let analysisProblem: string | null = null;
    for (const d of deletedEntries) {
      if (recreated.has(d.srcPath) || !d.srcOid || !REGULAR.has(d.srcMode) || relativePathProblem(d.srcPath) || pathExclusion(d.srcPath, policy)) continue;
      const blob = await readBlob(git, root, d.srcOid, policy.maxFileBytes);
      if (!blob) {
        analysisProblem = `deleted ${d.srcPath} is too large to compare`;
        continue;
      }
      totalBytes += blob.length;
      if (totalBytes > limits.maxTotalBytes) throw new Blocked({ code: "LIMIT_EXCEEDED", message: `Rename analysis exceeds scope.maxTotalBytes (${limits.maxTotalBytes}).` });
      const dec = decodeSource(blob);
      if (dec.ok) sources.push({ path: d.srcPath, oid: d.srcOid, mode: d.srcMode, sha: dec.sha256, lines: dec.lines });
    }
    const dests = [...untrackedCurrent.entries()];
    if (dests.length * sources.length > MAX_RENAME_PAIRS) analysisProblem = `${dests.length}×${sources.length} rename pairs exceed the analysis bound (${MAX_RENAME_PAIRS})`;
    const removeFile = (p: string): void => {
      const idx = files.findIndex((f) => f.path === p);
      if (idx >= 0) files.splice(idx, 1);
    };
    const markSource = (src: string, dest: string): void => {
      const e = excluded.find((x) => x.path === src && x.reason === "DELETED");
      if (e) e.detail = `moved to ${dest}`;
    };
    if (sources.length > 0 || analysisProblem) {
      if (analysisProblem) {
        for (const [p] of dests) {
          removeFile(p);
          excluded.push({ path: p, baselinePath: null, classification: "untracked", reason: "AMBIGUOUS_RENAME", detail: `rename correspondence could not be analysed: ${analysisProblem}` });
        }
      } else {
        const sim = new Map<string, Map<string, number>>();
        for (const [p, { decoded }] of dests) sim.set(p, new Map(sources.map((s) => [s.path, s.sha === decoded.sha256 ? 1 : lineSimilarity(s.lines, decoded.lines)])));
        const plausibleDestsFor = (src: string): string[] => dests.map(([p]) => p).filter((p) => (sim.get(p)?.get(src) ?? 0) >= POSSIBLE_RENAME_SIMILARITY);
        for (const [p, { decoded }] of dests) {
          const scores = sim.get(p) as Map<string, number>;
          const exact = sources.filter((s) => s.sha === decoded.sha256);
          const plausible = sources.filter((s) => (scores.get(s.path) ?? 0) >= POSSIBLE_RENAME_SIMILARITY);
          if (plausible.length === 0) continue; // unrelated: genuinely new untracked file
          const describe = plausible.map((s) => `${s.path} (${Math.round((scores.get(s.path) ?? 0) * 100)}%)`).join(", ");
          const best = plausible[0] as (typeof sources)[number];
          const unique = plausible.length === 1 && plausibleDestsFor(best.path).length === 1;
          removeFile(p);
          if (exact.length > 0) {
            if (exact.length === 1 && unique) {
              excluded.push({ path: p, baselinePath: best.path, classification: "renamed", reason: "PURE_RENAME", detail: `identical content moved from ${best.path} without git mv` });
              markSource(best.path, p);
            } else {
              excluded.push({ path: p, baselinePath: null, classification: "untracked", reason: "AMBIGUOUS_RENAME", detail: `candidate sources: ${describe}` });
            }
            continue;
          }
          const score = scores.get(best.path) ?? 0;
          if (!unique || score < RELIABLE_RENAME_SIMILARITY) {
            excluded.push({ path: p, baselinePath: null, classification: "untracked", reason: "AMBIGUOUS_RENAME", detail: `possible move without git mv; candidate sources: ${describe}` });
            continue;
          }
          const r = toRanges(decoded, best.lines, limits.maxEditDistance);
          if (r.precision === "coarse") {
            excluded.push({ path: p, baselinePath: best.path, classification: "renamed", reason: "RANGES_UNRESOLVED", detail: `edit distance exceeds scope.maxEditDistance (${limits.maxEditDistance} lines)` });
            continue;
          }
          files.push({
            path: p,
            baselinePath: best.path,
            classification: "renamed",
            renameScore: Math.round(score * 100),
            provenance: { staged: false, unstaged: false, untracked: true },
            baseline: { blobOid: best.oid, sha256: best.sha, mode: best.mode },
            current: { sha256: decoded.sha256, byteSize: decoded.byteSize, lineCount: decoded.lines.length, encoding: "utf-8", bom: decoded.bom, eol: decoded.eol, finalNewline: decoded.finalNewline },
            ranges: r.ranges,
            deletions: r.deletions,
            precision: "exact",
            wholeFile: false,
            renameDetection: "untracked-similarity",
            copySource: null,
          });
          markSource(best.path, p);
        }
      }
    }
  }

  files.sort((a, b) => (a.path < b.path ? -1 : 1));
  excluded.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : a.reason < b.reason ? -1 : 1));
  const inventory = [
    ...files.map((f) => ({ path: f.path, classification: f.classification })),
    ...excluded.map((e) => ({ path: e.path, classification: e.classification })),
  ].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  if (state.hiddenFlags.length > 0) warnings.push(`${state.hiddenFlags.length} index entr(y/ies) flagged assume-unchanged/skip-worktree on non-eligible paths were not inspected.`);
  if (state.filterDriverCount > 0) warnings.push(`${state.filterDriverCount} configured Git filter driver(s) were neutralized for this read-only scan.`);
  if (state.worktreeKind === "linked") warnings.push("Linked worktree: Git metadata lives in the shared repository directory; only this working tree is in scope.");

  const evidence: ScopeEvidence = {
    repository: { root, commonDir: state.commonDir, worktreeKind: state.worktreeKind, objectFormat: state.objectFormat },
    baseline: { mode: "WORKING_TREE_VS_HEAD", headOid: state.headOid, branch: state.branch, detached: state.branch === null },
    // Index identity also covers assume-unchanged/skip-worktree flags (on non-eligible paths).
    indexIdentity: sha256([status.indexIdentity, ...state.hiddenFlags.map((h) => `${h.path}\t${String(h.assumeUnchanged)}\t${String(h.skipWorktree)}`)].join("\n")),
    inventory,
    files,
    excluded,
    warnings,
  };
  return { evidence, state, status, contentHashes };
}

/**
 * Collects scope evidence and verifies consistency: HEAD, branch, raw status
 * and every eligible file's content hash must be identical after collection.
 * At most `attempts` collections are made (no continuous retry).
 */
export async function collectScope(git: GitRunner, root: string, policy: EligibilityPolicy, limits: ScanLimits, attempts = 2): Promise<ScanOutcome> {
  let lastInconsistency = "";
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const first = await collectOnce(git, root, policy, limits);
      const stateAfter = await readRepoState(git, root);
      const statusAfter = await readStatus(git, root, stateAfter.hardening, stateAfter.headOid ?? "");
      const problems: string[] = [];
      if (stateAfter.headOid !== first.state.headOid) problems.push("HEAD changed");
      if (stateAfter.branch !== first.state.branch) problems.push("branch changed");
      if (statusAfter.rawSha256 !== first.status.rawSha256) problems.push("Git status changed");
      if (JSON.stringify(stateAfter.hiddenFlags) !== JSON.stringify(first.state.hiddenFlags)) problems.push("index flags changed");
      for (const [path, hash] of first.contentHashes) {
        const again = await safeReadRepoFile(root, path, policy.maxFileBytes);
        if (!again.ok || sha256(again.bytes) !== hash) problems.push(`${path} changed`);
      }
      if (problems.length === 0) return { kind: "ok", evidence: first.evidence, status: first.status };
      lastInconsistency = problems.slice(0, 5).join("; ");
    } catch (error) {
      if (error instanceof Blocked) {
        if (error.condition.code === "INCONSISTENT_STATE" && attempt < attempts) {
          lastInconsistency = error.condition.message;
          continue;
        }
        return { kind: "blocked", blocking: [error.condition] };
      }
      if (error instanceof GitUnavailableError) return { kind: "blocked", blocking: [{ code: "GIT_UNAVAILABLE", message: error.message }] };
      if (error instanceof GitExecutionError || error instanceof GitStateError) {
        const kind = error instanceof GitExecutionError ? error.kind : null;
        const code = kind === "output-limit" ? "LIMIT_EXCEEDED" : kind === "unsupported" ? "GIT_UNSUPPORTED" : "GIT_FAILURE";
        return { kind: "blocked", blocking: [{ code, message: error.message }] };
      }
      throw error;
    }
  }
  return { kind: "blocked", blocking: [{ code: "INCONSISTENT_STATE", message: `Repository changed during the scan (${lastInconsistency}). Retry when it is stable.` }] };
}
