/**
 * Deterministic line diff for changed-range computation (GIT_SCOPE_POLICY §7).
 *
 * Coordinates: zero-based, half-open line ranges [start, end). Lines include
 * their terminator ("\n" or "\r\n"); a final line without terminator is its
 * own line. Comparing WITH terminators means a line-ending-only change is a
 * change (raw evidence, semantic judgement is extraction's job).
 *
 * Algorithm: common prefix/suffix trimming, then Myers O((N+M)·D) shortest
 * edit script. If D exceeds `maxEditDistance`, the result is reported as
 * "coarse" (one hunk covering the trimmed middle) instead of being silently
 * approximated.
 */

export interface Hunk {
  /** Baseline line range [baseStart, baseEnd). Empty for pure insertions. */
  baseStart: number;
  baseEnd: number;
  /** Current line range [curStart, curEnd). Empty for pure deletions. */
  curStart: number;
  curEnd: number;
}

export interface LineDiffResult {
  hunks: Hunk[];
  precision: "exact" | "coarse";
}

/** Splits text into lines that keep their terminators. "" ⇒ []. */
export function splitLines(text: string): string[] {
  const lines: string[] = [];
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) {
      lines.push(text.slice(start, i + 1));
      start = i + 1;
    }
  }
  if (start < text.length) lines.push(text.slice(start));
  return lines;
}

function myers(a: Int32Array, b: Int32Array, maxD: number): Array<[number, number]> | null {
  // Returns matched (aIndex, bIndex) pairs, or null if the edit distance exceeds maxD.
  // Memory: trace[d] stores only diagonals -d-1..d+1 ⇒ O(D²) integers.
  const n = a.length;
  const m = b.length;
  const max = Math.min(n + m, maxD);
  const offset = max + 1;
  const v = new Int32Array(2 * max + 3);
  const trace: Int32Array[] = [];
  const at = (arr: Int32Array, d: number, k: number): number => arr[k + d + 1] as number;
  for (let d = 0; d <= max; d += 1) {
    trace.push(v.slice(offset - d - 1, offset + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x: number;
      if (k === -d || (k !== d && (v[offset + k - 1] as number) < (v[offset + k + 1] as number))) x = v[offset + k + 1] as number;
      else x = (v[offset + k - 1] as number) + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x += 1;
        y += 1;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) {
        const matches: Array<[number, number]> = [];
        let cx = n;
        let cy = m;
        for (let dd = d; dd > 0; dd -= 1) {
          const pv = trace[dd] as Int32Array;
          const kk = cx - cy;
          const prevK = kk === -dd || (kk !== dd && at(pv, dd, kk - 1) < at(pv, dd, kk + 1)) ? kk + 1 : kk - 1;
          const prevX = at(pv, dd, prevK);
          const prevY = prevX - prevK;
          while (cx > prevX && cy > prevY) {
            cx -= 1;
            cy -= 1;
            matches.push([cx, cy]);
          }
          cx = prevX;
          cy = prevY;
        }
        while (cx > 0 && cy > 0) {
          cx -= 1;
          cy -= 1;
          matches.push([cx, cy]);
        }
        return matches.reverse();
      }
    }
  }
  return null;
}

export function diffLines(baseLines: readonly string[], curLines: readonly string[], maxEditDistance = 2_000): LineDiffResult {
  let prefix = 0;
  while (prefix < baseLines.length && prefix < curLines.length && baseLines[prefix] === curLines[prefix]) prefix += 1;
  let suffix = 0;
  while (
    suffix < baseLines.length - prefix &&
    suffix < curLines.length - prefix &&
    baseLines[baseLines.length - 1 - suffix] === curLines[curLines.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  const baseMid = baseLines.slice(prefix, baseLines.length - suffix);
  const curMid = curLines.slice(prefix, curLines.length - suffix);
  if (baseMid.length === 0 && curMid.length === 0) return { hunks: [], precision: "exact" };

  // Intern lines to integers for fast comparison.
  const ids = new Map<string, number>();
  const intern = (s: string): number => {
    let id = ids.get(s);
    if (id === undefined) {
      id = ids.size;
      ids.set(s, id);
    }
    return id;
  };
  const a = Int32Array.from(baseMid, intern);
  const b = Int32Array.from(curMid, intern);
  const matches = myers(a, b, maxEditDistance);
  if (matches === null) {
    return {
      hunks: [{ baseStart: prefix, baseEnd: prefix + baseMid.length, curStart: prefix, curEnd: prefix + curMid.length }],
      precision: "coarse",
    };
  }
  const hunks: Hunk[] = [];
  let ai = 0;
  let bi = 0;
  for (const [ma, mb] of [...matches, [a.length, b.length] as [number, number]]) {
    if (ma > ai || mb > bi) hunks.push({ baseStart: prefix + ai, baseEnd: prefix + ma, curStart: prefix + bi, curEnd: prefix + mb });
    ai = ma + 1;
    bi = mb + 1;
  }
  return { hunks, precision: "exact" };
}
