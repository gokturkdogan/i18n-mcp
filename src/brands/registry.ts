/**
 * Authoritative brand registry (BRAND_REGISTRY.md §2, REQ-BRAND-001…003).
 *
 * The ONLY definition of brand mappings in the code base: a frozen constant,
 * not configuration, so neither a config file, a tool argument nor the agent
 * can alter it. Brands are identified by `id` and by the composite pair
 * `(tenantId, storeId)` — never by `storeId` alone (beymen and divarese both
 * use storeId 1 under different tenants). A unit test checks these values
 * against the document.
 */

export type BrandId = "beymen" | "beymen-club" | "beymen-beauty" | "network" | "divarese";

export interface Brand {
  readonly id: BrandId;
  readonly displayName: string;
  readonly tenantId: number;
  readonly storeId: number;
}

export const BRANDS: readonly Brand[] = Object.freeze([
  Object.freeze({ id: "beymen", displayName: "Beymen", tenantId: 1, storeId: 1 }),
  Object.freeze({ id: "beymen-club", displayName: "Beymen Club", tenantId: 1, storeId: 2 }),
  Object.freeze({ id: "beymen-beauty", displayName: "Beymen Beauty", tenantId: 1, storeId: 6 }),
  Object.freeze({ id: "network", displayName: "Network", tenantId: 2, storeId: 3 }),
  Object.freeze({ id: "divarese", displayName: "Divarese", tenantId: 2, storeId: 1 }),
] as const satisfies readonly Brand[]);

export const BRAND_IDS = BRANDS.map((b) => b.id) as [BrandId, ...BrandId[]];

export function isBrandId(value: string): value is BrandId {
  return (BRAND_IDS as readonly string[]).includes(value);
}

/** Composite API identity of a brand. */
export function brandPairKey(b: Pick<Brand, "tenantId" | "storeId">): string {
  return `${b.tenantId}/${b.storeId}`;
}
