import { posix } from "node:path";
import type * as TS from "typescript";
import type { GitRunner } from "../git/git-runner.js";
import type { Candidate } from "../extract/engine.js";
import type { ExtractionSnapshot } from "../extract/store.js";
import { classifyPath, KEY_RELEVANT_CATEGORIES, type DiscoveredFile } from "../intel/inventory.js";
import { buildKeyIndex, type KeyIndex } from "../intel/key-index.js";
import { nuxtContextFor, resolveAlias } from "../intel/nuxt.js";
import type { ProfileInternals, RepositoryProfile } from "../intel/profile.js";
import { effectiveApplicability, sanitizeExcerpt } from "../intel/rules.js";
import { readBlobAtCommit } from "../scope/git-state.js";
import { safeReadRepoFile } from "../scope/path-policy.js";
import type { ScopeSnapshot } from "../scope/scope-store.js";
import { decodeSource, sha256 } from "../scope/source-text.js";
import { DRAFT_RULES, type CandidateContext, type DraftCandidate, type DraftEvidence, type DraftRule } from "./model.js";

/**
 * Draft evidence (PHASE 05): bounded candidate context for the Cursor Agent, applicable rules, and key evidence
 * from the HEAD versions of changed files. Everything comes from server-owned snapshots and hardened reads;
 * nothing is executed; no caller-supplied path, value or range is used.
 */

export class DraftBlocked extends Error {
  constructor(
    readonly code: "STALE_SOURCE" | "LIMIT_EXCEEDED",
    message: string,
  ) {
    super(message);
  }
}

const GENERIC_DIRS = new Set(["app", "src", "components", "component", "pages", "page", "views", "view", "layouts", "layout", "features", "feature", "modules", "module", "shared", "common", "ui", "lib", "public", "static", "templates", "partials", "client", "web"]);
const HEADINGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);
const EXCERPT_CHARS = 240;
const MAX_NEARBY_KEYS = 20;
const MAX_STATEMENTS = 10;
// Baseline evidence is read only for these exclusion reasons (policy exclusions such as secrets, ignored, symlinks are never read).
const BASELINE_READABLE_EXCLUSIONS = new Set(["DELETED", "UNSUPPORTED_FILE_TYPE", "AMBIGUOUS_RENAME", "RANGES_UNRESOLVED", "NARROWED_OUT", "PURE_RENAME"]);

export function purposeOf(c: Pick<Candidate, "kind" | "element" | "attribute">): string {
  const el = c.element;
  if (c.kind === "attribute") {
    switch (c.attribute) {
      case "placeholder":
        return "input placeholder";
      case "title":
        return "tooltip / title attribute";
      case "alt":
        return "image alternative text";
      case "aria-label":
      case "aria-description":
      case "aria-roledescription":
      case "aria-valuetext":
      case "aria-placeholder":
        return `accessible label (${c.attribute}, read by screen readers)`;
      case "value":
        return "button label (input value)";
      case "label":
        return `${el} label`;
      case "content":
        return "page metadata (meta content)";
      default:
        return `${c.attribute ?? "attribute"} attribute`;
    }
  }
  if (el === "button") return "button label";
  if (el === "a" || el === "NuxtLink" || el === "RouterLink" || el === "router-link" || el === "nuxt-link") return "link text";
  if (HEADINGS.has(el)) return `heading (${el})`;
  if (el === "label") return "form label";
  if (el === "option") return "select option";
  if (el === "th" || el === "td") return "table cell text";
  if (el === "li") return "list item text";
  if (el === "title") return "document title";
  if (/^[A-Z]|-/.test(el)) return `content passed to component <${el}>`;
  return `text (${el})`;
}

export function trReviewOf(c: Candidate): string[] {
  const r: string[] = [];
  if (c.hasEntities) r.push("TR_DECODED_FROM_HTML_ENTITIES (value is the displayed text, not the entity syntax)");
  if (!c.preformatted && c.value !== c.display) r.push("TR_INTERNAL_WHITESPACE_COLLAPSED_FOR_DISPLAY");
  if (c.preformatted && /\s{2,}|\n/.test(c.display)) r.push("TR_PREFORMATTED_WHITESPACE_SIGNIFICANT");
  if (c.language !== "LIKELY_TURKISH") r.push(`SOURCE_LANGUAGE_${c.language}`);
  for (const w of c.warnings) if (!w.startsWith("LANGUAGE_")) r.push(w);
  return [...new Set(r)];
}

function excerptAround(text: string, start: number): string {
  const ls = text.lastIndexOf("\n", start - 1) + 1;
  const le0 = text.indexOf("\n", start);
  const le = le0 === -1 ? text.length : le0;
  const from = Math.max(ls, start - EXCERPT_CHARS / 2);
  const to = Math.min(le, from + EXCERPT_CHARS);
  return sanitizeExcerpt(text.slice(from, to));
}

export async function buildDraftEvidence(e: ExtractionSnapshot, profile: RepositoryProfile, internals: ProfileInternals, maxFileBytes: number): Promise<Omit<DraftEvidence, "baselineKeyEvidence">> {
  const root = e.repository.root;
  const texts = new Map<string, string>();
  for (const c of e.candidates) {
    if (texts.has(c.path)) continue;
    const r = await safeReadRepoFile(root, c.path, maxFileBytes);
    const d = r.ok ? decodeSource(r.bytes) : null;
    if (!r.ok || !d?.ok || sha256(r.bytes) !== c.sourceSha256) throw new DraftBlocked("STALE_SOURCE", `${c.path} no longer matches the extraction snapshot; validate the extraction and run a new one.`);
    texts.set(c.path, d.text);
  }
  // Nearby existing keys (hints only): keys whose recorded locations are in the candidate's file or directory.
  const dirs = new Set(e.candidates.map((c) => posix.dirname(c.path)));
  const nearby = new Map<string, Set<string>>();
  for (const entry of internals.index.entries.values()) {
    for (const l of entry.locations) {
      const dir = posix.dirname(l.path);
      if (!dirs.has(dir)) continue;
      const set = nearby.get(dir) ?? new Set<string>();
      if (set.size < MAX_NEARBY_KEYS * 3) set.add(entry.key);
      nearby.set(dir, set);
    }
  }
  const rulesById = new Map(profile.rules.map((r) => [r.ruleId, r]));
  const relevant = profile.rules.filter((r) => r.localizationRelevant);
  const rules: DraftRule[] = [];
  for (const r of relevant) {
    const applicability = [...new Set(e.candidates.map((c) => c.path))].map((p) => ({ path: p, status: effectiveApplicability(r, rulesById, p).status }));
    if (applicability.every((a) => a.status === "NOT_APPLICABLE")) continue;
    rules.push({
      ruleId: r.ruleId,
      path: r.path,
      kind: r.kind,
      mode: r.mode,
      applicability,
      constraints: r.constraints.map((c) => ({ constraintId: c.constraintId, kind: c.kind, value: c.value, status: c.status })),
      statements: r.statements.slice(0, MAX_STATEMENTS).map((s) => `L${s.line}: ${s.excerpt}`),
    });
  }
  const candidates: DraftCandidate[] = e.candidates.map((c) => {
    const app = profile.frameworks.applications.filter((a) => a.root === "" || c.path.startsWith(`${a.root}/`)).sort((a, b) => b.root.length - a.root.length)[0];
    const segs = c.path.split("/");
    const file = segs[segs.length - 1] ?? c.path;
    const near = [...(nearby.get(posix.dirname(c.path)) ?? [])];
    const ctx: CandidateContext = {
      component: file.replace(/\.[^.]+$/, ""),
      featureHints: segs.slice(0, -1).filter((s) => !GENERIC_DIRS.has(s.toLowerCase()) && !s.startsWith(".")),
      application: app ? app.root || "(root)" : null,
      frameworks: app ? app.frameworks.map((f) => f.id) : [],
      purpose: purposeOf(c),
      element: c.element,
      attribute: c.attribute,
      ancestry: c.ancestry,
      sourceExcerpt: excerptAround(texts.get(c.path) ?? "", c.range.start),
      existingKeysNearby: near.sort().slice(0, MAX_NEARBY_KEYS),
      applicableRules: rules.map((r) => ({ ruleId: r.ruleId, status: r.applicability.find((a) => a.path === c.path)?.status ?? "NOT_APPLICABLE" })).filter((r) => r.status !== "NOT_APPLICABLE"),
    };
    return {
      candidateId: c.candidateId,
      candidateFingerprint: c.fingerprint,
      path: c.path,
      adapter: c.adapter,
      classification: c.classification,
      kind: c.kind,
      element: c.element,
      attribute: c.attribute,
      tr: c.display,
      source: { raw: c.raw, decoded: c.value, display: c.display, hasEntities: c.hasEntities, preformatted: c.preformatted, baselineValue: c.baselineValue, range: { ...c.range }, sourceSha256: c.sourceSha256 },
      language: c.language,
      trReview: trReviewOf(c),
      context: ctx,
    };
  });
  const partial = e.consumption.mode !== "COMPLETE_FOR_SUPPORTED_FILES";
  return {
    repository: { root, commonDir: e.repository.commonDir },
    baseline: { headOid: e.baseline.headOid },
    extraction: { extractionId: e.extractionId, rootExtractionId: e.rootExtractionId, fingerprint: e.fingerprint, coverage: e.coverage.status, consumptionMode: e.consumption.mode, outcome: e.outcome.status },
    scope: { scopeId: e.scope.scopeId, fingerprint: e.scope.fingerprint },
    profile: { profileId: e.profile.profileId, fingerprint: e.profile.fingerprint, inputsDigest: e.profile.inputsDigest },
    candidates,
    rules,
    conventions: { provenance: profile.inferred.provenance, segmentCaseStyles: { ...profile.inferred.segmentCaseStyles }, separators: { ...profile.inferred.separators }, topLevelSegments: profile.inferred.topLevelSegments.slice(0, 10).map((t) => ({ ...t })) },
    keyIndex: { coverage: internals.index.coverage.status, reasons: internals.index.coverage.reasons.map((r) => r.code), messageSources: { ...internals.index.coverage.messageSources } },
    restrictions: {
      partialExtraction: partial,
      acknowledgementRequired: partial,
      rules: [...DRAFT_RULES, ...(partial ? ["The extraction is PARTIAL: the draft stays PARTIAL; listed limitations need explicit acknowledgement in the future trusted review (PHASE 07); no tool argument or Agent statement counts as that acknowledgement."] : [])],
    },
  };
}

/**
 * Keys present at HEAD in changed files of the ORIGINAL scope (incl. deleted, narrowed-out and non-source changed
 * files such as locale JSON). A key removed in the working tree is never available for reuse. Only Git-recorded,
 * policy-readable paths are read through hardened `cat-file`; unreadable ones make the evidence INCOMPLETE.
 */
export async function collectBaselineKeys(
  git: GitRunner,
  ts: typeof TS,
  scope: ScopeSnapshot,
  profile: RepositoryProfile,
  excludedDirectories: readonly string[],
  limits: { maxFileBytes: number; maxIndexedKeys: number; maxLocationsPerKey: number; maxDynamicPatterns: number },
): Promise<{ index: KeyIndex | null; evidence: DraftEvidence["baselineKeyEvidence"] }> {
  const root = scope.repository.root;
  const targets = new Map<string, string>(); // baseline path → reason
  for (const f of scope.files) if (f.baseline.blobOid && f.classification !== "copied") targets.set(f.baselinePath ?? f.path, "eligible");
  for (const x of scope.excluded) {
    if (!BASELINE_READABLE_EXCLUSIONS.has(x.reason) || ["added", "untracked", "copied"].includes(x.classification)) continue;
    targets.set(x.baselinePath ?? x.path, x.reason);
  }
  const files: DiscoveredFile[] = [];
  const unreadable: string[] = [];
  for (const path of [...targets.keys()].sort()) {
    const cls = classifyPath(path, excludedDirectories);
    if (cls.kind !== "category" || !KEY_RELEVANT_CATEGORIES.has(cls.category)) continue;
    const blob = await readBlobAtCommit(git, root, scope.baseline.headOid, path, limits.maxFileBytes);
    if (blob === "MISSING") continue;
    const d = blob ? decodeSource(blob) : null;
    if (!blob || !d?.ok) {
      unreadable.push(path);
      continue;
    }
    files.push({ path, category: cls.category, gitState: "committed", sha256: d.sha256, byteSize: blob.length, text: d.text, stat: { size: blob.length, mtimeMs: 0, ino: 0 } });
  }
  if (files.length === 0) return { index: null, evidence: { status: unreadable.length ? "INCOMPLETE" : "NOT_APPLICABLE", filesRead: 0, keys: 0, unreadable } };
  const vueDeclared = (path: string): boolean => profile.frameworks.applications.some((a) => (a.root === "" || path.startsWith(`${a.root}/`)) && a.localization.some((l) => l.id === "vue-i18n" || l.id === "nuxt-i18n"));
  const index = buildKeyIndex(ts, {
    files,
    excludedRelevant: [],
    unsupportedMechanisms: () => [],
    limits,
    vueOptions: (path) => ({ nuxtAutoImports: nuxtContextFor(profile.frameworks.nuxt, path)?.autoImports.useI18n ?? false, vueI18n: vueDeclared(path) }),
    resolveAlias: (fromPath, spec) => resolveAlias(profile.frameworks.nuxt, fromPath, spec),
  });
  return { index, evidence: { status: unreadable.length ? "INCOMPLETE" : "COMPLETE", filesRead: files.length, keys: index.entries.size, unreadable: unreadable.slice(0, 20) } };
}
