import tsDefault from "typescript";
import type * as TS from "typescript";
import { describe, expect, it } from "vitest";
import type { DiscoveredFile } from "../../src/intel/inventory.js";
import { buildKeyIndex } from "../../src/intel/key-index.js";
import { discoverRules, type RuleRecord } from "../../src/intel/rules.js";
import type { DraftCandidate, DraftEntry } from "../../src/draft/model.js";
import { draftStatusOf, emptyEntry, foldKey, structuralChecks, validateProposals, type Proposal, type ReservationHolder } from "../../src/draft/validate.js";
import { buildBulkUpsertPayload } from "../../src/payload/builder.js";

const ts = tsDefault as unknown as typeof TS;
const file = (path: string, text: string, category: DiscoveredFile["category"] = "script-source"): DiscoveredFile => ({ path, text, category, gitState: "committed", sha256: "x", byteSize: text.length, stat: { size: text.length, mtimeMs: 0, ino: 0 } });
const index = (files: DiscoveredFile[], extra: Partial<Parameters<typeof buildKeyIndex>[1]> = {}) =>
  buildKeyIndex(ts, { files, excludedRelevant: [], unsupportedMechanisms: () => [], limits: { maxIndexedKeys: 10_000, maxLocationsPerKey: 20, maxDynamicPatterns: 1_000 }, vueOptions: () => ({ nuxtAutoImports: true, vueI18n: true }), ...extra });
const rules = (files: Array<[string, string, DiscoveredFile["category"]]>): Promise<RuleRecord[]> =>
  discoverRules(files.map(([path, text, category]) => ({ path, text, category, sha256: "x", byteSize: text.length })), () => Promise.resolve({ ok: false, status: "NOT_IN_INVENTORY" }), 3);

function cand(id: string, tr: string, path = "app/components/product/ProductDetail.vue", over: Partial<DraftCandidate> = {}): DraftCandidate {
  return {
    candidateId: id,
    candidateFingerprint: `fp-${id}`,
    path,
    adapter: "vue-sfc@1",
    classification: "ADDED",
    kind: "text",
    element: "p",
    attribute: null,
    tr,
    source: { raw: tr, decoded: tr, display: tr, hasEntities: false, preformatted: false, baselineValue: null, range: { start: 0, end: tr.length, startLine: 1, startColumn: 1, endLine: 1, endColumn: tr.length + 1, byteStart: 0, byteEnd: tr.length }, sourceSha256: "s" },
    language: "LIKELY_TURKISH",
    trReview: [],
    context: { component: "ProductDetail", featureHints: ["product"], application: null, frameworks: [], purpose: "text (p)", element: "p", attribute: null, ancestry: "p", sourceExcerpt: "", existingKeysNearby: [], applicableRules: [] },
    ...over,
  };
}

const EXISTING = [
  file("app/components/product/ProductDetail.vue", "<template><h2>{{ t('productDetail.info.title') }}</h2></template>\n<script setup>\nconst { t } = useI18n()\n</script>\n", "template-source"),
  file("app/components/cart/CartSummary.vue", "<template><p>{{ t('cart.summary.freeShipping') }}</p></template>\n<script setup>\nconst { t } = useI18n()\n</script>\n", "template-source"),
  file("app/composables/useBanner.ts", "export const useBanner = (v: string) => { const { t } = useI18n(); return t(`campaign.banner.${v}`) }\n"),
];
const MDC: Array<[string, string, DiscoveredFile["category"]]> = [[".cursor/rules/i18n.mdc", "---\nglobs: app/**/*.{vue,ts}\n---\n- i18n keys use the `feature.subGroup.element` format; each segment camelCase.\n", "cursor-rule"]];

async function run(proposals: Proposal[], opts: { candidates?: DraftCandidate[]; previous?: DraftEntry[]; files?: DiscoveredFile[]; rules?: RuleRecord[]; holder?: (k: string) => ReservationHolder; baseline?: DiscoveredFile[]; baselineIncomplete?: boolean; capacity?: number } = {}) {
  const candidates = opts.candidates ?? [cand("c1", "Ücretsiz Kargo"), cand("c2", "Keşfet", "app/components/campaign/CampaignBanner.vue")];
  return validateProposals({
    draftId: "d1",
    revision: 2,
    candidates,
    previous: opts.previous ?? candidates.map((c) => emptyEntry(c.candidateId)),
    proposals,
    index: index(opts.files ?? EXISTING),
    rules: opts.rules ?? (await rules(MDC)),
    baselineIndex: opts.baseline ? index(opts.baseline) : null,
    baselineIncomplete: opts.baselineIncomplete ?? false,
    holderOf: opts.holder ?? (() => null),
    reservationCapacity: opts.capacity ?? 100,
  });
}
const codes = (o: Awaited<ReturnType<typeof run>>, id: string) => [...new Set(o.entries.find((e) => e.candidateId === id)?.reasons.map((r) => r.code))];
const status = (o: Awaited<ReturnType<typeof run>>, id: string) => o.entries.find((e) => e.candidateId === id)?.status;

describe("REQ-TR-007 key validation (PHASE 05, KEY_TRANSLATION_POLICY §4)", () => {
  it("dot-separated camelCase keys that are new are LOCALLY_VALIDATED with a reservation; semantic naming stays a review item", async () => {
    const o = await run([{ candidateId: "c1", key: "productDetail.shipping.freeShipping", en: "Free Shipping" }]);
    expect(status(o, "c1")).toBe("LOCALLY_VALIDATED");
    expect(o.reserve).toEqual([{ folded: "productdetail.shipping.freeshipping", key: "productDetail.shipping.freeShipping", candidateId: "c1" }]);
    expect(o.entries[0]?.review).toEqual(expect.arrayContaining(["TRANSLATION_SEMANTIC_REVIEW_REQUIRED"]));
    expect(o.entries[0]?.remoteVerification).toBe("NOT_CHECKED");
  });

  it("incorrect casing and non-human-readable names are rejected (no silent renaming)", async () => {
    const o = await run([
      { candidateId: "c1", key: "product.Detail.FreeShipping", en: "Free Shipping" },
      { candidateId: "c2", key: "key1", en: "Discover" },
    ]);
    expect(codes(o, "c1")).toEqual(["NAMING_RULE_VIOLATION"]);
    expect(codes(o, "c2")).toEqual(["KEY_NOT_HUMAN_READABLE"]);
    for (const k of ["text123.label", "localization_928372", "campaign.banner.a1b2c3d4e5f6a7b8", "promo.20261208.title", "x.3f2a9c1e-1111-4abc-8def-123456789abc"]) {
      expect(structuralChecks(cand("c", "Keşfet"), { candidateId: "c", key: k, en: "Discover" }).reject.map((r) => r.code), k).toContain("KEY_NOT_HUMAN_READABLE");
    }
    expect((await run([{ candidateId: "c1", key: "product detail.x", en: "x" }])).entries[0]?.reasons.map((r) => r.code)).toContain("KEY_CONTAINS_WHITESPACE");
  });

  it("a required prefix and a different repository convention are enforced from the repository's own rules", async () => {
    const prefix = await rules([["AGENTS.md", "Translation keys must start with `shop.`.\n", "agents-md"]]);
    expect(codes(await run([{ candidateId: "c1", key: "productDetail.shipping.freeShipping", en: "Free Shipping" }], { rules: prefix }), "c1")).toEqual(["NAMING_RULE_VIOLATION"]);
    expect(status(await run([{ candidateId: "c1", key: "shop.productDetail.freeShipping", en: "Free Shipping" }], { rules: prefix }), "c1")).toBe("LOCALLY_VALIDATED");
    const snake = await rules([["AGENTS.md", "Translation keys use snake_case.\n", "agents-md"]]);
    expect(codes(await run([{ candidateId: "c1", key: "productDetail.freeShipping", en: "Free Shipping" }], { rules: snake }), "c1")).toEqual(["NAMING_RULE_VIOLATION"]);
    expect(status(await run([{ candidateId: "c1", key: "product_detail.free_shipping", en: "Free Shipping" }], { rules: snake }), "c1")).toBe("LOCALLY_VALIDATED");
  });

  it("existing keys are never reused: same file, another component, outside the changed files, same Turkish value", async () => {
    const o = await run([
      { candidateId: "c1", key: "productDetail.info.title", en: "Free Shipping" },
      { candidateId: "c2", key: "cart.summary.freeShipping", en: "Free Shipping" },
    ]);
    expect(codes(o, "c1")).toEqual(["EXISTING_KEY_CONFLICT"]);
    expect(codes(o, "c2")).toEqual(["EXISTING_KEY_CONFLICT"]);
    expect(o.reserve).toEqual([]);
  });

  it("keys present only at HEAD in changed files (removed in the working tree) are not available; unreadable HEAD evidence is unresolved", async () => {
    const baseline = [file("app/components/product/Old.vue", "<template><p>{{ t('productDetail.legacy.freeShipping') }}</p></template>\n<script setup>\nconst { t } = useI18n()\n</script>\n", "template-source")];
    expect(codes(await run([{ candidateId: "c1", key: "productDetail.legacy.freeShipping", en: "Free Shipping" }], { baseline }), "c1")).toEqual(["BASELINE_KEY_EVIDENCE"]);
    expect(codes(await run([{ candidateId: "c1", key: "productDetail.shipping.freeShipping", en: "Free Shipping" }], { baselineIncomplete: true }), "c1")).toEqual(["BASELINE_KEY_EVIDENCE_INCOMPLETE"]);
  });

  it("dynamic overlap, case variants, namespace ambiguity and incomplete coverage are UNRESOLVED — never validated, never reserved", async () => {
    expect(codes(await run([{ candidateId: "c2", key: "campaign.banner.discover", en: "Discover" }]), "c2")).toEqual(["DYNAMIC_KEY_OVERLAP"]);
    expect(codes(await run([{ candidateId: "c1", key: "productDetail.info.Title", en: "Free Shipping" }]), "c1")).toEqual(["NAMING_RULE_VIOLATION", "CASE_OR_NORMALIZATION_VARIANT"]);
    const i18next = [file("src/a.tsx", 'import { useTranslation } from "react-i18next";\nexport const A = () => { const { t } = useTranslation("product"); return t("detail.title"); };\n')];
    const ns = await run([{ candidateId: "c1", key: "detail.title", en: "Title" }], { files: i18next, rules: [] });
    expect(status(ns, "c1")).toBe("REJECTED"); // the same raw key exists (namespace product): conflict
    const ns2 = await run([{ candidateId: "c1", key: "other:detail.title", en: "Title" }], { files: i18next, rules: [] });
    expect(codes(ns2, "c1")).toContain("NAMESPACE_AMBIGUITY");
    const partial = [...EXISTING, file("src/App.svelte", "<p>{$_('x')}</p>", "template-source")];
    const inc = await run([{ candidateId: "c1", key: "productDetail.shipping.freeShipping", en: "Free Shipping" }], { files: partial });
    expect(codes(inc, "c1")).toEqual(["LOCAL_KEY_COVERAGE_INCOMPLETE"]);
    expect(inc.reserve).toEqual([]);
  });

  it("rule applicability that cannot be established is unresolved; no applicable rule is a review item", async () => {
    const agentRequested = await rules([[".cursor/rules/keys.mdc", "---\ndescription: i18n key naming\n---\nTranslation keys use kebab-case.\n", "cursor-rule"]]);
    expect(codes(await run([{ candidateId: "c1", key: "productDetail.freeShipping", en: "Free Shipping" }], { rules: agentRequested }), "c1")).toEqual(["RULE_APPLICABILITY_UNRESOLVED"]);
    const none = await run([{ candidateId: "c1", key: "productDetail.shipping.freeShipping", en: "Free Shipping" }], { rules: [] });
    expect(none.entries[0]?.review).toContain("NO_ENFORCEABLE_NAMING_RULES");
  });

  it("remote NOT_CHECKED (runtime-loaded messages) does not by itself make a key locally uncertain", async () => {
    const files = [...EXISTING, file("app/plugins/i18n.ts", "export default defineNuxtPlugin(async (nuxtApp) => { nuxtApp.$i18n.setLocaleMessage('tr', await load()) })\n")];
    const o = await run([{ candidateId: "c1", key: "productDetail.shipping.freeShipping", en: "Free Shipping" }], { files });
    expect(status(o, "c1")).toBe("LOCALLY_VALIDATED");
    expect(o.entries[0]?.remoteVerification).toBe("NOT_CHECKED");
  });

  it("duplicate new keys: two identical Turkish values get two different keys; the same key twice is rejected (exact and case variant)", async () => {
    const both = await run([
      { candidateId: "c1", key: "productDetail.actions.discover", en: "Discover" },
      { candidateId: "c2", key: "campaign.cta.discover", en: "Discover" },
    ], { candidates: [cand("c1", "Keşfet"), cand("c2", "Keşfet", "app/components/campaign/CampaignBanner.vue")] });
    expect(both.entries.map((e) => `${e.key}:${e.status}`)).toEqual(["productDetail.actions.discover:LOCALLY_VALIDATED", "campaign.cta.discover:LOCALLY_VALIDATED"]);
    const same = await run([
      { candidateId: "c1", key: "productDetail.actions.discover", en: "Discover" },
      { candidateId: "c2", key: "productDetail.actions.Discover", en: "Discover" },
    ]);
    expect([codes(same, "c1"), codes(same, "c2")]).toEqual([["DUPLICATE_NEW_KEY"], ["DUPLICATE_NEW_KEY", "NAMING_RULE_VIOLATION"]]);
  });

  it("reservations: another draft's key is rejected; the own reservation is kept on resubmission; a replaced key is released; capacity is bounded", async () => {
    const other = await run([{ candidateId: "c1", key: "productDetail.shipping.freeShipping", en: "Free Shipping" }], { holder: () => ({ draftId: "d2", candidateId: "x" }) });
    expect(codes(other, "c1")).toEqual(["KEY_RESERVED_BY_ACTIVE_DRAFT"]);
    const held: DraftEntry = { ...emptyEntry("c1"), status: "LOCALLY_VALIDATED", key: "productDetail.shipping.freeShipping", en: "Free Shipping", reservation: "HELD", proposedInRevision: 2 };
    const own = await run([{ candidateId: "c1", key: "productDetail.shipping.freeShipping", en: "Free shipping" }], { previous: [held, emptyEntry("c2")], holder: (k) => (k === "productdetail.shipping.freeshipping" ? { draftId: "d1", candidateId: "c1" } : null), capacity: 0 });
    expect(status(own, "c1")).toBe("LOCALLY_VALIDATED");
    expect(own.release).toEqual([]);
    const replaced = await run([{ candidateId: "c1", key: "productDetail.delivery.freeShipping", en: "Free Shipping" }], { previous: [held, emptyEntry("c2")] });
    expect(replaced.release).toEqual(["productdetail.shipping.freeshipping"]);
    const full = await run([{ candidateId: "c1", key: "productDetail.delivery.freeShipping", en: "Free Shipping" }], { capacity: 0 });
    expect(codes(full, "c1")).toEqual(["RESERVATION_LIMIT_REACHED"]);
  });

  it("draft status follows the entries", () => {
    const e = (s: DraftEntry["status"]): DraftEntry => ({ ...emptyEntry("x"), status: s });
    expect(draftStatusOf([e("AWAITING_PROPOSAL")])).toBe("AWAITING_PROPOSALS");
    expect(draftStatusOf([e("LOCALLY_VALIDATED"), e("AWAITING_PROPOSAL")])).toBe("INCOMPLETE");
    expect(draftStatusOf([e("LOCALLY_VALIDATED"), e("UNRESOLVED")])).toBe("VALIDATION_FAILED");
    expect(draftStatusOf([e("LOCALLY_VALIDATED")])).toBe("LOCALLY_VALIDATED");
    expect(foldKey("Product.Ş")).toBe("product.ş");
  });
});

describe("REQ-TR-008 translation contract (structural only; never a linguistic quality claim)", () => {
  const c = cand("c", "Ücretsiz Kargo");
  const rej = (en: string, cc = c) => structuralChecks(cc, { candidateId: "c", key: "productDetail.shipping.freeShipping", en }).reject.map((r) => r.code);
  const rev = (en: string, cc = c) => structuralChecks(cc, { candidateId: "c", key: "productDetail.shipping.freeShipping", en }).review;

  it("valid English passes with a mandatory semantic-review flag", () => {
    expect(rej("Free Shipping")).toEqual([]);
    expect(rev("Free Shipping")).toEqual(["TRANSLATION_SEMANTIC_REVIEW_REQUIRED"]);
  });

  it("empty, malformed Unicode, control, invisible/bidi characters, surrounding whitespace, extra line breaks and over-long values are rejected", () => {
    expect(rej("")).toEqual(["TRANSLATION_EMPTY"]);
    expect(rej("   ")).toEqual(["TRANSLATION_EMPTY"]);
    expect(rej(`Free ${String.fromCharCode(0xd800)}Shipping`)).toEqual(["TRANSLATION_INVALID_UNICODE_OR_CONTROL"]);
    expect(rej(`Free${String.fromCharCode(7)} Shipping`)).toEqual(["TRANSLATION_INVALID_UNICODE_OR_CONTROL"]);
    expect(rej(`Free ${String.fromCharCode(0x202e)}Shipping`)).toEqual(["TRANSLATION_INVISIBLE_OR_BIDI_CHARACTER"]);
    expect(rej(" Free Shipping")).toEqual(["TRANSLATION_SURROUNDING_WHITESPACE"]);
    expect(rej("Free\nShipping")).toEqual(["TRANSLATION_LINE_BREAK_NOT_IN_SOURCE"]);
    expect(rej("x".repeat(4_001))).toEqual(["TRANSLATION_TOO_LONG"]);
  });

  it("protected tokens and numbers; Turkish letters or untranslated text are review items; source language flags are kept", () => {
    const tok2 = cand("c", "{name} için %50 indirim");
    expect(rej("{name}: 50% off", tok2)).toEqual([]);
    expect(rej("50% off", tok2)).toEqual(["PROTECTED_TOKEN_MISSING"]);
    expect(rev("{name}: half price", tok2)).toContain("NUMBER_NOT_PRESERVED:50");
    expect(rev("Ücretsiz Kargo")).toContain("TRANSLATION_IDENTICAL_TO_TURKISH");
    expect(rev("Free Kargo ş")).toContain("TRANSLATION_CONTAINS_TURKISH_LETTERS");
    expect(rev("Shop now", cand("c", "Shop now", undefined, { language: "LANGUAGE_AMBIGUOUS" }))).toContain("SOURCE_LANGUAGE_LANGUAGE_AMBIGUOUS");
  });

  it("the Turkish value keeps the displayed text (entities decoded, punctuation and Turkish letters intact) and is payload-compatible", () => {
    const nbsp = String.fromCharCode(0xa0);
    const entity = cand("c", `Ücretsiz${nbsp}Kargo!`, undefined, { source: { ...cand("c", "x").source, raw: "Ücretsiz&nbsp;Kargo!", decoded: `Ücretsiz${nbsp}Kargo!`, display: `Ücretsiz${nbsp}Kargo!`, hasEntities: true } });
    expect(rej("Free Shipping!", entity)).toEqual([]);
    const built = buildBulkUpsertPayload({ entries: [{ key: "productDetail.shipping.freeShipping", tr: entity.tr, en: "Free Shipping!" }], brandIds: ["beymen"], tags: ["atlas"] });
    expect(built.ok && built.payload[0]?.values).toEqual([{ value: `Ücretsiz${nbsp}Kargo!`, languageCode: "tr" }, { value: "Free Shipping!", languageCode: "en" }]);
    expect(entity.tr).not.toContain("&nbsp;");
  });
});
