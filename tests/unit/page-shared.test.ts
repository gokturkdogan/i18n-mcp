import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { escapeHtml, selectAllState, toggleAll, toggleBrand, transformAppBundle } from "../../src/ui/page-shared.js";
import { makeTempDir } from "../helpers/temp-repo.js";

/** Shared building blocks of the review page: the inlined official ext-apps App bundle and pure helpers (REQ-UI-011). */
describe("REQ-UI-011 inlined MCP Apps bundle and page helpers", () => {
  it("the inlined bundle still exposes the official App class", async () => {
    const source = readFileSync(createRequire(import.meta.url).resolve("@modelcontextprotocol/ext-apps/app-with-deps"), "utf8");
    const dir = makeTempDir("lmcp-bundle-");
    try {
      const file = join(dir, "bundle.mjs");
      writeFileSync(file, `${transformAppBundle(source)}\nexport default __LocalizationMcpApp;\n`);
      const mod = (await import(file)) as { default: { prototype: Record<string, unknown> } };
      for (const method of ["connect", "callServerTool", "getHostContext"]) expect(typeof mod.default.prototype[method]).toBe("function");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("refuses bundles with an unexpected shape and keeps inline scripts unbreakable", () => {
    expect(() => transformAppBundle("var a=1;")).toThrow();
    expect(() => transformAppBundle("var a=1;export{a as Other};")).toThrow();
    expect(() => transformAppBundle("import x from 'y';var a=1;export{a as App};")).toThrow();
    expect(transformAppBundle("var a=1;export{a as App};")).toContain("const __LocalizationMcpApp=a;");
    expect(transformAppBundle("var s='</script>';var a=1;export{a as App};")).not.toContain("</script>");
    expect(escapeHtml('<a href="x">&</a>')).toBe("&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;");
  });

  it("store selection helpers keep registry order and toggle all / none", () => {
    const all = ["beymen", "beymen-club", "network"];
    expect(selectAllState(0, 3)).toBe("none");
    expect(selectAllState(2, 3)).toBe("partial");
    expect(selectAllState(3, 3)).toBe("all");
    expect(toggleBrand(["network"], "beymen", all)).toEqual(["beymen", "network"]);
    expect(toggleBrand(["beymen"], "beymen", all)).toEqual([]);
    expect(toggleBrand(["beymen"], "acme", all)).toEqual(["beymen"]);
    expect(toggleAll(["beymen"], all)).toEqual(all);
    expect(toggleAll(all, all)).toEqual([]);
  });
});
