import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { describe, expect, it } from "vitest";
import { PROJECT_ROOT } from "../helpers/harness.js";
import { makeTempDir } from "../helpers/temp-repo.js";

/**
 * Production reachability audit of the COMPILED server (dist/, built by the global test setup).
 *
 * Builds the static and dynamic relative import graph from dist/index.js and checks every reachable module: the
 * internal writer, the synthetic execution harness and the state-directory foundation are compiled but UNREACHABLE; no
 * reachable module contains a network transport, a shell, a file-write primitive, a request call, a bypass flag or an
 * environment switch beyond the documented configuration variables. Then lists the tools of the running compiled server
 * with the official SDK client and checks every input schema for strictness and forbidden capability inputs.
 */

const DIST = resolve(PROJECT_ROOT, "dist");
const ENTRY = join(DIST, "index.js");
const rel = (p: string): string => relative(DIST, p).split("\\").join("/");

function importGraph(entry: string): Set<string> {
  const seen = new Set<string>();
  const queue = [entry];
  while (queue.length) {
    const file = queue.pop() as string;
    if (seen.has(file)) continue;
    seen.add(file);
    const text = readFileSync(file, "utf8");
    const specs = [...text.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)["'](\.{1,2}\/[^"']+)["']/g)].map((m) => m[1] as string);
    for (const s of specs) {
      const target = resolve(dirname(file), s);
      expect(existsSync(target), `${rel(file)} imports missing ${s}`).toBe(true);
      queue.push(target);
    }
  }
  return seen;
}

function allJs(dir = DIST): string[] {
  return readdirSync(dir).flatMap((n) => {
    const f = join(dir, n);
    return statSync(f).isDirectory() ? allJs(f) : f.endsWith(".js") ? [f] : [];
  });
}

describe("Production reachability of the compiled server", { timeout: 60_000 }, () => {
  it("AC-114 (SEC-REACH-001) activation: the authorized execution modules are reachable only through the executor and the transport; the synthetic harness is not compiled at all", () => {
    const reachable = new Set([...importGraph(ENTRY)].map(rel));
    const compiled = new Set(allJs().map(rel));
    expect(compiled.has("operation/synthetic-executor.js")).toBe(false);
    for (const m of ["server/create-server.js", "tools/execution.js", "tools/one-click.js", "operation/executor.js", "replace/writer.js", "api/client.js", "api/http-transport.js", "api/bulkupsert-response.js", "operation/state-dir.js", "diagnostics/prerequisites.js"]) expect(reachable.has(m), m).toBe(true);
    // No forgotten compiled module outside the production graph.
    expect([...compiled].filter((m) => !reachable.has(m))).toEqual([]);
    // Who imports the mutation-capable modules (compiled graph): exactly the executor (writer, client send) and the
    // server wiring (transport construction, state directory opening).
    const importersOf = (target: string) =>
      [...reachable].filter((m) => {
        const text = readFileSync(join(DIST, m), "utf8");
        return [...text.matchAll(/(?:\bfrom\s*|\bimport\s+)["'](\.{1,2}\/[^"']+)["']/g)].some((x) => rel(resolve(dirname(join(DIST, m)), x[1] as string)) === target);
      }).sort();
    expect(importersOf("replace/writer.js")).toEqual(["operation/executor.js"]);
    expect(importersOf("api/http-transport.js")).toEqual(["server/create-server.js"]);
    // The executor: the one-click Send Request service (send + automatic replacement) and the manual-response tool.
    expect(importersOf("operation/executor.js")).toEqual(["tools/execution.js", "tools/one-click.js"]);
    expect(importersOf("tools/one-click.js")).toEqual(["tools/browser-review.js"]);
    // interrupted.js reads locks only (lock inspection); the side-effect test pins its exact read-only import.
    expect(importersOf("operation/state-dir.js")).toEqual(["operation/executor.js", "operation/interrupted.js", "server/create-server.js"]);
    // The Local Browser Review listener is started only by its tool adapter; the launcher only by the server wiring.
    expect(importersOf("browser/review-server.js")).toEqual(["tools/browser-review.js"]);
    expect(importersOf("browser/launch.js")).toEqual(["server/create-server.js"]);
  });

  it("AC-114 (SEC-REACH-002) network primitives only in the transport, write primitives only in the writer and state directory, requests only from the executor; no shell, bypass flag, test-only loopback permission or undocumented environment switch", () => {
    const reachable = [...importGraph(ENTRY)];
    const envNames = new Set<string>();
    for (const file of reachable) {
      const name = rel(file);
      const text = readFileSync(file, "utf8");
      if (name === "api/http-transport.js" || name === "browser/review-server.js") expect(text).toMatch(/from "node:http"/);
      else expect(text, name).not.toMatch(/from\s*["']node:(http|https|net|tls|dgram|dns|dns\/promises|http2)["']/);
      if (name === "browser/review-server.js") expect(text).not.toMatch(/from\s*["']node:(https|net|dns)["']|0\.0\.0\.0|Access-Control-Allow/);
      // fetch() only in the page-side browser bridge script (runs in the developer's browser, same-origin requests).
      if (name !== "ui/browser-bridge.js") expect(text, name).not.toMatch(/\bfetch\s*\(/);
      expect(text, name).not.toMatch(/XMLHttpRequest|WebSocket|undici|from\s*["']node:(tls|dgram|http2)["']/);
      if (name !== "replace/writer.js" && name !== "operation/state-dir.js") {
        expect(text, name).not.toMatch(/\b(writeFile|appendFile|createWriteStream|rename|unlink|rmSync|rmdir|mkdir|copyFile|truncate|chmod|chown|symlink|utimes)(Sync)?\s*\(/);
        expect(text, name).not.toMatch(/\bO_(WRONLY|RDWR|CREAT|APPEND|TRUNC)\b/);
      }
      if (name !== "git/git-runner.js" && name !== "browser/launch.js") expect(text, name).not.toMatch(/node:child_process/);
      else {
        expect(text).toMatch(/shell:\s*false/);
        expect(text).not.toMatch(/\b(exec|execSync|spawnSync)\s*\(/);
      }
      if (name !== "api/client.js" && name !== "operation/executor.js") expect(text, name).not.toMatch(/sendBulkUpsert/);
      if (name !== "replace/writer.js" && name !== "operation/executor.js") expect(text, name).not.toMatch(/executeReplacementPlan/);
      expect(text, name).not.toMatch(/allowLoopback:\s*true/);
      expect(text, name).not.toMatch(/FORCE_REPLACE|SKIP_VERIFICATION|ALLOW_UNVERIFIED_WRITE|FORCE_EXECUTE|BYPASS|runDirectSubmissionSynthetic|runSourceReplacementSynthetic/);
      for (const m of text.matchAll(/\benv\.([A-Z][A-Z0-9_]*)\b/g)) envNames.add(m[1] as string);
      for (const m of text.matchAll(/_ENV\s*=\s*["']([A-Z0-9_]+)["']/g)) envNames.add(m[1] as string);
    }
    // Read: configuration path/log level/workspace, platform config dirs. Set (child env only): Git hardening variables.
    const documented = new Set(["SystemRoot", "LOCALIZATION_MCP_CONFIG", "LOCALIZATION_MCP_LOG_LEVEL", "LOCALIZATION_MCP_WORKSPACE", "APPDATA", "XDG_CONFIG_HOME", "GIT_OPTIONAL_LOCKS", "GIT_TERMINAL_PROMPT", "GIT_NO_LAZY_FETCH", "GIT_ATTR_NOSYSTEM", "GIT_PAGER", "PAGER", "LC_ALL"]);
    expect([...envNames].filter((n) => !documented.has(n)).sort()).toEqual([]);
  });

  it("AC-114 (SEC-REACH-003) compiled server: 34 strict tools; no tool sends or writes (one-click Send Request only); only the manual-response tool records; no approval/force/state/success/command/patch inputs; execution is unavailable without the owner policy", async () => {
    const home = makeTempDir("lmcp-reach-home-");
    const transport = new StdioClientTransport({ command: process.execPath, args: [ENTRY], env: { PATH: process.env.PATH ?? "", HOME: home, XDG_CONFIG_HOME: join(home, ".config"), APPDATA: join(home, "AppData") }, stderr: "pipe" });
    const client = new Client({ name: "reachability-audit", version: "0.0.0" });
    await client.connect(transport);
    try {
      const { tools } = await client.listTools();
      expect(tools).toHaveLength(34);
      const EXECUTION = ["localization_record_manual_response"];
      const forbiddenInput = /approv|confirm(ed)?$|force|authori[sz]|^state$|success|verified|^command|^cmd$|^shell|^patch|^diff$|^script|^headers?$|^method$|^body$|^content$|^bytes$|^filePath$|^ranges?$|^snippet/i;
      for (const t of tools) {
        expect(t.name).toMatch(/^localization_[a-z_]+$/);
        if (!EXECUTION.includes(t.name)) expect(t.name).not.toMatch(/execute|submit|replace|push|write|apply/);
        expect(t.name).not.toMatch(/http|request|fetch|send|post|upload|command|shell|patch|write|apply|push/);
        const schema = t.inputSchema as { type: string; properties?: Record<string, unknown>; additionalProperties?: unknown };
        expect(schema.type, t.name).toBe("object");
        expect(schema.additionalProperties, `${t.name} must reject unknown inputs`).toBe(false);
        for (const prop of Object.keys(schema.properties ?? {})) expect(prop, `${t.name}.${prop}`).not.toMatch(forbiddenInput);
      }
      // Path-like inputs exist only where documented: the workspace selection of the scan and workspace probe tools.
      const pathInputs = tools.flatMap((t) => Object.keys((t.inputSchema as { properties?: Record<string, unknown> }).properties ?? {}).filter((p) => /path|root|dir/i.test(p)).map((p) => `${t.name}.${p}`));
      // get_extraction.path filters an existing inventory; narrowing only removes scope files; workspacePath selects the workspace.
      expect(pathInputs.sort()).toEqual(["localization_get_extraction.path", "localization_narrow_git_scope.keepPaths", "localization_narrow_git_scope.removePaths", "localization_probe_workspace.useRoots", "localization_probe_workspace.workspacePath", "localization_scan_git_scope.useRoots", "localization_scan_git_scope.workspacePath"]);
      // Without an owner policy (fresh home): health reports execution DISABLED; nothing can be sent or written.
      const h = await client.callTool({ name: "localization_health", arguments: {} });
      expect(h.structuredContent).toMatchObject({ mutations: { localizationApi: "disabled", sourceReplacement: "disabled", gitMutation: "disabled" }, activation: { stateDirectory: "DISABLED", sourceWriter: "DISABLED" } });
    } finally {
      await client.close();
    }
  });
});
