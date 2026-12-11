import { fixtureRepo, type FixtureRepo } from "./temp-repo.js";

/**
 * "Lumen Nuxt Shop" — a SYNTHETIC Vue 3 / Nuxt 4 / @nuxtjs/i18n project.
 * Written from scratch for tests: no company source code, no real endpoints, no credentials.
 * Messages are loaded at runtime by a plugin (setLocaleMessage) like an API-driven project; the
 * loader is never executed by the MCP. (The manual acceptance fixture in docs/TESTING.md is built from e2e-fixture.ts, not this one.)
 */
export const NUXT_BASELINE: Record<string, string> = {
  "package.json": JSON.stringify({ name: "lumen-nuxt-shop", private: true, dependencies: { nuxt: "^4.3.0", vue: "^3.5.27", "@nuxtjs/i18n": "^10.2.1" } }, null, 2) + "\n",
  "nuxt.config.ts": "export default defineNuxtConfig({\n  modules: ['@nuxtjs/i18n'],\n  i18n: { defaultLocale: 'tr', detectBrowserLanguage: false, strategy: 'prefix_except_default' },\n})\n",
  "app/app.vue": "<template>\n  <NuxtLayout>\n    <NuxtPage />\n  </NuxtLayout>\n</template>\n",
  "app/services/messages.ts": "// Synthetic loader: in a real project this would call a remote service. Never executed by the MCP.\nexport async function fetchShopMessages(locale: string): Promise<Record<string, unknown>> {\n  return { locale };\n}\n",
  "app/plugins/i18n.ts":
    "import { fetchShopMessages } from '~/services/messages'\n\nexport default defineNuxtPlugin(async (nuxtApp) => {\n  const messages = await fetchShopMessages('tr')\n  nuxtApp.$i18n.setLocaleMessage('tr', messages)\n})\n",
  "app/constants/productKeys.ts": "export const PRODUCT_KEYS = {\n  addToCart: 'productDetail.actions.addToCart',\n} as const\n",
  "app/composables/useCartLabels.ts": "export function useCartLabels() {\n  const { t } = useI18n()\n  return { empty: t('cart.summary.emptyTitle') }\n}\n",
  "app/components/product/ProductDetail.vue": [
    "<template>",
    '  <section class="product-detail">',
    "    <h2>{{ t('productDetail.info.title') }}</h2>",
    "    <p>Ürün Açıklaması</p>",
    "    <button :aria-label=\"t('productDetail.actions.close')\">×</button>",
    "    <button>{{ t(PRODUCT_KEYS.addToCart) }}</button>",
    '    <i18n-t keypath="productDetail.info.terms" tag="p" />',
    "  </section>",
    "</template>",
    "",
    '<script setup lang="ts">',
    "import { PRODUCT_KEYS } from '~/constants/productKeys'",
    "",
    "const { t } = useI18n()",
    "</script>",
    "",
  ].join("\n"),
  "public/legacy/promo.html": '<div class="promo">\n  <p>Kampanya Detayları</p>\n  <p>Sınırlı Stok</p>\n</div>\n',
  ".cursor/rules/i18n.mdc": [
    "---",
    "description: Localization rules",
    "globs: app/**/*.{vue,ts}",
    "---",
    "- i18n anahtarları `feature.subGroup.element` formatında olmalı; her segment camelCase.",
    "- Aynı özelliğe ait anahtarlar aynı feature namespace'ini paylaşır.",
    "- Locale cookie `i18n_redirected` seçilen dili saklar.",
    "- Ayrıntılar için `docs/i18n.md` dosyasına bakın.",
    "",
  ].join("\n"),
  "docs/i18n.md": "# i18n\n\nKeys are dot-separated; each segment is camelCase.\n",
};

/** The working-tree change set exercised by the integration test and the manual smoke test. */
export function applyNuxtChangeSet(repo: FixtureRepo): void {
  repo.write(
    "app/components/product/ProductDetail.vue",
    [
      "<template>",
      '  <section class="product-detail">',
      "    <h2>{{ t('productDetail.info.title') }}</h2>",
      "    <p>Ürün Açıklaması</p>",
      "    <p>Ücretsiz Kargo</p>",
      "    <input :placeholder=\"'Ürün Ara'\" />",
      "    <span>{{ t('productDetail.info.price') }}</span>",
      "    <p>Toplam {{ count }} ürün</p>",
      '    <li v-for="size in sizes" :key="size">Beden Seç</li>',
      "    <button :aria-label=\"t('productDetail.actions.close')\">×</button>",
      "    <button>{{ t(PRODUCT_KEYS.addToCart) }}</button>",
      '    <i18n-t keypath="productDetail.info.terms" tag="p" />',
      "  </section>",
      "</template>",
      "",
      '<script setup lang="ts">',
      "import { PRODUCT_KEYS } from '~/constants/productKeys'",
      "",
      "const { t } = useI18n()",
      "const toastText = 'Sepete eklendi'",
      "</script>",
      "",
    ].join("\n"),
  );
  repo.write("app/components/product/ProductBadge.vue", '<template>\n  <span class="badge">Yeni Sezon</span>\n  <p>Kampanya Detayları</p>\n</template>\n');
  repo.write("public/legacy/promo.html", '<div class="promo">\n  <p>Sınırlı Stok</p>\n</div>\n');
}

export function nuxtRepo(): FixtureRepo {
  return fixtureRepo(NUXT_BASELINE, { name: "lumen-nuxt-shop" });
}

/**
 * Drafting fixture: the Vue/Nuxt support project without the legacy HTML page, plus a campaign banner whose
 * heading uses a DYNAMIC key (`campaign.banner.${variant}`). Demonstrates: unchanged static text, an existing
 * localized expression, a new label, the same new Turkish text in two UI contexts, an existing key a proposal can
 * collide with (productDetail.info.title), naming rules, and dynamic-key uncertainty.
 */
export const NUXT_DRAFT_BASELINE: Record<string, string> = {
  ...Object.fromEntries(Object.entries(NUXT_BASELINE).filter(([p]) => p !== "public/legacy/promo.html")),
  "app/components/campaign/CampaignBanner.vue": [
    "<template>",
    '  <section class="campaign-banner">',
    "    <h3>{{ t(`campaign.banner.${variant}`) }}</h3>",
    "  </section>",
    "</template>",
    "",
    '<script setup lang="ts">',
    "const props = defineProps<{ variant: string }>()",
    "const variant = props.variant",
    "const { t } = useI18n()",
    "</script>",
    "",
  ].join("\n"),
};

export function applyDraftChangeSet(repo: Pick<FixtureRepo, "write">): void {
  repo.write(
    "app/components/product/ProductDetail.vue",
    (NUXT_BASELINE["app/components/product/ProductDetail.vue"] as string).replace("    <p>Ürün Açıklaması</p>\n", "    <p>Ürün Açıklaması</p>\n    <p>Ücretsiz Kargo</p>\n    <button class=\"discover\">Keşfet</button>\n"),
  );
  repo.write(
    "app/components/campaign/CampaignBanner.vue",
    (NUXT_DRAFT_BASELINE["app/components/campaign/CampaignBanner.vue"] as string).replace("  </section>\n", '    <button class="cta">Keşfet</button>\n  </section>\n'),
  );
}

export function nuxtDraftRepo(): FixtureRepo {
  return fixtureRepo(NUXT_DRAFT_BASELINE, { name: "lumen-nuxt-shop" });
}
