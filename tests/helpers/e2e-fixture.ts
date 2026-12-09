import { fixtureRepo, type FixtureRepo } from "./temp-repo.js";

/**
 * PHASE 10 end-to-end fixture "Atelier Nuxt" — a SYNTHETIC Vue 3 / Nuxt 4 / @nuxtjs/i18n project written from scratch
 * (no company code, endpoints or credentials). One bounded repository covering every §5 case. The EXPECTED inventory and
 * EXPECTED final sources below are written by hand from EXTRACTION_POLICY §7 and REPLACEMENT_POLICY — not captured from
 * the implementation.
 *
 * Case map (path → what it demonstrates):
 * - .cursor/rules/i18n.mdc: dot-separated camelCase keys (repository-wide) + "use t from useI18n() instead of $t" (OD-053).
 * - .cursor/rules/checkout.mdc: component-specific rule — checkout keys start with `checkout`.
 * - checkout/CheckoutSummary.vue (STAGED): existing ALIASED binding `translate`; new text identical to new text elsewhere
 *   ("Kargo Bedava"); COPIED text whose original survives in ProductCard ("Stokta Var").
 * - product/ProductCard.vue (UNSTAGED): existing localized heading/attribute binding/button (one on a CHANGED line); unchanged
 *   static text; new heading, paragraph, placeholder, aria-label and button; an existing static text MODIFIED to a new value;
 *   technical attributes; a NEW script literal (never extracted → coverage PARTIAL).
 * - product/ProductBadge.vue (UNTRACKED, not ignored): new file with an existing composer.
 * - promo/PromoBanner.vue: only `$t` exists → the rule requires the minimal `const { t } = useI18n()` addition (§8.4).
 * - legacy/LegacyNotice.vue: no <script setup> → a binding addition is unsupported → blocked, narrowed out in the review.
 * - layout/AppFooter.vue: FORMATTING-ONLY change and MOVED unchanged text.
 * - info/InfoList.vue: a change already COMMITTED to HEAD; an identical new sibling (AMBIGUOUS correspondence); an existing
 *   key removed from the working tree (known at HEAD).
 * - campaign/CampaignBanner.vue: DYNAMIC key pattern; a staged change cancelled out in the working tree (no net change).
 * - generated/Strings.vue (IGNORED) and .env.local (SECRET path): never in scope.
 */

const sfc = (template: string[], script: string[] | null, setup = true): string => [...["<template>", ...template, "</template>"], ...(script ? ["", setup ? '<script setup lang="ts">' : '<script lang="ts">', ...script, "</script>"] : []), ""].join("\n");

export const E2E_HEAD: Record<string, string> = {
  "package.json": JSON.stringify({ name: "atelier-nuxt", private: true, dependencies: { nuxt: "^4.3.0", vue: "^3.5.27", "@nuxtjs/i18n": "^10.2.1" } }, null, 2) + "\n",
  "nuxt.config.ts": "export default defineNuxtConfig({\n  modules: ['@nuxtjs/i18n'],\n  i18n: { defaultLocale: 'tr', strategy: 'prefix_except_default' },\n})\n",
  ".gitignore": "generated/\n.env\n",
  "app/app.vue": "<template>\n  <NuxtPage />\n</template>\n",
  ".cursor/rules/i18n.mdc": [
    "---",
    "description: Localization rules",
    "globs: app/**/*.{vue,ts}",
    "---",
    "- i18n anahtarları `feature.subGroup.element` formatında olmalı; her segment camelCase.",
    "- Şablonlarda `$t` yerine `useI18n()` içindeki `t` kullanın.",
    "",
  ].join("\n"),
  ".cursor/rules/checkout.mdc": ["---", "description: Checkout localization", "globs: app/components/checkout/**", "---", "- Checkout bileşenlerindeki i18n anahtarları `checkout` ile başlamalı.", ""].join("\n"),
  "app/components/checkout/CheckoutSummary.vue": sfc(['  <section class="checkout-summary">', "    <h2>{{ translate('checkout.summary.title') }}</h2>", "    <p>{{ translate('checkout.summary.total') }}</p>", "  </section>"], ["const { t: translate } = useI18n()"]),
  "app/components/product/ProductCard.vue": sfc(
    [
      '  <article class="product-card">',
      "    <h2>{{ t('productCard.info.title') }}</h2>",
      '    <p class="stock">Stokta Var</p>',
      '    <span class="season">Yeni Sezon</span>',
      "    <button :aria-label=\"t('productCard.actions.close')\">×</button>",
      "    <button>{{ t('productCard.actions.addToCart') }}</button>",
      "  </article>",
    ],
    ["const { t } = useI18n()"],
  ),
  "app/components/promo/PromoBanner.vue": sfc(['  <section class="promo-banner">', "    <h2>{{ $t('promoBanner.info.title') }}</h2>", "  </section>"], ["import { computed } from 'vue'", "", "const visible = computed(() => true)"]),
  "app/components/legacy/LegacyNotice.vue": sfc(['  <div class="legacy-notice">', "    <p>{{ $t('legacyNotice.info.title') }}</p>", "  </div>"], ["export default { name: 'LegacyNotice' }"], false),
  "app/components/layout/AppFooter.vue": sfc(
    ['  <footer class="app-footer">', '    <p class="copyright">Tüm hakları saklıdır</p>', '    <a href="/contact">İletişim</a>', "    <p>{{ t('footer.links.help') }}</p>", '    <a href="/about">Hakkımızda</a>', "  </footer>"],
    ["const { t } = useI18n()"],
  ),
  "app/components/info/InfoList.vue": sfc(['  <ul class="info-list">', "    <li>Hızlı Teslimat</li>", "  </ul>", "  <p>{{ t('infoList.legacy.note') }}</p>"], ["const { t } = useI18n()"]),
  "app/components/campaign/CampaignBanner.vue": sfc(['  <section class="campaign-banner">', "    <h3>{{ t(`campaign.banner.${variant}`) }}</h3>", "  </section>"], ["const props = defineProps<{ variant: string }>()", "const variant = props.variant", "const { t } = useI18n()"]),
};

/** Second commit: a text added and COMMITTED before invocation (unchanged against HEAD → never a candidate). */
export const E2E_COMMITTED_INFOLIST = sfc(['  <ul class="info-list">', "    <li>Hızlı Teslimat</li>", "    <li>Kolay İade</li>", "  </ul>", "  <p>{{ t('infoList.legacy.note') }}</p>"], ["const { t } = useI18n()"]);

export const E2E_WORKING: Record<string, string> = {
  "app/components/checkout/CheckoutSummary.vue": sfc(
    ['  <section class="checkout-summary">', "    <h2>{{ translate('checkout.summary.title') }}</h2>", "    <p>Kargo Bedava</p>", '    <p class="stock-note">Stokta Var</p>', "    <p>{{ translate('checkout.summary.total') }}</p>", "  </section>"],
    ["const { t: translate } = useI18n()"],
  ),
  "app/components/product/ProductCard.vue": sfc(
    [
      '  <article class="product-card">',
      "    <h2>{{ t('productCard.info.title') }}</h2>",
      "    <h3>Ürün Özellikleri</h3>",
      '    <p class="stock">Stokta Var</p>',
      '    <span class="season">Yeni Koleksiyon</span>',
      "    <p>Kargo Bedava</p>",
      '    <input placeholder="Ürün Ara" type="search" data-testid="product-search">',
      '    <button aria-label="Paylaş">↗</button>',
      "    <button :aria-label=\"t('productCard.actions.close')\">×</button>",
      "    <button class=\"primary\">{{ t('productCard.actions.addToCart') }}</button>",
      "    <button>Favorilere Ekle</button>",
      "  </article>",
    ],
    ["const { t } = useI18n()", "const toastText = 'Favorilere eklendi'"],
  ),
  "app/components/product/ProductBadge.vue": sfc(['  <span class="badge">Çok Satan</span>'], ["const { t } = useI18n()"]),
  "app/components/promo/PromoBanner.vue": sfc(['  <section class="promo-banner">', "    <h2>{{ $t('promoBanner.info.title') }}</h2>", "    <p>Sınırlı Süre</p>", "  </section>"], ["import { computed } from 'vue'", "", "const visible = computed(() => true)"]),
  "app/components/legacy/LegacyNotice.vue": sfc(['  <div class="legacy-notice">', "    <p>{{ $t('legacyNotice.info.title') }}</p>", "    <p>Eski Sürüm</p>", "  </div>"], ["export default { name: 'LegacyNotice' }"], false),
  "app/components/layout/AppFooter.vue": sfc(
    ['  <footer class="app-footer">', '      <p class="copyright">Tüm hakları saklıdır</p>', '    <a href="/about">Hakkımızda</a>', '    <a href="/contact">İletişim</a>', "    <p>{{ t('footer.links.help') }}</p>", "  </footer>"],
    ["const { t } = useI18n()"],
  ),
  "app/components/info/InfoList.vue": sfc(['  <ul class="info-list">', "    <li>Hızlı Teslimat</li>", "    <li>Hızlı Teslimat</li>", "    <li>Kolay İade</li>", "  </ul>"], ["const { t } = useI18n()"]),
  "generated/Strings.vue": sfc(["  <p>Üretilmiş Metin</p>"], null),
  ".env.local": "LOCALIZATION_TOKEN=synthetic-placeholder-not-a-secret\n",
};

/** Builds the fixture: HEAD (two commits), staged/unstaged/untracked/ignored/secret changes and a cancelled-out change. */
export function e2eRepo(): FixtureRepo {
  const repo = fixtureRepo(E2E_HEAD, { name: "atelier-nuxt" });
  repo.write("app/components/info/InfoList.vue", E2E_COMMITTED_INFOLIST);
  repo.commit("add Kolay İade (committed before invocation)");
  for (const [p, c] of Object.entries(E2E_WORKING)) repo.write(p, c);
  repo.git("add", "app/components/checkout/CheckoutSummary.vue");
  const banner = E2E_HEAD["app/components/campaign/CampaignBanner.vue"] as string;
  repo.write("app/components/campaign/CampaignBanner.vue", banner.replace("  </section>", "    <p>Geçici Metin</p>\n  </section>"));
  repo.git("add", "app/components/campaign/CampaignBanner.vue");
  repo.write("app/components/campaign/CampaignBanner.vue", banner);
  return repo;
}

export const E2E_ELIGIBLE = [
  "app/components/checkout/CheckoutSummary.vue",
  "app/components/info/InfoList.vue",
  "app/components/layout/AppFooter.vue",
  "app/components/legacy/LegacyNotice.vue",
  "app/components/product/ProductBadge.vue",
  "app/components/product/ProductCard.vue",
  "app/components/promo/PromoBanner.vue",
];

/** Independently defined candidate inventory: path|classification|kind|attribute|display (document order per file). */
export const E2E_INVENTORY = [
  "app/components/checkout/CheckoutSummary.vue|ADDED|text||Kargo Bedava",
  "app/components/checkout/CheckoutSummary.vue|ADDED|text||Stokta Var",
  "app/components/legacy/LegacyNotice.vue|ADDED|text||Eski Sürüm",
  "app/components/product/ProductBadge.vue|ADDED|text||Çok Satan",
  "app/components/product/ProductCard.vue|ADDED|text||Ürün Özellikleri",
  "app/components/product/ProductCard.vue|MODIFIED|text||Yeni Koleksiyon",
  "app/components/product/ProductCard.vue|ADDED|text||Kargo Bedava",
  "app/components/product/ProductCard.vue|ADDED|attribute|placeholder|Ürün Ara",
  "app/components/product/ProductCard.vue|ADDED|attribute|aria-label|Paylaş",
  "app/components/product/ProductCard.vue|ADDED|text||Favorilere Ekle",
  "app/components/promo/PromoBanner.vue|ADDED|text||Sınırlı Süre",
];

/** The Agent's proposals (key, English) per (component, Turkish text). */
export const E2E_PROPOSALS: Record<string, [string, string]> = {
  "CheckoutSummary|Kargo Bedava": ["checkout.summary.freeShipping", "Free Shipping"],
  "CheckoutSummary|Stokta Var": ["checkout.summary.inStock", "In Stock"],
  "LegacyNotice|Eski Sürüm": ["legacyNotice.info.oldVersion", "Old Version"],
  "ProductBadge|Çok Satan": ["productBadge.label.bestSeller", "Best Seller"],
  "ProductCard|Ürün Özellikleri": ["productCard.info.features", "Product Features"],
  "ProductCard|Yeni Koleksiyon": ["productCard.info.newCollection", "New Collection"],
  "ProductCard|Kargo Bedava": ["productCard.shipping.freeShipping", "Free Shipping"],
  "ProductCard|Ürün Ara": ["productCard.search.placeholder", "Search products"],
  "ProductCard|Paylaş": ["productCard.actions.share", "Share"],
  "ProductCard|Favorilere Ekle": ["productCard.actions.addToFavorites", "Add to Favorites"],
  "PromoBanner|Sınırlı Süre": ["promoBanner.info.limitedTime", "Limited Time"],
};

/** The review edit applied by the developer (key and English changed; Turkish never editable). */
export const E2E_REVIEW_EDIT = { from: "ProductCard|Favorilere Ekle", key: "productCard.actions.favorite", en: "Add to favorites" };

/** Expected final sources after the synthetic replacement (LegacyNotice narrowed out → unchanged). */
export const E2E_FINAL: Record<string, string> = {
  "app/components/checkout/CheckoutSummary.vue": sfc(
    [
      '  <section class="checkout-summary">',
      "    <h2>{{ translate('checkout.summary.title') }}</h2>",
      "    <p>{{ translate('checkout.summary.freeShipping') }}</p>",
      "    <p class=\"stock-note\">{{ translate('checkout.summary.inStock') }}</p>",
      "    <p>{{ translate('checkout.summary.total') }}</p>",
      "  </section>",
    ],
    ["const { t: translate } = useI18n()"],
  ),
  "app/components/product/ProductCard.vue": sfc(
    [
      '  <article class="product-card">',
      "    <h2>{{ t('productCard.info.title') }}</h2>",
      "    <h3>{{ t('productCard.info.features') }}</h3>",
      '    <p class="stock">Stokta Var</p>',
      "    <span class=\"season\">{{ t('productCard.info.newCollection') }}</span>",
      "    <p>{{ t('productCard.shipping.freeShipping') }}</p>",
      "    <input :placeholder=\"t('productCard.search.placeholder')\" type=\"search\" data-testid=\"product-search\">",
      "    <button :aria-label=\"t('productCard.actions.share')\">↗</button>",
      "    <button :aria-label=\"t('productCard.actions.close')\">×</button>",
      "    <button class=\"primary\">{{ t('productCard.actions.addToCart') }}</button>",
      "    <button>{{ t('productCard.actions.favorite') }}</button>",
      "  </article>",
    ],
    ["const { t } = useI18n()", "const toastText = 'Favorilere eklendi'"],
  ),
  "app/components/product/ProductBadge.vue": sfc(["  <span class=\"badge\">{{ t('productBadge.label.bestSeller') }}</span>"], ["const { t } = useI18n()"]),
  "app/components/promo/PromoBanner.vue": sfc(
    ['  <section class="promo-banner">', "    <h2>{{ $t('promoBanner.info.title') }}</h2>", "    <p>{{ t('promoBanner.info.limitedTime') }}</p>", "  </section>"],
    ["import { computed } from 'vue'", "const { t } = useI18n()", "", "const visible = computed(() => true)"],
  ),
};

/** Expected payload rows (logical keys in inventory order after narrowing out LegacyNotice and applying the review edit). */
export const E2E_ROWS: Array<[string, string, string]> = [
  ["checkout.summary.freeShipping", "Kargo Bedava", "Free Shipping"],
  ["checkout.summary.inStock", "Stokta Var", "In Stock"],
  ["productBadge.label.bestSeller", "Çok Satan", "Best Seller"],
  ["productCard.info.features", "Ürün Özellikleri", "Product Features"],
  ["productCard.info.newCollection", "Yeni Koleksiyon", "New Collection"],
  ["productCard.shipping.freeShipping", "Kargo Bedava", "Free Shipping"],
  ["productCard.search.placeholder", "Ürün Ara", "Search products"],
  ["productCard.actions.share", "Paylaş", "Share"],
  ["productCard.actions.favorite", "Favorilere Ekle", "Add to favorites"],
  ["promoBanner.info.limitedTime", "Sınırlı Süre", "Limited Time"],
];

/** Owner brand contract (PHASE 10 §10) as [brandId, tenantId, storeId]. */
export const BRAND_CONTRACT: Array<[string, number, number]> = [
  ["beymen", 1, 1],
  ["beymen-club", 1, 2],
  ["beymen-beauty", 1, 6],
  ["network", 2, 3],
  ["divarese", 2, 1],
];

/** The exact request body for the given brands (registry order) and tags: logical keys × brands, `JSON.stringify(…, null, 2)`. */
export function expectedPayload(rows: Array<[string, string, string]>, brands: Array<[number, number]>, tags: string[]): string {
  return JSON.stringify(
    rows.flatMap(([key, tr, en]) => brands.map(([tenantId, storeId]) => ({ key, storeId, tenantId, lastModifiedId: 0, tag: tags, values: [{ value: tr, languageCode: "tr" }, { value: en, languageCode: "en" }] }))),
    null,
    2,
  );
}
