import { buildBulkUpsertPayload, type PayloadIssue } from "../payload/builder.js";
import { checkKey, type KeyCheckResult, type UnboundedDynamicKeyPolicy } from "../intel/key-check.js";
import { isUnboundedPattern, patternMatches, type KeyIndex } from "../intel/key-index.js";
import type { RuleRecord } from "../intel/rules.js";
import type { DraftCandidate, DraftEntry, DraftReason, DraftStatus, EntryStatus } from "./model.js";

/**
 * Deterministic validation of Agent proposals (PHASE 05, KEY_TRANSLATION_POLICY §4–§6).
 * Pure and synchronous: the caller holds fresh, fully validated evidence and applies the
 * resulting reservation changes atomically. Nothing is renamed, repaired or invented.
 */

export interface Proposal {
  candidateId: string;
  key: string;
  en: string;
}

/** Holder of an active same-session reservation for a key (identity: NFC + lower case, conservative). */
export type ReservationHolder = { draftId: string; candidateId: string } | null;

export interface ValidationInput {
  draftId: string;
  revision: number;
  candidates: readonly DraftCandidate[];
  previous: readonly DraftEntry[];
  proposals: readonly Proposal[];
  index: KeyIndex;
  rules: readonly RuleRecord[];
  /** Keys present at HEAD in changed files (removed or rewritten in the working tree), indexed like the repository. */
  baselineIndex: KeyIndex | null;
  baselineIncomplete: boolean;
  holderOf: (foldedKey: string) => ReservationHolder;
  reservationCapacity: number;
  /** Defaults to the compiled-in UNBOUNDED_DYNAMIC_KEY_POLICY (WARN_ONLY, OD-059). Production callers never pass another value. */
  unboundedDynamicPolicy?: UnboundedDynamicKeyPolicy;
}

export const foldKey = (key: string): string => key.normalize("NFC").toLowerCase();

const NON_SEMANTIC_SEGMENT = /^(?:key|text|string|label|str|txt|msg|message|localization|localisation|translation|generated\w*|item|value)[_-]?\d+$/i;
const HEX_OR_UUID = /[0-9a-f]{8}-[0-9a-f]{4}-|(?:^|[^0-9a-z])[0-9a-f]{12,}(?:$|[^0-9a-z])|\d{6,}/i;
const BIDI_OR_INVISIBLE = /[\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/;
const LINE_BREAK = /[\r\n\u2028\u2029]/;
const PROTECTED_TOKEN = /\{\{[^{}]{0,80}\}\}|\{[A-Za-z0-9_.]{1,40}\}|%(?:\d+\$)?[sdif]|\$\{[^}]{0,80}\}/g;
const TURKISH_LETTERS = /[çğıöşüÇĞİÖŞÜ]/;

function mapPayloadIssue(i: PayloadIssue): DraftReason {
  const keyCodes = new Set(["EMPTY_KEY", "KEY_SURROUNDING_WHITESPACE", "KEY_CONTROL_CHARACTER", "KEY_TOO_LONG"]);
  if (keyCodes.has(i.code)) return { code: i.code === "EMPTY_KEY" ? "KEY_EMPTY" : i.code, detail: i.detail.replace(/^entry 0: /, "") };
  if (i.code === "MISSING_EN") return { code: "TRANSLATION_EMPTY", detail: "English value is missing or blank" };
  if (i.code === "MISSING_TR") return { code: "TR_VALUE_NOT_PAYLOAD_COMPATIBLE", detail: "the server-owned Turkish value is blank" };
  if (i.code === "VALUE_TOO_LONG") return { code: "TRANSLATION_TOO_LONG", detail: i.detail.replace(/^entry 0: /, "") };
  if (i.code === "MALFORMED_UNICODE") return { code: "TRANSLATION_INVALID_UNICODE_OR_CONTROL", detail: i.detail.replace(/^entry 0: /, "") };
  return { code: `PAYLOAD_${i.code}`, detail: i.detail };
}

/** Structural key and translation checks, reusing the single payload builder for payload compatibility. */
export function structuralChecks(c: DraftCandidate, p: Proposal): { reject: DraftReason[]; review: string[] } {
  const reject: DraftReason[] = [];
  const review: string[] = [];
  // Payload compatibility through the ONLY payload generator (one entry, one brand, one tag; nothing is sent).
  const built = buildBulkUpsertPayload({ entries: [{ key: p.key, tr: c.tr, en: p.en }], brandIds: ["beymen"], tags: ["draft"] });
  if (!built.ok) for (const i of built.issues) reject.push(mapPayloadIssue(i));
  if (/\s/.test(p.key.trim())) reject.push({ code: "KEY_CONTAINS_WHITESPACE", detail: "keys never contain whitespace" });
  const segments = p.key.split(/[.:/]/);
  if (segments.some((s) => NON_SEMANTIC_SEGMENT.test(s)) || HEX_OR_UUID.test(p.key)) reject.push({ code: "KEY_NOT_HUMAN_READABLE", detail: "generic numbered names, long digit runs, hashes and UUIDs are not meaningful localization keys" });
  if (BIDI_OR_INVISIBLE.test(p.en)) reject.push({ code: "TRANSLATION_INVISIBLE_OR_BIDI_CHARACTER", detail: "English value contains invisible or bidirectional control characters" });
  if (p.en.trim().length > 0 && p.en !== p.en.trim()) reject.push({ code: "TRANSLATION_SURROUNDING_WHITESPACE", detail: "English value has leading/trailing whitespace (the Turkish value has none)" });
  if (LINE_BREAK.test(p.en) && !LINE_BREAK.test(c.tr)) reject.push({ code: "TRANSLATION_LINE_BREAK_NOT_IN_SOURCE", detail: "English value contains a line break the Turkish value does not have" });
  for (const token of new Set(c.tr.match(PROTECTED_TOKEN) ?? [])) {
    if (!p.en.includes(token)) reject.push({ code: "PROTECTED_TOKEN_MISSING", detail: `English value must keep ${JSON.stringify(token)}` });
  }
  for (const n of new Set(c.tr.match(/\d+/g) ?? [])) {
    if (!p.en.includes(n)) review.push(`NUMBER_NOT_PRESERVED:${n}`);
  }
  if (p.en === c.tr && TURKISH_LETTERS.test(c.tr)) review.push("TRANSLATION_IDENTICAL_TO_TURKISH");
  else if (TURKISH_LETTERS.test(p.en)) review.push("TRANSLATION_CONTAINS_TURKISH_LETTERS");
  if (c.language !== "LIKELY_TURKISH") review.push(`SOURCE_LANGUAGE_${c.language}`);
  review.push("TRANSLATION_SEMANTIC_REVIEW_REQUIRED");
  return { reject, review };
}

/** Maps a repository key check (PHASE 03 checker, unchanged) to draft reasons. */
export function keyCheckReasons(r: KeyCheckResult): { reject: DraftReason[]; unresolved: DraftReason[]; review: string[] } {
  const reject: DraftReason[] = [];
  const unresolved: DraftReason[] = [];
  const review: string[] = [];
  if (r.status === "INDEX_STALE" || r.status === "INDEX_UNAVAILABLE") unresolved.push({ code: r.status, detail: "repository key index not usable" });
  if (r.existingKey.status === "CONFLICT") {
    for (const x of r.existingKey.reasons.filter((y) => ["EXISTING_KEY_DEFINITION", "EXISTING_KEY_USAGE", "EXISTING_KEY_CONSTANT", "KEY_PATH_COLLISION"].includes(y.code))) {
      reject.push({ code: x.code === "KEY_PATH_COLLISION" ? "KEY_PATH_COLLISION" : "EXISTING_KEY_CONFLICT", detail: `${x.code}: ${x.detail}`, ...(x.matchedKeys ? { matchedKeys: x.matchedKeys.slice(0, 5) } : {}) });
    }
  }
  if (r.namespace.status === "CONFLICT") reject.push({ code: "NAMESPACE_QUALIFIED_CONFLICT", detail: "equals the namespace-qualified form of an existing key" });
  for (const v of r.ruleCompliance.violations) reject.push({ code: "NAMING_RULE_VIOLATION", detail: `${v.kind} ${v.value}: ${v.detail} (${v.constraintId})` });
  for (const x of r.existingKey.reasons.filter((y) => ["CASE_OR_NORMALIZATION_VARIANT", "KEY_PATH_PREFIX_LEAF", "POSSIBLE_KEY_USAGE_HEURISTIC"].includes(y.code))) {
    unresolved.push({ code: x.code, detail: x.detail, ...(x.matchedKeys ? { matchedKeys: x.matchedKeys.slice(0, 5) } : {}) });
  }
  if (r.namespace.status === "UNCERTAIN") unresolved.push({ code: "NAMESPACE_AMBIGUITY", detail: r.namespace.reasons[0]?.detail ?? "namespace-dependent collision cannot be excluded" });
  const dyn = r.dynamicUncertainty;
  if (dyn.status === "OVERLAP") {
    const ex = dyn.examples[0];
    unresolved.push({ code: "DYNAMIC_KEY_OVERLAP", detail: `${dyn.overlapping} dynamic key pattern(s) could produce this key at runtime (${dyn.boundedOverlapping} bounded, ${dyn.unboundedOverlapping} unbounded)${ex ? ` (e.g. ${ex.path}:${ex.line} prefix ${JSON.stringify(ex.prefix)} suffix ${JSON.stringify(ex.suffix)}${ex.infix ? ` middle ${JSON.stringify(ex.infix)}` : ""})` : ""}` });
  } else if (dyn.unboundedStatus === "WARNING") {
    // WARN_ONLY (owner-approved OD-059): visible, never silent; not a uniqueness claim; repeated in the review confirmation.
    review.push(`UNBOUNDED_DYNAMIC_KEY_USAGE (${dyn.unboundedOverlapping} expression(s) without static key text could produce any key at runtime; a collision with this key is not excluded)`);
  }
  for (const u of r.ruleCompliance.uncertain) unresolved.push({ code: "RULE_APPLICABILITY_UNRESOLVED", detail: `${u.kind} ${u.value}: ${u.detail}` });
  if (r.indexCoverage !== "COMPLETE_FOR_SUPPORTED_PATTERNS") unresolved.push({ code: "LOCAL_KEY_COVERAGE_INCOMPLETE", detail: `repository key index coverage is ${r.indexCoverage}; absence of a collision cannot be established locally` });
  if (r.ruleCompliance.status === "REQUIRES_REVIEW") review.push(`NAMING_SEMANTIC_REVIEW_REQUIRED (${r.ruleCompliance.semanticStatementsToReview} statement(s))`);
  if (r.ruleCompliance.status === "NO_ENFORCEABLE_RULES") review.push("NO_ENFORCEABLE_NAMING_RULES");
  return { reject, unresolved, review };
}

export interface ValidationOutput {
  entries: DraftEntry[];
  /** Reservations to hold (folded key → candidate) and to release, applied atomically by the store. */
  reserve: Array<{ folded: string; key: string; candidateId: string }>;
  release: string[];
  results: Array<{ candidateId: string; status: EntryStatus; key: string; reasons: DraftReason[]; review: string[] }>;
}

export function validateProposals(input: ValidationInput): ValidationOutput {
  const byId = new Map(input.candidates.map((c) => [c.candidateId, c]));
  const entries = new Map(input.previous.map((e) => [e.candidateId, { ...e }]));
  const proposedIds = new Set(input.proposals.map((p) => p.candidateId));
  // Keys claimed in this submission (folded) and by other entries of this draft that keep their key.
  const submitted = new Map<string, string[]>();
  for (const p of input.proposals) submitted.set(foldKey(p.key), [...(submitted.get(foldKey(p.key)) ?? []), p.candidateId]);
  const keptByOthers = new Map<string, string>();
  for (const e of input.previous) {
    if (proposedIds.has(e.candidateId) || e.key === null || (e.status !== "LOCALLY_VALIDATED" && e.status !== "UNRESOLVED")) continue;
    keptByOthers.set(foldKey(e.key), e.candidateId);
  }
  const reserve: ValidationOutput["reserve"] = [];
  const release: string[] = [];
  const results: ValidationOutput["results"] = [];
  let capacity = input.reservationCapacity;
  for (const p of input.proposals) {
    const c = byId.get(p.candidateId) as DraftCandidate;
    const prev = entries.get(p.candidateId) as DraftEntry;
    const folded = foldKey(p.key);
    const s = structuralChecks(c, p);
    const reject = [...s.reject];
    const unresolved: DraftReason[] = [];
    const review = [...s.review];
    if ((submitted.get(folded)?.length ?? 0) > 1) reject.push({ code: "DUPLICATE_NEW_KEY", detail: `the same key is proposed for ${submitted.get(folded)?.length ?? 0} candidates in this submission; every occurrence needs its own key` });
    const other = keptByOthers.get(folded);
    if (other !== undefined) reject.push({ code: "DUPLICATE_NEW_KEY", detail: `already proposed for candidate ${other} in this draft` });
    const holder = input.holderOf(folded);
    if (holder && !(holder.draftId === input.draftId && holder.candidateId === p.candidateId) && !(holder.draftId === input.draftId && other !== undefined)) {
      reject.push(holder.draftId === input.draftId ? { code: "DUPLICATE_NEW_KEY", detail: `reserved for candidate ${holder.candidateId} in this draft` } : { code: "KEY_RESERVED_BY_ACTIVE_DRAFT", detail: "another active draft of this repository in this MCP process holds this key (same-session reservation)" });
    }
    let keyCheck: DraftEntry["keyCheck"] = null;
    if (s.reject.every((r) => !r.code.startsWith("KEY_"))) {
      const r = checkKey({ index: input.index, rules: input.rules, stale: false, ...(input.unboundedDynamicPolicy ? { unboundedDynamicPolicy: input.unboundedDynamicPolicy } : {}) }, p.key, c.path);
      keyCheck = { status: r.status, ruleCompliance: r.ruleCompliance.status, dynamicOverlaps: r.dynamicUncertainty.overlapping };
      const k = keyCheckReasons(r);
      reject.push(...k.reject);
      unresolved.push(...k.unresolved);
      review.push(...k.review);
      // Keys present at HEAD in changed files: a key removed in the working tree is NOT available for reuse.
      if (input.baselineIndex) {
        const b = checkKey({ index: input.baselineIndex, rules: [], stale: false }, p.key, null);
        if (b.existingKey.status === "CONFLICT" && !k.reject.some((x) => x.code === "EXISTING_KEY_CONFLICT")) reject.push({ code: "BASELINE_KEY_EVIDENCE", detail: "the key exists at HEAD in a changed file (removed or rewritten in the working tree); it is not available for reuse" });
        else if (b.existingKey.reasons.some((x) => x.code === "CASE_OR_NORMALIZATION_VARIANT")) unresolved.push({ code: "BASELINE_CASE_OR_NORMALIZATION_VARIANT", detail: "a HEAD version of a changed file uses a key differing only by case/normalization" });
        // Only BOUNDED HEAD-version patterns are evidence: the HEAD-version index covers changed files only, so cross-file
        // constants are unresolved there and become unbounded artifacts. Unbounded patterns of the CURRENT index still apply.
        const bounded = input.baselineIndex.dynamic.find((d) => !isUnboundedPattern(d) && patternMatches(d, p.key));
        if (bounded && !k.unresolved.some((x) => x.code === "DYNAMIC_KEY_OVERLAP")) unresolved.push({ code: "BASELINE_DYNAMIC_KEY_OVERLAP", detail: `a dynamic key pattern at HEAD in a changed file (${bounded.path}:${bounded.line}, prefix ${JSON.stringify(bounded.prefix)}) could produce this key` });
      }
      if (input.baselineIncomplete) unresolved.push({ code: "BASELINE_KEY_EVIDENCE_INCOMPLETE", detail: "some HEAD versions of changed files could not be read; removed keys cannot be ruled out" });
    }
    let status: EntryStatus = reject.length > 0 ? "REJECTED" : unresolved.length > 0 ? "UNRESOLVED" : "LOCALLY_VALIDATED";
    let reservation: DraftEntry["reservation"] = "NONE";
    const ownsAlready = holder?.draftId === input.draftId && holder.candidateId === p.candidateId;
    if (status === "LOCALLY_VALIDATED") {
      if (!ownsAlready && capacity <= 0) {
        status = "UNRESOLVED";
        unresolved.push({ code: "RESERVATION_LIMIT_REACHED", detail: "translation.maxReservations reached; no reservation could be held" });
      } else {
        if (!ownsAlready) capacity -= 1;
        reserve.push({ folded, key: p.key, candidateId: p.candidateId });
        reservation = "HELD";
      }
    }
    // A replaced validated key releases its reservation (never another candidate's).
    if (prev.reservation === "HELD" && prev.key !== null && (foldKey(prev.key) !== folded || status !== "LOCALLY_VALIDATED")) release.push(foldKey(prev.key));
    const entry: DraftEntry = { candidateId: p.candidateId, status, key: p.key, en: p.en, reasons: [...reject, ...unresolved], review: [...new Set(review)], keyCheck, reservation, remoteVerification: "NOT_CHECKED", proposedInRevision: input.revision };
    entries.set(p.candidateId, entry);
    results.push({ candidateId: p.candidateId, status, key: p.key, reasons: entry.reasons, review: entry.review });
  }
  return { entries: input.candidates.map((c) => entries.get(c.candidateId) as DraftEntry), reserve, release, results };
}

export function draftStatusOf(entries: readonly DraftEntry[]): DraftStatus {
  if (entries.every((e) => e.status === "AWAITING_PROPOSAL")) return "AWAITING_PROPOSALS";
  if (entries.some((e) => e.status === "REJECTED" || e.status === "UNRESOLVED")) return "VALIDATION_FAILED";
  if (entries.some((e) => e.status === "AWAITING_PROPOSAL")) return "INCOMPLETE";
  return "LOCALLY_VALIDATED";
}

export function emptyEntry(candidateId: string): DraftEntry {
  return { candidateId, status: "AWAITING_PROPOSAL", key: null, en: null, reasons: [], review: [], keyCheck: null, reservation: "NONE", remoteVerification: "NOT_CHECKED", proposedInRevision: null };
}
