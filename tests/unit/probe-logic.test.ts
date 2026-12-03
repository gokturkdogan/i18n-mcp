import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { DIAGNOSTIC_BRANDS, SYNTHETIC_TRANSLATION } from "../../src/diagnostics/brand-fixture.js";
import { buildSyntheticPayload, selectAllState, toggleAll, toggleBrand } from "../../src/ui/probe-logic.js";
import { SERVER_VERSION } from "../../src/version.js";
import { PROJECT_ROOT } from "../helpers/harness.js";

const ALL = DIAGNOSTIC_BRANDS.map((b) => b.id);

describe("diagnostic brand fixture", () => {
  it("matches docs/BRAND_REGISTRY.md §2 exactly (single source of truth)", () => {
    const doc = readFileSync(resolve(PROJECT_ROOT, "docs/BRAND_REGISTRY.md"), "utf8");
    const rows = [...doc.matchAll(/^\| \d \| `([a-z-]+)` \| ([^|]+) \| (\d+) \| (\d+) \|$/gm)].map((m) => ({
      id: m[1],
      displayName: (m[2] as string).trim(),
      tenantId: Number(m[3]),
      storeId: Number(m[4]),
    }));
    expect(rows).toHaveLength(5);
    expect(DIAGNOSTIC_BRANDS.map((b) => ({ ...b }))).toEqual(rows);
  });

  it("has unique brand IDs and unique (tenantId, storeId) pairs; Beymen and Divarese share storeId 1 only", () => {
    expect(new Set(ALL).size).toBe(5);
    expect(new Set(DIAGNOSTIC_BRANDS.map((b) => `${b.tenantId}/${b.storeId}`)).size).toBe(5);
    const store1 = DIAGNOSTIC_BRANDS.filter((b) => b.storeId === 1).map((b) => `${b.id}:${b.tenantId}`);
    expect(store1).toEqual(["beymen:1", "divarese:2"]);
  });
});

describe("Select All tri-state and brand toggling (REQ-UI-002)", () => {
  it("computes none / partial / all", () => {
    expect(selectAllState(0, 5)).toBe("none");
    for (const n of [1, 2, 3, 4]) expect(selectAllState(n, 5)).toBe("partial");
    expect(selectAllState(5, 5)).toBe("all");
  });

  it("Select All selects all from none and from partial, clears from all", () => {
    expect(toggleAll([], ALL)).toEqual(ALL);
    expect(toggleAll(["network"], ALL)).toEqual(ALL);
    expect(toggleAll(ALL, ALL)).toEqual([]);
  });

  it("toggles independent brands, keeps registry order, ignores unknown IDs", () => {
    let s: string[] = [];
    s = toggleBrand(s, "divarese", ALL);
    s = toggleBrand(s, "beymen", ALL);
    expect(s).toEqual(["beymen", "divarese"]);
    s = toggleBrand(s, "divarese", ALL);
    expect(s).toEqual(["beymen"]);
    expect(toggleBrand(s, "unknown-brand", ALL)).toEqual(["beymen"]);
  });
});

describe("synthetic payload preview", () => {
  it("produces one record per selected brand with composite tenant/store identity and tr+en values", () => {
    const payload = buildSyntheticPayload(DIAGNOSTIC_BRANDS, ["divarese", "beymen"], SYNTHETIC_TRANSLATION);
    expect(payload.map((r) => [r.tenantId, r.storeId])).toEqual([
      [1, 1],
      [2, 1],
    ]);
    for (const record of payload) {
      expect(record.values).toEqual([
        { value: "Keşfet", languageCode: "tr" },
        { value: "Discover", languageCode: "en" },
      ]);
      expect(record.key).toBe(SYNTHETIC_TRANSLATION.key);
    }
    expect(buildSyntheticPayload(DIAGNOSTIC_BRANDS, [], SYNTHETIC_TRANSLATION)).toEqual([]);
    expect(buildSyntheticPayload(DIAGNOSTIC_BRANDS, ALL, SYNTHETIC_TRANSLATION)).toHaveLength(5);
  });
});

describe("version", () => {
  it("matches package.json", () => {
    const pkg = JSON.parse(readFileSync(resolve(PROJECT_ROOT, "package.json"), "utf8")) as { version: string; name: string };
    expect(SERVER_VERSION).toBe(pkg.version);
    expect(pkg.name).toBe("localization-mcp");
  });
});
