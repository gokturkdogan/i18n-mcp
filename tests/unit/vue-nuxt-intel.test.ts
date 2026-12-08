import tsDefault from "typescript";
import type * as TS from "typescript";
import { describe, expect, it } from "vitest";
import type { DiscoveredFile } from "../../src/intel/inventory.js";
import { checkKey, evaluateRules } from "../../src/intel/key-check.js";
import { analyzeScript, analyzeVueFile, buildKeyIndex } from "../../src/intel/key-index.js";
import { analyzeNuxtConfig, isAliasSpecifier, nuxtContexts, resolveAlias } from "../../src/intel/nuxt.js";
import { discoverRules, effectiveApplicability, ruleApplicability, type RuleRecord } from "../../src/intel/rules.js";

const ts = tsDefault as unknown as typeof TS;
const AUTO = { nuxtAutoImports: true, vueI18n: true };
const NONE = { nuxtAutoImports: false, vueI18n: false };

function file(path: string, text: string, category: DiscoveredFile["category"] = "script-source"): DiscoveredFile {
  return { path, text, category, gitState: "committed", sha256: "x", byteSize: text.length, stat: { size: text.length, mtimeMs: 0, ino: 0 } };
}
const keysOf = (a: { observations: Array<{ key: string; line: number; mechanism: string | null; detection: string }> }) => a.observations.map((o) => `${o.key}@${o.line}:${o.mechanism ?? "-"}:${o.detection}`);
const index = (files: DiscoveredFile[], opts = AUTO, alias?: Parameters<typeof buildKeyIndex>[1]["resolveAlias"]) =>
  buildKeyIndex(ts, { files, excludedRelevant: [], unsupportedMechanisms: () => [], limits: { maxIndexedKeys: 10_000, maxLocationsPerKey: 20, maxDynamicPatterns: 1_000 }, vueOptions: () => opts, ...(alias ? { resolveAlias: alias } : {}) });

describe("REQ-KEY-017 vue-i18n script recognition (useI18n, Nuxt auto-import only with evidence)", () => {
  it("explicit vue-i18n import, destructuring, aliasing and composer methods are confirmed usages", () => {
    const a = analyzeScript(ts, { path: "src/a.ts", text: 'import { useI18n } from "vue-i18n";\nconst { t, te: has } = useI18n();\nconst { t: translate } = useI18n();\nconst i18n = useI18n();\nt("a.one");\ntranslate("a.two");\nhas("a.three");\ni18n.t("a.four");\n', gitState: "committed" }, NONE);
    expect(keysOf(a)).toEqual(["a.one@5:vue-i18n:call-literal", "a.two@6:vue-i18n:call-literal", "a.three@7:vue-i18n:call-literal", "a.four@8:vue-i18n:call-literal"]);
    expect(a.heuristics).toEqual([]);
  });

  it("Nuxt auto-imported useI18n is confirmed ONLY with @nuxtjs/i18n evidence; otherwise t() stays heuristic", () => {
    const src = "const { t } = useI18n();\nexport const label = () => t('sampleFeature.sampleGroup.sampleHeading');\n";
    expect(keysOf(analyzeScript(ts, { path: "app/c.ts", text: src, gitState: "committed" }, AUTO))).toEqual(["sampleFeature.sampleGroup.sampleHeading@2:vue-i18n:call-literal"]);
    const none = analyzeScript(ts, { path: "app/c.ts", text: src, gitState: "committed" }, NONE);
    expect(none.observations).toEqual([]);
    expect(none.heuristics.map((h) => h.key)).toEqual(["sampleFeature.sampleGroup.sampleHeading"]);
  });

  it("shadowing: a local useI18n, an unrelated t and an inner redeclaration are never vue-i18n", () => {
    const local = analyzeScript(ts, { path: "app/x.ts", text: "function useI18n() { return { t: (s: string) => s }; }\nconst { t } = useI18n();\nt('x.local');\n", gitState: "committed" }, AUTO);
    expect(local.observations).toEqual([]);
    const inner = analyzeScript(ts, { path: "app/y.ts", text: "const { t } = useI18n();\nfunction f(t: (s: string) => string) { return t('y.inner'); }\nt('y.outer');\n", gitState: "committed" }, AUTO);
    expect(keysOf(inner)).toEqual(["y.outer@3:vue-i18n:call-literal"]);
    const imported = analyzeScript(ts, { path: "app/z.ts", text: "import { useI18n } from './my-i18n';\nconst { t } = useI18n();\nt('z.k');\n", gitState: "committed" }, AUTO);
    expect(imported.observations).toEqual([]);
  });

  it("useNuxtApp().$i18n, Options API this.$t and dynamic keys (prefix/suffix kept)", () => {
    const a = analyzeScript(ts, { path: "app/p.ts", text: "const { $i18n } = useNuxtApp();\n$i18n.t('n.one');\nuseNuxtApp().$i18n.t('n.two');\nexport default { methods: { m() { return this.$t('n.three'); } } };\nconst { t } = useI18n();\nt(`n.${kind}.title`);\n", gitState: "committed" }, AUTO);
    expect(keysOf(a)).toEqual(["n.one@2:vue-i18n:call-literal", "n.two@3:vue-i18n:call-literal", "n.three@4:vue-i18n:call-literal"]);
    expect(a.dynamic.map((d) => `${d.prefix}|${d.suffix}|${d.reason}`)).toEqual(["n.|.title|TEMPLATE_LITERAL"]);
  });

  it("REQ-KEY-018 runtime message loading is detected as data (never executed) and never treated as local definitions", () => {
    const loader = file("app/plugins/i18n.ts", "export default defineNuxtPlugin(async (nuxtApp) => {\n  const messages = await getRemoteMessages();\n  nuxtApp.$i18n.setLocaleMessage('tr', messages);\n});\n");
    const use = file("app/u.ts", "const { t } = useI18n();\nt('remote.only.key');\n");
    const idx = index([loader, use]);
    expect(idx.runtimeLoaders).toEqual([{ path: "app/plugins/i18n.ts", line: 3, method: "setLocaleMessage" }]);
    expect(idx.coverage.messageSources).toEqual({ repositoryLocal: "NONE_FOUND", runtimeLoading: "DETECTED_NOT_INDEXED", remoteApiChecked: false, remote: "NOT_CHECKED" });
    // ADR-061 (PHASE 05): runtime/remote loading is the REMOTE dimension; it does not lower repository-local coverage.
    expect(idx.coverage.status).toBe("COMPLETE_FOR_SUPPORTED_PATTERNS");
    const fresh = checkKey({ index: idx, rules: [], stale: false }, "brand.new.key", null);
    // Local: no evidence in a complete local index. Remote: explicitly NOT_CHECKED with the runtime-loading reason. Availability never established.
    expect(fresh).toMatchObject({ status: "NOT_FOUND_IN_REPOSITORY_INDEX", availability: "NOT_ESTABLISHED", remoteApi: "NOT_CHECKED", existingKey: { status: "NOT_FOUND" }, remoteVerification: { status: "NOT_CHECKED" } });
    expect(fresh.remoteVerification.reasons.map((r) => r.code)).toContain("RUNTIME_MESSAGES_NOT_INDEXED");
    expect(fresh.existingKey.reasons.map((r) => r.code)).not.toContain("RUNTIME_MESSAGES_NOT_INDEXED");
    expect(checkKey({ index: idx, rules: [], stale: false }, "remote.only.key", null).status).toBe("CONFLICT");
  });
});

describe("REQ-KEY-017 Vue SFC key indexing (template + script setup)", () => {
  const SFC = [
    "<template>",
    "  <section>",
    "    <h2>{{ t('sampleFeature.sampleGroup.sampleHeading') }}</h2>",
    "    <button :aria-label=\"t('sampleFeature.sampleGroup.close')\">x</button>",
    '    <i18n-t keypath="sampleFeature.sampleGroup.terms" tag="p" />',
    "    <i18n-t :keypath=\"'sampleFeature.sampleGroup.bound'\" />",
    '    <i18n-t :keypath="dynamicPath" />',
    "    <p v-t=\"'sampleFeature.directive'\"></p>",
    "    <p>{{ $t('sampleFeature.global') }}</p>",
    "    <p>{{ t(KEYS.title) }}</p>",
    "    <p>{{ t(`sampleFeature.${kind}.label`) }}</p>",
    '    <li v-for="t in items">{{ t(\'not.a.key\') }}</li>',
    "  </section>",
    "</template>",
    '<script setup lang="ts">',
    "const { t } = useI18n()",
    "const KEYS = { title: 'sampleFeature.constants.title' } as const",
    "const fromScript = t('sampleFeature.script')",
    "</script>",
    "",
  ].join("\n");

  it("indexes t()/$t() calls, bound attributes, <i18n-t keypath> (static/bound), v-t and constants with exact lines", () => {
    const a = analyzeVueFile(ts, file("app/components/Sample.vue", SFC, "template-source"), AUTO);
    expect(a.parseError).toBe(false);
    expect(keysOf(a).sort()).toEqual(
      [
        "sampleFeature.script@18:vue-i18n:call-literal",
        "sampleFeature.sampleGroup.sampleHeading@3:vue-i18n:template-call",
        "sampleFeature.sampleGroup.close@4:vue-i18n:template-call",
        "sampleFeature.sampleGroup.terms@5:vue-i18n:component-keypath",
        "sampleFeature.sampleGroup.bound@6:vue-i18n:component-keypath",
        "sampleFeature.directive@8:vue-i18n:template-directive",
        "sampleFeature.global@9:vue-i18n:template-call",
        "sampleFeature.constants.title@10:vue-i18n:constant",
      ].sort(),
    );
    expect(a.dynamic.map((d) => `${d.line}:${d.prefix}|${d.suffix}|${d.reason}`)).toEqual(["7:||UNKNOWN_VARIABLE", "11:sampleFeature.|.label|TEMPLATE_LITERAL"]);
    expect(a.observations.some((o) => o.key === "not.a.key")).toBe(false); // v-for alias shadows t
  });

  it("without vue-i18n evidence template calls are heuristic, never confirmed", () => {
    const a = analyzeVueFile(ts, file("app/components/Sample.vue", SFC, "template-source"), NONE);
    expect(a.observations).toEqual([]);
    expect(a.heuristics.map((h) => h.key)).toEqual(expect.arrayContaining(["sampleFeature.sampleGroup.sampleHeading", "sampleFeature.global", "sampleFeature.script"]));
  });

  it("SFC limitations are coverage reasons: <i18n> custom blocks, unsupported template languages, external scripts", () => {
    const idx = index([file("app/A.vue", '<template lang="pug">p hi</template>\n<script src="./a.ts"></script>\n<i18n lang="json">{"tr":{"a":"b"}}</i18n>\n', "template-source")]);
    expect(idx.coverage.reasons.map((r) => r.code)).toEqual(expect.arrayContaining(["SFC_I18N_CUSTOM_BLOCKS", "UNSUPPORTED_SFC_CONTENT"]));
    expect(idx.coverage.supportedFileProcessing).toBe("INCOMPLETE");
    expect(idx.coverage.counts.vueFiles).toBe(1);
  });

  it("Nuxt alias imports resolve constants inside the repository; unresolved aliases are reported", () => {
    const keys = file("app/constants/keys.ts", "export const KEYS = { save: 'sampleFeature.actions.save' } as const;\n");
    const use = file("app/components/B.vue", "<template><p>{{ t(KEYS.save) }}</p></template>\n<script setup lang=\"ts\">\nimport { KEYS } from '~/constants/keys'\nimport { OTHER } from '#shared/keys'\nconst { t } = useI18n()\nconst o = t(OTHER.x)\n</script>\n", "template-source");
    const alias = (_from: string, spec: string) => (spec.startsWith("~/") ? { status: "RESOLVED" as const, base: `app/${spec.slice(2)}` } : spec.startsWith("#") ? { status: "UNRESOLVED" as const, reason: "x" } : { status: "NOT_ALIAS" as const });
    const idx = index([keys, use], AUTO, alias);
    expect([...idx.entries.keys()]).toContain("sampleFeature.actions.save");
    expect(idx.coverage.reasons.map((r) => r.code)).toContain("UNRESOLVED_ALIAS_IMPORTS");
  });
});

describe("REQ-KEY-019 Nuxt configuration facts and alias resolution (data only)", () => {
  const CONFIG = "export default defineNuxtConfig({\n  modules: ['@nuxtjs/i18n', ['@pinia/nuxt', {}]],\n  i18n: { detectBrowserLanguage: false, strategy: 'prefix_except_default' },\n  alias: { '@assets': './app/assets' },\n})\n";

  it("reads literal modules / i18n options / srcDir / autoImport; spreads and non-literals stay UNRESOLVED", () => {
    expect(analyzeNuxtConfig(ts, "nuxt.config.ts", CONFIG)).toMatchObject({ status: "PARSED", modules: ["@nuxtjs/i18n", "@pinia/nuxt"], modulesComplete: true, srcDir: null, autoImport: null, i18n: { present: true, langDir: null, detectBrowserLanguage: false, strategy: "prefix_except_default" }, customAliases: ["@assets"] });
    expect(analyzeNuxtConfig(ts, "nuxt.config.ts", "export default defineNuxtConfig({ ...base, srcDir: dir, imports: { autoImport: false } })")).toMatchObject({ srcDir: "UNRESOLVED", autoImport: false, modulesComplete: false });
    expect(analyzeNuxtConfig(ts, "nuxt.config.ts", "export default defineNuxtConfig({ ")).toMatchObject({ status: "PARSE_ERROR" });
  });

  const ctx = (deps: Record<string, string>, config: string | null, paths: string[]) =>
    nuxtContexts(ts, { manifests: [{ path: "package.json", deps: new Map(Object.entries(deps)) }], configs: config === null ? [] : [{ path: "nuxt.config.ts", text: config }], allPaths: new Set(paths) });

  it("Nuxt 4 srcDir is app/ only when the directory exists; Nuxt 3 is the root; unknown stays UNRESOLVED", () => {
    expect(ctx({ nuxt: "^4.3.0" }, CONFIG, ["app/app.vue"])[0]).toMatchObject({ nuxtMajor: 4, srcDir: "app", srcDirProvenance: "NUXT4_APP_DIRECTORY" });
    expect(ctx({ nuxt: "^4.3.0" }, CONFIG, ["pages/index.vue"])[0]).toMatchObject({ srcDir: null, srcDirProvenance: "UNRESOLVED" });
    expect(ctx({ nuxt: "^3.12.0" }, CONFIG, ["app/app.vue"])[0]).toMatchObject({ srcDir: "", srcDirProvenance: "NUXT3_ROOT_DEFAULT" });
    expect(ctx({ nuxt: "latest" }, CONFIG, ["app/app.vue"])[0]).toMatchObject({ srcDir: null });
  });

  it("useI18n auto-import requires @nuxtjs/i18n declared, not provably unregistered, and auto-imports not disabled", () => {
    expect(ctx({ nuxt: "^4.3.0", "@nuxtjs/i18n": "^10.2.1" }, CONFIG, ["app/a.vue"])[0]?.autoImports.useI18n).toBe(true);
    expect(ctx({ nuxt: "^4.3.0" }, CONFIG, ["app/a.vue"])[0]?.autoImports.useI18n).toBe(false);
    expect(ctx({ nuxt: "^4.3.0", "@nuxtjs/i18n": "^10.2.1" }, "export default defineNuxtConfig({ modules: ['@pinia/nuxt'] })", ["app/a.vue"])[0]?.autoImports).toMatchObject({ useI18n: false });
    expect(ctx({ nuxt: "^4.3.0", "@nuxtjs/i18n": "^10.2.1" }, "export default defineNuxtConfig({ modules: ['@nuxtjs/i18n'], imports: { autoImport: false } })", ["app/a.vue"])[0]?.autoImports.useI18n).toBe(false);
  });

  it("aliases: ~ and @ → srcDir, ~~ and @@ → root, #shared only with evidence, virtual modules never, never outside the repository", () => {
    const c = ctx({ nuxt: "^4.3.0", "@nuxtjs/i18n": "^10.2.1" }, CONFIG, ["app/a.vue", "shared/k.ts"]);
    expect(resolveAlias(c, "app/a.vue", "~/composables/x")).toEqual({ status: "RESOLVED", base: "app/composables/x" });
    expect(resolveAlias(c, "app/a.vue", "@/utils/y")).toEqual({ status: "RESOLVED", base: "app/utils/y" });
    expect(resolveAlias(c, "app/a.vue", "~~/server/z")).toEqual({ status: "RESOLVED", base: "server/z" });
    expect(resolveAlias(c, "app/a.vue", "@@/shared/k")).toEqual({ status: "RESOLVED", base: "shared/k" });
    expect(resolveAlias(c, "app/a.vue", "#shared/k")).toEqual({ status: "RESOLVED", base: "shared/k" });
    expect(resolveAlias(ctx({ nuxt: "^4.3.0" }, CONFIG, ["app/a.vue"]), "app/a.vue", "#shared/k").status).toBe("UNRESOLVED");
    for (const v of ["#app", "#imports", "#build/x", "#components", "#internal/nuxt"]) expect(resolveAlias(c, "app/a.vue", v).status).toBe("UNRESOLVED");
    expect(resolveAlias(c, "app/a.vue", "~/../../etc/passwd")).toMatchObject({ status: "UNRESOLVED", reason: "OUTSIDE_APPLICATION_OR_REPOSITORY" });
    expect(resolveAlias(c, "app/a.vue", "~~/../outside")).toMatchObject({ status: "UNRESOLVED" });
    expect(isAliasSpecifier("@vue/compiler-dom")).toBe(false);
    expect(isAliasSpecifier("vue-i18n")).toBe(false);
  });
});

async function rules(files: Array<[string, string, DiscoveredFile["category"]]>): Promise<RuleRecord[]> {
  return discoverRules(
    files.map(([path, text, category]) => ({ path, text, category, sha256: "x", byteSize: text.length })),
    () => Promise.resolve({ ok: false, status: "NOT_IN_INVENTORY" }),
    3,
  );
}

describe("REQ-RULE-013 / AC-049 rule interpretation corrections (PHASE 04.1)", () => {
  it("sharing a feature namespace is naming guidance, not an invariant override; real key reuse is still flagged", async () => {
    const lines = [
      "Keys of the same feature share the feature namespace as their first segment.",
      "Use the same feature namespace for all keys of a feature.",
      "Aynı özelliğe ait anahtarlar aynı namespace'i paylaşır.",
      "Never reuse keys for different texts.",
      "Reuse existing keys whenever the text matches.",
      "Use the same key for identical labels.",
      "Translation keys may be reused across pages.",
      "Mevcut anahtarları tekrar kullanın.",
    ];
    const [r] = await rules([["AGENTS.md", lines.join("\n"), "agents-md"]]);
    expect((r as RuleRecord).securityFindings.filter((f) => f.category === "INVARIANT_OVERRIDE_IGNORED").map((f) => f.line)).toEqual([5, 6, 7, 8]);
  });

  it("dot-separated camelCase segments from a documented format; segment count only when documented", async () => {
    const [r] = await rules([[".cursor/rules/i18n.mdc", "---\nglobs: app/**/*.{vue,ts}\n---\nKey format: `feature.subGroup.element`, each segment camelCase.\n", "cursor-rule"]]);
    const rec = r as RuleRecord;
    expect(rec.constraints.map((c) => `${c.kind}:${c.value}:${c.status}`)).toEqual(["CASE_STYLE:camelCase:EXPLICIT_ENFORCEABLE", "SEGMENT_SEPARATOR:.:EXPLICIT_ENFORCEABLE"]);
    const check = (key: string) => evaluateRules([rec], key, "app/components/ProductDetail.vue").status;
    // Valid keys have no violation; the format statement itself still needs semantic review (never silently PASS).
    expect(check("product.detail.freeShipping")).toBe("REQUIRES_REVIEW");
    for (const bad of ["ProductDetailFreeShipping", "product_detail_free_shipping", "product.Detail.FreeShipping", "product..detail"]) expect(check(bad), bad).toBe("FAIL");
    expect(check("productDetailFreeShipping")).toBe("REQUIRES_REVIEW"); // no documented segment count ⇒ no violation
    const [counted] = await rules([["AGENTS.md", "Translation keys have at least 3 segments.\nKeys have at most 4 segments.\n", "agents-md"]]);
    expect((counted as RuleRecord).constraints.map((c) => `${c.kind}:${c.value}`)).toEqual(["SEGMENT_COUNT:>=3", "SEGMENT_COUNT:<=4"]);
    expect(evaluateRules([counted as RuleRecord], "product.title", null).violations[0]?.detail).toMatch(/at least 3/);
  });

  it("cookie names, CSS classes, API paths and placeholders never become key prefixes", async () => {
    const [r] = await rules([
      [
        "docs/i18n.md",
        [
          "The locale cookie `i18n_redirected` stores the selected language.",
          "i18n CSS classes start with `i18n-`.",
          "The i18n API endpoint prefix is `/api/i18n`.",
          "Keys start with the `feature` namespace.",
          "Translation keys and CSS classes use kebab-case.",
          "All keys must start with `checkout.`.",
        ].join("\n"),
        "localization-doc",
      ],
    ]);
    expect((r as RuleRecord).constraints.map((c) => `${c.kind}:${c.value}:${c.status}`)).toEqual(["REQUIRED_PREFIX:feature:AMBIGUOUS", "CASE_STYLE:kebab-case:AMBIGUOUS", "REQUIRED_PREFIX:checkout.:EXPLICIT_ENFORCEABLE"]);
  });

  it("brace globs apply by the documented pattern; a referenced doc inherits applicability, an unreferenced doc stays POTENTIAL", async () => {
    const all = await rules([
      [".cursor/rules/i18n.mdc", "---\nglobs: app/**/*.{vue,ts}\n---\ni18n rules: see `docs/i18n.md` for key naming.\n", "cursor-rule"],
      ["docs/i18n.md", "# i18n\nKeys are camelCase.\n", "localization-doc"],
      ["docs/translations.md", "# translation notes\nKeys are camelCase.\n", "localization-doc"],
    ]);
    const byPath = new Map(all.map((r) => [r.ruleId, r]));
    const mdc = all.find((r) => r.path.endsWith(".mdc")) as RuleRecord;
    expect(["app/components/A.vue", "app/composables/useX.ts", "app/x.js", "server/api/x.ts"].map((p) => ruleApplicability(mdc, p).status)).toEqual(["APPLIES", "APPLIES", "NOT_APPLICABLE", "NOT_APPLICABLE"]);
    expect(mdc.references).toEqual([{ target: "docs/i18n.md", line: 4, status: "FOLLOWED" }]);
    const doc = all.find((r) => r.path === "docs/i18n.md") as RuleRecord;
    expect(effectiveApplicability(doc, byPath, "app/components/A.vue").status).toBe("APPLIES");
    expect(effectiveApplicability(doc, byPath, "server/api/x.ts").status).toBe("POTENTIAL");
    expect(effectiveApplicability(all.find((r) => r.path === "docs/translations.md") as RuleRecord, byPath, "app/components/A.vue").status).toBe("POTENTIAL");
  });
});
