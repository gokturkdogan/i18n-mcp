import { createHash } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { createGitRunner } from "../../src/git/git-runner.js";
import { UNBOUNDED_DYNAMIC_KEY_POLICY } from "../../src/intel/key-check.js";
import { confirmationMessage } from "../../src/review/confirmation.js";
import { connectHarness } from "../helpers/harness.js";
import * as C from "../helpers/replace-cases.js";
import { call, pipeline, prepareDiff, replaceRepo, REPLACE_BASELINE, type DiffFile, type DiffResult } from "../helpers/replace-fixture.js";
import { isolatedGitHome, snapshotRepo, type FixtureRepo } from "../helpers/temp-repo.js";
import { blockedAttempts } from "../setup/network-guard.js";

/**
 * PHASE 08 over MCP: exact replacement plans (source diffs) from current payload plans on SYNTHETIC Nuxt repositories.
 * Production tools only prepare, show and validate; nothing is written (the repository snapshot proves it).
 */

const git = createGitRunner({ env: { ...process.env, HOME: isolatedGitHome() } });
const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});
type H = Awaited<ReturnType<typeof connectHarness>>;
async function harness(): Promise<H> {
  const h = await connectHarness({ git, config: {} });
  cleanups.push(h.close);
  return h;
}
function track(r: FixtureRepo): FixtureRepo {
  cleanups.push(r.cleanup);
  return r;
}
const sha = (b: Buffer | string): string => createHash("sha256").update(b).digest("hex");
const file = (d: DiffResult, path: string): DiffFile => d.files.find((f) => f.path === path) as DiffFile;
const PD = "app/components/product/ProductDetail.vue";
const BRIEF_KEYS: Record<string, [string, string]> = { "Ücretsiz Kargo": ["productDetail.delivery.freeShipping", "Free Shipping"], Keşfet: ["productDetail.actions.discover", "Discover"], "Ürün Ara": ["productDetail.search.placeholder", "Search products"] };
const briefChange = (repo: FixtureRepo): void => repo.write(PD, (REPLACE_BASELINE[PD] as string).replace("    <p>Ürün Açıklaması</p>\n", '    <p>Ürün Açıklaması</p>\n    <p>Ücretsiz Kargo</p>\n    <button>Keşfet</button>\n    <input placeholder="Ürün Ara">\n'));

describe("PHASE 08 source diffs (AC-076…AC-082)", { timeout: 120_000 }, () => {
  it("AC-076 exact localization-only diff: two text nodes and one attribute replaced, existing expressions byte-identical, existing binding reused, nothing written", async () => {
    const h = await harness();
    const repo = track(replaceRepo());
    briefChange(repo);
    const before = snapshotRepo(repo.root);
    const p = await pipeline(h, repo, (tr) => BRIEF_KEYS[tr] as [string, string]);
    const d = await prepareDiff(h, p.plan);
    expect(d.isError, d.text).toBe(false);
    expect(d.sc.replacementPlan).toMatchObject({ eligibility: "ELIGIBLE", counts: { selected: 3, files: 1, replacements: 3, bindingAdditions: 0, blocked: 0 } });
    const f = file(d.sc, PD);
    expect(f.binding).toMatchObject({ name: "t", source: "EXISTING_COMPOSER" });
    expect(f.diff).toBe(
      [
        `--- a/${PD}`,
        `+++ b/${PD}`,
        "@@ -2,9 +2,9 @@",
        '   <section class="product-detail">',
        "     <h2>{{ t('productDetail.info.title') }}</h2>",
        "     <p>Ürün Açıklaması</p>",
        "-    <p>Ücretsiz Kargo</p>",
        "-    <button>Keşfet</button>",
        '-    <input placeholder="Ürün Ara">',
        "+    <p>{{ t('productDetail.delivery.freeShipping') }}</p>",
        "+    <button>{{ t('productDetail.actions.discover') }}</button>",
        "+    <input :placeholder=\"t('productDetail.search.placeholder')\">",
        "     <button :aria-label=\"t('productDetail.actions.close')\">×</button>",
        "     <button>{{ t(PRODUCT_KEYS.addToCart) }}</button>",
        '     <i18n-t keypath="productDetail.info.terms" tag="p" />',
        "",
      ].join("\n"),
    );
    // The exact resulting bytes: only the three authorized spans differ from the current working tree.
    const expected = (REPLACE_BASELINE[PD] as string).replace(
      "    <p>Ürün Açıklaması</p>\n",
      "    <p>Ürün Açıklaması</p>\n    <p>{{ t('productDetail.delivery.freeShipping') }}</p>\n    <button>{{ t('productDetail.actions.discover') }}</button>\n    <input :placeholder=\"t('productDetail.search.placeholder')\">\n",
    );
    expect(f.afterSha256).toBe(sha(expected));
    expect(f.edits.map((e) => `${e.kind}:${e.context}:${e.original}`)).toEqual(["OCCURRENCE:vue-text:Ücretsiz Kargo", "OCCURRENCE:vue-text:Keşfet", 'OCCURRENCE:vue-attribute-value:placeholder="Ürün Ara"']);
    // Activation: a preview diff is BLOCKED until a confirmed bulkupsert response (R3), the owner writer policy (R4) and
    // durable records (R5); the host-confirmed authorization (R6) is only ever obtained at execution.
    expect(d.sc.execution).toMatchObject({ status: "BLOCKED", gate: { status: "BLOCKED" } });
    expect(d.sc.execution.gate.prerequisites.filter((x) => x.status === "NOT_SATISFIED").map((x) => x.id)).toEqual(["R3", "R4", "R5"]);
    expect(d.sc.execution.gate.prerequisites.find((x) => x.id === "R6")).toMatchObject({ status: "AT_EXECUTION" });
    expect(d.sc.repositoryModified).toBe(false);
    // Manual export stays independent of replacement.
    const ex = await call(h, "localization_get_payload_plan", { planId: p.plan.planId, section: "export" });
    expect(ex.content[0]?.text).toBe(p.json);
    expect(snapshotRepo(repo.root)).toEqual(before);
    expect(blockedAttempts).toEqual([]);
  });

  it("AC-077 Vue contexts: heading, paragraph, buttons, placeholder, title, aria-label, alt, bound literal; aliased binding; authorized minimal additions; blocked contexts with diagnostics", async () => {
    const h = await harness();
    const repo = track(replaceRepo({ "app/components/promo/PromoLegacy.vue": C.PROMO_LEGACY_BASE }));
    repo.write("app/components/promo/PromoCard.vue", C.PROMO_CARD);
    repo.write("app/components/promo/PromoAlias.vue", C.PROMO_ALIAS);
    repo.write("app/components/promo/PromoNoBinding.vue", C.PROMO_NO_BINDING);
    repo.write("app/components/promo/PromoLegacy.vue", C.PROMO_LEGACY_CHANGED);
    repo.write("app/components/promo/PromoNoScript.vue", C.PROMO_NO_SCRIPT);
    repo.write("app/components/promo/PromoShadow.vue", C.PROMO_SHADOW);
    repo.write("app/components/promo/PromoConflict.vue", C.PROMO_CONFLICT);
    const before = snapshotRepo(repo.root);
    const p = await pipeline(h, repo, C.keyFor);
    const d = (await prepareDiff(h, p.plan)).sc;
    expect(d.replacementPlan).toMatchObject({ eligibility: "PARTIALLY_ELIGIBLE", counts: { selected: 15, files: 4, replacements: 12, bindingAdditions: 2, blocked: 3 } });
    const key = (tr: string, comp: string): string => {
      const i = p.candidates.findIndex((c) => c.tr === tr && c.context.component === comp);
      return C.keyFor(tr, comp, i)[0];
    };
    // PromoCard: every supported context, two identical new texts with separate keys, the existing expression untouched.
    const card = file(d, "app/components/promo/PromoCard.vue");
    const keepsat = p.candidates.map((c, i) => ({ ...c, i })).filter((c) => c.tr === "Keşfet");
    expect(new Set(keepsat.map((c) => C.keyFor(c.tr, c.context.component, c.i)[0])).size).toBe(2);
    const k = (tr: string): string => key(tr, "PromoCard");
    const [k1, k2] = keepsat.map((c) => C.keyFor(c.tr, c.context.component, c.i)[0]) as [string, string];
    const expectedCard = C.PROMO_CARD.replace("<h3>Haftanın Fırsatı</h3>", `<h3>{{ t('${k("Haftanın Fırsatı")}') }}</h3>`)
      .replace("<p>Sınırlı sayıda ürün</p>", `<p>{{ t('${k("Sınırlı sayıda ürün")}') }}</p>`)
      .replace("<button>Keşfet</button>\n    <button>Keşfet</button>", `<button>{{ t('${k1}') }}</button>\n    <button>{{ t('${k2}') }}</button>`)
      .replace('placeholder="E-posta adresiniz"', `:placeholder="t('${k("E-posta adresiniz")}')"`)
      .replace('title="Kampanyayı Gör"', `:title="t('${k("Kampanyayı Gör")}')"`)
      .replace('aria-label="Kapat"', `:aria-label="t('${k("Kapat")}')"`)
      .replace('alt="Kampanya görseli"', `:alt="t('${k("Kampanya görseli")}')"`)
      .replace(":aria-label=\"'Menüyü Aç'\"", `:aria-label="t('${k("Menüyü Aç")}')"`);
    expect(card.afterSha256).toBe(sha(expectedCard));
    expect(expectedCard).toContain("<span>{{ t('promoCard.badge.label') }}</span>");
    expect(card.edits.map((e) => e.context)).toEqual(["vue-text", "vue-text", "vue-text", "vue-text", "vue-attribute-value", "vue-attribute-value", "vue-attribute-value", "vue-attribute-value", "vue-bound-string-literal"]);
    expect(card.edits.every((e) => e.insideChangedRange)).toBe(true);
    // Aliased existing binding is reused as is.
    const alias = file(d, "app/components/promo/PromoAlias.vue");
    expect(alias).toMatchObject({ binding: { name: "translate", source: "EXISTING_COMPOSER" }, additions: 0 });
    expect(alias.diff).toContain(`+  <p>{{ translate('${key("Yeni Gelenler", "PromoAlias")}') }}</p>`);
    // Missing binding + Nuxt auto-import: one minimal addition inside the existing <script setup>.
    const nb = file(d, "app/components/promo/PromoNoBinding.vue");
    expect(nb.binding).toMatchObject({ name: "t", source: "ADDED_COMPOSER" });
    expect(nb.edits.filter((e) => e.kind !== "OCCURRENCE").map((e) => [e.kind, e.replacement, e.insideChangedRange])).toEqual([["BINDING_ADDITION", "const { t } = useI18n()\n", true]]);
    // Tracked file whose change touched only the template: the addition lies OUTSIDE the changed ranges (GIT_SCOPE_POLICY §8.4 exception), shown separately.
    const legacy = file(d, "app/components/promo/PromoLegacy.vue");
    expect(legacy.edits.filter((e) => e.kind === "BINDING_ADDITION").map((e) => [e.line, e.insideChangedRange])).toEqual([[9, false]]);
    expect(legacy.afterSha256).toBe(sha(C.PROMO_LEGACY_CHANGED.replace("<p>Hızlı Teslimat</p>", `<p>{{ t('${key("Hızlı Teslimat", "PromoLegacy")}') }}</p>`).replace("import { ref } from 'vue'\n", "import { ref } from 'vue'\nconst { t } = useI18n()\n")));
    // Blocked contexts never produce edits; the required edit is reported as a diagnostic.
    const blocked: Record<string, (typeof d.replacementPlan.blocked)[number]> = Object.fromEntries(d.replacementPlan.blocked.map((b) => [p.candidates.find((c) => c.candidateId === b.candidateId)?.context.component ?? "?", b]));
    expect(blocked.PromoNoScript).toMatchObject({ reason: "BINDING_NO_SCRIPT_SETUP_BLOCK" });
    expect(blocked.PromoNoScript?.requiredEdit).toMatch(/<script setup>/);
    expect(blocked.PromoShadow).toMatchObject({ reason: "BINDING_SHADOWED" });
    expect(blocked.PromoConflict).toMatchObject({ reason: "BINDING_IDENTIFIER_CONFLICT" });
    expect(d.files.map((f) => f.path)).not.toContain("app/components/promo/PromoConflict.vue");
    expect(d.execution.gate.prerequisites.find((x) => x.id === "R2")).toMatchObject({ status: "NOT_SATISFIED" });
    // JSON export stays available for all 15 entries despite blocked replacements.
    expect(JSON.parse(p.json)).toHaveLength(30);
    expect(snapshotRepo(repo.root)).toEqual(before);
  });

  it("AC-078 explicit vue-i18n import when no auto-import is established; no duplicate import; existing import never merged", async () => {
    const h = await harness();
    const repo = track(
      replaceRepo({
        "nuxt.config.ts": "export default defineNuxtConfig({\n  modules: ['@nuxtjs/i18n'],\n  imports: { autoImport: false },\n  i18n: { defaultLocale: 'tr' },\n})\n",
        "app/components/product/ProductDetail.vue": "<template>\n  <p>{{ t('productDetail.info.title') }}</p>\n</template>\n\n<script setup lang=\"ts\">\nimport { useI18n } from 'vue-i18n'\n\nconst { t } = useI18n()\n</script>\n",
        "app/composables/useCartLabels.ts": "import { useI18n } from 'vue-i18n'\n\nexport function useCartLabels() {\n  const { t } = useI18n()\n  return { empty: t('cart.summary.emptyTitle') }\n}\n",
        "app/components/campaign/CampaignBanner.vue": "<template>\n  <section />\n</template>\n",
      }),
    );
    repo.write("app/components/b/ImportNeeded.vue", ["<template>", "  <p>Sepeti Gör</p>", "</template>", "", '<script setup lang="ts">', "import { computed } from 'vue';", "", "const n = computed(() => 1);", "</script>", ""].join("\n"));
    repo.write("app/components/b/ImportPresent.vue", ["<template>", "  <p>Siparişi Tamamla</p>", "</template>", "", '<script setup lang="ts">', 'import { useI18n } from "vue-i18n"', "</script>", ""].join("\n"));
    repo.write("app/components/b/ImportMerge.vue", ["<template>", "  <p>Favorilere Ekle</p>", "</template>", "", '<script setup lang="ts">', "import { createI18n } from 'vue-i18n'", "const x = createI18n", "</script>", ""].join("\n"));
    const p = await pipeline(h, repo, C.keyFor);
    const d = (await prepareDiff(h, p.plan)).sc;
    const needed = file(d, "app/components/b/ImportNeeded.vue");
    expect(needed.edits.filter((e) => e.kind !== "OCCURRENCE").map((e) => [e.kind, e.replacement])).toEqual([
      ["IMPORT_ADDITION", "import { useI18n } from 'vue-i18n';\n"],
      ["BINDING_ADDITION", "const { t } = useI18n();\n"],
    ]);
    const present = file(d, "app/components/b/ImportPresent.vue");
    expect(present.edits.filter((e) => e.kind !== "OCCURRENCE").map((e) => [e.kind, e.replacement])).toEqual([["BINDING_ADDITION", "const { t } = useI18n()\n"]]);
    expect(present.diff.match(/import \{ useI18n \}/g)).toHaveLength(1);
    const merge = d.replacementPlan.blocked.find((b) => p.candidates.find((c) => c.candidateId === b.candidateId)?.context.component === "ImportMerge");
    expect(merge).toMatchObject({ reason: "BINDING_IMPORT_MERGE_REQUIRED" });
  });

  it("AC-079 byte preservation: BOM, CRLF, emoji, Turkish characters, entities, single quotes, meaningful whitespace, missing final newline", async () => {
    const h = await harness();
    const repo = track(replaceRepo());
    const src = ["<template>", "  <p>  Kampanya 🎉 başladı  </p>", "  <p>Fiyat &amp; Kargo</p>", "  <button title='Kapat'>×</button>", "</template>", "", '<script setup lang="ts">', "const { t } = useI18n()", "</script>"].join("\r\n");
    const BOM = Buffer.from([0xef, 0xbb, 0xbf]);
    repo.write("app/components/promo/PromoBytes.vue", Buffer.concat([BOM, Buffer.from(src, "utf8")]));
    const p = await pipeline(h, repo, C.keyFor);
    const d = (await prepareDiff(h, p.plan)).sc;
    const f = file(d, "app/components/promo/PromoBytes.vue");
    expect(f).toMatchObject({ bom: true, eol: "crlf", finalNewline: false, replacements: 3, additions: 0 });
    const key = (tr: string): string => C.keyFor(tr, "PromoBytes", p.candidates.findIndex((c) => c.tr === tr))[0];
    const after = src
      .replace("<p>  Kampanya 🎉 başladı  </p>", `<p>  {{ t('${key("Kampanya 🎉 başladı")}') }}  </p>`)
      .replace("<p>Fiyat &amp; Kargo</p>", `<p>{{ t('${key("Fiyat & Kargo")}') }}</p>`)
      .replace("title='Kapat'", `:title='t("${key("Kapat")}")'`);
    expect(f.afterSha256).toBe(sha(Buffer.concat([BOM, Buffer.from(after, "utf8")])));
    expect(f.edits.map((e) => e.original)).toEqual(["Kampanya 🎉 başladı", "Fiyat &amp; Kargo", "title='Kapat'"]);
    // The last line (no final newline) is outside the diff context window: it stays byte-identical, as the hash proves.
    expect(f.diff).not.toContain("</script>");
  });

  it("AC-080 identity and staleness: exact fingerprint, superseded/changed payload plans, changed keys and translations, stale source and profile, narrowed selection", async () => {
    const h = await harness();
    const repo = track(replaceRepo());
    briefChange(repo);
    const p = await pipeline(h, repo, (tr) => BRIEF_KEYS[tr] as [string, string]);
    const d1 = (await prepareDiff(h, p.plan)).sc;
    const id1 = d1.replacementPlan.replacementPlanId;
    const validate = (id: string, expectedFingerprint?: string) => call<{ status: string; reasons: Array<{ code: string }> }>(h, "localization_validate_source_diff", { replacementPlanId: id, ...(expectedFingerprint ? { expectedFingerprint } : {}) });
    expect((await validate(id1, d1.replacementPlan.fingerprint)).sc.status).toBe("VALID");
    // Deterministic identity: a second preview of the same payload plan has the same fingerprint (and supersedes the first).
    const d2 = (await prepareDiff(h, p.plan)).sc;
    expect(d2.replacementPlan.fingerprint).toBe(d1.replacementPlan.fingerprint);
    expect((await validate(id1)).sc.status).toBe("SUPERSEDED");
    expect((await validate(d2.replacementPlan.replacementPlanId, "0".repeat(64))).sc.status).toBe("FINGERPRINT_MISMATCH");
    // Unknown and stale payload plans.
    expect((await prepareDiff(h, { planId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", fingerprint: "x" })).sc).toMatchObject({ code: "PLAN_NOT_FOUND" });
    expect((await prepareDiff(h, { planId: p.plan.planId, fingerprint: "wrong" })).sc).toMatchObject({ code: "PLAN_NOT_READY" });
    // Changed brand / tag / endpoint → new payload plan → different replacement identity; the old one is stale.
    for (const args of [{ brandIds: ["beymen"] }, { brandIds: ["beymen", "network"], tags: ["atlas", "cop_locales"] }, { brandIds: ["beymen", "network"], workflowMode: "DIRECT_API_SUBMISSION", endpoint: "https://l10n.example.invalid/x" }]) {
      const prev = (await call<{ plan: { planId: string; fingerprint: string } }>(h, "localization_prepare_payload_plan", { draftId: p.draftId, draftRevision: p.revision, brandIds: ["beymen", "network"], tags: ["atlas"] })).sc.plan;
      const prevDiff = (await prepareDiff(h, prev)).sc.replacementPlan;
      const next = (await call<{ plan: { planId: string; fingerprint: string } }>(h, "localization_prepare_payload_plan", { draftId: p.draftId, draftRevision: p.revision, tags: ["atlas"], ...args })).sc.plan;
      const nd = (await prepareDiff(h, next)).sc.replacementPlan;
      expect(nd.fingerprint).not.toBe(prevDiff.fingerprint);
      expect((await validate(prevDiff.replacementPlanId)).sc.status).toBe("STALE");
      expect((await prepareDiff(h, prev)).sc).toMatchObject({ code: "PLAN_NOT_READY" });
    }
    // Changed key / translation (new draft revision) → the payload plan and its source diff are stale.
    const cur = (await call<{ plan: { planId: string; fingerprint: string } }>(h, "localization_prepare_payload_plan", { draftId: p.draftId, draftRevision: p.revision, brandIds: ["beymen"] })).sc.plan;
    const curDiff = (await prepareDiff(h, cur)).sc.replacementPlan;
    const kesfet = p.candidates.find((c) => c.tr === "Keşfet")?.candidateId as string;
    const prop = await call<{ draft: { revision: number } }>(h, "localization_propose_translations", { draftId: p.draftId, expectedRevision: p.revision, proposals: [{ candidateId: kesfet, key: "productDetail.actions.explore", en: "Explore" }] });
    expect((await validate(curDiff.replacementPlanId)).sc.reasons.map((r) => r.code).join(" ")).toMatch(/DRAFT_REVISION_CHANGED/);
    // Stale source evidence: permanent, even after restoring the file.
    const fresh = (await call<{ plan: { planId: string; fingerprint: string } }>(h, "localization_prepare_payload_plan", { draftId: p.draftId, draftRevision: prop.sc.draft.revision, brandIds: ["beymen"] })).sc.plan;
    const freshDiff = (await prepareDiff(h, fresh)).sc.replacementPlan;
    expect(file((await call<DiffResult>(h, "localization_get_source_diff", { replacementPlanId: freshDiff.replacementPlanId })).sc, PD).diff).toContain("productDetail.actions.explore");
    const original = (REPLACE_BASELINE[PD] as string).replace("    <p>Ürün Açıklaması</p>\n", '    <p>Ürün Açıklaması</p>\n    <p>Ücretsiz Kargo</p>\n    <button>Keşfet</button>\n    <input placeholder="Ürün Ara">\n');
    repo.write(PD, original.replace("Ücretsiz Kargo", "Ücretsiz Kargo!"));
    expect((await validate(freshDiff.replacementPlanId)).sc.status).toBe("STALE");
    repo.write(PD, original);
    expect((await validate(freshDiff.replacementPlanId)).sc.status).toBe("STALE");
    const got = await call<{ status: string }>(h, "localization_get_source_diff", { replacementPlanId: freshDiff.replacementPlanId });
    expect(got.sc.status).toBe("INVALIDATED");
  });

  it("AC-080 stale repository profile and narrowed selection", async () => {
    const h = await harness();
    const repo = track(replaceRepo());
    briefChange(repo);
    // Narrowed: only "Ürün Ara" kept; the other two new texts stay untouched static text in the diff.
    const p = await pipeline(h, repo, (tr) => BRIEF_KEYS[tr] as [string, string], { keep: (c) => c.tr === "Ürün Ara" });
    const d = (await prepareDiff(h, p.plan)).sc;
    expect(d.replacementPlan.counts).toMatchObject({ selected: 1, replacements: 1 });
    const f = file(d, PD);
    expect(f.diff).toContain('-    <input placeholder="Ürün Ara">');
    expect(f.diff).toContain("     <p>Ücretsiz Kargo</p>");
    expect(f.diff).toContain("     <button>Keşfet</button>");
    // A rule document change makes the repository profile stale → the source diff is stale.
    repo.write(".cursor/rules/i18n.mdc", "---\ndescription: changed\n---\n- changed\n");
    const v = await call<{ status: string }>(h, "localization_validate_source_diff", { replacementPlanId: d.replacementPlan.replacementPlanId });
    expect(v.sc.status).toBe("STALE");
  });

  it("AC-081 review application: the exact diff is part of the server state, withdrawn and rebuilt on changes, and bound into the confirmation; JSON export stays available when replacement is blocked", async () => {
    const h = await connectHarness({ git, config: {}, clientCapabilities: { elicitation: { form: {} } }, setup: (client) => client.setRequestHandler("elicitation/create", () => Promise.resolve({ action: "accept", content: { reviewedExactPlan: true, translationsReviewed: true } } as never)) });
    cleanups.push(h.close);
    const repo = track(replaceRepo());
    briefChange(repo);
    repo.write("app/components/promo/PromoNoScript.vue", C.PROMO_NO_SCRIPT);
    const p = await pipeline(h, repo, (tr, comp, i) => BRIEF_KEYS[tr] ?? C.keyFor(tr, comp, i));
    type Rs = { reviewSessionId: string; plan: { planId: string; fingerprint: string; json: string } | null; replacement: null | { replacementPlanId: string; fingerprint: string; eligibility: string; files: Array<{ path: string; diff: string }>; blocked: Array<{ reason: string }>; execution: { status: string } }; confirmation: null | { replacementFingerprint: string | null } };
    const open = await call<Rs>(h, "localization_open_review", { draftId: p.draftId, draftRevision: p.revision });
    expect(open.sc.replacement).toBeNull();
    let rev = 0;
    const update = (args: Record<string, unknown>) => call<Rs>(h, "localization_update_review", { reviewSessionId: open.sc.reviewSessionId, requestRevision: ++rev, ...args });
    const a = (await update({ brandIds: ["beymen"] })).sc;
    expect(a.replacement).toMatchObject({ eligibility: "PARTIALLY_ELIGIBLE", execution: { status: "BLOCKED" } });
    expect(a.replacement?.files[0]?.diff).toContain("+    <p>{{ t('productDetail.delivery.freeShipping') }}</p>");
    expect(a.replacement?.blocked.map((b) => b.reason)).toEqual(["BINDING_NO_SCRIPT_SETUP_BLOCK"]);
    expect(a.plan?.json).toBe(JSON.stringify(JSON.parse(a.plan?.json ?? "[]"), null, 2));
    // Confirmation binds the exact source diff.
    const c = await call<{ outcome: string }>(h, "localization_confirm_review", { reviewSessionId: a.reviewSessionId, planId: a.plan?.planId, expectedFingerprint: a.plan?.fingerprint });
    expect(c.sc.outcome).toBe("accepted");
    const b = (await update({})).sc;
    expect(b.confirmation?.replacementFingerprint).toBe(a.replacement?.fingerprint);
    // A tag change → new payload plan → new source diff; the old diff is stale; the confirmation is gone.
    const t2 = (await update({ tags: ["atlas", "cop_locales"] })).sc;
    expect(t2.replacement?.fingerprint).not.toBe(a.replacement?.fingerprint);
    expect(t2.confirmation).toBeNull();
    expect((await call<{ status: string }>(h, "localization_validate_source_diff", { replacementPlanId: a.replacement?.replacementPlanId })).sc.status).toBe("STALE");
  });

  it("AC-082 production mutation stays disabled: every source diff tool is read-only, takes identifiers only and writes nothing", async () => {
    const h = await harness();
    const tools = (await h.client.listTools()).tools.filter((t) => /source_diff/.test(t.name));
    expect(tools.map((t) => t.name).sort()).toEqual(["localization_get_source_diff", "localization_prepare_source_diff", "localization_validate_source_diff"]);
    for (const t of tools) {
      expect(t.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false, openWorldHint: false });
      expect(Object.keys((t.inputSchema as { properties: Record<string, unknown> }).properties).sort()).toEqual(t.name === "localization_prepare_source_diff" ? ["expectedFingerprint", "planId"] : t.name === "localization_get_source_diff" ? ["fileIndex", "replacementPlanId"] : ["expectedFingerprint", "replacementPlanId"]);
    }
    // Caller-provided paths, patches, snippets or authorization are rejected by the strict schemas.
    for (const extra of [{ path: "app/x.vue" }, { patch: "--- a" }, { edits: [] }, { authorized: true }, { remoteVerified: true }]) {
      expect((await call(h, "localization_prepare_source_diff", { planId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", expectedFingerprint: "x", ...extra })).isError).toBe(true);
    }
  });
});

describe("AC-139 approved OD-059 WARN_ONLY end to end (production default)", { timeout: 120_000 }, () => {
  it("AC-139 an unbounded dynamic key expression alone no longer blocks: keys are LOCALLY_VALIDATED with a visible warning; JSON, export and the source diff are prepared; the review confirmation names the residual collision risk", async () => {
    expect(UNBOUNDED_DYNAMIC_KEY_POLICY).toBe("WARN_ONLY");
    const h = await harness();
    // A committed composable whose keys are computed entirely at runtime (parameter and function result).
    const repo = track(replaceRepo({ "app/composables/page/usePageHeader.ts": "export function usePageHeader(titleKey: string) {\n  const { t } = useI18n()\n  return { title: t(titleKey), subtitle: t(resolveSubtitleKey()) }\n}\n" }));
    briefChange(repo);
    const before = snapshotRepo(repo.root);
    const p = await pipeline(h, repo, (tr) => BRIEF_KEYS[tr] as [string, string]); // asserts LOCALLY_VALIDATED
    const found = h.context.planStore.lookup(p.plan.planId);
    if (!found.ok) throw new Error("plan missing");
    const warned = found.plan.reviewRequirements.filter((r) => r.includes("UNBOUNDED_DYNAMIC_KEY_USAGE"));
    expect(warned.map((r) => r.split(":")[0]).sort()).toEqual(["productDetail.actions.discover", "productDetail.delivery.freeShipping", "productDetail.search.placeholder"]);
    expect(warned[0]).toMatch(/2 expression\(s\) without static key text could produce any key at runtime; a collision with this key is not excluded/);
    const exported = await call<{ json: string | null }>(h, "localization_get_payload_plan", { planId: p.plan.planId, section: "export" });
    expect(exported.sc.json).toBe(p.json);
    const d = await prepareDiff(h, p.plan);
    expect(d.isError, d.text).toBe(false);
    expect(d.sc.replacementPlan.eligibility).toBe("ELIGIBLE");
    const message = confirmationMessage(found.plan, "CODE", "lumen-nuxt-shop", "main");
    expect(message).toMatch(/Dynamic keys: 3 key\(s\) \(productDetail\.actions\.discover, .*\) carry UNBOUNDED_DYNAMIC_KEY_USAGE .* a runtime collision with these new keys cannot be excluded locally\. Local validation is not global uniqueness/);
    // Existing keys stay protected under the same production policy.
    const s = await call<{ scope: { scopeId: string } }>(h, "localization_scan_git_scope", { workspacePath: repo.root, useRoots: false });
    const prof = await call<{ profile: { profileId: string } }>(h, "localization_discover_repository", { scopeId: s.sc.scope.scopeId });
    const checked = await call<{ results: Array<{ key: string; status: string; dynamicUncertainty: { status: string; unboundedStatus: string; unboundedOverlapping: number; unboundedPolicy: string } }> }>(h, "localization_check_existing_keys", { profileId: prof.sc.profile.profileId, keys: [{ key: "productDetail.info.title" }, { key: "productDetail.gallery.zoom" }] });
    expect(checked.isError, checked.text).toBe(false);
    expect(checked.sc.results[0]).toMatchObject({ status: "CONFLICT" });
    expect(checked.sc.results[1]).toMatchObject({ status: "NOT_FOUND_IN_REPOSITORY_INDEX", dynamicUncertainty: { status: "NONE", unboundedStatus: "WARNING", unboundedOverlapping: 2, unboundedPolicy: "WARN_ONLY" } });
    expect(checked.text).toMatch(/UNBOUNDED_DYNAMIC_KEY_WARNING ×2/);
    expect(snapshotRepo(repo.root)).toEqual(before);
  });
});
