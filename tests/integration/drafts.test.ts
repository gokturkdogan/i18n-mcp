import { afterEach, describe, expect, it } from "vitest";
import { createGitRunner } from "../../src/git/git-runner.js";
import { buildBulkUpsertPayload } from "../../src/payload/builder.js";
import { connectHarness, structured } from "../helpers/harness.js";
import { fixtureRepo, isolatedGitHome, snapshotRepo, type FixtureRepo } from "../helpers/temp-repo.js";
import { applyDraftChangeSet, applyNuxtChangeSet, nuxtDraftRepo, nuxtRepo } from "../helpers/vue-fixture.js";
import { blockedAttempts } from "../setup/network-guard.js";

/** PHASE 05 over MCP: translation drafts, Agent proposals (synthetic), key validation and reservations. */

const git = createGitRunner({ env: { ...process.env, HOME: isolatedGitHome() } });
const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});
type H = Awaited<ReturnType<typeof connectHarness>>;
async function harness(config: Record<string, unknown> = {}): Promise<H> {
  const h = await connectHarness({ git, config });
  cleanups.push(h.close);
  return h;
}
function track(r: FixtureRepo): FixtureRepo {
  cleanups.push(r.cleanup);
  return r;
}
interface Entry {
  candidateId: string;
  status: string;
  key: string | null;
  en: string | null;
  reasons: Array<{ code: string; detail: string }>;
  review: string[];
  reservation: string;
}
interface Cand {
  candidateId: string;
  path: string;
  tr: string;
  source: { raw: string; display: string; hasEntities: boolean };
  context: { component: string; purpose: string; existingKeysNearby: string[]; featureHints: string[] };
  trReview: string[];
}
interface Draft {
  draftId: string;
  revision: number;
  fingerprint: string;
  status: string;
  counts: Record<string, number>;
  restrictions: { partialExtraction: boolean; acknowledgementRequired: boolean };
  keyIndex: { coverage: string; reasons: string[] };
  remote: { status: string };
}
interface Sc {
  code?: string;
  details?: Record<string, unknown>;
  snapshotStatus?: string;
  scope?: { scopeId: string };
  profile?: { profileId: string };
  extractionStatus?: string;
  extraction?: { extractionId: string; coverage: { status: string } };
  candidatePreview?: Array<{ candidateId: string; display: string }>;
  draftStatus?: string;
  draft?: Draft;
  candidates?: Cand[];
  candidatesTruncated?: boolean;
  accepted?: Entry[];
  rejected?: Entry[];
  unresolved?: Entry[];
  entries?: Entry[];
  missingCandidates?: number;
  logicalEntries?: Array<{ key: string; tr: string; en: string }>;
  logicalEntriesAvailable?: boolean;
  status?: string;
  validity?: { status: string };
  reasons?: Array<{ code: string }>;
  payloadCompatibility?: { status: string; logicalEntries: number; recordsForAllBrands: number };
  page?: { total: number; returned: number; truncated: boolean };
}
async function call(h: H, name: string, args: Record<string, unknown>) {
  const r = await h.client.callTool({ name, arguments: args });
  return { isError: r.isError === true, sc: structured(r) as Sc, text: (r.content as Array<{ text: string }>)[0]?.text ?? "" };
}
async function extraction(h: H, repo: FixtureRepo): Promise<string> {
  const s = await call(h, "localization_scan_git_scope", { workspacePath: repo.root, useRoots: false });
  expect(s.sc.snapshotStatus, JSON.stringify(s.sc)).toBe("CREATED");
  const d = await call(h, "localization_discover_repository", { scopeId: s.sc.scope?.scopeId });
  const x = await call(h, "localization_extract_static_texts", { scopeId: s.sc.scope?.scopeId, profileId: d.sc.profile?.profileId });
  expect(x.sc.extractionStatus, JSON.stringify(x.sc)).toBe("CREATED");
  return x.sc.extraction?.extractionId as string;
}
async function prepare(h: H, extractionId: string) {
  const p = await call(h, "localization_prepare_translation_draft", { extractionId });
  expect(p.isError, JSON.stringify(p.sc)).toBe(false);
  return p;
}
const propose = (h: H, draftId: string, expectedRevision: number, proposals: Array<{ candidateId: string; key: string; en: string }>) => call(h, "localization_propose_translations", { draftId, expectedRevision, proposals });
const byTr = (cs: Cand[], tr: string, component: string) => cs.find((c) => c.tr === tr && c.context.component === component) as Cand;

async function draftFixture(config: Record<string, unknown> = {}) {
  const h = await harness(config);
  const repo = track(nuxtDraftRepo());
  applyDraftChangeSet(repo);
  const extractionId = await extraction(h, repo);
  const p = await prepare(h, extractionId);
  const cs = p.sc.candidates ?? [];
  return { h, repo, extractionId, prepared: p, draft: p.sc.draft as Draft, cs, kesfetProduct: byTr(cs, "Keşfet", "ProductDetail"), kesfetCampaign: byTr(cs, "Keşfet", "CampaignBanner"), kargo: byTr(cs, "Ücretsiz Kargo", "ProductDetail") };
}

// Multi-step workflows: every step fully revalidates Git scope, profile and extraction; allow for parallel-suite load.
describe("PHASE 05 translation drafts — synthetic Nuxt project (AC-050…AC-055)", { timeout: 90_000 }, () => {
  it("AC-050 prepare: only eligible extraction candidates, authoritative Turkish values, bounded context, rules, no Agent-side data", async () => {
    const f = await draftFixture();
    expect(f.prepared.sc.draftStatus).toBe("CREATED");
    expect(f.cs.map((c) => `${c.path} ${c.tr} ${c.context.purpose}`)).toEqual([
      "app/components/campaign/CampaignBanner.vue Keşfet button label",
      "app/components/product/ProductDetail.vue Ücretsiz Kargo text (p)",
      "app/components/product/ProductDetail.vue Keşfet button label",
    ]);
    expect(f.draft).toMatchObject({ revision: 1, status: "AWAITING_PROPOSALS", restrictions: { partialExtraction: false }, keyIndex: { coverage: "COMPLETE_FOR_SUPPORTED_PATTERNS" }, remote: { status: "NOT_CHECKED" } });
    expect(f.kargo.context).toMatchObject({ component: "ProductDetail", featureHints: ["product"] });
    expect(f.kargo.context.existingKeysNearby).toEqual(expect.arrayContaining(["productDetail.info.title"]));
    // Unchanged text and the existing localized expression are not in the inventory.
    expect(f.cs.some((c) => c.tr === "Ürün Açıklaması" || c.tr.includes("t("))).toBe(false);
    expect(f.prepared.text).toMatch(/YOUR TASK: for EVERY candidate/);
    expect(f.prepared.text).toMatch(/constraint CASE_STYLE "camelCase" EXPLICIT_ENFORCEABLE/);
  });

  it("AC-051 proposals: existing key rejected, rule violation rejected, dynamic overlap unresolved, duplicates rejected; corrections validate; logical entries + payload builder", async () => {
    const f = await draftFixture();
    const before = snapshotRepo(f.repo.root);
    const r1 = await propose(f.h, f.draft.draftId, 1, [
      { candidateId: f.kargo.candidateId, key: "productDetail.info.title", en: "Free Shipping" },
      { candidateId: f.kesfetProduct.candidateId, key: "productDetail.actions.discover", en: "Discover" },
      { candidateId: f.kesfetCampaign.candidateId, key: "campaign.banner.discover", en: "Discover" },
    ]);
    expect(r1.isError, JSON.stringify(r1.sc)).toBe(false);
    expect(r1.sc.draft).toMatchObject({ revision: 2, status: "VALIDATION_FAILED" });
    expect(r1.sc.rejected?.map((e) => `${e.key}:${[...new Set(e.reasons.map((x) => x.code))].join("+")}`)).toEqual(["productDetail.info.title:EXISTING_KEY_CONFLICT"]);
    expect(r1.sc.unresolved?.map((e) => `${e.key}:${[...new Set(e.reasons.map((x) => x.code))].join("+")}`)).toEqual(["campaign.banner.discover:DYNAMIC_KEY_OVERLAP"]);
    expect(r1.sc.accepted?.map((e) => `${e.key}:${e.reservation}`)).toEqual(["productDetail.actions.discover:HELD"]);
    expect(r1.sc.accepted?.[0]?.review).toEqual(expect.arrayContaining(["TRANSLATION_SEMANTIC_REVIEW_REQUIRED"]));
    expect(r1.text).toMatch(/DYNAMIC_KEY_OVERLAP .*campaign\.banner\./);
    // Duplicate of an accepted key and a naming violation.
    const r2 = await propose(f.h, f.draft.draftId, 2, [
      { candidateId: f.kesfetCampaign.candidateId, key: "productDetail.actions.discover", en: "Discover" },
      { candidateId: f.kargo.candidateId, key: "ProductDetailFreeShipping", en: "Free Shipping" },
    ]);
    expect(r2.sc.rejected?.map((e) => `${e.key}:${[...new Set(e.reasons.map((x) => x.code))].join("+")}`).sort()).toEqual(["ProductDetailFreeShipping:NAMING_RULE_VIOLATION", "productDetail.actions.discover:DUPLICATE_NEW_KEY"]);
    // Corrections.
    const r3 = await propose(f.h, f.draft.draftId, 3, [
      { candidateId: f.kesfetCampaign.candidateId, key: "campaign.cta.discover", en: "Discover" },
      { candidateId: f.kargo.candidateId, key: "productDetail.shipping.freeShipping", en: "Free Shipping" },
    ]);
    expect(r3.sc.draft).toMatchObject({ revision: 4, status: "LOCALLY_VALIDATED", counts: { LOCALLY_VALIDATED: 3, candidates: 3 } });
    expect(r3.text).toMatch(/provisional/);
    const le = await call(f.h, "localization_get_translation_draft", { draftId: f.draft.draftId, section: "logicalEntries" });
    expect(le.sc.logicalEntriesAvailable).toBe(true);
    expect(le.sc.logicalEntries).toEqual([
      { key: "campaign.cta.discover", tr: "Keşfet", en: "Discover" },
      { key: "productDetail.shipping.freeShipping", tr: "Ücretsiz Kargo", en: "Free Shipping" },
      { key: "productDetail.actions.discover", tr: "Keşfet", en: "Discover" },
    ]);
    const v = await call(f.h, "localization_validate_translation_draft", { draftId: f.draft.draftId, expectedRevision: 4 });
    expect(v.sc).toMatchObject({ status: "VALID", payloadCompatibility: { status: "COMPATIBLE", logicalEntries: 3, recordsForAllBrands: 15 } });
    // The existing single payload builder accepts the logical entries unchanged (exact owner contract).
    const built = buildBulkUpsertPayload({ entries: le.sc.logicalEntries ?? [], brandIds: ["beymen", "network"], tags: ["atlas", "cop_locales"] });
    expect(built.ok && built.payload[2]).toEqual({ key: "productDetail.shipping.freeShipping", storeId: 1, tenantId: 1, lastModifiedId: 1, tag: ["atlas", "cop_locales"], values: [{ value: "Ücretsiz Kargo", languageCode: "tr" }, { value: "Free Shipping", languageCode: "en" }] });
    expect(snapshotRepo(f.repo.root)).toEqual(before);
    expect(blockedAttempts).toEqual([]);
  });

  it("AC-052 input integrity: unknown/duplicate candidate IDs, Turkish or approval fields, stale revisions are rejected without changes", async () => {
    const f = await draftFixture();
    const unknown = await propose(f.h, f.draft.draftId, 1, [{ candidateId: "c-invented", key: "x.y.z", en: "X" }]);
    expect(unknown.sc).toMatchObject({ code: "DRAFT_PROPOSAL_REJECTED" });
    const dup = await propose(f.h, f.draft.draftId, 1, [
      { candidateId: f.kargo.candidateId, key: "a.b.c", en: "A" },
      { candidateId: f.kargo.candidateId, key: "a.b.d", en: "B" },
    ]);
    expect(dup.sc).toMatchObject({ code: "DRAFT_PROPOSAL_REJECTED" });
    for (const extra of [{ tr: "Başka Metin" }, { approved: true }, { path: "x.vue" }, { storeId: 1 }]) {
      const r = await f.h.client.callTool({ name: "localization_propose_translations", arguments: { draftId: f.draft.draftId, expectedRevision: 1, proposals: [{ candidateId: f.kargo.candidateId, key: "productDetail.shipping.freeShipping", en: "Free Shipping", ...extra }] } });
      expect(r.isError, JSON.stringify(extra)).toBe(true);
    }
    const ok = await propose(f.h, f.draft.draftId, 1, [{ candidateId: f.kargo.candidateId, key: "productDetail.shipping.freeShipping", en: "Free Shipping" }]);
    expect(ok.sc.draft).toMatchObject({ revision: 2, status: "INCOMPLETE" });
    expect(ok.sc.missingCandidates).toBe(2);
    const stale = await propose(f.h, f.draft.draftId, 1, [{ candidateId: f.kesfetProduct.candidateId, key: "productDetail.actions.discover", en: "Discover" }]);
    expect(stale.sc).toMatchObject({ code: "STALE_REVISION" });
    // The Turkish value stays the extraction value.
    const g = await call(f.h, "localization_get_translation_draft", { draftId: f.draft.draftId, section: "candidates" });
    expect(g.sc.candidates?.find((c) => c.candidateId === f.kargo.candidateId)?.tr).toBe("Ücretsiz Kargo");
    // Incomplete drafts never expose logical entries.
    expect((await call(f.h, "localization_get_translation_draft", { draftId: f.draft.draftId, section: "logicalEntries" })).sc).toMatchObject({ logicalEntriesAvailable: false, logicalEntries: [] });
  });

  it("AC-053 same-session reservations: another draft of the same repository cannot take a reserved key; concurrent proposals serialize", async () => {
    const f = await draftFixture();
    const second = await prepare(f.h, f.extractionId);
    const d2 = second.sc.draft as Draft;
    const c2 = byTr(second.sc.candidates ?? [], "Ücretsiz Kargo", "ProductDetail");
    expect((await propose(f.h, f.draft.draftId, 1, [{ candidateId: f.kargo.candidateId, key: "productDetail.shipping.freeShipping", en: "Free Shipping" }])).sc.accepted?.length).toBe(1);
    const clash = await propose(f.h, d2.draftId, 1, [{ candidateId: c2.candidateId, key: "productDetail.shipping.freeShipping", en: "Free Shipping" }]);
    expect(clash.sc.rejected?.[0]?.reasons.map((r) => r.code)).toEqual(["KEY_RESERVED_BY_ACTIVE_DRAFT"]);
    // Case variant of a reserved key is a conflict as well (conservative identity).
    const variant = await propose(f.h, d2.draftId, 2, [{ candidateId: c2.candidateId, key: "productDetail.shipping.FreeShipping", en: "Free Shipping" }]);
    expect(variant.sc.rejected?.[0]?.reasons.map((r) => r.code)).toContain("KEY_RESERVED_BY_ACTIVE_DRAFT");
    // Replacing the first draft's key releases its reservation.
    await propose(f.h, f.draft.draftId, 2, [{ candidateId: f.kargo.candidateId, key: "productDetail.delivery.freeShipping", en: "Free Shipping" }]);
    expect((await propose(f.h, d2.draftId, 3, [{ candidateId: c2.candidateId, key: "productDetail.shipping.freeShipping", en: "Free Shipping" }])).sc.accepted?.length).toBe(1);
    // Two concurrent submissions on the same revision: exactly one wins.
    const [a, b] = await Promise.all([
      propose(f.h, f.draft.draftId, 3, [{ candidateId: f.kesfetProduct.candidateId, key: "productDetail.actions.discover", en: "Discover" }]),
      propose(f.h, f.draft.draftId, 3, [{ candidateId: f.kesfetCampaign.candidateId, key: "campaign.cta.discover", en: "Discover" }]),
    ]);
    const codes = [a, b].map((r) => (r.isError ? (r.sc.code ?? "") : `rev${r.sc.draft?.revision ?? 0}`)).sort();
    expect(codes.filter((c) => c === "rev4")).toHaveLength(1);
    expect(codes.filter((c) => c === "STALE_REVISION" || c === "SCOPE_BUSY")).toHaveLength(1);
  });

  it("AC-054 freshness: a source change or a new conflicting key makes the draft STALE permanently and releases its reservations", async () => {
    const f = await draftFixture();
    await propose(f.h, f.draft.draftId, 1, [{ candidateId: f.kargo.candidateId, key: "productDetail.shipping.freeShipping", en: "Free Shipping" }]);
    f.repo.write("app/composables/useShipping.ts", "export function useShipping() {\n  const { t } = useI18n()\n  return t('productDetail.shipping.freeShipping')\n}\n");
    const v = await call(f.h, "localization_validate_translation_draft", { draftId: f.draft.draftId });
    expect(v.sc.status).toBe("STALE");
    f.repo.remove("app/composables/useShipping.ts");
    expect((await call(f.h, "localization_validate_translation_draft", { draftId: f.draft.draftId })).sc.reasons?.[0]?.code).toBe("PREVIOUSLY_INVALIDATED");
    expect((await propose(f.h, f.draft.draftId, 2, [{ candidateId: f.kesfetProduct.candidateId, key: "productDetail.actions.discover", en: "Discover" }])).sc).toMatchObject({ code: "DRAFT_STALE" });
    expect((await call(f.h, "localization_get_translation_draft", { draftId: f.draft.draftId, section: "logicalEntries" })).sc).toMatchObject({ validity: { status: "STALE" }, logicalEntriesAvailable: false });
    // A fresh draft from fresh evidence works; the stale draft's reservation was released.
    const fresh = await prepare(f.h, await extraction(f.h, f.repo));
    const c = byTr(fresh.sc.candidates ?? [], "Ücretsiz Kargo", "ProductDetail");
    expect((await propose(f.h, (fresh.sc.draft as Draft).draftId, 1, [{ candidateId: c.candidateId, key: "productDetail.shipping.freeShipping", en: "Free Shipping" }])).sc.accepted?.length).toBe(1);
  });

  it("AC-055 empty and PARTIAL extractions; narrowing never restores candidates; unknown drafts", async () => {
    const h = await harness();
    const clean = track(nuxtDraftRepo());
    const empty = await prepare(h, await extraction(h, clean));
    expect(empty.sc).toMatchObject({ draftStatus: "NO_CANDIDATES", draft: null, candidates: [] });
    const partialRepo = track(nuxtRepo());
    applyNuxtChangeSet(partialRepo);
    const partialId = await extraction(h, partialRepo);
    const partial = await prepare(h, partialId);
    expect(partial.sc.draft?.restrictions).toMatchObject({ partialExtraction: true, acknowledgementRequired: true });
    expect(partial.sc.candidates?.map((c) => c.tr).sort()).toEqual(["Beden Seç", "Yeni Sezon", "Ürün Ara", "Ücretsiz Kargo"].sort());
    expect(partial.text).toMatch(/PARTIAL: explicit acknowledgement required/);
    // Narrowed extraction: the removed candidate is outside the narrowed draft's inventory.
    const all = (await call(h, "localization_get_extraction", { extractionId: partialId, section: "candidates" })).sc.candidates as unknown as Array<{ candidateId: string; display: string }>;
    const keep = all.filter((c) => c.display !== "Yeni Sezon").map((c) => c.candidateId);
    const narrowed = await call(h, "localization_narrow_extraction", { extractionId: partialId, keepCandidateIds: keep });
    const nd = await prepare(h, (narrowed.sc.extraction as { extractionId: string }).extractionId);
    const removed = all.find((c) => c.display === "Yeni Sezon")?.candidateId as string;
    expect(nd.sc.candidates?.map((c) => c.candidateId)).not.toContain(removed);
    expect((await propose(h, (nd.sc.draft as Draft).draftId, 1, [{ candidateId: removed, key: "campaign.badge.newSeason", en: "New Season" }])).sc).toMatchObject({ code: "DRAFT_PROPOSAL_REJECTED" });
    expect((await call(h, "localization_get_translation_draft", { draftId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee" })).sc).toMatchObject({ code: "DRAFT_NOT_FOUND" });
    expect((await call(h, "localization_validate_translation_draft", { draftId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee" })).sc).toMatchObject({ status: "UNKNOWN_DRAFT" });
  });

  it("AC-056 response truncation never truncates the authoritative inventory", async () => {
    const h = await harness({ translation: { maxResponseItems: 10 } });
    const files: Record<string, string> = { "package.json": '{"dependencies":{"vue":"3.5.27"}}\n', "src/List.vue": "<template>\n  <ul>\n  </ul>\n</template>\n" };
    const repo = track(fixtureRepo(files));
    const items = Array.from({ length: 12 }, (_, i) => `    <li class="i${i}">Seçenek ${String.fromCharCode(65 + i)}</li>\n`).join("");
    repo.write("src/List.vue", `<template>\n  <ul>\n${items}  </ul>\n</template>\n`);
    const p = await prepare(h, await extraction(h, repo));
    expect(p.sc.candidates).toHaveLength(10);
    expect(p.sc.candidatesTruncated).toBe(true);
    expect(p.sc.draft?.counts.candidates).toBe(12);
    const page2 = await call(h, "localization_get_translation_draft", { draftId: p.sc.draft?.draftId, section: "candidates", offset: 10 });
    expect(page2.sc.page).toMatchObject({ total: 12, returned: 2, truncated: false });
  });
});
