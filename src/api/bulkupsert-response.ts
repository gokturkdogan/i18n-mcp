/**
 * Parser for the ACTUAL bulkupsert success response (owner-supplied contract, activation milestone; API_CONTRACT §2.3).
 *
 *   { "data": { "upsertedDataList": [ { "key", "storeId", "tenantId", "createTime", "lastModifiedId", "tags": [..],
 *                                        "values": [ { "value", "languageCode", "id" } ], "id" } ] },
 *     "isSuccess": true }
 *
 * Used for BOTH the direct submission response and a response pasted by the developer after a manual submission, always
 * against the exact immutable payload of the operation. A complete success requires `isSuccess === true`, an array
 * `data.upsertedDataList`, exactly one returned record per expected key × tenantId × storeId (order is irrelevant),
 * no unexpected record, and the expected Turkish and English values per languageCode. The request field is `tag`, the
 * response field is `tags` (compared as a set when present). `id`, language ids, `createTime` and `lastModifiedId` are
 * retained as metadata only; a default `createTime` is accepted and nothing distinguishes created from updated records
 * (upsert is accepted). A response that returns only some languages is a COVERAGE LIMITATION, never filled in. Nothing
 * here sends a request. The error-response schema is unknown: anything that is not a complete success is INCOMPLETE
 * (some records unproven), NOT_SUCCESS (`isSuccess: false`) or MALFORMED — never success.
 */

export interface ExpectedUpsertRecord {
  key: string;
  tenantId: number;
  storeId: number;
  tr: string;
  en: string;
  tags: readonly string[];
}

export const UPSERT_RECORD_STATES = ["CONFIRMED", "MISSING_IN_RESPONSE", "DUPLICATE_IN_RESPONSE", "VALUE_MISMATCH", "LANGUAGE_NOT_RETURNED", "TAG_MISMATCH"] as const;
export type UpsertRecordState = (typeof UPSERT_RECORD_STATES)[number];

export interface UpsertRecordResult {
  key: string;
  tenantId: number;
  storeId: number;
  state: UpsertRecordState;
  detail: string;
  /** Response metadata (never required, never trusted for anything else). */
  remoteId: string | null;
}

export interface UpsertResponseAnalysis {
  outcome: "CONFIRMED" | "INCOMPLETE" | "NOT_SUCCESS" | "MALFORMED";
  isSuccess: boolean | null;
  records: UpsertRecordResult[];
  unexpected: Array<{ key: string; tenantId: number; storeId: number }>;
  counts: { expected: number; confirmed: number; missing: number; mismatched: number; languageNotReturned: number; duplicates: number; unexpected: number };
  notes: string[];
}

interface ReturnedRecord {
  key: string;
  tenantId: number;
  storeId: number;
  tags: string[] | null;
  values: Array<{ value: string; languageCode: string }>;
  id: string | null;
}

const tuple = (r: { key: string; tenantId: number; storeId: number }): string => `${r.key}\u0000${r.tenantId}\u0000${r.storeId}`;
const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

function readRecord(v: unknown): ReturnedRecord | null {
  if (!isObject(v)) return null;
  const { key, tenantId, storeId, values, tags, id } = v;
  if (typeof key !== "string" || !Number.isInteger(tenantId) || !Number.isInteger(storeId) || !Array.isArray(values)) return null;
  if (tags !== undefined && tags !== null && !(Array.isArray(tags) && tags.every((t) => typeof t === "string"))) return null;
  const vals: ReturnedRecord["values"] = [];
  for (const x of values) {
    if (!isObject(x) || typeof x.value !== "string" || typeof x.languageCode !== "string") return null;
    vals.push({ value: x.value, languageCode: x.languageCode });
  }
  return { key, tenantId: tenantId as number, storeId: storeId as number, tags: Array.isArray(tags) ? tags.map(String) : null, values: vals, id: typeof id === "string" ? id : null };
}

export function analyzeBulkUpsertResponse(body: Uint8Array | string, expected: readonly ExpectedUpsertRecord[]): UpsertResponseAnalysis {
  const empty = { expected: expected.length, confirmed: 0, missing: 0, mismatched: 0, languageNotReturned: 0, duplicates: 0, unexpected: 0 };
  const fail = (outcome: "NOT_SUCCESS" | "MALFORMED", isSuccess: boolean | null, note: string): UpsertResponseAnalysis => ({
    outcome,
    isSuccess,
    records: expected.map((e) => ({ key: e.key, tenantId: e.tenantId, storeId: e.storeId, state: "MISSING_IN_RESPONSE", detail: "not confirmed by the response", remoteId: null })),
    unexpected: [],
    counts: { ...empty, missing: expected.length },
    notes: [note],
  });
  let text: string;
  try {
    text = typeof body === "string" ? body : new TextDecoder("utf-8", { fatal: true }).decode(body);
  } catch {
    return fail("MALFORMED", null, "the response is not valid UTF-8");
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return fail("MALFORMED", null, "the response is not valid JSON");
  }
  if (!isObject(data)) return fail("MALFORMED", null, "the response is not a JSON object");
  if (data.isSuccess === false) return fail("NOT_SUCCESS", false, "isSuccess is false (the error schema is unknown: whether anything was applied is not established)");
  if (data.isSuccess !== true) return fail("MALFORMED", null, "isSuccess is missing or not a boolean");
  const list = isObject(data.data) ? data.data.upsertedDataList : undefined;
  if (!Array.isArray(list)) return fail("MALFORMED", true, "data.upsertedDataList is missing or not an array");
  const returned: ReturnedRecord[] = [];
  for (const item of list) {
    const r = readRecord(item);
    if (!r) return fail("MALFORMED", true, "an upsertedDataList entry does not match the documented record shape");
    returned.push(r);
  }
  const byTuple = new Map<string, ReturnedRecord[]>();
  for (const r of returned) byTuple.set(tuple(r), [...(byTuple.get(tuple(r)) ?? []), r]);
  const expectedTuples = new Set(expected.map(tuple));
  const notes: string[] = [];
  const records: UpsertRecordResult[] = expected.map((e) => {
    const rows = byTuple.get(tuple(e)) ?? [];
    const out = (state: UpsertRecordState, detail: string, remoteId: string | null = null): UpsertRecordResult => ({ key: e.key, tenantId: e.tenantId, storeId: e.storeId, state, detail, remoteId });
    if (rows.length === 0) return out("MISSING_IN_RESPONSE", "no returned record for this key, tenantId and storeId");
    if (rows.length > 1) return out("DUPLICATE_IN_RESPONSE", `${rows.length} returned records for the same key, tenantId and storeId (ambiguous)`);
    const r = rows[0] as ReturnedRecord;
    const langs = new Map<string, string[]>();
    for (const v of r.values) langs.set(v.languageCode, [...(langs.get(v.languageCode) ?? []), v.value]);
    const check = (code: "tr" | "en", want: string): "OK" | "MISSING" | "MISMATCH" => {
      const got = langs.get(code);
      if (!got) return "MISSING";
      return got.length === 1 && got[0] === want ? "OK" : "MISMATCH";
    };
    const tr = check("tr", e.tr);
    const en = check("en", e.en);
    if (tr === "MISMATCH" || en === "MISMATCH") return out("VALUE_MISMATCH", `${tr === "MISMATCH" ? "Turkish" : ""}${tr === "MISMATCH" && en === "MISMATCH" ? " and " : ""}${en === "MISMATCH" ? "English" : ""} value differs from the payload (or is ambiguous)`, r.id);
    if (r.tags !== null) {
      const want = new Set(e.tags);
      const got = new Set(r.tags);
      if (want.size !== got.size || [...want].some((t) => !got.has(t))) return out("TAG_MISMATCH", "returned tags differ from the requested tag set", r.id);
    }
    if (tr === "MISSING" || en === "MISSING") return out("LANGUAGE_NOT_RETURNED", `the response does not return the ${tr === "MISSING" && en === "MISSING" ? "Turkish and English values" : tr === "MISSING" ? "Turkish value" : "English value"} (response coverage limitation; not filled in)`, r.id);
    return out("CONFIRMED", "returned by the response with the expected Turkish and English values", r.id);
  });
  const unexpected = returned.filter((r) => !expectedTuples.has(tuple(r))).map((r) => ({ key: r.key, tenantId: r.tenantId, storeId: r.storeId }));
  if (unexpected.length) notes.push(`${unexpected.length} returned record(s) were not part of the payload`);
  const n = (s: UpsertRecordState): number => records.filter((r) => r.state === s).length;
  const counts = { expected: records.length, confirmed: n("CONFIRMED"), missing: n("MISSING_IN_RESPONSE"), mismatched: n("VALUE_MISMATCH") + n("TAG_MISMATCH"), languageNotReturned: n("LANGUAGE_NOT_RETURNED"), duplicates: n("DUPLICATE_IN_RESPONSE"), unexpected: unexpected.length };
  if (counts.languageNotReturned) notes.push("some records were returned without every requested language: the response does not prove those values (not filled in, no extra request)");
  const complete = counts.confirmed === counts.expected && counts.expected > 0 && unexpected.length === 0;
  return { outcome: complete ? "CONFIRMED" : "INCOMPLETE", isSuccess: true, records, unexpected, counts, notes };
}
