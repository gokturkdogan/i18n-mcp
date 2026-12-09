import { describe, expect, it } from "vitest";
import { analyzeBulkUpsertResponse, type ExpectedUpsertRecord } from "../../src/api/bulkupsert-response.js";

/**
 * Parser for the owner-supplied bulkupsert success response (activation milestone). The first test uses the owner's
 * example VERBATIM; two-language responses below are SYNTHETIC (the real two-language shape is unverified).
 */

const OWNER_EXAMPLE = `{
  "data": {
    "upsertedDataList": [
      {
        "key": "deneme125",
        "storeId": 1,
        "tenantId": 2,
        "createTime": "0001-01-01T00:00:00",
        "lastModifiedId": 0,
        "tags": [
          "cop_locales"
        ],
        "values": [
          {
            "value": "deneme",
            "languageCode": "tr",
            "id": "6b1932f53e0b3e9d5235cf99"
          }
        ],
        "id": "6b1932f59d13aa5722fab71d"
      }
    ]
  },
  "isSuccess": true
}`;

const E = (key: string, tenantId: number, storeId: number, tr = `TR ${key}`, en = `EN ${key}`): ExpectedUpsertRecord => ({ key, tenantId, storeId, tr, en, tags: ["atlas", "cop_locales"] });
const row = (e: ExpectedUpsertRecord, over: Record<string, unknown> = {}) => ({ key: e.key, storeId: e.storeId, tenantId: e.tenantId, createTime: "0001-01-01T00:00:00", lastModifiedId: 0, tags: ["cop_locales", "atlas"], values: [{ value: e.tr, languageCode: "tr", id: "a" }, { value: e.en, languageCode: "en", id: "b" }], id: `id-${e.key}-${e.tenantId}-${e.storeId}`, ...over });
const body = (rows: unknown[], isSuccess: unknown = true) => JSON.stringify({ data: { upsertedDataList: rows }, isSuccess });
const expected = [E("k.a.one", 1, 1), E("k.a.one", 2, 3), E("k.a.two", 1, 1), E("k.a.two", 2, 3)];

describe("Owner-supplied bulkupsert response contract (AC-132)", () => {
  it("AC-132 the owner's example parses: the single returned record matches by key/tenant/store; a TR-only response for a TR+EN request is a coverage limitation, never filled in", () => {
    const trOnly = analyzeBulkUpsertResponse(OWNER_EXAMPLE, [{ key: "deneme125", tenantId: 2, storeId: 1, tr: "deneme", en: "trial", tags: ["cop_locales"] }]);
    expect(trOnly).toMatchObject({ outcome: "INCOMPLETE", isSuccess: true, counts: { expected: 1, confirmed: 0, languageNotReturned: 1 } });
    expect(trOnly.records[0]).toMatchObject({ state: "LANGUAGE_NOT_RETURNED", remoteId: "6b1932f59d13aa5722fab71d" });
    expect(trOnly.notes.join(" ")).toMatch(/not filled in/);
  });

  it("AC-132 complete two-language response (synthetic): every key × brand confirmed regardless of order; tags compared as a set (request `tag`, response `tags`); default createTime and updates accepted", () => {
    const a = analyzeBulkUpsertResponse(body([...expected].reverse().map((e) => row(e))), expected);
    expect(a).toMatchObject({ outcome: "CONFIRMED", counts: { expected: 4, confirmed: 4, unexpected: 0 } });
    expect(analyzeBulkUpsertResponse(body(expected.map((e) => row(e, { tags: undefined }))), expected).outcome).toBe("CONFIRMED");
    expect(analyzeBulkUpsertResponse(body(expected.map((e) => row(e, { tags: ["atlas"] }))), expected).records[0]?.state).toBe("TAG_MISMATCH");
  });

  it("AC-132 missing, wrong tenant/store, duplicate, unexpected, TR or EN mismatch and missing language are never complete", () => {
    const missing = analyzeBulkUpsertResponse(body(expected.slice(1).map((e) => row(e))), expected);
    expect(missing).toMatchObject({ outcome: "INCOMPLETE", counts: { confirmed: 3, missing: 1 } });
    const wrongStore = analyzeBulkUpsertResponse(body(expected.map((e) => (e.tenantId === 2 ? row(e, { storeId: 99 }) : row(e)))), expected);
    expect(wrongStore).toMatchObject({ outcome: "INCOMPLETE", counts: { missing: 2, unexpected: 2 } });
    const dup = analyzeBulkUpsertResponse(body([...expected.map((e) => row(e)), row(expected[0] as ExpectedUpsertRecord)]), expected);
    expect(dup.records[0]?.state).toBe("DUPLICATE_IN_RESPONSE");
    expect(dup.outcome).toBe("INCOMPLETE");
    const extra = analyzeBulkUpsertResponse(body([...expected.map((e) => row(e)), row(E("k.unrelated", 1, 1))]), expected);
    expect(extra).toMatchObject({ outcome: "INCOMPLETE", counts: { confirmed: 4, unexpected: 1 } });
    const tr = analyzeBulkUpsertResponse(body(expected.map((e, i) => (i === 0 ? row(e, { values: [{ value: "Başka", languageCode: "tr" }, { value: e.en, languageCode: "en" }] }) : row(e)))), expected);
    expect(tr.records[0]).toMatchObject({ state: "VALUE_MISMATCH", detail: expect.stringMatching(/Turkish/) as unknown });
    const en = analyzeBulkUpsertResponse(body(expected.map((e, i) => (i === 1 ? row(e, { values: [{ value: e.tr, languageCode: "tr" }, { value: "Other", languageCode: "en" }] }) : row(e)))), expected);
    expect(en.records[1]).toMatchObject({ state: "VALUE_MISMATCH", detail: expect.stringMatching(/English/) as unknown });
    const noEn = analyzeBulkUpsertResponse(body(expected.map((e) => row(e, { values: [{ value: e.tr, languageCode: "tr" }] }))), expected);
    expect(noEn).toMatchObject({ outcome: "INCOMPLETE", counts: { languageNotReturned: 4 } });
  });

  it("AC-132 isSuccess false / missing, invalid JSON or UTF-8, missing upsertedDataList and malformed entries are NOT_SUCCESS or MALFORMED (no error schema is invented)", () => {
    expect(analyzeBulkUpsertResponse(body(expected.map((e) => row(e)), false), expected)).toMatchObject({ outcome: "NOT_SUCCESS", isSuccess: false });
    expect(analyzeBulkUpsertResponse(JSON.stringify({ data: { upsertedDataList: [] } }), expected).outcome).toBe("MALFORMED");
    expect(analyzeBulkUpsertResponse("{not json", expected).outcome).toBe("MALFORMED");
    expect(analyzeBulkUpsertResponse(new Uint8Array([0xff, 0xfe, 0x00]), expected).outcome).toBe("MALFORMED");
    expect(analyzeBulkUpsertResponse(JSON.stringify({ isSuccess: true, data: {} }), expected).outcome).toBe("MALFORMED");
    expect(analyzeBulkUpsertResponse(body([{ key: 1 }]), expected).outcome).toBe("MALFORMED");
    expect(analyzeBulkUpsertResponse("[]", expected).outcome).toBe("MALFORMED");
  });
});
