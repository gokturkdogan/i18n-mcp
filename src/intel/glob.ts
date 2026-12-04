/**
 * Bounded glob matching for repository rule metadata (REPOSITORY_INTELLIGENCE §4.3).
 *
 * Glob patterns come from untrusted repository files, so they are never
 * compiled into regular expressions. Matching is a dynamic program over path
 * segments and characters: time O(pattern × path), no backtracking blow-up.
 *
 * Supported: `**` (zero or more whole segments), `*` (any characters except
 * `/`), `?` (one character except `/`), `[abc]`, `[a-z]`, `[!x]`/`[^x]`, and
 * `{a,b}` alternation (expanded, bounded). Anything else is literal.
 */

import { containsControlCharacters } from "../security/paths.js";

export const MAX_GLOB_LENGTH = 512;
export const MAX_BRACE_EXPANSIONS = 64;

export type GlobParse = { ok: true; alternatives: string[][] } | { ok: false; reason: string };

/** Expands `{a,b}` alternatives (nested allowed). Returns null when the expansion limit is exceeded or braces are unbalanced. */
export function expandBraces(pattern: string, limit = MAX_BRACE_EXPANSIONS): string[] | null {
  const open = pattern.indexOf("{");
  if (open === -1) return [pattern];
  let depth = 0;
  const commas: number[] = [];
  let close = -1;
  for (let i = open; i < pattern.length; i += 1) {
    const c = pattern[i];
    if (c === "{") depth += 1;
    else if (c === "}") {
      depth -= 1;
      if (depth === 0) {
        close = i;
        break;
      }
    } else if (c === "," && depth === 1) commas.push(i);
  }
  if (close === -1) return null;
  const head = pattern.slice(0, open);
  const tail = pattern.slice(close + 1);
  const bounds = [open, ...commas, close];
  const options: string[] = [];
  for (let i = 0; i < bounds.length - 1; i += 1) options.push(pattern.slice((bounds[i] as number) + 1, bounds[i + 1]));
  if (commas.length === 0) {
    // `{x}` without alternatives is literal text; only the tail can still expand.
    const rest = expandBraces(tail, limit);
    return rest === null ? null : rest.map((r) => `${head}{${options[0] ?? ""}}${r}`);
  }
  const out: string[] = [];
  for (const option of options) {
    const expanded = expandBraces(head + option + tail, limit);
    if (expanded === null) return null;
    for (const e of expanded) {
      out.push(e);
      if (out.length > limit) return null;
    }
  }
  return out;
}

export function parseGlob(pattern: string): GlobParse {
  if (pattern.length === 0 || pattern.length > MAX_GLOB_LENGTH) return { ok: false, reason: "empty or too long" };
  if (containsControlCharacters(pattern)) return { ok: false, reason: "control characters" };
  const expanded = expandBraces(pattern);
  if (expanded === null) return { ok: false, reason: "unbalanced braces or too many alternatives" };
  const alternatives = expanded.map((p) => p.replace(/^\.\//, "").split("/").filter((s, i, all) => s.length > 0 || i === all.length - 1));
  return { ok: true, alternatives };
}

interface Token {
  kind: "char" | "star" | "any" | "class";
  char?: string;
  ranges?: Array<[string, string]>;
  negate?: boolean;
}

function tokenizeSegment(seg: string): Token[] {
  const chars = [...seg];
  const tokens: Token[] = [];
  for (let i = 0; i < chars.length; i += 1) {
    const c = chars[i] as string;
    if (c === "*") {
      if (tokens[tokens.length - 1]?.kind !== "star") tokens.push({ kind: "star" });
    } else if (c === "?") tokens.push({ kind: "any" });
    else if (c === "[") {
      const end = chars.indexOf("]", i + 2);
      if (end === -1) {
        tokens.push({ kind: "char", char: c });
        continue;
      }
      let body = chars.slice(i + 1, end);
      const negate = body[0] === "!" || body[0] === "^";
      if (negate) body = body.slice(1);
      const ranges: Array<[string, string]> = [];
      for (let j = 0; j < body.length; j += 1) {
        const a = body[j] as string;
        if (body[j + 1] === "-" && j + 2 < body.length) {
          ranges.push([a, body[j + 2] as string]);
          j += 2;
        } else ranges.push([a, a]);
      }
      tokens.push({ kind: "class", ranges, negate });
      i = end;
    } else tokens.push({ kind: "char", char: c });
  }
  return tokens;
}

function tokenMatches(t: Token, c: string): boolean {
  if (c === "/") return false;
  if (t.kind === "any") return true;
  if (t.kind === "char") return t.char === c;
  if (t.kind === "class") {
    const inside = (t.ranges ?? []).some(([a, b]) => c >= a && c <= b);
    return t.negate ? !inside : inside;
  }
  return false;
}

/** Single path segment against a segment pattern (no `/`). */
export function matchSegment(pattern: string, text: string): boolean {
  const tokens = tokenizeSegment(pattern);
  const chars = [...text];
  // dp[j] = tokens[0..i) match chars[0..j)
  let dp: boolean[] = new Array<boolean>(chars.length + 1).fill(false);
  dp[0] = true;
  for (const t of tokens) {
    const next = new Array<boolean>(chars.length + 1).fill(false);
    if (t.kind === "star") {
      // `*` never crosses a path separator.
      for (let j = 0; j <= chars.length; j += 1) next[j] = (dp[j] as boolean) || (j > 0 && (next[j - 1] as boolean) && chars[j - 1] !== "/");
    } else {
      for (let j = 1; j <= chars.length; j += 1) next[j] = (dp[j - 1] as boolean) && tokenMatches(t, chars[j - 1] as string);
    }
    dp = next;
  }
  return dp[chars.length] as boolean;
}

function matchSegments(pattern: readonly string[], path: readonly string[]): boolean {
  // dp[j] = pattern[0..i) matches path[0..j)
  let dp: boolean[] = new Array<boolean>(path.length + 1).fill(false);
  dp[0] = true;
  for (const seg of pattern) {
    const next = new Array<boolean>(path.length + 1).fill(false);
    if (seg === "**") {
      let any = false;
      for (let j = 0; j <= path.length; j += 1) {
        any = any || (dp[j] as boolean);
        next[j] = any;
      }
    } else {
      for (let j = 1; j <= path.length; j += 1) next[j] = (dp[j - 1] as boolean) && matchSegment(seg, path[j - 1] as string);
    }
    dp = next;
  }
  return dp[path.length] as boolean;
}

/** Matches a repository-relative POSIX path against a parsed glob. */
export function matchGlob(parsed: Extract<GlobParse, { ok: true }>, relPath: string): boolean {
  const segments = relPath.split("/");
  return parsed.alternatives.some((alt) => matchSegments(alt, segments));
}
