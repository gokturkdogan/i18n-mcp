import { execFileSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildAppProbeHtml, transformAppBundle } from "../../src/ui/app-probe-html.js";
import { CURRENT_PHASE, SERVER_VERSION } from "../../src/version.js";
import { makeTempDir } from "../helpers/temp-repo.js";

function extractModuleScript(html: string): string {
  const match = /<script type="module">([\s\S]*)<\/script>/.exec(html);
  if (!match?.[1]) throw new Error("module script not found");
  return match[1];
}

describe("MCP Apps probe HTML (ADR-024)", () => {
  const html = buildAppProbeHtml();

  it("contains the required diagnostic content", () => {
    expect(html).toContain("<title>Localization MCP — Compatibility Test</title>");
    expect(html).toContain("DIAGNOSTIC ONLY — NO API REQUESTS WILL BE SENT.");
    expect(html).toContain("Run Compatibility Test");
    expect(html).toContain('id="select-all"');
    expect(html).toContain(`Page served by: Localization MCP ${SERVER_VERSION} · ${CURRENT_PHASE} · build `);
    expect(html).toMatch(/· build [0-9a-f]{12}</);
  });

  it("embeds no brand or translation data: the view must obtain server state (FIX-001)", () => {
    // Changed in PHASE 01.1: previously asserted that "Keşfet" was embedded. Embedded data could
    // hide a broken initialization path, so the page now carries no state at all.
    expect(html).not.toContain("Keşfet");
    expect(html).not.toContain("beymen-club");
    expect(html).not.toContain("diagnosticOnlySyntheticKeyNeverSubmit");
  });

  it("loads no external scripts, styles or frames", () => {
    expect(html).not.toMatch(/<script[^>]+src=/i);
    expect(html).not.toMatch(/<link[^>]+href=/i);
    expect(html).not.toMatch(/<iframe/i);
    expect(html).not.toMatch(/@import/i);
    expect(html).not.toContain("beymen.com");
    // Exactly one inline script; it must not be terminated early by bundle content.
    expect(html.match(/<script/gi)).toHaveLength(1);
    expect(html.match(/<\/script/gi)).toHaveLength(1);
  });

  it("produces a syntactically valid ES module without duplicate declarations (node --check)", () => {
    const dir = makeTempDir("lmcp-html-");
    try {
      const file = join(dir, "probe-script.mjs");
      writeFileSync(file, extractModuleScript(html));
      expect(() => execFileSync(process.execPath, ["--check", file], { stdio: "pipe" })).not.toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("inlined bundle still exposes the official App class", async () => {
    const { createRequire } = await import("node:module");
    const { readFileSync } = await import("node:fs");
    const require = createRequire(import.meta.url);
    const source = readFileSync(require.resolve("@modelcontextprotocol/ext-apps/app-with-deps"), "utf8");
    const dir = makeTempDir("lmcp-bundle-");
    try {
      const file = join(dir, "bundle.mjs");
      writeFileSync(file, `${transformAppBundle(source)}\nexport default __LocalizationMcpApp;\n`);
      const mod = (await import(file)) as { default: { prototype: Record<string, unknown> } };
      for (const method of ["connect", "callServerTool", "getHostContext"]) {
        expect(typeof mod.default.prototype[method]).toBe("function");
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("refuses bundles with an unexpected shape", () => {
    expect(() => transformAppBundle("var a=1;")).toThrow();
    expect(() => transformAppBundle("var a=1;export{a as Other};")).toThrow();
    expect(() => transformAppBundle("import x from 'y';var a=1;export{a as App};")).toThrow();
    expect(transformAppBundle("var a=1;export{a as App};")).toContain("const __LocalizationMcpApp=a;");
  });
});
