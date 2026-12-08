import { posix } from "node:path";
import type { GitRunner } from "../git/git-runner.js";
import type { RepositoryProfile } from "../intel/profile.js";
import { effectiveApplicability } from "../intel/rules.js";
import { readBlob, readBlobAtCommit } from "../scope/git-state.js";
import { relativePathProblem, safeReadRepoFile } from "../scope/path-policy.js";
import type { ScopeExclusion, ScopeFile } from "../scope/scope-engine.js";
import type { ScopeSnapshot } from "../scope/scope-store.js";
import { decodeSource, sha256, type DecodedSource } from "../scope/source-text.js";
import type * as TS from "typescript";
import { analyzeHtml, HTML_ADAPTER, type AdapterResult, type Occurrence, type VueFileReport } from "./html-adapter.js";
import { analyzeVueSfc, VUE_SFC_ADAPTER } from "./vue-adapter.js";
import type { LanguageClass } from "./language.js";
import { lineStarts, matchFile, resolveMoves, type Classification, type FileMatch } from "./matching.js";

/**
 * Static Text Extraction engine (PHASE 04, EXTRACTION_POLICY.md).
 *
 * Inputs are ONLY server-owned evidence: a VALID Git scope and a VALID
 * repository profile of the same repository (both fully revalidated by the
 * caller). Only eligible scope files can yield candidates; other files of the
 * ORIGINAL scope (deleted, narrowed-out, ambiguous renames) are read solely as
 * move/copy evidence. Read-only; nothing is generated, translated or replaced.
 */

export const EXTRACTION_SCHEMA_VERSION = 2;

export interface ExtractionLimits {
  maxFileBytes: number;
  maxTotalParsedBytes: number;
  maxNodesPerFile: number;
  maxCandidates: number;
  maxMatchingCells: number;
  maxEditDistance: number;
  maxListedExclusions: number;
  /** Source-like extensions (scope.sourceExtensions): files of these types without an adapter are still move evidence. */
  sourceExtensions: readonly string[];
}

export interface SourceRange {
  start: number;
  end: number;
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
  byteStart: number;
  byteEnd: number;
}

export interface Candidate {
  /** Server-generated (assigned by the store); identical in narrowed children. */
  candidateId: string;
  fingerprint: string;
  path: string;
  adapter: string;
  classification: "ADDED" | "MODIFIED";
  kind: "text" | "attribute";
  element: string;
  attribute: string | null;
  ancestry: string;
  raw: string;
  rawSha256: string;
  value: string;
  display: string;
  baselineValue: string | null;
  leadingWhitespace: string;
  trailingWhitespace: string;
  preformatted: boolean;
  hasEntities: boolean;
  range: SourceRange;
  readSpan: { start: number; end: number };
  sourceSha256: string;
  baseline: { path: string | null; blobOid: string | null; sha256: string | null };
  authorizingRange: { kind: "added" | "modified"; startLine: number; endLine: number };
  language: LanguageClass;
  languageReview: boolean;
  ruleRefs: Array<{ ruleId: string; status: string }>;
  localizationEvidence: { mechanisms: string[]; frameworks: string[] };
  replacementContext: {
    kind: "html-text" | "html-attribute-value" | "vue-text" | "vue-attribute-value" | "vue-bound-string-literal";
    element: string;
    attribute: string | null;
    /** Quote delimiting the editable span (attribute value quote, or the string-literal quote of a bound literal). */
    quote: '"' | "'" | "`" | null;
    /** Vue bound literal only: the attribute quote around the whole expression. */
    outerQuote: '"' | "'" | null;
  };
  warnings: string[];
}

export interface ExclusionRecord {
  path: string;
  classification: Exclude<Classification, "ADDED" | "MODIFIED" | "UNCHANGED">;
  reason: string | null;
  kind: "text" | "attribute";
  element: string;
  attribute: string | null;
  display: string;
  startLine: number;
  startColumn: number;
}

export type FileStatus = "PROCESSED" | "PROCESSED_PARTIAL" | "UNSUPPORTED_ADAPTER" | "LIMIT_EXCEEDED" | "RANGE_MISMATCH";

export interface FileSummary {
  path: string;
  role: "eligible" | "context";
  scopeClassification: string;
  adapter: string | null;
  status: FileStatus;
  currentSha256: string | null;
  baselineSha256: string | null;
  parseErrors: string[];
  frameworkSyntax: boolean;
  counts: Record<string, number>;
  notes: string[];
  /** vue-sfc@1 processing report of the current file (null for other adapters). */
  vue: VueFileReport | null;
}

export type CoverageReason =
  | "UNSUPPORTED_ADAPTER_FILES"
  | "FRAMEWORK_TEMPLATE_SYNTAX"
  | "PARSE_ERRORS"
  | "UNSUPPORTED_OCCURRENCES"
  | "AMBIGUOUS_OCCURRENCES"
  | "UNCERTAIN_LOCALIZATION_OR_COMPONENT"
  | "FILE_LIMIT_EXCEEDED"
  | "RANGE_MISMATCH"
  | "MOVE_EVIDENCE_INCOMPLETE"
  | "MATCHING_LIMIT_EXCEEDED"
  | "SCOPE_EXCLUDED_CHANGED_FILES"
  | "UNSUPPORTED_SFC_CONTENT";

export type ExtractionOutcome = "EMPTY_SCOPE" | "NO_SUPPORTED_FILES" | "PROCESSED_COMPLETE" | "PROCESSED_PARTIAL";

export interface VueSummary {
  files: number;
  templatesProcessed: number;
  templatesUnsupported: number;
  scriptBlocksProcessed: number;
  localizedExpressions: number;
  unverifiedTranslationCalls: number;
  dynamicExpressions: number;
  scriptLiteralsNotExtracted: number;
  unsupportedSyntax: Record<string, number>;
}

export interface ExtractionEvidence {
  repository: { root: string; commonDir: string };
  baseline: { headOid: string; branch: string | null };
  scope: { scopeId: string; rootScopeId: string; fingerprint: string };
  /** `inputsDigest` is ID-free (profile inputs: paths + content hashes); IDs and the ID-bearing profile fingerprint are excluded from the extraction fingerprint. */
  profile: { profileId: string; fingerprint: string; inputsDigest: string };
  adapters: Array<{ id: string; version: number }>;
  files: FileSummary[];
  candidates: Candidate[];
  exclusions: ExclusionRecord[];
  exclusionsTruncated: boolean;
  counts: Record<string, number>;
  coverage: { status: "COMPLETE" | "PARTIAL"; requiresReview: boolean; reasons: Array<{ code: CoverageReason; count: number; examples: string[] }> };
  /** Every file read (current and baseline identities) — re-hashed by full validation. */
  inputs: Array<{ path: string; role: "eligible" | "context"; currentSha256: string | null; baselineSha256: string | null }>;
  warnings: string[];
  /** Binding rules for later phases (EXTRACTION_POLICY §11). Inherited unchanged by narrowed extractions. */
  consumption: { mode: "COMPLETE_FOR_SUPPORTED_FILES" | "PARTIAL_REQUIRES_EXPLICIT_ACKNOWLEDGEMENT"; candidatesOnly: true; rules: string[] };
  /** What was actually exercised: an empty scope or a scope without supported files is never "complete processing". */
  outcome: { status: ExtractionOutcome; eligibleFiles: number; supportedFiles: number; processedFiles: number; detail: string };
  /** Aggregated vue-sfc@1 report over eligible files (null when no Vue file was eligible). */
  vue: VueSummary | null;
}

export const CONSUMPTION_RULES: readonly string[] = Object.freeze([
  "Only candidates of an extraction that is VALID at the consuming boundary may be used; validate first.",
  "Only listed ADDED/MODIFIED candidates may be processed automatically; excluded, ambiguous, uncertain and unsupported occurrences never are.",
  "Each candidate needs its own new key; identical values are never merged.",
  "PARTIAL coverage or requiresReview: the developer must explicitly acknowledge the listed limitations in the review; a PARTIAL extraction is never a complete localization of the change set.",
  "Narrowing only removes candidates and never turns PARTIAL or incomplete evidence into COMPLETE.",
  "Replacement must re-verify sourceSha256, the raw text at range and the authorizing range.",
]);

export class ExtractionBlocked extends Error {
  constructor(
    readonly code: "STALE_SOURCE" | "LIMIT_EXCEEDED" | "INCONSISTENT_STATE" | "GIT_FAILURE",
    message: string,
  ) {
    super(message);
  }
}

const CONTEXT_REASONS = new Set(["DELETED", "NARROWED_OUT", "AMBIGUOUS_RENAME", "RANGES_UNRESOLVED"]);
/** Changed source files whose content could not be analysed: possible move sources that cannot be ruled out. */
const UNAVAILABLE_REASONS = new Set(["FILE_TOO_LARGE", "BINARY", "UNSUPPORTED_ENCODING", "BASELINE_UNSUPPORTED_ENCODING", "SYMLINK", "NOT_REGULAR_FILE", "TYPE_CHANGE"]);
/** Scope exclusions of changed source/UI files that make extraction coverage incomplete (shown in diagnostics). */
const COVERAGE_EXCLUSION_REASONS = new Set([...UNAVAILABLE_REASONS, "AMBIGUOUS_RENAME", "RANGES_UNRESOLVED", "TRACKED_BUT_IGNORED", "UNSAFE_PATH", "UNSUPPORTED_PATH_ENCODING", "NESTED_REPOSITORY", "SUBMODULE"]);

function countOf(haystack: string, needle: string): number {
  let n = 0;
  for (let i = haystack.indexOf(needle); i !== -1; i = haystack.indexOf(needle, i + needle.length)) n += 1;
  return n;
}

type Adapter = typeof HTML_ADAPTER | typeof VUE_SFC_ADAPTER;
export const ADAPTERS: readonly Adapter[] = Object.freeze([HTML_ADAPTER, VUE_SFC_ADAPTER]);
const SUPPORTED_FORMATS = ADAPTERS.flatMap((a) => a.formats);

export function adapterFor(path: string): Adapter | null {
  const ext = posix.extname(path).toLowerCase();
  return ADAPTERS.find((a) => (a.formats as readonly string[]).includes(ext)) ?? null;
}

const adapterLabel = (a: Adapter): string => `${a.id}@${a.version}`;

function rangeOf(text: string, bom: boolean, starts: readonly number[], start: number, end: number): SourceRange {
  const line = (o: number): number => {
    let lo = 0;
    let hi = starts.length - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((starts[mid] as number) <= o) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  const sl = line(start);
  const el = line(Math.max(start, end));
  const prefix = bom ? 3 : 0;
  return {
    start,
    end,
    startLine: sl + 1,
    startColumn: start - (starts[sl] as number) + 1,
    endLine: el + 1,
    endColumn: end - (starts[el] as number) + 1,
    byteStart: prefix + Buffer.byteLength(text.slice(0, start), "utf8"),
    byteEnd: prefix + Buffer.byteLength(text.slice(0, end), "utf8"),
  };
}

interface Loaded {
  path: string;
  role: "eligible" | "context";
  scopeClassification: string;
  scopeFile: ScopeFile | null;
  current: DecodedSource | null;
  baseline: DecodedSource | null;
  baselinePath: string | null;
  analysis: AdapterResult | null;
  baselineAnalysis: AdapterResult | null;
  match: FileMatch | null;
  status: FileStatus;
  notes: string[];
}

function adapterContext(profile: RepositoryProfile, path: string, maxNodes: number) {
  const apps = profile.frameworks.applications.filter((a) => a.root === "" || a.root === "(no manifest)" || path.startsWith(`${a.root}/`)).sort((a, b) => b.root.length - a.root.length);
  const app = apps.find((a) => a.root !== "(no manifest)" && (a.root === "" || path.startsWith(`${a.root}/`))) ?? apps[0];
  const mechanisms = new Set<string>([...profile.localization.mechanismsUsed, ...(app?.localization.map((l) => l.id) ?? [])]);
  const frameworks = new Set<string>(app?.frameworks.map((f) => f.id) ?? []);
  return { mechanisms, frameworks, maxNodes };
}

export async function collectExtraction(git: GitRunner, scope: ScopeSnapshot, profile: RepositoryProfile, limits: ExtractionLimits, ts?: typeof TS): Promise<ExtractionEvidence> {
  const root = scope.repository.root;
  const headOid = scope.baseline.headOid;
  const loaded: Loaded[] = [];
  let parsedBytes = 0;
  const parse = (path: string, d: DecodedSource): AdapterResult => {
    parsedBytes += d.byteSize;
    if (parsedBytes > limits.maxTotalParsedBytes) throw new ExtractionBlocked("LIMIT_EXCEEDED", `Parsed sources exceed extraction.maxTotalParsedBytes (${limits.maxTotalParsedBytes}); no partial extraction is produced.`);
    const ctx = { ...adapterContext(profile, path, limits.maxNodesPerFile), ...(ts ? { ts } : {}) };
    return adapterFor(path) === VUE_SFC_ADAPTER ? analyzeVueSfc(d.text, ctx) : analyzeHtml(d.text, ctx);
  };
  const readCurrent = async (path: string): Promise<DecodedSource | null> => {
    const r = await safeReadRepoFile(root, path, limits.maxFileBytes);
    if (!r.ok) return null;
    const d = decodeSource(r.bytes);
    return d.ok ? d : null;
  };
  const decodeBlob = (b: Buffer | null | "MISSING"): DecodedSource | null => {
    if (b === null || b === "MISSING") return null;
    const d = decodeSource(b);
    return d.ok ? d : null;
  };

  // 1. Eligible scope files (the only possible candidate sources).
  for (const f of scope.files) {
    const adapter = adapterFor(f.path);
    const entry: Loaded = { path: f.path, role: "eligible", scopeClassification: f.classification, scopeFile: f, current: null, baseline: null, baselinePath: f.baselinePath, analysis: null, baselineAnalysis: null, match: null, status: "PROCESSED", notes: [] };
    loaded.push(entry);
    if (!adapter) {
      entry.status = "UNSUPPORTED_ADAPTER";
      entry.notes.push(`no extraction adapter for ${posix.extname(f.path) || "files without extension"} (supported: ${SUPPORTED_FORMATS.join(", ")}; BLK-008)`);
      continue;
    }
    entry.current = await readCurrent(f.path);
    if (!entry.current || entry.current.sha256 !== f.current.sha256) {
      throw new ExtractionBlocked("STALE_SOURCE", `${f.path} no longer matches the Git scope snapshot; revalidate and rescan.`);
    }
    // Copies, additions and untracked files have no baseline correspondence: a new path/UI context.
    if (f.baseline.blobOid && f.classification !== "copied") {
      entry.baseline = decodeBlob(await readBlob(git, root, f.baseline.blobOid, limits.maxFileBytes));
      if (!entry.baseline) {
        entry.status = "LIMIT_EXCEEDED";
        entry.notes.push("baseline blob unreadable or too large");
        continue;
      }
    }
  }

  // 2. Context files of the ORIGINAL scope (move/copy evidence only).
  const eligiblePaths = new Set(scope.files.map((f) => f.path));
  const contextEntries = scope.excluded.filter((e: ScopeExclusion) => CONTEXT_REASONS.has(e.reason) && !eligiblePaths.has(e.path) && adapterFor(e.path) !== null && !relativePathProblem(e.path));
  for (const e of contextEntries) {
    const entry: Loaded = { path: e.path, role: "context", scopeClassification: e.classification, scopeFile: null, current: null, baseline: null, baselinePath: e.baselinePath, analysis: null, baselineAnalysis: null, match: null, status: "PROCESSED", notes: [] };
    loaded.push(entry);
    if (e.reason !== "DELETED") entry.current = await readCurrent(e.path);
    const basePath = e.baselinePath ?? (["added", "untracked"].includes(e.classification) ? null : e.path);
    if (basePath && !relativePathProblem(basePath) && e.classification !== "copied") entry.baseline = decodeBlob(await readBlobAtCommit(git, root, headOid, basePath, limits.maxFileBytes));
    if (!entry.current && !entry.baseline) {
      entry.status = "LIMIT_EXCEEDED";
      entry.notes.push("context file unreadable");
    }
  }

  // 3. Parse and match.
  const matchLimits = { maxEditDistance: limits.maxEditDistance, maxCells: limits.maxMatchingCells };
  for (const l of loaded) {
    if (l.status !== "PROCESSED") continue;
    l.analysis = l.current ? parse(l.path, l.current) : null;
    l.baselineAnalysis = l.baseline ? parse(l.baselinePath ?? l.path, l.baseline) : null;
    if (l.analysis?.limitExceeded || l.baselineAnalysis?.limitExceeded) {
      l.status = "LIMIT_EXCEEDED";
      l.notes.push(`more than extraction.maxNodesPerFile (${limits.maxNodesPerFile}) syntax nodes`);
      continue;
    }
    if (l.current && l.analysis) {
      l.match = matchFile(
        { text: l.current.text, lines: l.current.lines, occurrences: l.analysis.occurrences },
        l.baseline && l.baselineAnalysis ? { text: l.baseline.text, lines: l.baseline.lines, occurrences: l.baselineAnalysis.occurrences } : null,
        matchLimits,
      );
    } else if (l.baseline && l.baselineAnalysis) {
      // Deleted file: every baseline user-facing occurrence is a deletion.
      l.match = { current: [], deleted: l.baselineAnalysis.occurrences.filter((o) => o.status === "CANDIDATE_CONTEXT"), replaced: [], hunks: [], precision: "exact", cellsExceeded: false };
    }
    // Integrity: the engine's exact line hunks must equal the scope's authorized ranges.
    if (l.role === "eligible" && l.match && l.scopeFile) {
      const mine = l.match.hunks.filter((h) => h.curEnd > h.curStart).map((h) => `${h.curStart}:${h.curEnd}`);
      const scopeRanges = l.scopeFile.ranges.map((r) => `${r.startLine}:${r.endLine}`);
      if (l.match.precision !== "exact" || mine.join(",") !== scopeRanges.join(",")) {
        l.status = "RANGE_MISMATCH";
        l.notes.push("recomputed changed ranges differ from the Git scope snapshot; no candidates from this file");
      }
    }
  }
  resolveMoves(loaded.filter((l) => l.match).map((l) => ({ path: l.path, match: l.match as FileMatch })));

  // 3b. Move evidence from changed source files WITHOUT an adapter (e.g. JSX/TS): text whose occurrence count dropped
  // there may have moved into HTML. Unsupported syntax is never assumed to rule out movement; unavailable content
  // makes movement unprovable (MOVE_EVIDENCE_INCOMPLETE). Policy-excluded files (secrets, ignored, generated) are never read.
  const isSourceLike = (path: string): boolean => limits.sourceExtensions.map((e) => e.toLowerCase()).includes(posix.extname(path).toLowerCase());
  const plainSources: Array<{ path: string; base: string | null; cur: string | null }> = [];
  const unavailableSources: string[] = [];
  for (const l of loaded) {
    if (l.role !== "eligible" || l.status !== "UNSUPPORTED_ADAPTER" || !l.scopeFile) continue;
    const cur = await readCurrent(l.path);
    const base = l.scopeFile.baseline.blobOid && l.scopeFile.classification !== "copied" ? decodeBlob(await readBlob(git, root, l.scopeFile.baseline.blobOid, limits.maxFileBytes)) : null;
    if (!cur || (l.scopeFile.baseline.blobOid && l.scopeFile.classification !== "copied" && !base)) unavailableSources.push(l.path);
    else plainSources.push({ path: l.path, base: base?.text ?? null, cur: cur.text });
  }
  for (const e of scope.excluded) {
    if (eligiblePaths.has(e.path) || adapterFor(e.path) !== null || !isSourceLike(e.path) || relativePathProblem(e.path)) continue;
    if (UNAVAILABLE_REASONS.has(e.reason)) {
      unavailableSources.push(e.path);
      continue;
    }
    if (!CONTEXT_REASONS.has(e.reason)) continue;
    const cur = e.reason === "DELETED" ? null : await readCurrent(e.path);
    const basePath = e.baselinePath ?? (["added", "untracked", "copied"].includes(e.classification) ? null : e.path);
    const base = basePath && !relativePathProblem(basePath) ? decodeBlob(await readBlobAtCommit(git, root, headOid, basePath, limits.maxFileBytes)) : null;
    if ((e.reason !== "DELETED" && !cur) || (basePath && !base)) unavailableSources.push(e.path);
    else plainSources.push({ path: e.path, base: base?.text ?? null, cur: cur?.text ?? null });
  }
  // Vue script/style/custom blocks (and unsupported template content) are never parsed into occurrences: plain-text evidence only.
  const opaqueSources: Array<{ path: string; base: string | null; cur: string | null }> = [];
  for (const l of loaded) {
    if (l.baselineAnalysis?.opaqueText) opaqueSources.push({ path: `${l.path} (non-template SFC content)`, base: l.baselineAnalysis.opaqueText, cur: l.analysis?.opaqueText ?? "" });
  }
  const removedFromPlainSource = (o: Occurrence): string | null => {
    for (const src of [...plainSources, ...opaqueSources]) {
      if (src.base === null) continue;
      for (const needle of new Set([o.display, o.value])) {
        if (needle.length >= 2 && /\p{L}/u.test(needle) && countOf(src.base, needle) > countOf(src.cur ?? "", needle)) return src.path;
      }
    }
    return null;
  };

  // 4. Candidates, exclusions, coverage.
  const reasons = new Map<CoverageReason, string[]>();
  const addReason = (code: CoverageReason, ex: string): void => void reasons.set(code, [...(reasons.get(code) ?? []), ex]);
  const candidates: Candidate[] = [];
  const exclusions: ExclusionRecord[] = [];
  const counts: Record<string, number> = { processedFiles: 0, unsupportedFiles: 0, contextFiles: 0, deletedOccurrences: 0 };
  const bump = (k: string): void => void (counts[k] = (counts[k] ?? 0) + 1);
  const files: FileSummary[] = [];
  const contextUnreadable = loaded.some((l) => l.role === "context" && l.status !== "PROCESSED") || unavailableSources.length > 0;
  if (contextUnreadable) addReason("MOVE_EVIDENCE_INCOMPLETE", [...loaded.filter((l) => l.role === "context" && l.status !== "PROCESSED").map((l) => l.path), ...unavailableSources].join(", "));
  for (const e of scope.excluded) {
    if (COVERAGE_EXCLUSION_REASONS.has(e.reason) && (adapterFor(e.path) !== null || isSourceLike(e.path))) addReason("SCOPE_EXCLUDED_CHANGED_FILES", `${e.path} (${e.reason})`);
  }
  const rulesById = new Map(profile.rules.map((r) => [r.ruleId, r]));

  for (const l of loaded) {
    const fileCounts: Record<string, number> = {};
    const summary: FileSummary = {
      path: l.path,
      role: l.role,
      scopeClassification: l.scopeClassification,
      adapter: adapterFor(l.path) ? adapterLabel(adapterFor(l.path) as Adapter) : null,
      status: l.status,
      currentSha256: l.current?.sha256 ?? null,
      baselineSha256: l.baseline?.sha256 ?? null,
      parseErrors: [...new Set([...(l.analysis?.parseErrors ?? []), ...(l.baselineAnalysis?.parseErrors ?? [])])],
      frameworkSyntax: l.analysis?.frameworkSyntax ?? false,
      counts: fileCounts,
      notes: [...l.notes],
      vue: l.role === "eligible" ? (l.analysis?.vue ?? null) : null,
    };
    files.push(summary);
    if (l.role === "context") {
      bump("contextFiles");
      counts.deletedOccurrences = (counts.deletedOccurrences ?? 0) + (l.match?.deleted.length ?? 0);
      continue;
    }
    if (l.status === "UNSUPPORTED_ADAPTER") {
      bump("unsupportedFiles");
      addReason("UNSUPPORTED_ADAPTER_FILES", l.path);
      continue;
    }
    if (l.status === "LIMIT_EXCEEDED") {
      addReason("FILE_LIMIT_EXCEEDED", l.path);
      continue;
    }
    if (l.status === "RANGE_MISMATCH") {
      addReason("RANGE_MISMATCH", l.path);
      continue;
    }
    bump("processedFiles");
    if (summary.parseErrors.length) addReason("PARSE_ERRORS", `${l.path} (${summary.parseErrors.slice(0, 3).join(", ")})`);
    if (summary.frameworkSyntax) addReason("FRAMEWORK_TEMPLATE_SYNTAX", l.path);
    // Changed lines inside content the adapter could not analyse (e.g. <template lang="pug">, script parse errors).
    let regionHit = false;
    for (const region of l.analysis?.unsupportedRegions ?? []) {
      const hit = (l.scopeFile as ScopeFile).ranges.some((r) => r.startOffset < Math.max(region.end, region.start + 1) && region.start < Math.max(r.endOffset, r.startOffset + 1));
      if (hit) {
        regionHit = true;
        addReason("UNSUPPORTED_SFC_CONTENT", `${l.path} (${region.reason})`);
      }
    }
    if (l.match?.cellsExceeded) addReason("MATCHING_LIMIT_EXCEEDED", l.path);
    counts.deletedOccurrences = (counts.deletedOccurrences ?? 0) + (l.match?.deleted.length ?? 0);
    const current = l.current as DecodedSource;
    const starts = lineStarts(current.text);
    const ctx = adapterContext(profile, l.path, limits.maxNodesPerFile);
    const ruleRefs = profile.rules
      .filter((r) => r.localizationRelevant)
      .map((r) => ({ ruleId: r.ruleId, status: effectiveApplicability(r, rulesById, l.path).status }))
      .filter((r) => r.status !== "NOT_APPLICABLE");
    for (const c of l.match?.current ?? []) {
      let cls = c.classification;
      let reason = c.reason;
      if ((cls === "ADDED" || cls === "MODIFIED") && summary.parseErrors.length) [cls, reason] = ["AMBIGUOUS", "SOURCE_HAS_PARSE_ERRORS"];
      if ((cls === "ADDED" || cls === "MODIFIED") && contextUnreadable) [cls, reason] = ["AMBIGUOUS", "MOVE_EVIDENCE_INCOMPLETE"];
      if ((cls === "ADDED" || cls === "MODIFIED") && removedFromPlainSource(c.occurrence)) [cls, reason] = ["AMBIGUOUS", `POSSIBLE_MOVE_FROM_UNSUPPORTED_SOURCE (${removedFromPlainSource(c.occurrence) ?? ""})`];
      const o: Occurrence = c.occurrence;
      // Git range eligibility: the editable span must lie inside ONE authorized exact range.
      const authorizing = (l.scopeFile as ScopeFile).ranges.find((r) => r.startOffset <= o.start && o.end <= r.endOffset);
      if ((cls === "ADDED" || cls === "MODIFIED") && !authorizing) [cls, reason] = ["UNSUPPORTED", "SPAN_OUTSIDE_AUTHORIZED_RANGES"];
      fileCounts[cls] = (fileCounts[cls] ?? 0) + 1;
      if (cls === "UNCHANGED") continue;
      if (cls !== "ADDED" && cls !== "MODIFIED") {
        // Only report what touches changed code (unchanged existing text is irrelevant to this scope).
        if (!c.report) continue;
        bump(`excluded.${cls}`);
        if (cls === "AMBIGUOUS") addReason(o.reason === "UNKNOWN_COMPONENT_PROPERTY" || o.status === "UNCERTAIN" ? "UNCERTAIN_LOCALIZATION_OR_COMPONENT" : "AMBIGUOUS_OCCURRENCES", `${l.path}:${rangeOf(current.text, current.bom, starts, o.start, o.end).startLine}`);
        if (cls === "UNSUPPORTED") addReason("UNSUPPORTED_OCCURRENCES", `${l.path}:${rangeOf(current.text, current.bom, starts, o.start, o.end).startLine} (${reason ?? ""})`);
        if (exclusions.length < limits.maxListedExclusions) {
          const r = rangeOf(current.text, current.bom, starts, o.start, o.end);
          exclusions.push({ path: l.path, classification: cls, reason, kind: o.kind, element: o.tag, attribute: o.attrName, display: o.display.slice(0, 200), startLine: r.startLine, startColumn: r.startColumn });
        } else counts.exclusionsNotListed = (counts.exclusionsNotListed ?? 0) + 1;
        continue;
      }
      const range = rangeOf(current.text, current.bom, starts, o.start, o.end);
      const auth = authorizing as ScopeFile["ranges"][number];
      const quote = o.replacement ? o.replacement.quote : o.kind === "attribute" ? ((current.text[o.start - 1] === '"' || current.text[o.start - 1] === "'" ? current.text[o.start - 1] : null) as '"' | "'" | null) : null;
      const sf = l.scopeFile as ScopeFile;
      const evidence = {
        path: l.path,
        adapter: adapterLabel(adapterFor(l.path) as Adapter),
        classification: cls,
        kind: o.kind,
        element: o.tag,
        attribute: o.attrName,
        start: o.start,
        end: o.end,
        rawSha256: sha256(Buffer.from(o.raw, "utf8")),
        sourceSha256: current.sha256,
        baselineValue: c.baseline?.value ?? null,
      };
      candidates.push({
        candidateId: "",
        fingerprint: sha256(JSON.stringify(evidence)),
        path: l.path,
        adapter: evidence.adapter,
        classification: cls,
        kind: o.kind,
        element: o.tag,
        attribute: o.attrName,
        ancestry: o.ancestry,
        raw: o.raw,
        rawSha256: evidence.rawSha256,
        value: o.value,
        display: o.display,
        baselineValue: c.baseline?.value ?? null,
        leadingWhitespace: o.leadingWhitespace,
        trailingWhitespace: o.trailingWhitespace,
        preformatted: o.preformatted,
        hasEntities: o.hasEntities,
        range,
        readSpan: { start: o.nodeStart, end: o.nodeEnd },
        sourceSha256: current.sha256,
        baseline: { path: sf.baselinePath, blobOid: sf.baseline.blobOid, sha256: sf.baseline.sha256 },
        authorizingRange: { kind: auth.kind, startLine: auth.startLine, endLine: auth.endLine },
        language: o.language as LanguageClass,
        languageReview: o.language !== "LIKELY_TURKISH" || o.hints.length > 0,
        ruleRefs,
        localizationEvidence: { mechanisms: [...ctx.mechanisms].sort(), frameworks: [...ctx.frameworks].sort() },
        replacementContext: { kind: o.replacement?.kind ?? (o.kind === "text" ? "html-text" : "html-attribute-value"), element: o.tag, attribute: o.attrName, quote, outerQuote: o.replacement?.outerQuote ?? null },
        warnings: [...(summary.frameworkSyntax ? ["FILE_CONTAINS_FRAMEWORK_TEMPLATE_SYNTAX (generic HTML adapter only)"] : []), ...(regionHit ? ["FILE_HAS_CHANGES_IN_UNANALYSED_SFC_CONTENT"] : []), ...(o.language !== "LIKELY_TURKISH" ? [`LANGUAGE_${o.language as string}`] : []), ...o.hints],
      });
      bump(cls === "ADDED" ? "added" : "modified");
      if (candidates.length > limits.maxCandidates) throw new ExtractionBlocked("LIMIT_EXCEEDED", `More than extraction.maxCandidates (${limits.maxCandidates}) candidates; no partial extraction is produced.`);
    }
    if (Object.keys(fileCounts).some((k) => k === "UNSUPPORTED" || k === "AMBIGUOUS") || summary.parseErrors.length || summary.frameworkSyntax || regionHit) summary.status = "PROCESSED_PARTIAL";
  }
  counts.candidates = candidates.length;
  const reasonList = [...reasons.entries()].map(([code, ex]) => ({ code, count: ex.length, examples: [...new Set(ex)].slice(0, 5) })).sort((a, b) => (a.code < b.code ? -1 : 1));
  const processingIncomplete = reasonList.some((r) =>
    ["UNSUPPORTED_ADAPTER_FILES", "FRAMEWORK_TEMPLATE_SYNTAX", "PARSE_ERRORS", "FILE_LIMIT_EXCEEDED", "RANGE_MISMATCH", "MOVE_EVIDENCE_INCOMPLETE", "MATCHING_LIMIT_EXCEEDED", "UNSUPPORTED_OCCURRENCES", "SCOPE_EXCLUDED_CHANGED_FILES", "UNSUPPORTED_SFC_CONTENT"].includes(r.code),
  );
  const requiresReview = reasonList.length > 0 || candidates.some((c) => c.languageReview);
  const eligible = files.filter((f) => f.role === "eligible");
  const supported = eligible.filter((f) => f.adapter !== null);
  const outcomeStatus: ExtractionOutcome =
    eligible.length === 0 ? "EMPTY_SCOPE" : supported.length === 0 ? "NO_SUPPORTED_FILES" : processingIncomplete ? "PROCESSED_PARTIAL" : "PROCESSED_COMPLETE";
  const outcomeDetail = {
    EMPTY_SCOPE: "The Git scope has no eligible files: nothing was extracted or exercised (a clean working tree is not evidence that extraction works).",
    NO_SUPPORTED_FILES: `No eligible file has an extraction adapter (supported: ${SUPPORTED_FORMATS.join(", ")}); nothing was extracted.`,
    PROCESSED_PARTIAL: "Supported files were processed with limitations (see coverage.reasons).",
    PROCESSED_COMPLETE: "Every eligible file was processed by a supported adapter without recorded limitations.",
  }[outcomeStatus];
  const vueFiles = eligible.filter((f) => f.vue !== null);
  const vue: VueSummary | null =
    vueFiles.length === 0
      ? null
      : vueFiles.reduce<VueSummary>(
          (acc, f) => {
            const r = f.vue as VueFileReport;
            acc.files += 1;
            if (r.templateProcessed) acc.templatesProcessed += 1;
            if (r.templateProblem) acc.templatesUnsupported += 1;
            acc.scriptBlocksProcessed += r.scriptBlocksProcessed;
            acc.localizedExpressions += r.localizedExpressions;
            acc.unverifiedTranslationCalls += r.unverifiedTranslationCalls;
            acc.dynamicExpressions += r.dynamicExpressions;
            acc.scriptLiteralsNotExtracted += r.scriptLiteralsNotExtracted;
            for (const [k, v] of Object.entries(r.unsupportedSyntax)) acc.unsupportedSyntax[k] = (acc.unsupportedSyntax[k] ?? 0) + v;
            return acc;
          },
          { files: 0, templatesProcessed: 0, templatesUnsupported: 0, scriptBlocksProcessed: 0, localizedExpressions: 0, unverifiedTranslationCalls: 0, dynamicExpressions: 0, scriptLiteralsNotExtracted: 0, unsupportedSyntax: {} },
        );
  return {
    repository: { root, commonDir: scope.repository.commonDir },
    baseline: { headOid, branch: scope.baseline.branch },
    scope: { scopeId: scope.scopeId, rootScopeId: scope.rootScopeId, fingerprint: scope.fingerprint },
    profile: { profileId: profile.profileId, fingerprint: profile.fingerprint, inputsDigest: sha256(JSON.stringify(profile.inputs.map((i) => [i.path, i.sha256]))) },
    adapters: ADAPTERS.map((a) => ({ id: a.id, version: a.version })),
    files,
    candidates,
    exclusions,
    exclusionsTruncated: (counts.exclusionsNotListed ?? 0) > 0,
    counts,
    coverage: { status: processingIncomplete ? "PARTIAL" : "COMPLETE", requiresReview, reasons: reasonList },
    // Files without an adapter are not read here: their identity is the scope's recorded hash (re-checked by freshness).
    inputs: loaded
      .map((l) => ({ path: l.path, role: l.role, currentSha256: l.current?.sha256 ?? l.scopeFile?.current.sha256 ?? null, baselineSha256: l.baseline?.sha256 ?? l.scopeFile?.baseline.sha256 ?? null }))
      .concat(
        plainSources
          .filter((p) => !loaded.some((l) => l.path === p.path))
          .map((p) => ({ path: p.path, role: "context" as const, currentSha256: p.cur === null ? null : sha256(Buffer.from(p.cur, "utf8")), baselineSha256: p.base === null ? null : sha256(Buffer.from(p.base, "utf8")) })),
      )
      .sort((a, b) => (a.path < b.path ? -1 : 1)),
    warnings: scope.narrowing ? ["Narrowed Git scope: other files of the original scope were read as move/copy evidence only."] : [],
    consumption: { mode: !processingIncomplete && !requiresReview ? "COMPLETE_FOR_SUPPORTED_FILES" : "PARTIAL_REQUIRES_EXPLICIT_ACKNOWLEDGEMENT", candidatesOnly: true, rules: [...CONSUMPTION_RULES] },
    outcome: { status: outcomeStatus, eligibleFiles: eligible.length, supportedFiles: supported.length, processedFiles: counts.processedFiles ?? 0, detail: outcomeDetail },
    vue,
  };
}

/** Re-reads every input; returns paths whose current content no longer matches (consistency and freshness). */
export async function changedInputs(root: string, inputs: ExtractionEvidence["inputs"], maxFileBytes: number): Promise<string[]> {
  const changed: string[] = [];
  for (const i of inputs) {
    if (i.currentSha256 === null) {
      const r = await safeReadRepoFile(root, i.path, maxFileBytes);
      if (r.ok || r.reason !== "MISSING") changed.push(i.path);
      continue;
    }
    const r = await safeReadRepoFile(root, i.path, maxFileBytes);
    if (!r.ok || sha256(r.bytes) !== i.currentSha256) changed.push(i.path);
  }
  return changed;
}
