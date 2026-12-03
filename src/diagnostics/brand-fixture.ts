import type { ProbeBrand, SyntheticTranslation } from "../ui/probe-logic.js";

/**
 * DIAGNOSTIC FIXTURE ONLY — not the production brand registry (PHASE 06).
 * Values are copied from docs/BRAND_REGISTRY.md §2, the single source of
 * truth for brand mappings. A unit test checks that these values match that
 * document.
 */
export const DIAGNOSTIC_BRANDS: readonly ProbeBrand[] = Object.freeze([
  Object.freeze({ id: "beymen", displayName: "Beymen", tenantId: 1, storeId: 1 }),
  Object.freeze({ id: "beymen-club", displayName: "Beymen Club", tenantId: 1, storeId: 2 }),
  Object.freeze({ id: "beymen-beauty", displayName: "Beymen Beauty", tenantId: 1, storeId: 6 }),
  Object.freeze({ id: "network", displayName: "Network", tenantId: 2, storeId: 3 }),
  Object.freeze({ id: "divarese", displayName: "Divarese", tenantId: 2, storeId: 1 }),
]);

export const DIAGNOSTIC_BRAND_IDS = DIAGNOSTIC_BRANDS.map((b) => b.id) as [string, ...string[]];

/** Synthetic example. The key is deliberately unrealistic and must never be submitted anywhere. */
export const SYNTHETIC_TRANSLATION: SyntheticTranslation = Object.freeze({
  key: "diagnosticOnlySyntheticKeyNeverSubmit",
  tr: "Keşfet",
  en: "Discover",
});

export const DIAGNOSTIC_NOTICE = "DIAGNOSTIC ONLY — NO API REQUESTS WILL BE SENT.";
