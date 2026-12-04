import { fixtureRepo, type FixtureRepo } from "./temp-repo.js";

/**
 * Representative PHASE 03 fixture (REPOSITORY_INTELLIGENCE §13, brief §26):
 * a fictional storefront ("Lumen Shop") — no company code. Committed baseline
 * plus developer changes (modified component, untracked component, staged and
 * unstaged resource edits are added by individual tests when needed).
 */
export const LUMEN_BASELINE: Record<string, string> = {
  "package.json": JSON.stringify({ name: "lumen-shop", private: true, dependencies: { react: "^18.3.1", "react-dom": "^18.3.1", i18next: "^23.11.0", "react-i18next": "^14.1.0" } }, null, 2),
  ".gitignore": "debug.log\nnode_modules/\n",
  ".cursor/rules/localization.mdc": [
    "---",
    "description: Localization key conventions for Lumen Shop",
    "alwaysApply: true",
    "---",
    "# Localization",
    "- Translation keys must be camelCase segments separated by dots.",
    "- Use English nouns that describe the UI element; keep Turkish source text unchanged.",
    "- Interpolation uses double braces, e.g. `{{count}}`.",
    "",
  ].join("\n"),
  ".cursor/rules/checkout.mdc": ["---", "description: Checkout screens", "globs: src/checkout/**", "alwaysApply: false", "---", "Localization keys for checkout screens must start with `checkout.`", ""].join("\n"),
  "src/i18n.ts": [
    'import i18next from "i18next";',
    'import { initReactI18next } from "react-i18next";',
    'i18next.use(initReactI18next).init({ defaultNS: "common", nsSeparator: ":", keySeparator: "." });',
    "export default i18next;",
    "",
  ].join("\n"),
  "public/locales/tr/common.json": JSON.stringify({ nav: { home: "Ana Sayfa", cart: "Sepet" }, actions: { addToCart: "Sepete Ekle", buyNow: "Hemen Al" } }, null, 2),
  "public/locales/en/common.json": JSON.stringify({ nav: { home: "Home", cart: "Cart" }, actions: { addToCart: "Add to cart", buyNow: "Buy now" } }, null, 2),
  "public/locales/tr/checkout.json": JSON.stringify({ paymentTitle: "Ödeme", summary: { total: "Toplam" } }, null, 2),
  "public/locales/en/checkout.json": JSON.stringify({ paymentTitle: "Payment", summary: { total: "Total" } }, null, 2),
  "src/components/Header.tsx": [
    'import { useTranslation } from "react-i18next";',
    "export function Header() {",
    '  const { t } = useTranslation("common");',
    '  return <nav><a href="/">{t("nav.home")}</a><a href="/cart">{t("nav.cart")}</a></nav>;',
    "}",
    "",
  ].join("\n"),
  "src/checkout/Payment.tsx": [
    'import { useTranslation } from "react-i18next";',
    "export function Payment() {",
    '  const { t } = useTranslation("checkout");',
    '  return <section><h2>{t("paymentTitle")}</h2></section>;',
    "}",
    "",
  ].join("\n"),
  "src/orders/OrderStatus.tsx": [
    'import { useTranslation } from "react-i18next";',
    "export function OrderStatus({ status }: { status: string }) {",
    '  const { t } = useTranslation("orders");',
    "  return <span>{t(`status.${status}`)}</span>;",
    "}",
    "",
  ].join("\n"),
  "src/utils/geometry.ts": ["/** Unrelated helper with a localization-like name. */", "export function translate(x: number, y: number): string {", "  return `translate(${x}px, ${y}px)`;", "}", ""].join("\n"),
  "src/components/Badge.tsx": ['import { translate } from "../utils/geometry";', "export const Badge = () => <span style={{ transform: translate(10, 20) }}>★</span>;", ""].join("\n"),
};

/** Applies the developer changes of the fixture (modified component with new static text, untracked component, secret and ignored files). */
export function applyLumenChanges(repo: FixtureRepo): void {
  repo.write(
    "src/checkout/Payment.tsx",
    [
      'import { useTranslation } from "react-i18next";',
      "export function Payment() {",
      '  const { t } = useTranslation("checkout");',
      '  return <section><h2>{t("paymentTitle")}</h2><p>{t("summary.total")}</p><p>Kargo Ücretsiz</p></section>;',
      "}",
      "",
    ].join("\n"),
  );
  repo.write(
    "src/promo/PromoBanner.tsx",
    ['import { useTranslation } from "react-i18next";', "export const PromoBanner = () => {", '  const { t } = useTranslation("common");', '  return <aside>{t("actions.buyNow")}</aside>;', "};", ""].join("\n"),
  );
  repo.write(".env.local", "LUMEN_SECRET=do-not-read-0f9e8d\n");
  repo.write("debug.log", "ignored log\n");
}

export function lumenRepo(): FixtureRepo {
  const repo = fixtureRepo(LUMEN_BASELINE, { name: "lumen-shop" });
  applyLumenChanges(repo);
  return repo;
}
