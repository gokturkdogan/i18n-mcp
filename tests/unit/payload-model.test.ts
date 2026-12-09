import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { BRAND_IDS, BRANDS } from "../../src/brands/registry.js";
import { DIAGNOSTIC_BRANDS } from "../../src/diagnostics/brand-fixture.js";
import { buildBulkUpsertPayload, PAYLOAD_LIMITS, DEFAULT_LAST_MODIFIED_ID, type BuiltPayload, type LocalizationEntry } from "../../src/payload/builder.js";
import { assessEndpoint, DEFAULT_LOCALIZATION_ENDPOINT, effectiveAllowlist, validateEndpointSyntax } from "../../src/payload/endpoint.js";
import { approvalImpact, computePlanFingerprint, type ExecutionPlanInput } from "../../src/payload/plan-identity.js";
import { addTagsFromInput, removeTag, tagLimits, validateTags } from "../../src/payload/tags.js";
import { blockedAttempts } from "../setup/network-guard.js";
import { PROJECT_ROOT } from "../helpers/harness.js";

const DISCOVER: LocalizationEntry = { key: "productDetailDiscover", tr: "Keşfet", en: "Discover" };

function built(input: Parameters<typeof buildBulkUpsertPayload>[0]): BuiltPayload {
  const r = buildBulkUpsertPayload(input);
  if (!r.ok) throw new Error(JSON.stringify(r.issues));
  return r;
}

describe("REQ-BRAND-001…003 single authoritative brand registry", () => {
  it("matches BRAND_REGISTRY.md §2 exactly; diagnostics reuse the same object (no duplicate registry)", () => {
    const doc = readFileSync(resolve(PROJECT_ROOT, "docs/BRAND_REGISTRY.md"), "utf8");
    const rows = [...doc.matchAll(/^\| (\d) \| `([a-z-]+)` \| ([^|]+) \| (\d+) \| (\d+) \|$/gm)].map((m) => ({ id: m[2], displayName: (m[3] as string).trim(), tenantId: Number(m[4]), storeId: Number(m[5]) }));
    expect(BRANDS).toEqual(rows);
    expect(DIAGNOSTIC_BRANDS).toBe(BRANDS);
    expect(Object.isFrozen(BRANDS) && BRANDS.every((b) => Object.isFrozen(b))).toBe(true);
    expect(new Set(BRANDS.map((b) => `${b.tenantId}/${b.storeId}`)).size).toBe(5);
    expect(BRANDS.filter((b) => b.storeId === 1).map((b) => [b.id, b.tenantId])).toEqual([["beymen", 1], ["divarese", 2]]);
  });
});

describe("PHASE 03.1 dynamic tag model", () => {
  it("defaults to atlas; parses whitespace- and comma-separated input; preserves casing, underscores and hyphens", () => {
    expect(tagLimits().defaultTags).toEqual(["atlas"]);
    expect(addTagsFromInput(["atlas"], "cop_locales").tags).toEqual(["atlas", "cop_locales"]);
    expect(addTagsFromInput([], "atlas cop_locales").tags).toEqual(["atlas", "cop_locales"]);
    expect(addTagsFromInput([], "atlas,cop_locales").tags).toEqual(["atlas", "cop_locales"]);
    expect(addTagsFromInput([], "  atlas , cop_locales\tCheckout-V2 ,, ").tags).toEqual(["atlas", "cop_locales", "Checkout-V2"]);
    expect(addTagsFromInput([], "Atlas atlas").tags).toEqual(["Atlas", "atlas"]); // case-sensitive, never rewritten
  });

  it("removes duplicates (reported), ignores empty input, supports removing the default tag", () => {
    const r = addTagsFromInput(["atlas"], "atlas atlas x");
    expect(r.tags).toEqual(["atlas", "x"]);
    expect(r.rejected).toEqual([{ fragment: "atlas", reason: "DUPLICATE" }, { fragment: "atlas", reason: "DUPLICATE" }]);
    expect(addTagsFromInput(["atlas"], "   ,  ")).toEqual({ tags: ["atlas"], added: [], rejected: [] });
    expect(removeTag(["atlas", "cop_locales"], "atlas")).toEqual(["cop_locales"]);
    expect(removeTag(["atlas"], "atlas")).toEqual([]);
  });

  it("rejects control/invisible characters and enforces limits without rewriting values", () => {
    expect(addTagsFromInput([], "ok bad\u0000tag").rejected).toEqual([{ fragment: "bad\u0000tag", reason: "CONTROL_OR_INVISIBLE_CHARACTER" }]);
    expect(addTagsFromInput([], "﻿atlas").rejected[0]?.reason).toBe("CONTROL_OR_INVISIBLE_CHARACTER");
    expect(addTagsFromInput([], "a‮b").rejected[0]?.reason).toBe("CONTROL_OR_INVISIBLE_CHARACTER");
    expect(addTagsFromInput([], "x".repeat(101)).rejected[0]?.reason).toBe("TOO_LONG");
    const many = addTagsFromInput([], Array.from({ length: 25 }, (_, i) => `t${i}`).join(" "));
    expect(many.tags).toHaveLength(20);
    expect(many.rejected.filter((x) => x.reason === "TOO_MANY_TAGS")).toHaveLength(5);
    expect(addTagsFromInput([], "x".repeat(2001)).tags).toEqual([]);
  });

  it("validates complete tag arrays: one string per tag, never a joined string", () => {
    expect(validateTags(["atlas", "cop_locales"])).toEqual({ ok: true, tags: ["atlas", "cop_locales"], duplicatesRemoved: [] });
    expect(validateTags([" atlas ", "atlas"])).toEqual({ ok: true, tags: ["atlas"], duplicatesRemoved: ["atlas"] });
    expect(validateTags(["atlas,cop_locales"])).toMatchObject({ ok: false, errors: [{ reason: "CONTAINS_SEPARATOR" }] });
    expect(validateTags(["atlas cop"])).toMatchObject({ ok: false, errors: [{ reason: "CONTAINS_SEPARATOR" }] });
    expect(validateTags([])).toMatchObject({ ok: false, errors: [{ reason: "EMPTY" }] });
    expect(validateTags([""])).toMatchObject({ ok: false, errors: [{ reason: "EMPTY" }] });
    expect(validateTags(["﻿atlas"])).toMatchObject({ ok: false, errors: [{ reason: "CONTROL_OR_INVISIBLE_CHARACTER" }] });
  });
});

describe("PHASE 03.1 pure bulkupsert payload builder (API_CONTRACT §2)", () => {
  it("one key × Beymen + Network with two tags produces the owner's example exactly", () => {
    const r = built({ entries: [DISCOVER], brandIds: ["network", "beymen"], tags: ["atlas", "cop_locales"] });
    expect(r.payload).toEqual([
      { key: "productDetailDiscover", storeId: 1, tenantId: 1, lastModifiedId: 0, tag: ["atlas", "cop_locales"], values: [{ value: "Keşfet", languageCode: "tr" }, { value: "Discover", languageCode: "en" }] },
      { key: "productDetailDiscover", storeId: 3, tenantId: 2, lastModifiedId: 0, tag: ["atlas", "cop_locales"], values: [{ value: "Keşfet", languageCode: "tr" }, { value: "Discover", languageCode: "en" }] },
    ]);
    expect(r.json).toBe(JSON.stringify(r.payload, null, 2));
    expect(JSON.parse(r.json)).toEqual(r.payload); // the export IS the array, no wrapper
    expect(Object.keys(r.payload[0] as object)).toEqual(["key", "storeId", "tenantId", "lastModifiedId", "tag", "values"]);
    expect(Object.keys(r.payload[0]?.values[0] as object)).toEqual(["value", "languageCode"]);
    expect(r.json).not.toMatch(/scope|repository|endpoint|http|status|diagnostic/i);
    expect(r.counts).toMatchObject({ logicalKeys: 1, brands: 2, records: 2, languageValues: 4, tags: 2 });
    expect(DEFAULT_LAST_MODIFIED_ID).toBe(0); // owner decision (activation brief §4.4)
  });

  it("K × B records and 2 values each; Beymen and Divarese stay distinct; registry order regardless of selection order", () => {
    const entries = [DISCOVER, { key: "cartFreeShipping", tr: "Ücretsiz Kargo", en: "Free Shipping" }, { key: "c", tr: "Ç", en: "C" }];
    const all = built({ entries, brandIds: [...BRAND_IDS].reverse(), tags: ["atlas"] });
    expect(all.counts).toMatchObject({ logicalKeys: 3, brands: 5, records: 15, languageValues: 30 });
    expect(all.payload.slice(0, 5).map((p) => `${p.tenantId}/${p.storeId}`)).toEqual(["1/1", "1/2", "1/6", "2/3", "2/1"]);
    expect(new Set(all.payload.map((p) => `${p.key}|${p.tenantId}|${p.storeId}`)).size).toBe(15);
    expect(all.payload.every((p) => p.tag.length === 1 && p.tag[0] === "atlas")).toBe(true);
    const bd = built({ entries: [DISCOVER], brandIds: ["divarese", "beymen"], tags: ["atlas"] });
    expect(bd.payload.map((p) => [p.tenantId, p.storeId])).toEqual([[1, 1], [2, 1]]);
    expect(built({ entries: [DISCOVER], brandIds: ["beymen"], tags: ["atlas"] }).counts.records).toBe(1);
  });

  it("is deterministic, does not mutate inputs and shares no references between records", () => {
    const entries = [{ ...DISCOVER }];
    const brandIds = ["beymen", "network"];
    const tags = ["atlas", "x"];
    const snapshot = JSON.stringify({ entries, brandIds, tags });
    const a = built({ entries, brandIds, tags });
    const b = built({ entries, brandIds, tags });
    expect(a.json).toBe(b.json);
    expect(a.sha256).toBe(b.sha256);
    expect(JSON.stringify({ entries, brandIds, tags })).toBe(snapshot);
    a.payload[0]?.tag.push("mutated");
    expect(a.payload[1]?.tag).toEqual(["atlas", "x"]);
    expect(tags).toEqual(["atlas", "x"]);
  });

  it("preserves Unicode exactly and escapes quotes and line breaks as valid JSON", () => {
    const entry = { key: "quoteKey", tr: 'İçerik "özel"\nikinci satır — ğüşöç 😀', en: 'Content "special"\r\nsecond line\t✓' };
    const r = built({ entries: [entry], brandIds: ["beymen"], tags: ["atlas"] });
    expect((JSON.parse(r.json) as Array<{ values: unknown }>)[0]?.values).toEqual([{ value: entry.tr, languageCode: "tr" }, { value: entry.en, languageCode: "en" }]);
    expect(r.json).toContain('\\"özel\\"\\nikinci');
    expect(r.json).toContain("😀");
  });

  it("rejects duplicates, empty/whitespace keys, missing translations, malformed text, unknown brands and invalid tags — never repairs", () => {
    const issues = (input: Parameters<typeof buildBulkUpsertPayload>[0]) => {
      const r = buildBulkUpsertPayload(input);
      return r.ok ? [] : r.issues.map((i) => i.code);
    };
    const base = { brandIds: ["beymen"], tags: ["atlas"] };
    expect(issues({ ...base, entries: [DISCOVER, { ...DISCOVER, en: "Other" }] })).toEqual(["DUPLICATE_KEY"]);
    expect(issues({ ...base, entries: [{ ...DISCOVER, key: "" }] })).toEqual(["EMPTY_KEY"]);
    expect(issues({ ...base, entries: [{ ...DISCOVER, key: " key" }] })).toEqual(["KEY_SURROUNDING_WHITESPACE"]);
    expect(issues({ ...base, entries: [{ ...DISCOVER, key: "a\nb" }] })).toEqual(["KEY_CONTROL_CHARACTER"]);
    expect(issues({ ...base, entries: [{ ...DISCOVER, en: "" }] })).toEqual(["MISSING_EN"]);
    expect(issues({ ...base, entries: [{ ...DISCOVER, tr: "   " }] })).toEqual(["MISSING_TR"]);
    expect(issues({ ...base, entries: [{ ...DISCOVER, en: "bad\ud800" }] })).toEqual(["MALFORMED_UNICODE"]);
    expect(issues({ ...base, entries: [{ ...DISCOVER, en: "nul\u0000" }] })).toEqual(["MALFORMED_UNICODE"]);
    expect(issues({ ...base, entries: [] })).toEqual(["NO_ENTRIES"]);
    expect(issues({ entries: [DISCOVER], brandIds: [], tags: ["atlas"] })).toEqual(["NO_BRANDS"]);
    expect(issues({ entries: [DISCOVER], brandIds: ["beymen", "acme"], tags: ["atlas"] })).toEqual(["UNKNOWN_BRAND"]);
    expect(issues({ entries: [DISCOVER], brandIds: ["beymen"], tags: [] })).toEqual(["INVALID_TAGS"]);
    expect(issues({ entries: [DISCOVER], brandIds: ["beymen"], tags: ["atlas,cop_locales"] })).toEqual(["INVALID_TAGS"]);
    const dup = built({ entries: [DISCOVER], brandIds: ["beymen", "beymen"], tags: ["atlas", "atlas"] });
    expect(dup).toMatchObject({ counts: { records: 1 }, duplicateBrandIdsRemoved: ["beymen"], duplicateTagsRemoved: ["atlas"] });
  });

  it("enforces documented limits without silent truncation", () => {
    const many = Array.from({ length: PAYLOAD_LIMITS.maxEntries + 1 }, (_, i) => ({ key: `k${i}`, tr: "a", en: "b" }));
    const r = buildBulkUpsertPayload({ entries: many, brandIds: ["beymen"], tags: ["atlas"] });
    expect(r.ok ? [] : r.issues.map((i) => i.code)).toContain("TOO_MANY_ENTRIES");
    expect(buildBulkUpsertPayload({ entries: [{ key: "k".repeat(513), tr: "a", en: "b" }], brandIds: ["beymen"], tags: ["atlas"] })).toMatchObject({ ok: false, issues: [{ code: "KEY_TOO_LONG" }] });
    expect(buildBulkUpsertPayload({ entries: [{ key: "k", tr: "a".repeat(4001), en: "b" }], brandIds: ["beymen"], tags: ["atlas"] })).toMatchObject({ ok: false, issues: [{ code: "VALUE_TOO_LONG" }] });
    const big = Array.from({ length: 1000 }, (_, i) => ({ key: `key${i}`, tr: "ş".repeat(3000), en: "e".repeat(3000) }));
    expect(buildBulkUpsertPayload({ entries: big, brandIds: [...BRAND_IDS], tags: ["atlas"] })).toMatchObject({ ok: false, issues: [{ code: "PAYLOAD_TOO_LARGE" }] });
  });
});

describe("PHASE 03.1 endpoint model: syntax ≠ allowlist ≠ execution approval", () => {
  it("keeps the exact owner-provided default (capitalization and path)", () => {
    expect(DEFAULT_LOCALIZATION_ENDPOINT).toBe("http://test.internal.api.beymen.com/localization-api/api/Localization/bulkupsert");
    const a = assessEndpoint(DEFAULT_LOCALIZATION_ENDPOINT, effectiveAllowlist([]));
    expect(a).toMatchObject({ isDefault: true, locallyAllowlisted: true, approvedForLiveExecution: false, networkActivity: "none", syntax: { status: "VALID_SYNTAX", canonical: DEFAULT_LOCALIZATION_ENDPOINT, canonicalDiffersFromInput: false } });
    expect((a.syntax as { warnings: string[] }).warnings[0]).toMatch(/plain HTTP/);
  });

  it("accepts http/https syntax but only allowlists locally configured destinations; nothing is ever approved", () => {
    const custom = "https://localization.example.invalid/api/Localization/bulkupsert";
    expect(assessEndpoint(custom, effectiveAllowlist([]))).toMatchObject({ syntax: { status: "VALID_SYNTAX", scheme: "https" }, locallyAllowlisted: false, approvedForLiveExecution: false });
    expect(assessEndpoint(custom, effectiveAllowlist([custom]))).toMatchObject({ locallyAllowlisted: true, approvedForLiveExecution: false });
    expect(validateEndpointSyntax("http://LOCALHOST:8080/x")).toMatchObject({ status: "VALID_SYNTAX", canonical: "http://localhost:8080/x", canonicalDiffersFromInput: true });
    expect(validateEndpointSyntax("")).toEqual({ status: "EMPTY" });
  });

  it.each([
    ["ftp://host/x", /unsupported scheme/],
    ["file:///etc/passwd", /unsupported scheme/],
    ["javascript:alert(1)", /unsupported scheme/],
    ["http://user:pw@host/x", /credentials/],
    ["http://@host/x", /credentials/],
    ["http://host/x#frag", /fragment/],
    ["http://host/x#", /fragment/],
    [" http://host/x", /whitespace/],
    ["http://host/a b", /whitespace/],
    ["http://host/\u0000", /control/],
    ["http://host\\x", /backslash/],
    ["http:host/x", /followed by \/\//],
    ["host/x", /not an absolute URL/],
    ["http://", /not a parseable URL|missing host/],
    [`http://h/${"a".repeat(2050)}`, /longer than/],
  ])("rejects %j", (input, reason) => {
    const r = validateEndpointSyntax(input);
    expect(r.status).toBe("INVALID");
    expect((r as { reasons: string[] }).reasons.join(" ")).toMatch(reason);
  });

  it("performs no network activity (DNS, connection) while validating", () => {
    const before = blockedAttempts.length;
    for (const u of [DEFAULT_LOCALIZATION_ENDPOINT, "https://example.invalid/x", "http://10.0.0.1/x"]) assessEndpoint(u, effectiveAllowlist([]));
    expect(blockedAttempts.length).toBe(before);
  });
});

describe("PHASE 03.1 future execution-plan identity (approval invalidation)", () => {
  const plan: ExecutionPlanInput = { workflowMode: "DIRECT_API_SUBMISSION", scopeId: "s", profileId: "p", entries: [DISCOVER], brandIds: ["beymen"], tags: ["atlas"], payloadSha256: "h", endpoint: DEFAULT_LOCALIZATION_ENDPOINT, sourcePatchId: "patch" };
  const fp = computePlanFingerprint(plan);

  it.each([
    ["endpoint (body identical)", { endpoint: "https://other.example.invalid/x" }],
    ["brands", { brandIds: ["beymen", "network"] }],
    ["tags", { tags: ["atlas", "cop_locales"] }],
    ["translation value", { entries: [{ ...DISCOVER, en: "Explore" }] }],
    ["key", { entries: [{ ...DISCOVER, key: "otherKey" }] }],
    ["payload identity", { payloadSha256: "h2" }],
    ["workflow mode", { workflowMode: "MANUAL_EXPORT" as const }],
    ["scope", { scopeId: "s2" }],
    ["profile", { profileId: "p2" }],
    ["source patch", { sourcePatchId: "patch2" }],
  ])("a change of %s invalidates a plan-bound approval", (_name, patch) => {
    expect(approvalImpact(fp, computePlanFingerprint({ ...plan, ...patch }))).toBe("INVALIDATED");
  });

  it("is deterministic; the endpoint is not bound in manual export mode", () => {
    expect(approvalImpact(fp, computePlanFingerprint({ ...plan }))).toBe("UNCHANGED");
    expect(approvalImpact(null, fp)).toBe("NO_PRIOR_PLAN");
    const manual = { ...plan, workflowMode: "MANUAL_EXPORT" as const };
    expect(computePlanFingerprint(manual)).toBe(computePlanFingerprint({ ...manual, endpoint: "https://other.example.invalid/x" }));
  });
});
