import tsDefault from "typescript";
import type * as TS from "typescript";
import { describe, expect, it } from "vitest";
import type { Occurrence } from "../../src/extract/html-adapter.js";
import { analyzeVueSfc, looksLinguistic } from "../../src/extract/vue-adapter.js";
import { decodeSource } from "../../src/scope/source-text.js";

const ts = tsDefault as unknown as typeof TS;

const VUE: { mechanisms: Set<string>; frameworks: Set<string>; maxNodes: number; ts?: typeof TS } = { mechanisms: new Set<string>(["nuxt-i18n"]), frameworks: new Set<string>(["nuxt", "vue"]), maxNodes: 100_000, ts };
const run = (src: string, ctx: Partial<typeof VUE> = {}) => analyzeVueSfc(src, { ...VUE, ...ctx });
const brief = (o: Occurrence) => `${o.kind}:${o.tag}${o.attrName ? `[${o.attrName}]` : ""}:${o.display}:${o.status}${o.reason ? `:${o.reason}` : ""}`;
const candidates = (r: ReturnType<typeof run>) => r.occurrences.filter((o) => o.status === "CANDIDATE_CONTEXT");

const SFC = [
  "<template>",
  '  <section class="product-detail">',
  "    <h2>Ürün Detayı</h2>",
  '    <input :placeholder="\'Ürün Ara\'" aria-label="Arama Kutusu" />',
  "    <p>{{ t('sampleFeature.sampleGroup.sampleHeading') }}</p>",
  "    <button :aria-label=\"t('sampleFeature.sampleGroup.close')\" :title=\"`Kapat`\">Sepete Ekle</button>",
  '    <i18n-t keypath="sampleFeature.sampleGroup.terms" tag="p"><template #link><a href="/kosullar">Koşullar</a></template></i18n-t>',
  '    <li v-for="item in items" :key="item.id">Tekrar Eden Metin</li>',
  "    <p>{{ $t('sampleFeature.other') }}</p>",
  "  </section>",
  "</template>",
  '<script setup lang="ts">',
  "const { t } = useI18n()",
  "const toastText = 'Kaydedildi'",
  "</script>",
  "<style scoped>.product-detail { color: red }</style>",
  "",
].join("\n");

describe("REQ-EXT-015 / REQ-EXT-016 vue-sfc@1 template contexts (EXTRACTION_POLICY §3a)", () => {
  it("extracts static template text, static user-facing attributes and provably static bound literals only", () => {
    const r = run(SFC);
    expect(r.parseErrors).toEqual([]);
    expect(candidates(r).map(brief)).toEqual([
      "text:h2:Ürün Detayı:CANDIDATE_CONTEXT",
      "attribute:input[placeholder]:Ürün Ara:CANDIDATE_CONTEXT",
      "attribute:input[aria-label]:Arama Kutusu:CANDIDATE_CONTEXT",
      "attribute:button[title]:Kapat:CANDIDATE_CONTEXT",
      "text:button:Sepete Ekle:CANDIDATE_CONTEXT",
      "text:li:Tekrar Eden Metin:CANDIDATE_CONTEXT",
    ]);
    // A v-for body is ONE source occurrence.
    expect(r.occurrences.filter((o) => o.display === "Tekrar Eden Metin")).toHaveLength(1);
  });

  it("REQ-EXT-016 existing localized expressions are never candidates (t(), $t(), bound t(), <i18n-t> slot content)", () => {
    const r = run(SFC);
    const localized = r.occurrences.filter((o) => o.status === "ALREADY_LOCALIZED").map(brief);
    expect(localized).toEqual([
      "text:p:t('sampleFeature.sampleGroup.sampleHeading'):ALREADY_LOCALIZED:VUE_I18N_EXPRESSION",
      "attribute:button[aria-label]:t('sampleFeature.sampleGroup.close'):ALREADY_LOCALIZED:VUE_I18N_EXPRESSION",
      "text:p:$t('sampleFeature.other'):ALREADY_LOCALIZED:VUE_I18N_EXPRESSION",
    ]);
    expect(r.occurrences.find((o) => o.display === "Koşullar")).toMatchObject({ status: "UNSUPPORTED", reason: "I18N_T_SLOT_CONTENT" });
    expect(r.vue).toMatchObject({ templateProcessed: true, scriptBlocksProcessed: 1, localizedExpressions: 4 });
  });

  it("without vue-i18n/nuxt-i18n evidence localized-looking calls are UNCERTAIN, never candidates", () => {
    const r = run(SFC, { mechanisms: new Set() });
    expect(r.occurrences.filter((o) => o.display.startsWith("t(") || o.display.startsWith("$t(")).every((o) => o.status === "UNCERTAIN")).toBe(true);
  });

  it("an unbound t() (no useI18n destructuring) is an unverified translation call (UNCERTAIN)", () => {
    const r = run("<template><p>{{ t('a.b') }}</p></template>\n<script setup>\nconst x = 1\n</script>\n");
    expect(r.occurrences.map(brief)).toEqual(["text:p:t('a.b'):UNCERTAIN:UNVERIFIED_TRANSLATION_FUNCTION"]);
    const aliased = run("<template><p>{{ translate('a.b') }}</p></template>\n<script setup>\nconst { t: translate } = useI18n()\n</script>\n");
    expect(aliased.occurrences.map((o) => o.status)).toEqual(["ALREADY_LOCALIZED"]);
  });

  it("exact full-file coordinates with BOM-stripped decoding, CRLF, entities and astral characters", () => {
    const bytes = Buffer.from(`${String.fromCharCode(0xfeff)}<template>\r\n  <p title="Kampanya &amp; Fırsat">Yeni 😀 Sezon</p>\r\n  <input :placeholder="'İndirimli Ürünler'">\r\n</template>\r\n`, "utf8");
    const d = decodeSource(bytes);
    if (!d.ok) throw new Error("decode");
    const r = run(d.text);
    const c = candidates(r);
    expect(c.map((o) => o.raw)).toEqual(["Kampanya &amp; Fırsat", "Yeni 😀 Sezon", "İndirimli Ürünler"]);
    for (const o of c) expect(d.text.slice(o.start, o.end)).toBe(o.raw);
    expect(c[0]).toMatchObject({ value: "Kampanya & Fırsat", hasEntities: true, replacement: { kind: "vue-attribute-value", quote: '"' } });
    expect(c[2]).toMatchObject({ replacement: { kind: "vue-bound-string-literal", quote: "'", outerQuote: '"' }, hints: ["BOUND_STRING_LITERAL"] });
  });

  it("sentence fragments, literals inside expressions, escapes and entities in bound literals are UNSUPPORTED", () => {
    const r = run(
      [
        "<template><div>",
        "<p>Toplam {{ count }} ürün</p>",
        "<p>{{ ok ? 'Evet, onaylandı' : 'Hayır' }}</p>",
        "<input :placeholder=\"'Ara\\'n'\">",
        '<input :placeholder="\'A &amp; B\'">',
        "<p>Fiyat <strong>99 TL</strong> oldu</p>",
        "<p v-pre>{{ ham metin }}</p>",
        "<button @click=\"notify('İşlem tamamlandı')\">Tamam</button>",
        "</div></template>",
      ].join("\n"),
    );
    const unsupported = r.occurrences.filter((o) => o.status === "UNSUPPORTED").map((o) => `${o.display}:${o.reason}`);
    expect(unsupported).toEqual([
      "Toplam:MIXED_INTERPOLATION",
      "ürün:MIXED_INTERPOLATION",
      "Evet, onaylandı | Hayır:STRING_LITERAL_IN_EXPRESSION",
      "Ara'n:BOUND_LITERAL_ESCAPES",
      "A & B:ENTITY_IN_BOUND_EXPRESSION",
      "Fiyat:MIXED_INLINE_CONTENT",
      "99 TL:MIXED_INLINE_CONTENT",
      "oldu:MIXED_INLINE_CONTENT",
      "{{ ham metin }}:V_PRE_RAW_CONTENT",
      "İşlem tamamlandı:STRING_LITERAL_IN_EVENT_HANDLER",
    ]);
    expect(candidates(r).map((o) => o.display)).toEqual(["Tamam"]);
  });

  it("components: slot text is a candidate, title/aria on components are candidates, other props are UNCERTAIN", () => {
    const r = run('<template><BaseButton variant="primary" label="Kaydet" title="Kaydet butonu">Kaydet</BaseButton><NuxtLink to="/sepet">Sepete Git</NuxtLink></template>');
    expect(r.occurrences.map(brief)).toEqual([
      "attribute:BaseButton[variant]:primary:UNCERTAIN:UNKNOWN_COMPONENT_PROPERTY",
      "attribute:BaseButton[label]:Kaydet:UNCERTAIN:UNKNOWN_COMPONENT_PROPERTY",
      "attribute:BaseButton[title]:Kaydet butonu:CANDIDATE_CONTEXT",
      "text:BaseButton:Kaydet:CANDIDATE_CONTEXT",
      "attribute:NuxtLink[to]:/sepet:UNCERTAIN:UNKNOWN_COMPONENT_PROPERTY",
      "text:NuxtLink:Sepete Git:CANDIDATE_CONTEXT",
    ]);
  });

  it("template-scope shadowing: a v-for alias named t is not vue-i18n", () => {
    const r = run("<template><p v-for=\"t in list\">{{ t('Merhaba Dünya') }}</p></template>\n<script setup>\nconst { t } = useI18n()\n</script>\n");
    expect(r.occurrences.map(brief)).toEqual(["text:p:Merhaba Dünya:UNSUPPORTED:STRING_LITERAL_IN_EXPRESSION"]);
  });

  it("script literals are never candidates; visible-looking ones are reported as UNSUPPORTED, keys/imports/types are not", () => {
    const r = run(
      "<template><p>Merhaba</p></template>\n<script setup lang=\"ts\">\nimport X from './Kayıt Ol.vue'\ntype Mode = 'Açık Mod'\nconst { t } = useI18n()\nconst a = t('feature.saveButton')\nconst b = 'Kaydedildi'\nconst c = 'flex items-center gap-2'\nconst d = `Toplam ${n} ürün`\nif (s === 'Aktif Durum') {}\n</script>\n",
    );
    const script = r.occurrences.filter((o) => o.tag === "script");
    expect(script.map((o) => `${o.display}:${o.status}:${o.reason}`)).toEqual(["Kaydedildi:UNSUPPORTED:SCRIPT_STRING_LITERAL_NOT_EXTRACTED", "Toplam {…} ürün:UNSUPPORTED:SCRIPT_STRING_LITERAL_NOT_EXTRACTED"]);
    expect(r.opaqueText).toContain("Kaydedildi");
  });

  it("unsupported template forms are regions (never silently complete): pug, external src, multiple templates, parse failures", () => {
    const pug = run('<template lang="pug">\np Merhaba\n</template>\n');
    expect(pug.occurrences).toEqual([]);
    expect(pug.unsupportedRegions?.map((x) => x.reason)).toEqual(["TEMPLATE_LANG_UNSUPPORTED:pug"]);
    expect(pug.vue?.templateProcessed).toBe(false);
    expect(run('<template src="./x.html"></template>').unsupportedRegions?.map((x) => x.reason)).toEqual(["EXTERNAL_TEMPLATE_SRC"]);
    expect(run("<template><p>a</p></template><template><p>b</p></template>").unsupportedRegions?.map((x) => x.reason)).toEqual(["MULTIPLE_TEMPLATE_BLOCKS", "MULTIPLE_TEMPLATE_BLOCKS"]);
    expect(run("<template><div><p>Kapanmamış</div></template>").parseErrors.length).toBeGreaterThan(0);
    expect(run("<template><p>x</p></template>\n<script>\nconst a = (\n</script>\n").unsupportedRegions?.map((x) => x.reason)).toEqual(["SCRIPT_PARSE_ERRORS"]);
    expect(analyzeVueSfc("<template><p>Merhaba</p></template>\n<script>\nconst a = 1\n</script>\n", { mechanisms: VUE.mechanisms, frameworks: VUE.frameworks, maxNodes: 1000 }).unsupportedRegions?.map((x) => x.reason)).toEqual(["SCRIPT_NOT_ANALYZED"]);
  });

  it("SVG text, code, translate=no, technical attributes and node limits", () => {
    const r = run('<template><svg><text>Grafik</text></svg><code>npm run dev</code><span translate="no">Marka</span><div class="kart" data-x="Etiket">x</div></template>');
    expect(r.occurrences.map(brief)).toEqual(["text:text:Grafik:UNSUPPORTED:SVG_OR_MATHML", "text:code:npm run dev:TECHNICAL:CODE_ELEMENT", "text:span:Marka:TECHNICAL:TRANSLATE_NO", "text:div:x:CANDIDATE_CONTEXT"]);
    expect(run("<template><p>a</p><p>b</p></template>", { maxNodes: 1 })).toMatchObject({ ok: false, limitExceeded: true, occurrences: [] });
  });

  it("looksLinguistic is a review signal for non-extracted literals only", () => {
    expect(["Kaydedildi", "Sepete ekle", "Hata oluştu", "Devam"].map(looksLinguistic)).toEqual([true, true, true, true]);
    expect(["primary", "flex items-center", "/api/v1", "product_card", "GET", "https://x.example"].map(looksLinguistic)).toEqual([false, false, false, false, false, false]);
  });
});
