/**
 * Localization tag model (PHASE 03.1, API_CONTRACT.md §3.2).
 *
 * Pure, import-free functions: used by the server (authoritative validation)
 * AND inlined into the payload demo page via Function.prototype.toString(),
 * so the tested code is the code the page runs. Constants live inside
 * `tagLimits()` for the same reason.
 *
 * Policy (owner requirement + PROVISIONAL product validation, not a verified
 * API rule):
 * - input text is split on whitespace and commas; fragments are trimmed,
 *   empty fragments ignored, exact duplicates removed (case-sensitive);
 * - casing, underscores, hyphens and all other characters are preserved —
 *   values are never rewritten;
 * - fragments with control, invisible-format, whitespace or comma characters
 *   are rejected (reported, not repaired);
 * - at least one tag is required for a ready-to-export payload (provisional);
 * - limits: tagLimits().
 */

export interface TagRejection {
  fragment: string;
  reason: "CONTROL_OR_INVISIBLE_CHARACTER" | "CONTAINS_SEPARATOR" | "TOO_LONG" | "TOO_MANY_TAGS" | "DUPLICATE" | "EMPTY";
}

export function tagLimits(): { maxTags: number; maxTagLength: number; maxInputLength: number; defaultTags: string[] } {
  return { maxTags: 20, maxTagLength: 100, maxInputLength: 2000, defaultTags: ["atlas"] };
}

/** Problem with ONE already-separated tag value, or null if acceptable. */
export function tagProblem(tag: string): TagRejection["reason"] | null {
  if (tag.length === 0) return "EMPTY";
  if (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(tag)) return "CONTROL_OR_INVISIBLE_CHARACTER";
  if (/[\s,]/u.test(tag)) return "CONTAINS_SEPARATOR";
  if ([...tag].length > tagLimits().maxTagLength) return "TOO_LONG";
  return null;
}

/**
 * Adds the tags typed into an input field to an existing selection.
 * "atlas cop_locales", "atlas,cop_locales" and "atlas, cop_locales" all yield ["atlas", "cop_locales"].
 */
export function addTagsFromInput(existing: readonly string[], input: string): { tags: string[]; added: string[]; rejected: TagRejection[] } {
  const limits = tagLimits();
  const tags = [...existing];
  const added: string[] = [];
  const rejected: TagRejection[] = [];
  if (input.length > limits.maxInputLength) return { tags, added, rejected: [{ fragment: input.slice(0, 40) + "…", reason: "TOO_LONG" }] };
  // Control/invisible characters are reported, never used as separators or silently dropped.
  const fragments = input.split(/[ \t\n\r\f\v,\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]+/u);
  for (const fragment of fragments) {
    if (fragment.length === 0) continue;
    const problem = tagProblem(fragment);
    if (problem) rejected.push({ fragment, reason: problem });
    else if (tags.includes(fragment)) rejected.push({ fragment, reason: "DUPLICATE" });
    else if (tags.length >= limits.maxTags) rejected.push({ fragment, reason: "TOO_MANY_TAGS" });
    else {
      tags.push(fragment);
      added.push(fragment);
    }
  }
  return { tags, added, rejected };
}

export function removeTag(existing: readonly string[], tag: string): string[] {
  return existing.filter((t) => t !== tag);
}

/**
 * Validates a complete tag array (tool input). Surrounding whitespace is trimmed,
 * exact duplicates are removed (reported); any other problem rejects the array.
 */
export function validateTags(input: readonly string[]): { ok: true; tags: string[]; duplicatesRemoved: string[] } | { ok: false; errors: TagRejection[] } {
  const limits = tagLimits();
  const tags: string[] = [];
  const duplicatesRemoved: string[] = [];
  const errors: TagRejection[] = [];
  for (const raw of input) {
    // Explicit whitespace class: String.prototype.trim would also strip U+FEFF (an invisible character that must be rejected, not dropped).
    const tag = raw.replace(/^[ \t\n\r\f\v\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+|[ \t\n\r\f\v\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+$/gu, "");
    const problem = tagProblem(tag);
    if (problem) errors.push({ fragment: tag.slice(0, 120), reason: problem });
    else if (tags.includes(tag)) duplicatesRemoved.push(tag);
    else tags.push(tag);
  }
  if (tags.length > limits.maxTags) errors.push({ fragment: `${tags.length} tags`, reason: "TOO_MANY_TAGS" });
  if (tags.length === 0 && errors.length === 0) errors.push({ fragment: "", reason: "EMPTY" });
  return errors.length > 0 ? { ok: false, errors } : { ok: true, tags, duplicatesRemoved };
}

/** Functions inlined into the payload demo page, in dependency-safe order. */
export const TAG_FUNCTIONS = [tagLimits, tagProblem, addTagsFromInput, removeTag, validateTags];
