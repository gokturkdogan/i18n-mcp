import { isUnboundedPattern, patternMatches, type CoverageStatus, type DynamicPattern, type KeyEntry, type KeyIndex } from "./key-index.js";
import { BINDING_CONSTRAINT_KINDS, effectiveApplicability, type CaseStyle, type RuleConstraint, type RuleRecord } from "./rules.js";

/**
 * Deterministic, read-only key conflict checker (REPOSITORY_INTELLIGENCE §9).
 *
 * Evidence is repository-level only. NOT_FOUND_IN_REPOSITORY_INDEX means "no
 * evidence of this key in the supported, fully processed repository index" —
 * never "globally unique", never "available in the localization API" (remote
 * state is NOT_CHECKED; same-session reservations are PHASE 05).
 */

export type KeyCheckStatus = "CONFLICT" | "INVALID_RULE" | "UNCERTAIN" | "NOT_FOUND_IN_REPOSITORY_INDEX" | "INDEX_STALE" | "INDEX_UNAVAILABLE";

export interface Reason {
  code: string;
  detail: string;
  matchedKeys?: string[];
  locations?: Array<{ path: string; line: number; kind: string }>;
}

export interface KeyCheckResult {
  key: string;
  sourcePath: string | null;
  status: KeyCheckStatus;
  existingKey: { status: "CONFLICT" | "UNCERTAIN" | "NOT_FOUND"; reasons: Reason[] };
  namespace: { status: "CONFLICT" | "UNCERTAIN" | "NONE"; reasons: Reason[] };
  ruleCompliance: {
    status: "PASS" | "FAIL" | "UNCERTAIN" | "REQUIRES_REVIEW" | "NO_ENFORCEABLE_RULES";
    violations: Array<{ constraintId: string; kind: string; value: string; detail: string }>;
    uncertain: Array<{ constraintId: string; kind: string; value: string; detail: string }>;
    semanticStatementsToReview: number;
  };
  dynamicUncertainty: {
    status: "OVERLAP" | "NONE";
    /** All patterns that could produce this key (bounded + unbounded). */
    overlapping: number;
    /** Patterns with static prefix / suffix / middle text that matches this key — always blocking. */
    boundedOverlapping: number;
    /** Patterns with no static text at all (they match every key). */
    unboundedOverlapping: number;
    /** How unbounded patterns were treated (UNBOUNDED_DYNAMIC_KEY_POLICY; OD-059). */
    unboundedPolicy: UnboundedDynamicKeyPolicy;
    unboundedStatus: "BLOCKING" | "WARNING" | "NONE";
    examples: Array<Pick<DynamicPattern, "path" | "line" | "prefix" | "suffix" | "infix" | "namespace" | "reason">>;
  };
  indexCoverage: CoverageStatus;
  /** Repository-local vs runtime/remote message sources (remote is never contacted). */
  messageSources: { repositoryLocal: "INDEXED" | "NONE_FOUND" | "UNKNOWN"; runtimeLoading: "NOT_DETECTED" | "DETECTED_NOT_INDEXED" | "UNKNOWN"; remoteApiChecked: false; remote: "NOT_CHECKED" };
  /** Availability for a new record is never established by this check (local NOT_FOUND ≠ available remotely). */
  availability: "NOT_ESTABLISHED";
  /** Remote verification dimension (ADR-061): never performed; does NOT by itself make the local result uncertain. */
  remoteVerification: { status: "NOT_CHECKED"; reasons: Reason[] };
  remoteApi: "NOT_CHECKED";
  sessionReservations: "NOT_CHECKED (PHASE 05)";
}

const CASE_RE: Record<CaseStyle, RegExp> = {
  camelCase: /^\p{Ll}[\p{L}\p{N}]*$/u,
  PascalCase: /^\p{Lu}[\p{L}\p{N}]*$/u,
  snake_case: /^\p{Ll}[\p{Ll}\p{N}]*(_[\p{Ll}\p{N}]+)*$/u,
  SCREAMING_SNAKE_CASE: /^\p{Lu}[\p{Lu}\p{N}]*(_[\p{Lu}\p{N}]+)*$/u,
  "kebab-case": /^\p{Ll}[\p{Ll}\p{N}]*(-[\p{Ll}\p{N}]+)*$/u,
};

function locationsOf(e: KeyEntry, max = 10): Reason["locations"] {
  return e.locations.slice(0, max).map((l) => ({ path: l.path, line: l.line, kind: l.kind }));
}

function allowedSet(body: string): (c: string) => boolean {
  const ranges: Array<[string, string]> = [];
  for (let i = 0; i < body.length; i += 1) {
    if (body[i + 1] === "-" && i + 2 < body.length) {
      ranges.push([body[i] as string, body[i + 2] as string]);
      i += 2;
    } else ranges.push([body[i] as string, body[i] as string]);
  }
  return (c) => ranges.some(([a, b]) => c >= a && c <= b);
}

/** Mechanical evaluation of one explicit constraint. Returns null when satisfied, otherwise the violation detail. */
export function violates(c: Pick<RuleConstraint, "kind" | "value">, key: string, dotSeparated: boolean): string | null {
  switch (c.kind) {
    case "CASE_STYLE": {
      const re = CASE_RE[c.value as CaseStyle];
      if (!re) return null;
      const segments = dotSeparated ? key.split(".") : key.split(/[.:/]/);
      const bad = segments.find((s) => !re.test(s));
      return bad === undefined ? null : `segment ${JSON.stringify(bad)} is not ${c.value}`;
    }
    case "SEGMENT_SEPARATOR":
      return key.split(".").some((s) => s.length === 0) ? "empty segment between dots" : /\s/.test(key) ? "contains whitespace" : null;
    case "SEGMENT_COUNT": {
      const m = /^(=|>=|<=)(\d+)$/.exec(c.value);
      if (!m) return null;
      const n = key.split(".").length;
      const want = Number(m[2]);
      const ok = m[1] === "=" ? n === want : m[1] === ">=" ? n >= want : n <= want;
      return ok ? null : `${n} dot-separated segment(s); rule requires ${m[1] === "=" ? "exactly" : m[1] === ">=" ? "at least" : "at most"} ${want}`;
    }
    case "REQUIRED_PREFIX":
      return key.startsWith(c.value) ? null : `does not start with ${JSON.stringify(c.value)}`;
    case "MAX_LENGTH":
      return [...key].length <= Number(c.value) ? null : `${[...key].length} characters > ${c.value}`;
    case "ALLOWED_CHARACTERS": {
      const ok = allowedSet(c.value);
      const bad = [...key].find((ch) => !ok(ch));
      return bad === undefined ? null : `character ${JSON.stringify(bad)} not in [${c.value}]`;
    }
    case "BINDING_STYLE":
    case "I18N_IMPORT_STYLE":
      return null; // binding preferences (OD-053) are not key constraints
  }
}

/**
 * Treatment of UNBOUNDED dynamic key expressions — no static prefix, suffix or middle text (e.g. `t(key)` with a
 * parameter, `t(getKey())`), which could produce ANY key:
 *   BLOCK      — every proposed key overlaps them and stays UNCERTAIN / UNRESOLVED (the behaviour before OD-059);
 *   WARN_ONLY  — ACTIVE (owner-approved OD-059, ADR-096, 2026-12-10): they no longer block on their own; every affected
 *                key carries the visible review item UNBOUNDED_DYNAMIC_KEY_USAGE and the review confirmation names the
 *                residual collision risk. Repository-local validation is never global uniqueness.
 * Bounded overlaps, existing keys, finite values, duplicates, naming violations and pattern overflow stay blocking under
 * both. Changing this constant changes the active validation policy and requires the owner's recorded approval.
 */
export type UnboundedDynamicKeyPolicy = "BLOCK" | "WARN_ONLY";
export const UNBOUNDED_DYNAMIC_KEY_POLICY: UnboundedDynamicKeyPolicy = "WARN_ONLY";

export interface CheckContext {
  index: KeyIndex | null;
  rules: readonly RuleRecord[];
  stale: boolean;
  /** Defaults to UNBOUNDED_DYNAMIC_KEY_POLICY (WARN_ONLY). Production code never passes another value. */
  unboundedDynamicPolicy?: UnboundedDynamicKeyPolicy;
}

export function checkKey(ctx: CheckContext, key: string, sourcePath: string | null): KeyCheckResult {
  const base: KeyCheckResult = {
    key,
    sourcePath,
    status: "NOT_FOUND_IN_REPOSITORY_INDEX",
    existingKey: { status: "NOT_FOUND", reasons: [] },
    namespace: { status: "NONE", reasons: [] },
    ruleCompliance: { status: "NO_ENFORCEABLE_RULES", violations: [], uncertain: [], semanticStatementsToReview: 0 },
    dynamicUncertainty: { status: "NONE", overlapping: 0, boundedOverlapping: 0, unboundedOverlapping: 0, unboundedPolicy: ctx.unboundedDynamicPolicy ?? UNBOUNDED_DYNAMIC_KEY_POLICY, unboundedStatus: "NONE", examples: [] },
    indexCoverage: ctx.index?.coverage.status ?? "FAILED",
    messageSources: ctx.index?.coverage.messageSources ? { ...ctx.index.coverage.messageSources } : { repositoryLocal: "UNKNOWN", runtimeLoading: "UNKNOWN", remoteApiChecked: false, remote: "NOT_CHECKED" },
    availability: "NOT_ESTABLISHED",
    remoteVerification: { status: "NOT_CHECKED", reasons: [{ code: "REMOTE_VERIFICATION_NOT_PERFORMED", detail: "remote key existence is never checked (no remote lookup; bulkupsert upserts an existing remote record)" }] },
    remoteApi: "NOT_CHECKED",
    sessionReservations: "NOT_CHECKED (PHASE 05)",
  };
  if (ctx.stale) return { ...base, status: "INDEX_STALE" };
  const idx = ctx.index;
  if (!idx || idx.coverage.status === "FAILED") return { ...base, status: "INDEX_UNAVAILABLE" };

  // 1. Exact raw key.
  const exact = idx.entries.get(key);
  if (exact) {
    const loc = locationsOf(exact);
    if (exact.definitions > 0) base.existingKey.reasons.push({ code: "EXISTING_KEY_DEFINITION", detail: `${exact.definitions} definition(s)`, matchedKeys: [key], ...(loc ? { locations: loc.filter((l) => l.kind === "definition") } : {}) });
    if (exact.usages > 0) base.existingKey.reasons.push({ code: "EXISTING_KEY_USAGE", detail: `${exact.usages} usage(s)`, matchedKeys: [key], ...(loc ? { locations: loc.filter((l) => l.kind === "usage") } : {}) });
    if (exact.constants > 0) base.existingKey.reasons.push({ code: "EXISTING_KEY_CONSTANT", detail: `${exact.constants} localization constant(s)`, matchedKeys: [key], ...(loc ? { locations: loc.filter((l) => l.kind === "constant") } : {}) });
    base.existingKey.status = "CONFLICT";
  }
  // 2. Structural collision inside nested resources ("a.b" is an object node, or a prefix of the key is a leaf).
  const asPrefix = idx.nestedPrefixes.get(key);
  if (asPrefix) {
    base.existingKey.status = "CONFLICT";
    base.existingKey.reasons.push({ code: "KEY_PATH_COLLISION", detail: "the key is an object path of existing nested resource keys", matchedKeys: asPrefix.slice(0, 10) });
  }
  const segs = key.split(".");
  for (let i = 1; i < segs.length; i += 1) {
    const p = segs.slice(0, i).join(".");
    const leaf = idx.entries.get(p);
    if (!leaf || leaf.definitions === 0) continue;
    if (leaf.nestedResource) {
      base.existingKey.status = "CONFLICT";
      base.existingKey.reasons.push({ code: "KEY_PATH_COLLISION", detail: `existing nested resource leaf ${JSON.stringify(p)} cannot also be an object`, matchedKeys: [p] });
      break;
    }
    if (base.existingKey.status !== "CONFLICT") base.existingKey.status = "UNCERTAIN";
    base.existingKey.reasons.push({ code: "KEY_PATH_PREFIX_LEAF", detail: `existing resource key ${JSON.stringify(p)} is a dotted prefix of the proposal; collision depends on the key separator`, matchedKeys: [p] });
    break;
  }
  // 3. Namespace-qualified identity.
  const eff = idx.effective.get(key);
  if (eff && !(eff.length === 1 && eff[0] === key)) {
    base.namespace.status = "CONFLICT";
    const locs = eff.flatMap((k) => locationsOf(idx.entries.get(k) as KeyEntry) ?? []).slice(0, 10);
    base.namespace.reasons.push({ code: "NAMESPACE_QUALIFIED_MATCH", detail: "equals the namespace-qualified form of existing key(s)", matchedKeys: eff.slice(0, 10), locations: locs });
  }
  const seps = [...new Set([...idx.separators.i18nextNs.filter((s): s is string => typeof s === "string"), ...(idx.separators.nextIntlNs ? ["."] : [])])];
  const splits: Array<{ ns: string; rest: string }> = [];
  for (const s of seps) {
    for (let at = key.indexOf(s); at > 0; at = key.indexOf(s, at + 1)) splits.push({ ns: key.slice(0, at), rest: key.slice(at + s.length) });
  }
  for (const { ns, rest } of splits) {
    const e = idx.entries.get(rest);
    if (!e || eff?.includes(rest)) continue;
    if (base.namespace.status !== "CONFLICT") base.namespace.status = "UNCERTAIN";
    base.namespace.reasons.push({ code: "SAME_KEY_OTHER_OR_UNRESOLVED_NAMESPACE", detail: `${JSON.stringify(rest)} exists ${e.namespaces.length ? `in namespace(s) ${e.namespaces.slice(0, 5).join(", ")}` : "without a resolved namespace"}; proposal names namespace ${JSON.stringify(ns)}`, matchedKeys: [rest], locations: locationsOf(e, 5) ?? [] });
    if (base.namespace.reasons.length >= 10) break;
  }
  // 4. Case / Unicode-normalization variants (semantics unknown ⇒ uncertain).
  const variants = (idx.folded.get(key.normalize("NFC").toLowerCase()) ?? []).filter((k) => k !== key);
  if (variants.length > 0) {
    if (base.existingKey.status !== "CONFLICT") base.existingKey.status = "UNCERTAIN";
    base.existingKey.reasons.push({ code: "CASE_OR_NORMALIZATION_VARIANT", detail: "an existing key differs only by letter case or Unicode normalization", matchedKeys: variants.slice(0, 10) });
  }
  // 5. Heuristic (unconfirmed) localization calls.
  const h = idx.heuristics.get(key);
  if (h) {
    if (base.existingKey.status !== "CONFLICT") base.existingKey.status = "UNCERTAIN";
    base.existingKey.reasons.push({ code: "POSSIBLE_KEY_USAGE_HEURISTIC", detail: `passed to ${h[0]?.name ?? "a function"} from ${h[0]?.source ?? "?"} (not a confirmed localization helper)`, locations: h.slice(0, 5).map((x) => ({ path: x.path, line: x.line, kind: "heuristic" })) });
  }
  // 5b. Messages loaded at runtime (e.g. from a remote API) are not in the repository index: a REMOTE uncertainty,
  // reported separately; it never turns a local result into a local conflict or local uncertainty (ADR-061).
  if (idx.coverage.messageSources.runtimeLoading === "DETECTED_NOT_INDEXED") {
    base.remoteVerification.reasons.push({ code: "RUNTIME_MESSAGES_NOT_INDEXED", detail: `${idx.coverage.counts.runtimeMessageLoaders} runtime message-loading call(s) detected (never executed); those messages are not in the repository index and the remote source was NOT_CHECKED` });
  }
  // 6. Dynamic patterns.
  const forms: Array<{ text: string; ns: string | null }> = [{ text: key, ns: null }, ...splits.map((s) => ({ text: s.rest, ns: s.ns }))];
  const overlapping = idx.dynamic.filter((d) => forms.some((f) => (d.namespace === null || f.ns === null || f.ns === d.namespace) && patternMatches(d, f.text)));
  const bounded = overlapping.filter((d) => !isUnboundedPattern(d));
  const unbounded = overlapping.filter((d) => isUnboundedPattern(d));
  const policy = base.dynamicUncertainty.unboundedPolicy;
  const unboundedStatus = unbounded.length === 0 ? "NONE" : policy === "BLOCK" ? "BLOCKING" : "WARNING";
  // Pattern overflow: unlisted patterns cannot be classified — always blocking.
  const blocking = bounded.length > 0 || unboundedStatus === "BLOCKING" || idx.dynamicOverflow;
  if (overlapping.length > 0 || idx.dynamicOverflow) {
    base.dynamicUncertainty = {
      status: blocking ? "OVERLAP" : "NONE",
      overlapping: overlapping.length,
      boundedOverlapping: bounded.length,
      unboundedOverlapping: unbounded.length,
      unboundedPolicy: policy,
      unboundedStatus,
      // Bounded (meaningful) patterns first.
      examples: [...bounded, ...unbounded].slice(0, 5).map((d) => ({ path: d.path, line: d.line, prefix: d.prefix, suffix: d.suffix, ...(d.infix ? { infix: d.infix } : {}), namespace: d.namespace, reason: d.reason })),
    };
  }
  base.ruleCompliance = evaluateRules(ctx.rules, key, sourcePath);

  const uncertain =
    base.existingKey.status === "UNCERTAIN" || base.namespace.status === "UNCERTAIN" || base.ruleCompliance.status === "UNCERTAIN" || base.dynamicUncertainty.status === "OVERLAP" || idx.coverage.status !== "COMPLETE_FOR_SUPPORTED_PATTERNS";
  base.status =
    base.existingKey.status === "CONFLICT" || base.namespace.status === "CONFLICT" ? "CONFLICT" : base.ruleCompliance.status === "FAIL" ? "INVALID_RULE" : uncertain ? "UNCERTAIN" : "NOT_FOUND_IN_REPOSITORY_INDEX";
  return base;
}

export function evaluateRules(rules: readonly RuleRecord[], key: string, sourcePath: string | null): KeyCheckResult["ruleCompliance"] {
  const byPath = new Map(rules.map((r) => [r.ruleId, r]));
  const applies: RuleConstraint[] = [];
  const potential: RuleConstraint[] = [];
  let review = 0;
  for (const r of rules) {
    if (!r.localizationRelevant) continue;
    const a = effectiveApplicability(r, byPath, sourcePath);
    if (a.status === "NOT_APPLICABLE") continue;
    review += r.statements.length + r.constraints.filter((c) => c.status === "AMBIGUOUS" && !BINDING_CONSTRAINT_KINDS.has(c.kind)).length;
    for (const c of r.constraints) {
      if (c.status !== "EXPLICIT_ENFORCEABLE" || BINDING_CONSTRAINT_KINDS.has(c.kind)) continue;
      (a.status === "APPLIES" ? applies : potential).push(c);
    }
  }
  const dot = applies.some((c) => c.kind === "SEGMENT_SEPARATOR" && c.value === ".");
  const violations: KeyCheckResult["ruleCompliance"]["violations"] = [];
  const uncertain: KeyCheckResult["ruleCompliance"]["uncertain"] = [];
  const kinds = new Set(applies.map((c) => c.kind));
  for (const kind of kinds) {
    const group = applies.filter((c) => c.kind === kind);
    // Segment-count bounds (">=3", "<=4") combine; other kinds with different values disagree.
    const conflicting = kind !== "SEGMENT_COUNT" && new Set(group.map((c) => c.value)).size > 1;
    for (const c of group) {
      const v = violates(c, key, dot);
      if (v === null) continue;
      const item = { constraintId: c.constraintId, kind: c.kind, value: c.value, detail: conflicting ? `${v} (applicable rules disagree on ${kind}; conflict not resolved automatically)` : v };
      (conflicting ? uncertain : violations).push(item);
    }
  }
  for (const c of potential) {
    const v = violates(c, key, dot);
    if (v !== null) uncertain.push({ constraintId: c.constraintId, kind: c.kind, value: c.value, detail: `${v} (rule applicability not established${sourcePath ? "" : " without a sourcePath"})` });
  }
  const status = violations.length > 0 ? "FAIL" : uncertain.length > 0 ? "UNCERTAIN" : review > 0 ? "REQUIRES_REVIEW" : applies.length > 0 ? "PASS" : "NO_ENFORCEABLE_RULES";
  return { status, violations, uncertain, semanticStatementsToReview: review };
}

// ---------------------------------------------------------------- inferred conventions

export interface InferredConventions {
  provenance: "INFERRED_FROM_EXISTING_KEYS (observational, not enforced)";
  sampleSize: number;
  segmentCaseStyles: Record<string, number>;
  separators: Record<string, number>;
  depth: Record<string, number>;
  topLevelSegments: Array<{ segment: string; keys: number }>;
  interpolation: KeyIndex["stats"]["interpolation"];
  pluralSuffixKeys: number;
}

export function classifySegment(s: string): string {
  if (/^\p{Ll}[\p{Ll}\p{N}]*$/u.test(s)) return "lowercase-word (camel/snake/kebab compatible)";
  for (const style of ["camelCase", "PascalCase", "SCREAMING_SNAKE_CASE", "snake_case", "kebab-case"] as const) if (CASE_RE[style].test(s)) return style;
  return "other";
}

export function inferConventions(index: KeyIndex): InferredConventions {
  const segmentCaseStyles: Record<string, number> = {};
  const separators: Record<string, number> = {};
  const depth: Record<string, number> = {};
  const top = new Map<string, number>();
  let n = 0;
  for (const e of index.entries.values()) {
    if (e.definitions + e.usages === 0) continue;
    n += 1;
    for (const sep of [".", ":", "_", "-", "/"]) if (e.key.includes(sep)) separators[sep] = (separators[sep] ?? 0) + 1;
    const segs = e.key.split(/[.:/]/);
    depth[String(segs.length)] = (depth[String(segs.length)] ?? 0) + 1;
    if (segs.length > 1) top.set(segs[0] as string, (top.get(segs[0] as string) ?? 0) + 1);
    for (const s of segs) {
      const c = classifySegment(s);
      segmentCaseStyles[c] = (segmentCaseStyles[c] ?? 0) + 1;
    }
  }
  return {
    provenance: "INFERRED_FROM_EXISTING_KEYS (observational, not enforced)",
    sampleSize: n,
    segmentCaseStyles,
    separators,
    depth,
    topLevelSegments: [...top.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 20).map(([segment, keys]) => ({ segment, keys })),
    interpolation: { ...index.stats.interpolation },
    pluralSuffixKeys: index.stats.pluralSuffixKeys,
  };
}

/** Explicit CASE_STYLE constraints whose style is not the most frequent discriminating style among existing key segments. */
export function explicitVsInferred(rules: readonly RuleRecord[], inferred: InferredConventions): Array<{ constraintId: string; explicit: string; observedMostFrequent: string; detail: string }> {
  const discriminating = Object.entries(inferred.segmentCaseStyles).filter(([k]) => !k.startsWith("lowercase-word") && k !== "other");
  if (discriminating.length === 0) return [];
  const [mostFrequent, count] = discriminating.sort((a, b) => b[1] - a[1])[0] as [string, number];
  const out: Array<{ constraintId: string; explicit: string; observedMostFrequent: string; detail: string }> = [];
  for (const r of rules) for (const c of r.constraints) {
    if (c.kind !== "CASE_STYLE" || c.status !== "EXPLICIT_ENFORCEABLE" || c.value === mostFrequent) continue;
    out.push({ constraintId: c.constraintId, explicit: c.value, observedMostFrequent: mostFrequent, detail: `explicit rule requires ${c.value}; ${count} existing key segment(s) are ${mostFrequent}. Both are kept; the explicit rule is enforced and the conflict is reported.` });
  }
  return out;
}
