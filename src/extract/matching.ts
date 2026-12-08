import { diffLines, type Hunk } from "../scope/line-diff.js";
import type { Occurrence } from "./html-adapter.js";

/**
 * Occurrence-aware baseline/current comparison for ONE file (EXTRACTION_POLICY §7).
 *
 * Evidence order:
 * 1. Git line evidence: an occurrence whose editable span lies on unchanged
 *    lines maps to the byte-identical baseline position (unchanged lines map
 *    1:1); it is UNCHANGED if the baseline has the same occurrence there.
 * 2. Hunk alignment: inside one changed hunk, current and baseline occurrences
 *    are aligned first by (kind, attribute, display value) — FORMATTING_ONLY —
 *    then by slot (kind, attribute) — MODIFIED. Leftover current occurrences are
 *    pending additions; leftover baseline occurrences go to the deletion pool.
 * 3. Global resolution (resolveMoves): pending additions are checked against the
 *    deletion pool of the whole original scope (moves) and against identical
 *    unchanged siblings (ambiguity).
 * Line numbers alone or sibling indexes never establish identity.
 */

export type Classification = "ADDED" | "MODIFIED" | "UNCHANGED" | "MOVED_UNCHANGED" | "FORMATTING_ONLY" | "DELETED" | "AMBIGUOUS" | "ALREADY_LOCALIZED" | "TECHNICAL" | "UNSUPPORTED";

export interface Classified {
  occurrence: Occurrence;
  classification: Classification;
  reason: string | null;
  baseline: { value: string; start: number; end: number } | null;
  hunkIndex: number | null;
  /** True when the occurrence touches changed code (or is a candidate-context problem there); unchanged existing text is never reported. */
  report: boolean;
}

export interface FileMatch {
  /** Every current occurrence with its classification (pending additions carry classification ADDED until resolved). */
  current: Classified[];
  /** Baseline occurrences not matched to any current occurrence. */
  deleted: Occurrence[];
  /** Baseline occurrences whose position was taken by different text through weak positional pairing (possible move sources). */
  replaced: Occurrence[];
  /** Exact current hunks (zero-based half-open current lines) — must equal the scope's ranges. */
  hunks: Hunk[];
  precision: "exact" | "coarse";
  cellsExceeded: boolean;
}

export function matchKey(o: Pick<Occurrence, "kind" | "attrName" | "display">): string {
  return `${o.kind}\u0000${o.attrName ?? ""}\u0000${o.display}`;
}

function slotKey(o: Pick<Occurrence, "kind" | "attrName">): string {
  return `${o.kind}\u0000${o.attrName ?? ""}`;
}

function lineIndex(starts: readonly number[], offset: number): number {
  // starts[i] = offset of line i; returns the line containing `offset`.
  let lo = 0;
  let hi = starts.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((starts[mid] as number) <= offset) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** LCS alignment of two sequences by key; bounded by `maxCells` (null when exceeded). */
function align<T>(a: readonly T[], b: readonly T[], key: (x: T) => string, maxCells: number): Array<[number, number]> | null {
  if (a.length === 0 || b.length === 0) return [];
  if (a.length * b.length > maxCells) return null;
  const n = a.length;
  const m = b.length;
  const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      dp[i]![j] = key(a[i] as T) === key(b[j] as T) ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
    }
  }
  const pairs: Array<[number, number]> = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (key(a[i] as T) === key(b[j] as T)) {
      pairs.push([i, j]);
      i += 1;
      j += 1;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) i += 1;
    else j += 1;
  }
  return pairs;
}

export function lineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i += 1) if (text.charCodeAt(i) === 10) starts.push(i + 1);
  starts.push(text.length + 1);
  return starts;
}

/**
 * Classifies the occurrences of one file. `baseline` is null for files without a
 * baseline (added, untracked, copied: new path/UI context).
 */
export function matchFile(
  current: { text: string; lines: readonly string[]; occurrences: readonly Occurrence[] },
  baseline: { text: string; lines: readonly string[]; occurrences: readonly Occurrence[] } | null,
  limits: { maxEditDistance: number; maxCells: number },
): FileMatch {
  const curStarts = lineStarts(current.text);
  const hunks: Hunk[] = baseline === null ? (current.lines.length ? [{ baseStart: 0, baseEnd: 0, curStart: 0, curEnd: current.lines.length }] : []) : [];
  let precision: "exact" | "coarse" = "exact";
  if (baseline !== null) {
    const d = diffLines(baseline.lines, current.lines, limits.maxEditDistance);
    precision = d.precision;
    hunks.push(...d.hunks);
  }
  const baseStarts = baseline ? lineStarts(baseline.text) : [0, 1];
  const result: Classified[] = [];
  const passthrough = (o: Occurrence): Classified => ({
    occurrence: o,
    classification: o.status === "CANDIDATE_CONTEXT" ? "UNCHANGED" : o.status === "UNCERTAIN" ? "AMBIGUOUS" : o.status,
    reason: o.reason,
    baseline: null,
    hunkIndex: null,
    report: true,
  });

  if (precision === "coarse") {
    // No exact line evidence: nothing can be classified as new (PHASE 02 excludes such files anyway).
    return { current: current.occurrences.map((o) => ({ ...passthrough(o), classification: o.status === "CANDIDATE_CONTEXT" ? "AMBIGUOUS" : passthrough(o).classification, reason: o.status === "CANDIDATE_CONTEXT" ? "RANGES_UNRESOLVED" : o.reason })), deleted: baseline ? [...baseline.occurrences] : [], replaced: [], hunks, precision, cellsExceeded: false };
  }

  const changedHunks = hunks.filter((h) => h.curEnd > h.curStart || h.baseEnd > h.baseStart);
  const hunkOfLines = (l1: number, l2: number): { kind: "inside"; index: number } | { kind: "unchanged" } | { kind: "partial" } => {
    let touched = false;
    for (let i = 0; i < changedHunks.length; i += 1) {
      const h = changedHunks[i] as Hunk;
      if (h.curEnd === h.curStart) continue;
      if (l1 >= h.curStart && l2 < h.curEnd) return { kind: "inside", index: i };
      if (l2 >= h.curStart && l1 < h.curEnd) touched = true;
    }
    return touched ? { kind: "partial" } : { kind: "unchanged" };
  };
  const mapToBaseline = (line: number): number => {
    let delta = 0;
    for (const h of changedHunks) {
      if (h.curEnd <= line && h.curStart <= line) delta = h.baseEnd - h.curEnd;
    }
    return line + delta;
  };

  const baseOcc = baseline ? baseline.occurrences.filter((o) => o.status === "CANDIDATE_CONTEXT") : [];
  const baseByStart = new Map(baseOcc.map((o) => [o.start, o]));
  const consumed = new Set<Occurrence>();
  const inHunk = new Map<number, Occurrence[]>();
  const partial: Occurrence[] = [];

  for (const o of current.occurrences) {
    const l1 = lineIndex(curStarts, o.start);
    const l2 = lineIndex(curStarts, Math.max(o.start, o.end - 1));
    const where = hunkOfLines(l1, l2);
    if (o.status !== "CANDIDATE_CONTEXT") {
      // Non-candidates are reported only where they touch changed code; unchanged technical/localized/unsupported text is irrelevant.
      result.push({ ...passthrough(o), hunkIndex: where.kind === "inside" ? where.index : null, report: where.kind !== "unchanged" });
      continue;
    }
    if (where.kind === "unchanged") {
      const bLine = mapToBaseline(l1);
      const bOffset = (baseStarts[bLine] ?? -1) + (o.start - (curStarts[l1] as number));
      const b = baseByStart.get(bOffset);
      if (b && matchKey(b) === matchKey(o) && !consumed.has(b)) {
        consumed.add(b);
        result.push({ occurrence: o, classification: "UNCHANGED", reason: null, baseline: { value: b.value, start: b.start, end: b.end }, hunkIndex: null, report: false });
      } else {
        result.push({ occurrence: o, classification: "AMBIGUOUS", reason: "CONTEXT_CHANGED_OUTSIDE_RANGES", baseline: null, hunkIndex: null, report: true });
      }
    } else if (where.kind === "partial") partial.push(o);
    else inHunk.set(where.index, [...(inHunk.get(where.index) ?? []), o]);
  }

  let cellsExceeded = false;
  const pool: Occurrence[] = [];
  const replaced: Occurrence[] = [];
  const inBaseHunk = (h: Hunk, b: Occurrence): boolean => {
    const l1 = lineIndex(baseStarts, b.start);
    const l2 = lineIndex(baseStarts, Math.max(b.start, b.end - 1));
    return l1 >= h.baseStart && l2 < h.baseEnd;
  };
  const baseHunk = new Map<Occurrence, number>();
  const hunkBase: Occurrence[][] = changedHunks.map((h, i) => {
    const list = baseline ? baseOcc.filter((b) => !consumed.has(b) && inBaseHunk(h, b)) : [];
    for (const b of list) baseHunk.set(b, i);
    return list;
  });
  const hunkCur: Occurrence[][] = changedHunks.map((_, i) => [...(inHunk.get(i) ?? [])]);

  /** Classifies a structurally or textually established pair. */
  const pairResult = (o: Occurrence, b: Occurrence, index: number, evidence: string | null): Classified => {
    const base = { occurrence: o, baseline: { value: b.value, start: b.start, end: b.end }, hunkIndex: index, report: true };
    if (matchKey(o) !== matchKey(b)) return { ...base, classification: "MODIFIED", reason: evidence };
    // Same rendered text. Internal whitespace that differs is meaningful only if CSS preserves it — unknown here.
    if (o.value !== b.value) return { ...base, classification: "AMBIGUOUS", reason: "WHITESPACE_CHANGE_SEMANTICS_UNKNOWN" };
    return { ...base, classification: baseHunk.get(b) === index ? "FORMATTING_ONLY" : "MOVED_UNCHANGED", reason: evidence ?? (baseHunk.get(b) === index ? null : "RELOCATED") };
  };
  const take = (list: Occurrence[], o: Occurrence): void => {
    list.splice(list.indexOf(o), 1);
  };

  // Pass 1 (file-wide): a unique element id with the same tag, kind and attribute is stable identity evidence.
  // Duplicated ids are dropped by the adapter; a different tag contradicts the id and is not used.
  const idKey = (o: Occurrence): string | null => (o.ownerId === null ? null : `${o.ownerId}\u0000${o.tag}\u0000${o.kind}\u0000${o.attrName ?? ""}`);
  const uniqueBy = (xs: readonly Occurrence[], key: (o: Occurrence) => string | null): Map<string, Occurrence> => {
    const m = new Map<string, Occurrence | null>();
    for (const x of xs) {
      const k = key(x);
      if (k !== null) m.set(k, m.has(k) ? null : x);
    }
    return new Map([...m.entries()].filter((e): e is [string, Occurrence] => e[1] !== null));
  };
  const baseIds = uniqueBy(hunkBase.flat(), idKey);
  const curIds = uniqueBy(hunkCur.flat(), idKey);
  hunkCur.forEach((cur, index) => {
    for (const o of [...cur]) {
      const k = idKey(o);
      const b = k === null ? undefined : baseIds.get(k);
      if (k === null || !b || curIds.get(k) !== o) continue;
      take(cur, o);
      take(hunkBase[baseHunk.get(b) as number] as Occurrence[], b);
      consumed.add(b);
      result.push(pairResult(o, b, index, "ID_ANCHOR"));
    }
  });

  changedHunks.forEach((_, index) => {
    const cur = hunkCur[index] as Occurrence[];
    const base = hunkBase[index] as Occurrence[];
    // Pass 2: an attribute-bearing element signature with identical ancestry, unique on both sides of the block.
    const sigKey = (o: Occurrence): string | null => (o.ownerSignature.endsWith("|") ? null : `${o.ancestry}\u0000${o.ownerSignature}\u0000${o.kind}\u0000${o.attrName ?? ""}`);
    const baseSig = uniqueBy(base, sigKey);
    const curSig = uniqueBy(cur, sigKey);
    for (const [k, o] of curSig) {
      const b = baseSig.get(k);
      if (!b) continue;
      take(cur, o);
      take(base, b);
      consumed.add(b);
      result.push(pairResult(o, b, index, "STRUCTURAL_ANCHOR"));
    }
    // Pass 3: identical rendered text, in order first, then regardless of order (reordered text inside the block).
    const exact = align(cur, base, matchKey, limits.maxCells);
    if (exact === null) {
      cellsExceeded = true;
      for (const o of cur) result.push({ occurrence: o, classification: "AMBIGUOUS", reason: "MATCHING_LIMIT_EXCEEDED", baseline: null, hunkIndex: index, report: true });
      for (const b of base) {
        consumed.add(b);
        pool.push(b);
      }
      return;
    }
    const pairs: Array<[Occurrence, Occurrence]> = exact.map(([i, j]) => [cur[i] as Occurrence, base[j] as Occurrence]);
    for (const [o, b] of pairs) {
      take(cur, o);
      take(base, b);
    }
    for (const o of [...cur]) {
      const b = base.find((x) => matchKey(x) === matchKey(o));
      if (!b) continue;
      take(cur, o);
      take(base, b);
      pairs.push([o, b]);
    }
    for (const [o, b] of pairs) {
      consumed.add(b);
      result.push(pairResult(o, b, index, null));
    }
    // Pass 4: weak positional pairing by slot (kind, attribute). The replaced baseline value may have moved elsewhere,
    // so it stays available as move evidence.
    const slots = align(cur, base, slotKey, limits.maxCells) ?? [];
    const slotPairs: Array<[Occurrence, Occurrence]> = slots.map(([i, j]) => [cur[i] as Occurrence, base[j] as Occurrence]);
    for (const [o, b] of slotPairs) {
      take(cur, o);
      take(base, b);
      consumed.add(b);
      replaced.push(b);
      result.push({ occurrence: o, classification: "MODIFIED", reason: null, baseline: { value: b.value, start: b.start, end: b.end }, hunkIndex: index, report: true });
    }
    for (const o of cur) result.push({ occurrence: o, classification: "ADDED", reason: null, baseline: null, hunkIndex: index, report: true });
    for (const b of base) {
      consumed.add(b);
      pool.push(b);
    }
  });

  // Baseline occurrences not reached by line mapping or hunk alignment (spans crossing hunk borders) are possible deletions.
  for (const b of baseOcc) if (!consumed.has(b)) pool.push(b);
  // Spans crossing the border of a changed range: never editable automatically.
  for (const o of partial) {
    const same = pool.findIndex((b) => matchKey(b) === matchKey(o));
    if (same >= 0) {
      const b = pool.splice(same, 1)[0] as Occurrence;
      result.push({ occurrence: o, classification: o.value === b.value ? "FORMATTING_ONLY" : "AMBIGUOUS", reason: o.value === b.value ? "SPAN_CROSSES_RANGE_BORDER" : "WHITESPACE_CHANGE_SEMANTICS_UNKNOWN", baseline: { value: b.value, start: b.start, end: b.end }, hunkIndex: null, report: true });
    } else result.push({ occurrence: o, classification: "UNSUPPORTED", reason: "SPAN_OUTSIDE_AUTHORIZED_RANGES", baseline: null, hunkIndex: null, report: true });
  }
  result.sort((a, b) => a.occurrence.start - b.occurrence.start);
  return { current: result, deleted: pool.sort((a, b) => a.start - b.start), replaced, hunks, precision, cellsExceeded };
}

/**
 * Resolves additions AND modifications across all processed files of the ORIGINAL scope (movement safety):
 * - move sources ("pool") = baseline occurrences that left their position: deleted ones and the old values of
 *   weak positional pairings; structurally anchored (id/signature) pairs are not move sources;
 * - for a text value found in the pool: when the pool covers every claimant, ADDED → MOVED_UNCHANGED and
 *   MODIFIED → AMBIGUOUS (existing text moved into a slot that held different text is never a trusted
 *   modification); otherwise all claimants → AMBIGUOUS;
 * - an addition next to an identical unchanged sibling (same parent, same element signature) is AMBIGUOUS.
 * Copies whose original survives stay ADDED (new UI context); text present elsewhere but not removed is no move.
 */
export function resolveMoves(files: ReadonlyArray<{ path: string; match: FileMatch }>): void {
  const pool = new Map<string, number>();
  for (const f of files) for (const d of [...f.match.deleted, ...f.match.replaced]) pool.set(matchKey(d), (pool.get(matchKey(d)) ?? 0) + 1);
  const claimants = new Map<string, Classified[]>();
  for (const f of files) {
    for (const c of f.match.current) {
      if (c.classification !== "ADDED" && c.classification !== "MODIFIED") continue;
      claimants.set(matchKey(c.occurrence), [...(claimants.get(matchKey(c.occurrence)) ?? []), c]);
    }
  }
  for (const [key, list] of claimants) {
    const sources = pool.get(key) ?? 0;
    if (sources === 0) continue;
    for (const c of list) {
      if (sources >= list.length) {
        if (c.classification === "ADDED") [c.classification, c.reason] = ["MOVED_UNCHANGED", "SAME_TEXT_REMOVED_ELSEWHERE_IN_SCOPE"];
        else [c.classification, c.reason] = ["AMBIGUOUS", "MOVE_OR_MODIFICATION_UNCERTAIN"];
      } else [c.classification, c.reason] = ["AMBIGUOUS", "MOVE_OR_COPY_UNCERTAIN"];
    }
  }
  for (const f of files) {
    const stable = f.match.current.filter((c) => c.classification === "UNCHANGED" || c.classification === "FORMATTING_ONLY");
    for (const c of f.match.current) {
      // PHASE 04.1 (ADR-059): also MODIFIED — a weak positional pairing whose new value equals an unchanged identical
      // sibling cannot tell which sibling is new, exactly like an addition.
      if (c.classification !== "ADDED" && c.classification !== "MODIFIED") continue;
      const twin = stable.some((s) => matchKey(s.occurrence) === matchKey(c.occurrence) && s.occurrence.parentId === c.occurrence.parentId && s.occurrence.ownerSignature === c.occurrence.ownerSignature);
      if (twin) [c.classification, c.reason] = ["AMBIGUOUS", "REPEATED_IDENTICAL_SIBLINGS"];
    }
  }
}
