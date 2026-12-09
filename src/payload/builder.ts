import { createHash } from "node:crypto";
import { BRANDS, isBrandId, type Brand } from "../brands/registry.js";
import { validateTags, type TagRejection } from "./tags.js";

/**
 * Deterministic, side-effect-free `bulkupsert` payload builder
 * (API_CONTRACT.md §2, BRAND_REGISTRY.md §4). The ONLY payload generator:
 * the payload demo, the compatibility probe's server action and the future
 * PHASE 06 client all use it.
 *
 * - one record per (logical entry × selected brand); entries in input order,
 *   brands in registry order (independent of selection order);
 * - exact field names and order: key, storeId, tenantId, lastModifiedId, tag, values[tr, en];
 * - keys and values are never normalized or rewritten; invalid input is
 *   rejected with reasons, never truncated or repaired;
 * - schema validity only: repository collisions (PHASE 03/05) are NOT established here; the remote API upserts
 *   (existing remote records may be updated — owner decision, activation brief §4.1).
 */

/** Owner-confirmed default (activation brief §4.4, resolves BLK-006/OD-005): lastModifiedId 0. */
export const DEFAULT_LAST_MODIFIED_ID = 0;

export const PAYLOAD_LIMITS = Object.freeze({ maxEntries: 1_000, maxKeyLength: 512, maxValueLength: 4_000, maxPayloadBytes: 4 * 1024 * 1024 });

export interface LocalizationEntry {
  key: string;
  tr: string;
  en: string;
}

export interface BulkUpsertRecord {
  key: string;
  storeId: number;
  tenantId: number;
  lastModifiedId: number;
  tag: string[];
  values: [{ value: string; languageCode: "tr" }, { value: string; languageCode: "en" }];
}

/** True when the string contains no unpaired UTF-16 surrogate (such text cannot be encoded as valid UTF-8 JSON). */
export function isWellFormedText(s: string): boolean {
  return !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(s);
}

export type PayloadIssueCode =
  | "NO_ENTRIES"
  | "NO_BRANDS"
  | "UNKNOWN_BRAND"
  | "INVALID_TAGS"
  | "EMPTY_KEY"
  | "KEY_SURROUNDING_WHITESPACE"
  | "KEY_CONTROL_CHARACTER"
  | "KEY_TOO_LONG"
  | "DUPLICATE_KEY"
  | "MISSING_TR"
  | "MISSING_EN"
  | "VALUE_TOO_LONG"
  | "MALFORMED_UNICODE"
  | "TOO_MANY_ENTRIES"
  | "PAYLOAD_TOO_LARGE"
  | "DUPLICATE_RECORD";

export interface PayloadIssue {
  code: PayloadIssueCode;
  detail: string;
  index?: number;
}

export interface BuildInput {
  entries: readonly LocalizationEntry[];
  brandIds: readonly string[];
  tags: readonly string[];
  lastModifiedId?: number;
}

export interface BuiltPayload {
  ok: true;
  payload: BulkUpsertRecord[];
  /** Exact export text: the JSON array itself, nothing else (2-space indentation, no trailing newline). */
  json: string;
  /** SHA-256 of `json` (UTF-8): the payload identity bound into a future execution plan. */
  sha256: string;
  counts: { logicalKeys: number; brands: number; records: number; languageValues: number; tags: number; bytes: number };
  brands: Brand[];
  tags: string[];
  duplicateBrandIdsRemoved: string[];
  duplicateTagsRemoved: string[];
  validity: { schema: "VALID"; repositoryCollision: "NOT_CHECKED_BY_BUILDER"; remoteApi: "NOT_CHECKED" };
}

export type BuildResult = BuiltPayload | { ok: false; issues: PayloadIssue[]; tagErrors: TagRejection[] };

// Control characters other than TAB/LF/CR are rejected in values; line breaks are legitimate content and are JSON-escaped.
// eslint-disable-next-line no-control-regex
const VALUE_CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

function checkValue(v: unknown, code: "MISSING_TR" | "MISSING_EN", i: number, issues: PayloadIssue[]): void {
  if (typeof v !== "string" || v.trim().length === 0) issues.push({ code, detail: `entry ${i}: ${code === "MISSING_TR" ? "Turkish" : "English"} value is missing or blank`, index: i });
  else if (!isWellFormedText(v)) issues.push({ code: "MALFORMED_UNICODE", detail: `entry ${i}: value contains unpaired surrogates`, index: i });
  else if (VALUE_CONTROL.test(v)) issues.push({ code: "MALFORMED_UNICODE", detail: `entry ${i}: value contains control characters other than tab/line breaks`, index: i });
  else if (v.length > PAYLOAD_LIMITS.maxValueLength) issues.push({ code: "VALUE_TOO_LONG", detail: `entry ${i}: value longer than ${PAYLOAD_LIMITS.maxValueLength} characters`, index: i });
}

export function buildBulkUpsertPayload(input: BuildInput): BuildResult {
  const issues: PayloadIssue[] = [];
  const entries = input.entries;
  if (entries.length === 0) issues.push({ code: "NO_ENTRIES", detail: "at least one localization entry is required" });
  if (entries.length > PAYLOAD_LIMITS.maxEntries) issues.push({ code: "TOO_MANY_ENTRIES", detail: `${entries.length} entries > ${PAYLOAD_LIMITS.maxEntries}` });
  const seen = new Set<string>();
  entries.forEach((e, i) => {
    const key: unknown = e.key;
    if (typeof key !== "string" || key.length === 0 || key.trim().length === 0) issues.push({ code: "EMPTY_KEY", detail: `entry ${i}: key is empty`, index: i });
    else if (key !== key.trim()) issues.push({ code: "KEY_SURROUNDING_WHITESPACE", detail: `entry ${i}: key has surrounding whitespace (keys are never rewritten)`, index: i });
    else if (/[\p{Cc}\p{Cf}]/u.test(key) || !isWellFormedText(key)) issues.push({ code: "KEY_CONTROL_CHARACTER", detail: `entry ${i}: key contains control, invisible or malformed characters`, index: i });
    else if (key.length > PAYLOAD_LIMITS.maxKeyLength) issues.push({ code: "KEY_TOO_LONG", detail: `entry ${i}: key longer than ${PAYLOAD_LIMITS.maxKeyLength}`, index: i });
    else if (seen.has(key)) issues.push({ code: "DUPLICATE_KEY", detail: `entry ${i}: duplicate logical key ${JSON.stringify(key)}`, index: i });
    else seen.add(key);
    checkValue(e.tr, "MISSING_TR", i, issues);
    checkValue(e.en, "MISSING_EN", i, issues);
  });

  const requested = new Set<string>();
  const duplicateBrandIdsRemoved: string[] = [];
  for (const id of input.brandIds) {
    if (!isBrandId(id)) issues.push({ code: "UNKNOWN_BRAND", detail: `unknown brand ${JSON.stringify(id)}` });
    else if (requested.has(id)) duplicateBrandIdsRemoved.push(id);
    else requested.add(id);
  }
  const brands = BRANDS.filter((b) => requested.has(b.id));
  if (requested.size === 0 && !issues.some((x) => x.code === "UNKNOWN_BRAND")) issues.push({ code: "NO_BRANDS", detail: "select at least one brand" });

  const tagCheck = validateTags(input.tags);
  if (!tagCheck.ok) issues.push({ code: "INVALID_TAGS", detail: tagCheck.errors.map((e) => `${e.reason}${e.fragment ? ` (${JSON.stringify(e.fragment)})` : ""}`).join("; ") });
  if (issues.length > 0) return { ok: false, issues, tagErrors: tagCheck.ok ? [] : tagCheck.errors };
  const tags = (tagCheck as { tags: string[] }).tags;

  const lastModifiedId = input.lastModifiedId ?? DEFAULT_LAST_MODIFIED_ID;
  const payload: BulkUpsertRecord[] = [];
  const recordIds = new Set<string>();
  for (const e of entries) {
    for (const b of brands) {
      const id = `${e.key}\u0000${b.tenantId}\u0000${b.storeId}`;
      if (recordIds.has(id)) return { ok: false, issues: [{ code: "DUPLICATE_RECORD", detail: `duplicate (key, tenantId, storeId) for ${JSON.stringify(e.key)}` }], tagErrors: [] };
      recordIds.add(id);
      // Fresh arrays per record: no shared references between records or with the input.
      payload.push({ key: e.key, storeId: b.storeId, tenantId: b.tenantId, lastModifiedId, tag: [...tags], values: [{ value: e.tr, languageCode: "tr" }, { value: e.en, languageCode: "en" }] });
    }
  }
  const json = JSON.stringify(payload, null, 2);
  const bytes = Buffer.byteLength(json, "utf8");
  if (bytes > PAYLOAD_LIMITS.maxPayloadBytes) return { ok: false, issues: [{ code: "PAYLOAD_TOO_LARGE", detail: `${bytes} bytes > ${PAYLOAD_LIMITS.maxPayloadBytes}` }], tagErrors: [] };
  return {
    ok: true,
    payload,
    json,
    sha256: createHash("sha256").update(json, "utf8").digest("hex"),
    counts: { logicalKeys: entries.length, brands: brands.length, records: payload.length, languageValues: payload.length * 2, tags: tags.length, bytes },
    brands: brands.map((b) => ({ ...b })),
    tags: [...tags],
    duplicateBrandIdsRemoved,
    duplicateTagsRemoved: (tagCheck as { duplicatesRemoved: string[] }).duplicatesRemoved,
    validity: { schema: "VALID", repositoryCollision: "NOT_CHECKED_BY_BUILDER", remoteApi: "NOT_CHECKED" },
  };
}
