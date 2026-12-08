import { afterEach, describe, expect, it } from "vitest";
import { createGitRunner } from "../../src/git/git-runner.js";
import { connectHarness, structured } from "../helpers/harness.js";
import { fixtureRepo, isolatedGitHome, snapshotRepo, type FixtureRepo } from "../helpers/temp-repo.js";
import { applyNuxtChangeSet, nuxtRepo } from "../helpers/vue-fixture.js";
import { blockedAttempts } from "../setup/network-guard.js";

/** PHASE 04.1 end to end over MCP: Vue 3 / Nuxt 4 / @nuxtjs/i18n compatibility on a SYNTHETIC project. */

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
interface Cand {
  path: string;
  range: { startLine: number; byteStart: number; byteEnd: number };
  classification: string;
  kind: string;
  element: string;
  attribute: string | null;
  display: string;
  adapter: string;
  raw: string;
  replacementContext: { kind: string };
}
interface Extraction {
  extractionId: string;
  outcome: { status: string; eligibleFiles: number; supportedFiles: number };
  coverage: { status: string; reasons: Array<{ code: string }> };
  consumption: { mode: string };
  adapters: unknown;
  vue: unknown;
}
interface Sc {
  snapshotStatus?: string;
  scope?: { scopeId: string };
  profile?: { profileId: string; localization: { mechanismsUsed: string[] }; coverage: { messageSources: unknown }; rules: { securityFindings: number } };
  extractionStatus?: string;
  extraction?: Extraction;
  candidatePreview?: Cand[];
  candidates?: Cand[];
  exclusions?: Array<{ classification: string; reason: string | null; display: string }>;
  frameworks?: { nuxt: unknown[]; mechanisms: unknown };
  keys?: Array<{ key: string }>;
  rules?: Array<{ path: string; constraints: Array<{ kind: string; value: string; status: string }>; references: unknown }>;
  results?: Array<{ key: string; status: string; existingKey: { reasons: Array<{ code: string }> }; remoteVerification: { reasons: Array<{ code: string }> }; ruleCompliance: { violations: unknown[] } }>;
}
async function call(h: H, name: string, args: Record<string, unknown>) {
  const r = await h.client.callTool({ name, arguments: args });
  return { isError: r.isError === true, sc: structured(r) as Sc, text: (r.content as Array<{ text: string }>)[0]?.text ?? "" };
}
async function pipeline(h: H, repo: FixtureRepo) {
  const s = await call(h, "localization_scan_git_scope", { workspacePath: repo.root, useRoots: false });
  expect(s.sc.snapshotStatus, JSON.stringify(s.sc)).toBe("CREATED");
  const scopeId = s.sc.scope?.scopeId as string;
  const d = await call(h, "localization_discover_repository", { scopeId });
  expect(d.isError, JSON.stringify(d.sc)).toBe(false);
  const profileId = d.sc.profile?.profileId as string;
  const x = await call(h, "localization_extract_static_texts", { scopeId, profileId });
  expect(x.sc.extractionStatus, JSON.stringify(x.sc)).toBe("CREATED");
  return { scopeId, profileId, discover: d, extract: x };
}

describe("PHASE 04.1 Vue/Nuxt compatibility (synthetic Lumen Nuxt Shop)", () => {
  it("AC-044 REQ-EXT-015 extraction: Vue template candidates only; localized, moved (HTML→Vue), mixed and script text never candidates; PARTIAL is explicit", async () => {
    const h = await harness();
    const repo = track(nuxtRepo());
    applyNuxtChangeSet(repo);
    const before = snapshotRepo(repo.root);
    const { extract } = await pipeline(h, repo);
    const e = extract.sc.extraction as Extraction;
    const all = (await call(h, "localization_get_extraction", { extractionId: e.extractionId, section: "candidates", limit: 200 })).sc.candidates ?? [];
    expect(all.map((c) => `${c.path}:${c.range.startLine} ${c.classification} ${c.kind === "text" ? c.element : `${c.element}[${c.attribute}]`} ${c.display} ${c.adapter} ${c.replacementContext.kind}`)).toEqual([
      "app/components/product/ProductBadge.vue:2 ADDED span Yeni Sezon vue-sfc@1 vue-text",
      "app/components/product/ProductDetail.vue:5 ADDED p Ücretsiz Kargo vue-sfc@1 vue-text",
      "app/components/product/ProductDetail.vue:6 ADDED input[placeholder] Ürün Ara vue-sfc@1 vue-bound-string-literal",
      "app/components/product/ProductDetail.vue:9 ADDED li Beden Seç vue-sfc@1 vue-text",
    ]);
    // Exact coordinates: the raw text at the range is the candidate's raw value.
    const { readFileSync } = await import("node:fs");
    for (const c of all) {
      const bytes = readFileSync(`${repo.root}/${c.path}`);
      expect(bytes.subarray(c.range.byteStart, c.range.byteEnd).toString("utf8")).toBe(c.raw);
    }
    const ex = (await call(h, "localization_get_extraction", { extractionId: e.extractionId, section: "exclusions", limit: 200 })).sc.exclusions ?? [];
    const why = ex.map((x) => `${x.classification}:${x.reason}:${x.display}`);
    expect(why).toEqual(
      expect.arrayContaining([
        "MOVED_UNCHANGED:SAME_TEXT_REMOVED_ELSEWHERE_IN_SCOPE:Kampanya Detayları",
        "ALREADY_LOCALIZED:VUE_I18N_EXPRESSION:t('productDetail.info.price')",
        "UNSUPPORTED:MIXED_INTERPOLATION:Toplam",
        "UNSUPPORTED:SCRIPT_STRING_LITERAL_NOT_EXTRACTED:Sepete eklendi",
      ]),
    );
    expect(e.outcome.status).toBe("PROCESSED_PARTIAL");
    expect(e.coverage.status).toBe("PARTIAL");
    expect(e.consumption.mode).toBe("PARTIAL_REQUIRES_EXPLICIT_ACKNOWLEDGEMENT");
    expect(e.adapters).toEqual([{ id: "html", version: 1 }, { id: "vue-sfc", version: 1 }]);
    expect(e.vue).toMatchObject({ files: 2, templatesProcessed: 2, templatesUnsupported: 0, scriptBlocksProcessed: 1, scriptLiteralsNotExtracted: 1 });
    expect(extract.text).toMatch(/Vue SFC: 2 file\(s\)/);
    expect(extract.text).toMatch(/Outcome: PROCESSED_PARTIAL/);
    expect(snapshotRepo(repo.root)).toEqual(before);
    expect(blockedAttempts).toEqual([]);
  });

  it("AC-045 REQ-KEY-017/018/019 profile: Nuxt facts, vue-i18n keys (template, script, auto-import, alias constant), runtime messages NOT_CHECKED, corrected rules", async () => {
    const h = await harness();
    const repo = track(nuxtRepo());
    applyNuxtChangeSet(repo);
    const { profileId, discover } = await pipeline(h, repo);
    expect(discover.sc.profile?.localization.mechanismsUsed).toContain("vue-i18n");
    expect(discover.sc.profile?.coverage.messageSources).toEqual({ repositoryLocal: "NONE_FOUND", runtimeLoading: "DETECTED_NOT_INDEXED", remoteApiChecked: false, remote: "NOT_CHECKED" });
    expect(discover.sc.profile?.rules.securityFindings).toBe(0);
    expect(discover.text).toMatch(/Nuxt \(root\): major 4 · srcDir app \(NUXT4_APP_DIRECTORY\)/);
    const fw = (await call(h, "localization_get_repository_profile", { profileId, section: "frameworks" })).sc.frameworks;
    expect(fw?.nuxt[0]).toMatchObject({ srcDir: "app", i18nModule: { declared: true, registered: "YES" }, autoImports: { useI18n: true }, config: { i18n: { langDir: null, detectBrowserLanguage: false } } });
    expect(fw?.mechanisms).toEqual([{ id: "nuxt-i18n", support: "KEY_RECOGNITION_PARTIAL", applications: [""] }]);
    const keys = (await call(h, "localization_get_repository_profile", { profileId, section: "keyIndex", limit: 100 })).sc.keys?.map((k) => k.key);
    expect(keys).toEqual(["cart.summary.emptyTitle", "productDetail.actions.addToCart", "productDetail.actions.close", "productDetail.info.price", "productDetail.info.terms", "productDetail.info.title"]);
    const rules = (await call(h, "localization_get_repository_profile", { profileId, section: "rules" })).sc.rules ?? [];
    const mdc = rules.find((r) => r.path === ".cursor/rules/i18n.mdc");
    expect(mdc?.constraints.map((c) => `${c.kind}:${c.value}:${c.status}`)).toEqual(["CASE_STYLE:camelCase:EXPLICIT_ENFORCEABLE", "SEGMENT_SEPARATOR:.:EXPLICIT_ENFORCEABLE"]);
    expect(mdc?.references).toEqual([{ target: "docs/i18n.md", line: 8, status: "FOLLOWED" }]);
    const check = await call(h, "localization_check_existing_keys", {
      profileId,
      keys: [
        { key: "productDetail.info.title", sourcePath: "app/components/product/ProductDetail.vue" },
        { key: "productDetail.actions.addToCart", sourcePath: "app/components/product/ProductDetail.vue" },
        { key: "productDetail.info.freeShipping", sourcePath: "app/components/product/ProductDetail.vue" },
        { key: "ProductDetailFreeShipping", sourcePath: "app/components/product/ProductDetail.vue" },
        { key: "product_detail_free_shipping", sourcePath: "app/components/product/ProductDetail.vue" },
        { key: "product.Detail.FreeShipping", sourcePath: "app/components/product/ProductDetail.vue" },
      ],
    });
    const results = check.sc.results ?? [];
    const status = results.map((r) => `${r.key}:${r.status}`);
    expect(status).toEqual([
      "productDetail.info.title:CONFLICT",
      "productDetail.actions.addToCart:CONFLICT",
      "productDetail.info.freeShipping:UNCERTAIN",
      "ProductDetailFreeShipping:INVALID_RULE",
      "product_detail_free_shipping:INVALID_RULE",
      "product.Detail.FreeShipping:INVALID_RULE",
    ]);
    const fresh = results[2];
    expect(fresh).toMatchObject({ availability: "NOT_ESTABLISHED", remoteApi: "NOT_CHECKED", messageSources: { runtimeLoading: "DETECTED_NOT_INDEXED", remoteApiChecked: false } });
    expect(fresh?.remoteVerification.reasons.map((r) => r.code)).toContain("RUNTIME_MESSAGES_NOT_INDEXED");
    // Still UNCERTAIN locally — for a LOCAL reason (the unanalysed legacy HTML file), not because of the remote dimension.
    expect(fresh?.existingKey.reasons.map((r) => r.code)).not.toContain("RUNTIME_MESSAGES_NOT_INDEXED");
    expect(fresh?.ruleCompliance.violations).toEqual([]);
    expect(blockedAttempts).toEqual([]);
  });

  it("AC-046 REQ-EXT-017 an empty scope and a scope without supported files are never reported as complete processing", async () => {
    const h = await harness();
    const clean = track(nuxtRepo());
    const a = await pipeline(h, clean);
    expect(a.extract.sc.extraction?.outcome).toMatchObject({ status: "EMPTY_SCOPE", eligibleFiles: 0 });
    expect(a.extract.text).toMatch(/EMPTY_SCOPE.*not evidence that extraction works/);
    const svelte = track(fixtureRepo({ "package.json": '{"dependencies":{"svelte":"5.0.0"}}\n', "src/App.svelte": "<p>Merhaba</p>\n" }));
    svelte.write("src/App.svelte", "<p>Merhaba</p>\n<p>Yeni Metin</p>\n");
    const b = await pipeline(h, svelte);
    expect(b.extract.sc.extraction?.outcome).toMatchObject({ status: "NO_SUPPORTED_FILES", eligibleFiles: 1, supportedFiles: 0 });
    expect(b.extract.sc.extraction?.coverage.status).toBe("PARTIAL");
    expect(b.extract.sc.candidatePreview).toEqual([]);
  });

  it("AC-046 REQ-EXT-017 Vue changes inside an unsupported template language are PARTIAL, never silently complete", async () => {
    const h = await harness();
    const repo = track(fixtureRepo({ "package.json": '{"dependencies":{"vue":"3.5.27"}}\n', "src/P.vue": '<template lang="pug">\np Merhaba\n</template>\n' }));
    repo.write("src/P.vue", '<template lang="pug">\np Merhaba\np Yeni Metin\n</template>\n');
    const { extract } = await pipeline(h, repo);
    expect(extract.sc.extraction?.coverage.reasons.map((r) => r.code)).toContain("UNSUPPORTED_SFC_CONTENT");
    expect(extract.sc.extraction?.outcome.status).toBe("PROCESSED_PARTIAL");
    expect(extract.sc.candidatePreview).toEqual([]);
  });

  it("AC-047 PHASE 04 matching protections apply to Vue: moves, id-anchored modification, script→template moves, identical siblings", async () => {
    const h = await harness();
    const A = (body: string, script: string) => `<template>\n  <div>\n${body}  </div>\n</template>\n<script setup>\n${script}</script>\n`;
    const repo = track(
      fixtureRepo({
        "package.json": '{"dependencies":{"vue":"3.5.27","vue-i18n":"11.2.8"}}\n',
        "src/A.vue": A('    <p>Sepet Özeti</p>\n    <h3 id="baslik">Eski Başlık</h3>\n    <ul><li>Aynı Metin</li></ul>\n', "const msg = 'Stokta Yok'\n"),
        "src/B.vue": "<template>\n  <section>\n    <p>Mevcut</p>\n  </section>\n</template>\n",
      }),
    );
    repo.write("src/A.vue", A('    <h3 id="baslik">Yeni Başlık</h3>\n    <ul><li>Aynı Metin</li><li>Aynı Metin</li></ul>\n    <p>Stokta Yok</p>\n', "const msg = 1\n"));
    repo.write("src/B.vue", "<template>\n  <section>\n    <p>Mevcut</p>\n    <p>Sepet Özeti</p>\n    <p>Gerçekten Yeni</p>\n  </section>\n</template>\n");
    const { extract } = await pipeline(h, repo);
    const e = extract.sc.extraction as Extraction;
    const cands = (await call(h, "localization_get_extraction", { extractionId: e.extractionId, section: "candidates", limit: 100 })).sc.candidates ?? [];
    expect(cands.map((c) => `${c.path} ${c.classification} ${c.display}`)).toEqual(["src/A.vue MODIFIED Yeni Başlık", "src/B.vue ADDED Gerçekten Yeni"]);
    const ex = (await call(h, "localization_get_extraction", { extractionId: e.extractionId, section: "exclusions", limit: 100 })).sc.exclusions ?? [];
    const why = ex.map((x) => `${x.classification}:${(x.reason ?? "").split(" ")[0] ?? ""}:${x.display}`);
    expect(why).toEqual(expect.arrayContaining(["MOVED_UNCHANGED:SAME_TEXT_REMOVED_ELSEWHERE_IN_SCOPE:Sepet Özeti", "AMBIGUOUS:POSSIBLE_MOVE_FROM_UNSUPPORTED_SOURCE:Stokta Yok", "AMBIGUOUS:REPEATED_IDENTICAL_SIBLINGS:Aynı Metin"]));
  });

  it("AC-048 security: nuxt.config and SFC scripts are never executed; nothing in the repository changes; no network", async () => {
    const h = await harness();
    const repo = track(
      fixtureRepo({
        "package.json": '{"dependencies":{"nuxt":"^4.3.0","@nuxtjs/i18n":"^10.2.1"}}\n',
        "nuxt.config.ts": "import { writeFileSync } from 'node:fs'\nwriteFileSync('PWNED_CONFIG', 'x')\nfetch('http://127.0.0.1:9/x')\nexport default defineNuxtConfig({ modules: ['@nuxtjs/i18n'] })\n",
        "app/app.vue": "<template><p>Merhaba</p></template>\n<script setup>\nrequire('node:fs').writeFileSync('PWNED_SFC', 'x')\n</script>\n",
      }),
    );
    repo.write("app/app.vue", "<template><p>Merhaba</p><p>Yeni Metin</p></template>\n<script setup>\nrequire('node:fs').writeFileSync('PWNED_SFC', 'x')\n</script>\n");
    const before = snapshotRepo(repo.root);
    const { discover } = await pipeline(h, repo);
    expect(discover.text).toMatch(/useI18n auto-import recognized/);
    expect(snapshotRepo(repo.root)).toEqual(before);
    const { existsSync } = await import("node:fs");
    expect(existsSync(`${repo.root}/PWNED_CONFIG`) || existsSync(`${repo.root}/PWNED_SFC`)).toBe(false);
    expect(blockedAttempts).toEqual([]);
  });
});
