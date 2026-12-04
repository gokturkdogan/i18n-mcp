import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { describe, expect, it } from "vitest";
import { PROJECT_ROOT } from "../helpers/harness.js";
import { TOOL_INFO } from "../../src/tools/tool-info.js";
import { CURRENT_PHASE, SERVER_VERSION } from "../../src/version.js";
import { makeTempDir } from "../helpers/temp-repo.js";

const ENTRY = resolve(PROJECT_ROOT, "dist/index.js");

/** Isolated environment: an empty config dir so the developer's real config is never read. */
function isolatedEnv(extra: Record<string, string> = {}): Record<string, string> {
  const home = makeTempDir("lmcp-stdio-home-");
  return {
    PATH: process.env.PATH ?? "",
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: resolve(home, ".config"),
    APPDATA: resolve(home, "AppData"),
    ...extra,
  };
}

interface RawSession {
  child: ChildProcessWithoutNullStreams;
  stdoutLines: string[];
  stderr: () => string;
  send(message: unknown): void;
  waitForId(id: number): Promise<Record<string, unknown>>;
  exited: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
}

function startRaw(env: Record<string, string>): RawSession {
  const child = spawn(process.execPath, [ENTRY], { env, cwd: makeTempDir("lmcp-stdio-cwd-"), stdio: ["pipe", "pipe", "pipe"] });
  const stdoutLines: string[] = [];
  let stderr = "";
  let buffer = "";
  const waiters = new Map<number, (msg: Record<string, unknown>) => void>();
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    buffer += chunk;
    let index: number;
    while ((index = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, index);
      buffer = buffer.slice(index + 1);
      stdoutLines.push(line);
      try {
        const msg = JSON.parse(line) as Record<string, unknown>;
        if (typeof msg.id === "number") waiters.get(msg.id)?.(msg);
      } catch {
        // Recorded in stdoutLines; asserted below.
      }
    }
  });
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (c: string) => (stderr += c));
  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((res) => child.on("exit", (code, signal) => res({ code, signal })));
  return {
    child,
    stdoutLines,
    stderr: () => stderr,
    send: (message) => child.stdin.write(`${JSON.stringify(message)}\n`),
    waitForId: (id) => new Promise((res) => waiters.set(id, res)),
    exited,
  };
}

async function handshake(s: RawSession): Promise<Record<string, unknown>> {
  const init = s.waitForId(1);
  s.send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "raw", version: "0" } } });
  const response = await init;
  s.send({ jsonrpc: "2.0", method: "notifications/initialized" });
  return response;
}

describe("compiled stdio server (dist/index.js)", () => {
  it("speaks MCP over stdio with the official SDK client", async () => {
    const transport = new StdioClientTransport({ command: process.execPath, args: [ENTRY], env: isolatedEnv(), stderr: "pipe" });
    const client = new Client({ name: "stdio-test", version: "0.0.0" });
    await client.connect(transport);
    try {
      const { tools } = await client.listTools();
      expect(tools).toHaveLength(TOOL_INFO.length);
      const health = await client.callTool({ name: "localization_health", arguments: {} });
      expect(health.structuredContent).toMatchObject({ transport: "stdio", readiness: "ready", mutations: { localizationApi: "disabled" } });
      // Runtime build identity of the COMPILED server (runtime mismatch investigation).
      expect(health.structuredContent).toMatchObject({
        build: { version: SERVER_VERSION, phase: CURRENT_PHASE, mode: "compiled", entryPoint: "dist/index.js", staleProcess: false, registeredToolCount: TOOL_INFO.length },
      });
      const text = (health.content as Array<{ text: string }>)[0]?.text ?? "";
      expect(text).toMatch(/^Build: [0-9a-f]{12} \(compiled\) · entry dist\/index\.js/m);
      const resource = await client.readResource({ uri: "ui://localization-mcp/compatibility-probe" });
      const html = (resource.contents[0] as { text: string }).text;
      const buildId = (health.structuredContent as { build: { buildId: string } }).build.buildId;
      expect(html).toContain(`build ${buildId}`);
    } finally {
      await client.close();
    }
  });

  it("writes only JSON-RPC messages to stdout, even with debug logging and console output paths active", async () => {
    const s = startRaw(isolatedEnv({ LOCALIZATION_MCP_LOG_LEVEL: "debug" }));
    const init = await handshake(s);
    expect(init).toMatchObject({ jsonrpc: "2.0", result: { protocolVersion: "2025-11-25", serverInfo: { name: "localization-mcp" } } });
    const calls = [2, 3, 4].map((id) => s.waitForId(id));
    s.send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    s.send({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "localization_health", arguments: {} } });
    s.send({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "localization_probe_workspace", arguments: { workspacePath: "relative" } } });
    await Promise.all(calls);
    s.child.stdin.end();
    const exit = await s.exited;

    expect(s.stdoutLines.length).toBeGreaterThanOrEqual(4);
    for (const line of s.stdoutLines) {
      const parsed = JSON.parse(line) as { jsonrpc?: string };
      expect(parsed.jsonrpc).toBe("2.0");
    }
    // Logs went to stderr as JSON lines.
    const stderrLines = s.stderr().trim().split("\n").filter(Boolean);
    expect(stderrLines.length).toBeGreaterThan(0);
    for (const line of stderrLines) expect(() => JSON.parse(line) as unknown).not.toThrow();
    expect(s.stderr()).toContain("server started");
    expect(exit.code).toBe(0);
  });

  it("shuts down cleanly on SIGTERM", async () => {
    if (process.platform === "win32") return;
    const s = startRaw(isolatedEnv());
    await handshake(s);
    s.child.kill("SIGTERM");
    const exit = await s.exited;
    expect(exit.code).toBe(0);
    expect(s.stderr()).toContain("shutdown requested");
  });

  it("starts in degraded mode (not crash) with an invalid config and reports it", async () => {
    const env = isolatedEnv({ LOCALIZATION_MCP_CONFIG: "/nonexistent/localization-mcp/config.json" });
    const s = startRaw(env);
    await handshake(s);
    const reply = s.waitForId(2);
    s.send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "localization_health", arguments: {} } });
    const msg = (await reply) as { result: { structuredContent: { readiness: string } } };
    expect(msg.result.structuredContent.readiness).toBe("degraded");
    s.child.stdin.end();
    expect((await s.exited).code).toBe(0);
  });
});
