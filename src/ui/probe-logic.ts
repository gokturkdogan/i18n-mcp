/**
 * Pure brand-selection and synthetic-preview logic for the PHASE 01 MCP Apps
 * compatibility probe.
 *
 * These functions are used on the server AND serialized into the probe page
 * via Function.prototype.toString(), so the tested code is exactly the code
 * the view runs. Constraints: each function must be self-contained (no
 * imports, no references to module-level bindings, no other helpers).
 */

export interface ProbeBrand {
  id: string;
  displayName: string;
  tenantId: number;
  storeId: number;
}

export interface SyntheticTranslation {
  key: string;
  tr: string;
  en: string;
}

export type SelectAllState = "none" | "partial" | "all";

export function selectAllState(selectedCount: number, total: number): SelectAllState {
  if (selectedCount <= 0) return "none";
  if (selectedCount >= total) return "all";
  return "partial";
}

/** Toggles one brand. Result is always in registry order and contains only known IDs. */
export function toggleBrand(selected: readonly string[], id: string, allIds: readonly string[]): string[] {
  if (!allIds.includes(id)) return allIds.filter((x) => selected.includes(x));
  const next = selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id];
  return allIds.filter((x) => next.includes(x));
}

/** Select All: from none or partial selects all; from all clears all. */
export function toggleAll(selected: readonly string[], allIds: readonly string[]): string[] {
  const allSelected = allIds.every((x) => selected.includes(x));
  return allSelected ? [] : [...allIds];
}

/**
 * Builds the SYNTHETIC diagnostic request body for display only.
 * Brands are identified by internal ID; tenantId/storeId come from the
 * fixture as a composite pair, never storeId alone.
 */
export function buildSyntheticPayload(
  brands: readonly ProbeBrand[],
  selectedIds: readonly string[],
  translation: SyntheticTranslation,
): Array<{
  key: string;
  storeId: number;
  tenantId: number;
  lastModifiedId: number;
  tag: string[];
  values: Array<{ value: string; languageCode: string }>;
}> {
  return brands
    .filter((b) => selectedIds.includes(b.id))
    .map((b) => ({
      key: translation.key,
      storeId: b.storeId,
      tenantId: b.tenantId,
      lastModifiedId: 1,
      tag: ["atlas"],
      values: [
        { value: translation.tr, languageCode: "tr" },
        { value: translation.en, languageCode: "en" },
      ],
    }));
}
