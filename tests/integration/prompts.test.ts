import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SERVER_INSTRUCTIONS } from "../../src/server/create-server.js";
import { TOOL_INFO } from "../../src/tools/tool-info.js";
import { LOCALIZATION_PROMPT, LOCALIZATION_WORKFLOW_STEPS, localizationPromptText, MAX_CORRECTION_ROUNDS } from "../../src/workflow/localization-workflow.js";
import { connectHarness, PROJECT_ROOT } from "../helpers/harness.js";
import { createTempRepo, makeTempDir, snapshotRepo } from "../helpers/temp-repo.js";

/**
 * The single native MCP prompt `localization` (REQ-PRM-001, AC-142). Protocol-level evidence only (official
 * SDK client in process; raw JSON-RPC against the compiled server): it proves discovery and retrieval, not that any IDE
 * shows a slash command or that an agent follows the text.
 */

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

describe("Native MCP prompt `localization` (AC-142)", { timeout: 60_000 }, () => {
  it("AC-142 exactly one prompt is advertised and listed (no arguments); prompts/get returns the canonical workflow; unknown prompts are rejected", async () => {
    const h = await connectHarness();
    cleanups.push(h.close);
    expect(h.client.getServerCapabilities()?.prompts).toEqual({ listChanged: false });
    const { prompts } = await h.client.listPrompts();
    expect(prompts).toEqual([{ name: "localization", title: "Localization", description: "Localize current Git changes and open the interactive Localization Review." }]);
    expect(prompts[0]?.arguments ?? []).toEqual([]);
    const got = await h.client.getPrompt({ name: "localization" });
    expect(got.description).toBe(LOCALIZATION_PROMPT.description);
    expect(got.messages).toEqual([{ role: "user", content: { type: "text", text: localizationPromptText() } }]);
    await expect(h.client.getPrompt({ name: "localize" })).rejects.toThrow();
    // The tool count is unchanged; the prompt is not a tool.
    expect((await h.client.listTools()).tools).toHaveLength(TOOL_INFO.length);
  });

  it("AC-142 the workflow names only existing model-visible tools in the required order, bounds corrections, forbids execution, Git, terminal and store selection, and is the single source of the server instructions", () => {
    const text = localizationPromptText();
    const named = [...new Set(text.match(/localization_[a-z_]+/g))];
    const modelTools = new Set(TOOL_INFO.filter((t) => t.visibility.includes("model")).map((t) => t.name));
    for (const n of named) expect(modelTools.has(n), n).toBe(true);
    const order = ["localization_health", "localization_scan_git_scope", "localization_discover_repository", "localization_extract_static_texts", "localization_prepare_translation_draft", "localization_propose_translations", "localization_narrow_extraction", "localization_open_browser_review", "localization_open_review"].map((n) => text.indexOf(n));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(LOCALIZATION_WORKFLOW_STEPS).toHaveLength(14);
    expect(MAX_CORRECTION_ROUNDS).toBe(3);
    expect(text).toContain("At most 3 correction rounds");
    // Preparation and review only: no execution tool is even named; stores, sending, replacement and Git are excluded.
    for (const forbidden of ["localization_execute_api_submission", "localization_execute_source_replacement", "localization_record_manual_response", "localization_prepare_operation", "localization_confirm_review", "localization_update_review"]) expect(text).not.toContain(forbidden);
    expect(text).toMatch(/Do NOT select stores, prepare operations, send API requests, record responses or edit source files — the developer clicks Send Request in the review/);
    expect(text).toMatch(/Never call another tool after the review opens to send or replace/);
    expect(text).toMatch(/no terminal commands, no curl, no Git commands, no file edits, no other AI service/);
    expect(text).toMatch(/never claim it is open/);
    expect(text).toMatch(/Keep the original Turkish text exactly/);
    expect(SERVER_INSTRUCTIONS).toContain('native MCP prompt "localization"');
    expect(SERVER_INSTRUCTIONS).toContain(`at most ${MAX_CORRECTION_ROUNDS} rounds`);
  });

  it("AC-142 prompt discovery and retrieval have no side effects: no state is created, no repository is read or changed, no tool runs", async () => {
    const repo = createTempRepo();
    cleanups.push(repo.cleanup);
    const before = snapshotRepo(repo.root);
    const h = await connectHarness({ env: { LOCALIZATION_MCP_WORKSPACE: repo.root } });
    cleanups.push(h.close);
    const c = h.context;
    const sizes = () => [c.scopeStore.size(), c.extractionStore.size(), c.draftStore.size(), c.reviewSessions.size(), c.operationStore.size()];
    const initial = sizes();
    for (let i = 0; i < 3; i += 1) {
      await h.client.listPrompts();
      await h.client.getPrompt({ name: "localization" });
    }
    expect(sizes()).toEqual(initial);
    expect(snapshotRepo(repo.root)).toEqual(before);
    expect(h.logLines.join("").match(/tool call/gi) ?? []).toEqual([]);
    // Positive control: the same log records a real tool call.
    await h.client.callTool({ name: "localization_health", arguments: {} });
    expect(h.logLines.join("")).toMatch(/tool call/);
  });
});

describe("Compiled server: native prompt over raw JSON-RPC (AC-142)", { timeout: 60_000 }, () => {
  it("AC-142 the compiled server advertises prompts, lists exactly `localization` and returns the canonical text", async () => {
    const home = makeTempDir("lmcp-prompt-home-");
    const child = spawn(process.execPath, [resolve(PROJECT_ROOT, "dist/index.js")], { env: { PATH: process.env.PATH ?? "", HOME: home, XDG_CONFIG_HOME: resolve(home, ".config") }, cwd: home, stdio: ["pipe", "pipe", "pipe"] });
    cleanups.push(() => void child.stdin.end());
    const waiters = new Map<number, (m: Record<string, unknown>) => void>();
    let buffer = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      buffer += chunk;
      let i: number;
      while ((i = buffer.indexOf("\n")) >= 0) {
        const msg = JSON.parse(buffer.slice(0, i)) as Record<string, unknown>;
        buffer = buffer.slice(i + 1);
        if (typeof msg.id === "number") waiters.get(msg.id)?.(msg);
      }
    });
    let id = 0;
    const request = (method: string, params: Record<string, unknown> = {}) => {
      const n = ++id;
      const p = new Promise<Record<string, unknown>>((r) => waiters.set(n, r));
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: n, method, params })}\n`);
      return p;
    };
    const init = (await request("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "raw-prompt", version: "0" } })).result as { capabilities: Record<string, unknown> };
    expect(init.capabilities.prompts).toEqual({ listChanged: false });
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
    const list = (await request("prompts/list")).result as { prompts: Array<Record<string, unknown>> };
    expect(list.prompts.map((p) => p.name)).toEqual(["localization"]);
    expect(list.prompts[0]).toMatchObject({ title: "Localization", description: "Localize current Git changes and open the interactive Localization Review." });
    const got = (await request("prompts/get", { name: "localization" })).result as { messages: Array<{ role: string; content: { type: string; text: string } }> };
    expect(got.messages).toEqual([{ role: "user", content: { type: "text", text: localizationPromptText() } }]);
    const tools = (await request("tools/list")).result as { tools: unknown[] };
    expect(tools.tools).toHaveLength(TOOL_INFO.length);
  });
});
