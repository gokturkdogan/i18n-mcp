/** PHASE 08 synthetic replacement cases (all files invented for tests; no company source). */
export const PROMO_CARD = [
  "<template>",
  '  <article class="promo-card">',
  "    <h3>Haftanın Fırsatı</h3>",
  "    <p>Sınırlı sayıda ürün</p>",
  "    <button>Keşfet</button>",
  "    <button>Keşfet</button>",
  '    <input placeholder="E-posta adresiniz">',
  '    <a href="/kampanya" title="Kampanyayı Gör">→</a>',
  '    <button aria-label="Kapat">×</button>',
  '    <img src="/promo.png" alt="Kampanya görseli">',
  "    <button :aria-label=\"'Menüyü Aç'\">≡</button>",
  "    <span>{{ t('promoCard.badge.label') }}</span>",
  "  </article>",
  "</template>",
  "",
  '<script setup lang="ts">',
  "const { t } = useI18n()",
  "</script>",
  "",
].join("\n");

export const PROMO_ALIAS = ["<template>", "  <p>Yeni Gelenler</p>", "</template>", "", '<script setup lang="ts">', "const { t: translate } = useI18n()", "</script>", ""].join("\n");

export const PROMO_NO_BINDING = ["<template>", "  <p>Ücretsiz İade</p>", "</template>", "", '<script setup lang="ts">', "import { computed } from 'vue'", "", "const visible = computed(() => true)", "</script>", ""].join("\n");

/** Tracked baseline: the later change touches only the template, so a binding addition lies OUTSIDE the changed ranges. */
export const PROMO_LEGACY_BASE = ["<template>", '  <section class="legacy">', "  </section>", "</template>", "", '<script setup lang="ts">', "import { ref } from 'vue'", "", "const open = ref(false)", "</script>", ""].join("\n");
export const PROMO_LEGACY_CHANGED = PROMO_LEGACY_BASE.replace('  <section class="legacy">\n', '  <section class="legacy">\n    <p>Hızlı Teslimat</p>\n');

export const PROMO_NO_SCRIPT = ["<template>", "  <p>Mağazada Teslim</p>", "</template>", ""].join("\n");

export const PROMO_SHADOW = ["<template>", "  <ul>", '    <li v-for="t in tags" :key="t">Etiket Seç</li>', "  </ul>", "</template>", "", '<script setup lang="ts">', "const { t } = useI18n()", "const tags = ['a']", "</script>", ""].join("\n");

export const PROMO_CONFLICT = ["<template>", "  <p>Kargo Bedava</p>", "</template>", "", '<script setup lang="ts">', "const t = 3", "</script>", ""].join("\n");

export const lowerFirst = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1);
/** Deterministic, naming-rule compliant key per candidate (plays the Cursor Agent). */
export const keyFor = (_tr: string, component: string, i: number): [string, string] => [`${lowerFirst(component || "page")}.text.item${String.fromCharCode(65 + (i % 26))}${i >= 26 ? String(i) : ""}`, `Text ${i}`];
