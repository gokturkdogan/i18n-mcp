import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { defaultConfig, defaultConfigPath, loadConfig, type ConfigContext } from "../../src/config/load-config.js";
import { ConfigSchema } from "../../src/config/schema.js";
import { PROJECT_ROOT } from "../helpers/harness.js";
import { makeTempDir } from "../helpers/temp-repo.js";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function ctxWithFile(content: string | null, env: Record<string, string> = {}): ConfigContext & { path: string } {
  const dir = makeTempDir("lmcp-config-");
  dirs.push(dir);
  const path = join(dir, "config.json");
  if (content !== null) writeFileSync(path, content, { mode: 0o600 });
  return { env: { LOCALIZATION_MCP_CONFIG: path, ...env }, platform: process.platform, homedir: dir, path };
}

describe("configuration", () => {
  it("uses safe defaults when no config file exists at the default location", () => {
    const home = makeTempDir("lmcp-home-");
    dirs.push(home);
    const result = loadConfig({ env: {}, platform: "darwin", homedir: home });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.fileFound).toBe(false);
    expect(result.config).toEqual(defaultConfig());
    // Activation: no field authorizes execution; the owner activation policy defaults to DISABLED.
    expect(result.config.activation).toEqual({ stateDirectory: "DISABLED", sourceWriter: "DISABLED", executionHosts: [] });
    expect(result.config.api).toMatchObject({ timeoutMs: 30_000, maxResponseBytes: 1024 * 1024 });
    expect(result.configPath).toBe(join(home, ".config", "localization-mcp", "config.json"));
  });

  it("resolves platform-appropriate default paths", () => {
    expect(defaultConfigPath({ env: { XDG_CONFIG_HOME: "/xdg" }, platform: "linux", homedir: "/home/u" })).toBe(join("/xdg", "localization-mcp", "config.json"));
    expect(defaultConfigPath({ env: {}, platform: "darwin", homedir: "/Users/u" })).toBe(join("/Users/u", ".config", "localization-mcp", "config.json"));
    expect(defaultConfigPath({ env: { APPDATA: "/appdata" }, platform: "win32", homedir: "/h" })).toBe(join("/appdata", "localization-mcp", "config.json"));
    // A relative XDG_CONFIG_HOME is ignored.
    expect(defaultConfigPath({ env: { XDG_CONFIG_HOME: "rel" }, platform: "linux", homedir: "/home/u" })).toBe(join("/home/u", ".config", "localization-mcp", "config.json"));
  });

  it("accepts a valid explicit configuration", () => {
    const ctx = ctxWithFile(JSON.stringify({ logLevel: "debug", workspace: { allowedRoots: ["/Users/dev/Projects"] }, diagnostics: { elicitationTimeoutMs: 30000 } }));
    const result = loadConfig(ctx);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.fileFound).toBe(true);
    expect(result.config.logLevel).toBe("debug");
    expect(result.config.workspace.allowedRoots).toEqual(["/Users/dev/Projects"]);
    expect(result.config.diagnostics.elicitationTimeoutMs).toBe(30000);
    expect(result.config.diagnostics.rootsTimeoutMs).toBe(5000);
  });

  it.each([
    ["not JSON", "{ nope"],
    ["an array", "[]"],
    ["unknown key", JSON.stringify({ unexpected: true })],
    ["unknown nested key", JSON.stringify({ workspace: { allowedRoots: [], extra: 1 } })],
    ["relative allowed root", JSON.stringify({ workspace: { allowedRoots: ["relative/path"] } })],
    ["bad log level", JSON.stringify({ logLevel: "verbose" })],
    ["timeout out of range", JSON.stringify({ diagnostics: { elicitationTimeoutMs: 5 } })],
  ])("rejects invalid configuration: %s", (_label, content) => {
    const result = loadConfig(ctxWithFile(content));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe("CONFIG_INVALID");
  });

  it("cannot enable API mutation through configuration", () => {
    for (const mode of ["live", "mock", "enabled", true]) {
      const result = loadConfig(ctxWithFile(JSON.stringify({ api: { mode } })));
      expect(result.ok).toBe(false);
    }
    const extra = loadConfig(ctxWithFile(JSON.stringify({ api: { mode: "disabled", endpoint: "http://example.invalid" } })));
    expect(extra.ok).toBe(false);
  });

  it("applies precedence defaults < file < environment", () => {
    const ctx = ctxWithFile(JSON.stringify({ logLevel: "warn" }), { LOCALIZATION_MCP_LOG_LEVEL: "error" });
    const result = loadConfig(ctx);
    expect(result.ok && result.config.logLevel).toBe("error");
    expect(result.ok && result.appliedSources).toEqual(["defaults", "file", "env"]);
  });

  it("rejects invalid environment values and missing explicit config files", () => {
    expect(loadConfig(ctxWithFile(null)).ok).toBe(false);
    expect(loadConfig({ env: { LOCALIZATION_MCP_CONFIG: "relative.json" }, platform: "darwin", homedir: "/h" }).ok).toBe(false);
    expect(loadConfig(ctxWithFile("{}", { LOCALIZATION_MCP_LOG_LEVEL: "loud" })).ok).toBe(false);
  });

  it.skipIf(process.platform === "win32")("warns when the config file is group/world-writable", () => {
    const ctx = ctxWithFile("{}");
    chmodSync(ctx.path, 0o666);
    const result = loadConfig(ctx);
    expect(result.ok && result.warnings.length).toBe(1);
  });

  it("AC-138 the owner activation policy is honoured only from an owner-only config file; a group/world-writable file keeps execution DISABLED (fail closed)", () => {
    const policy = JSON.stringify({ activation: { stateDirectory: "ENABLED", sourceWriter: "IN_PLACE" }, logLevel: "debug" });
    const ok = loadConfig(ctxWithFile(policy));
    expect(ok.ok && ok.config.activation).toEqual({ stateDirectory: "ENABLED", sourceWriter: "IN_PLACE", executionHosts: [] });
    const ctx = ctxWithFile(policy);
    chmodSync(ctx.path, 0o666);
    const loose = loadConfig(ctx);
    expect(loose.ok && loose.config.activation).toEqual({ stateDirectory: "DISABLED", sourceWriter: "DISABLED", executionHosts: [] });
    expect(loose.ok && loose.config.logLevel).toBe("debug");
    expect(loose.ok && loose.warnings.join(" ")).toMatch(/Owner activation policy IGNORED/);
    const g = ctxWithFile(policy);
    chmodSync(g.path, 0o620);
    const groupWritable = loadConfig(g);
    expect(groupWritable.ok && groupWritable.config.activation.stateDirectory).toBe("DISABLED");
  });

  it("ships a valid example configuration and a parseable Cursor example without secrets or placeholders for credentials", () => {
    const example = readFileSync(resolve(PROJECT_ROOT, "localization-mcp.config.example.json"), "utf8");
    expect(ConfigSchema.safeParse(JSON.parse(example)).success).toBe(true);
    const cursor = JSON.parse(readFileSync(resolve(PROJECT_ROOT, "integrations/cursor/mcp.example.json"), "utf8")) as {
      mcpServers: Record<string, { command: string; args: string[] }>;
    };
    expect(Object.keys(cursor.mcpServers)).toEqual(["localization-mcp"]);
    expect(cursor.mcpServers["localization-mcp"]?.args[0]).toMatch(/dist\/index\.js$/);
    for (const text of [example, JSON.stringify(cursor)]) expect(text).not.toMatch(/token|secret|password|apikey|authorization/i);
  });

  it("rejects a config path that is a directory", () => {
    const ctx = ctxWithFile(null);
    mkdirSync(ctx.path);
    expect(loadConfig(ctx).ok).toBe(false);
  });
});
