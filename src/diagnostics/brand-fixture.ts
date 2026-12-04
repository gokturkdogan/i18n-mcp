import type { ProbeBrand, SyntheticTranslation } from "../ui/probe-logic.js";

import { BRANDS } from "../brands/registry.js";

/**
 * Diagnostic views use the authoritative registry (src/brands/registry.ts) —
 * there is no second copy of the brand mappings.
 */
export const DIAGNOSTIC_BRANDS: readonly ProbeBrand[] = BRANDS;

export const DIAGNOSTIC_BRAND_IDS = DIAGNOSTIC_BRANDS.map((b) => b.id) as [string, ...string[]];

/** Synthetic example. The key is deliberately unrealistic and must never be submitted anywhere. */
export const SYNTHETIC_TRANSLATION: SyntheticTranslation = Object.freeze({
  key: "diagnosticOnlySyntheticKeyNeverSubmit",
  tr: "Keşfet",
  en: "Discover",
});

export const DIAGNOSTIC_NOTICE = "DIAGNOSTIC ONLY — NO API REQUESTS WILL BE SENT.";
