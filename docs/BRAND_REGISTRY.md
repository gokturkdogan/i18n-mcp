# Brand Registry — Localization MCP

| Field | Value |
|---|---|
| Document status | Brand mappings **[OWNER]** — authoritative. Representation details **[PROVISIONAL]**. |
| Last updated | 2026-12-04 (implemented in PHASE 03.1: `src/brands/registry.ts`) |

## 1. Rules

- The five brands below are the complete, authoritative set. No brand may be added, removed or remapped without an owner change request recorded in `DECISION_LOG.md`.
- Mappings are never generated, inferred, or entered manually by developers in the normal workflow (REQ-BRAND-003).
- The registry is a frozen, typed constant in source code, not runtime configuration, so it cannot be altered by a config file or by the agent.

## 2. Registry [OWNER]

| Order | Brand ID | Display name | tenantId | storeId |
|---:|---|---|---:|---:|
| 1 | `beymen` | Beymen | 1 | 1 |
| 2 | `beymen-club` | Beymen Club | 1 | 2 |
| 3 | `beymen-beauty` | Beymen Beauty | 1 | 6 |
| 4 | `network` | Network | 2 | 3 |
| 5 | `divarese` | Divarese | 2 | 1 |

"Order" is the display and payload order (the owner's listing order) [PROVISIONAL].

## 3. Identity

- **Internal identity:** `brandId` (unique string, stable).
- **API identity:** the composite pair `(tenantId, storeId)`.
- **`storeId` alone is never an identifier.** `beymen` and `divarese` both have `storeId = 1`, under tenants `1` and `2` respectively. Any lookup, deduplication, verification or reporting keyed by `storeId` alone is a defect.
- Invariants enforced by tests (PHASE 06): five entries; `brandId`s unique; `(tenantId, storeId)` pairs unique; exact values as in §2.

Implemented in PHASE 03.1 as the single frozen constant `BRANDS` in `src/brands/registry.ts` (the diagnostic views reuse the same object); a unit test compares it with §2. The payload builder looks brands up by `brandId` only; tool inputs cannot supply `tenantId`/`storeId`. Original illustrative shape:

```ts
type BrandId = "beymen" | "beymen-club" | "beymen-beauty" | "network" | "divarese";
interface Brand { readonly id: BrandId; readonly displayName: string; readonly tenantId: number; readonly storeId: number; }
// BRANDS: readonly Brand[] — frozen, in the order of §2
```

## 4. Multi-brand payload expansion

- Each approved logical key produces exactly one record per selected brand, each record carrying both `tr` and `en` values (`API_CONTRACT.md` §2).
- Replicating one logical key across brands is intentional and is **not** a duplicate-key error (REQ-KEY-007). Duplicate detection applies to `(key, tenantId, storeId)` within the payload, and to `key` across different candidates.
- Counts shown in the UI (REQ-UI-003):

| Quantity | Formula |
|---|---|
| Selected brand count | `B` |
| New logical key count | `K` |
| Total request records | `K × B` |
| Total language values | `K × B × 2` |

Examples: `K = 3, B = 1` → 3 records, 6 values. `K = 3, B = 5` → 15 records, 30 values. `B = 0` → submission disabled.

## 5. Verification granularity

A logical key counts as created only when its record is verified for **every** selected `(tenantId, storeId)` pair (INV-008). Per-brand verification results are reported individually in the final result.
