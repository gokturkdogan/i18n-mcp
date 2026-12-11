import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, realpathSync, statSync, symlinkSync } from "node:fs";
import { join, relative } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { computeBuildId } from "../../src/build-info.js";
import { MINIMUM_NODE_VERSION, nodePrerequisite } from "../../src/diagnostics/prerequisites.js";
import { MINIMUM_GIT_VERSION } from "../../src/git/git-runner.js";
import { TOOL_INFO } from "../../src/tools/tool-info.js";
import { SERVER_VERSION } from "../../src/version.js";
import { e2eRepo } from "../helpers/e2e-fixture.js";
import { PROJECT_ROOT } from "../helpers/harness.js";
import { makeTempDir, snapshotRepo, type FixtureRepo } from "../helpers/temp-repo.js";

/**
 * Local distribution and installation (AC-115…AC-120).
 *
 * Packs the REAL local package (`pnpm pack`, nothing published), extracts it into an installation directory whose path
 * contains spaces, links the already-installed runtime dependencies (no registry access in tests; the registry install
 * with `pnpm install --prod --frozen-lockfile` is verified manually), and drives the
 * packaged server with the official MCP SDK client from a foreign working directory. Synthetic repositories only.
 */

const PACK_ALLOW = /^(dist\/.+\.js|scripts\/(cursor-config|claude-code-config|activation-config|mcp-entry)\.mjs|integrations\/cursor\/mcp\.example\.json|localization-mcp\.config\.example\.json|docs\/INSTALLATION\.md|docs\/OPERATIONS\.md|docs\/assets\/(workflow|architecture)\.svg|THIRD_PARTY_NOTICES\.md|README\.md|package\.json|pnpm-lock\.yaml)$/;
let installDir = "";
let tarball = "";
let files: string[] = [];
let repo: FixtureRepo;

function tree(root: string, dir = root): Record<string, string> {
  const out: Record<string, string> = {};
  for (const n of readdirSync(dir)) {
    if (n === "node_modules") continue;
    const f = join(dir, n);
    if (statSync(f).isDirectory()) Object.assign(out, tree(root, f));
    else out[relative(root, f)] = readFileSync(f).toString("base64");
  }
  return out;
}

async function packaged<T>(env: Record<string, string>, cwd: string, run: (c: Client) => Promise<T>): Promise<T> {
  const home = makeTempDir("lmcp-pkg-home-");
  const transport = new StdioClientTransport({ command: process.execPath, args: [join(installDir, "dist", "index.js")], cwd, env: { HOME: home, XDG_CONFIG_HOME: join(home, ".config"), ...env }, stderr: "pipe" });
  const client = new Client({ name: "package-verify", version: "0.0.0" });
  await client.connect(transport);
  try {
    return await run(client);
  } finally {
    await client.close();
  }
}
const call = async (c: Client, name: string, args: Record<string, unknown>) => {
  const r = await c.callTool({ name, arguments: args });
  return { isError: r.isError === true, sc: (r.structuredContent ?? {}) as Record<string, unknown>, text: (r.content as Array<{ text: string }>).map((x) => x.text).join("\n") };
};

beforeAll(() => {
  const out = makeTempDir("lmcp-pack-");
  execFileSync("pnpm", ["pack", "--pack-destination", out], { cwd: PROJECT_ROOT, stdio: "pipe" });
  tarball = join(out, `localization-mcp-${SERVER_VERSION}.tgz`);
  files = execFileSync("tar", ["-tzf", tarball], { encoding: "utf8" }).split("\n").filter(Boolean).map((f) => f.replace(/^package\//, ""));
  installDir = join(makeTempDir("lmcp-install-"), "Local Apps", "Localization MCP");
  mkdirSync(installDir, { recursive: true });
  execFileSync("tar", ["-xzf", tarball, "-C", installDir, "--strip-components=1"]);
  symlinkSync(join(PROJECT_ROOT, "node_modules"), join(installDir, "node_modules"));
  repo = e2eRepo();
}, 120_000);
afterAll(() => repo.cleanup());

describe("Local package and installation (AC-115…AC-120)", { timeout: 120_000 }, () => {
  it("AC-115 the package contains only the compiled runtime, the config helper, examples, installation/operations docs, notices, metadata and the lockfile — no sources, tests, maps, synthetic harness, secrets or user paths", () => {
    expect(files.filter((f) => !PACK_ALLOW.test(f))).toEqual([]);
    for (const f of ["dist/index.js", "dist/build-info.js", "dist/ui/review-html.js", "dist/ui/review-view.js", "dist/ui/page-shared.js", "dist/tools/review.js", "package.json", "pnpm-lock.yaml", "scripts/cursor-config.mjs", "THIRD_PARTY_NOTICES.md", "docs/INSTALLATION.md", "docs/OPERATIONS.md", "docs/assets/architecture.svg"]) expect(files, f).toContain(f);
    expect(files.some((f) => /synthetic-executor|\.map$|\.ts$|^src\/|^tests\/|\.env|config\.json$/.test(f))).toBe(false);
    expect(files.some((f) => /^(AGENTS|CLAUDE|CONTRIBUTING|SECURITY)\.md$|^\.cursor\//.test(f))).toBe(false);
    // Every image the packaged README embeds resolves inside the package (no broken package-relative images).
    const readme = execFileSync("tar", ["-xzOf", tarball, "package/README.md"], { encoding: "utf8" });
    const images = [...readme.matchAll(/<img[^>]*\ssrc="([^"]+)"/g)].map((m) => m[1] as string);
    expect(images.length).toBeGreaterThan(0);
    for (const img of images) expect(files, img).toContain(img);
    const all = execFileSync("tar", ["-xzOf", tarball], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    for (const marker of [process.env.HOME ?? "/nonexistent", PROJECT_ROOT, "/Users/", "BEGIN PRIVATE KEY"]) expect(all.includes(marker), marker).toBe(false);
    const pkg = JSON.parse(readFileSync(join(installDir, "package.json"), "utf8")) as { version: string; engines: { node: string }; dependencies: Record<string, string> };
    expect(pkg.version).toBe(SERVER_VERSION);
    expect(pkg.engines.node).toBe(`>=${MINIMUM_NODE_VERSION}`);
    const notices = readFileSync(join(installDir, "THIRD_PARTY_NOTICES.md"), "utf8");
    for (const dep of Object.keys(pkg.dependencies)) expect(notices, dep).toContain(`\`${dep}\``);
    expect(statSync(tarball).size).toBeLessThan(1_000_000);
  });

  it("AC-116 the configuration helper prints absolute node + entry paths (spaces preserved) from any directory and writes nothing", () => {
    const before = tree(installDir);
    const r = spawnSync(process.execPath, [join(installDir, "scripts", "cursor-config.mjs")], { cwd: repo.root, encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
    const cfg = JSON.parse(r.stdout) as { mcpServers: Record<string, { command: string; args: string[]; env?: Record<string, string> }> };
    expect(Object.keys(cfg.mcpServers)).toEqual(["localization-mcp"]);
    const entry = cfg.mcpServers["localization-mcp"];
    expect(entry?.command.startsWith("/")).toBe(true);
    expect(entry?.args).toEqual([join(installDir, "dist", "index.js")]);
    expect(entry?.env).toEqual({ LOCALIZATION_MCP_WORKSPACE: "${workspaceFolder}" });
    expect(r.stderr).toContain(`build ${computeBuildId(join(PROJECT_ROOT, "dist"))}`);
    expect(r.stderr).toMatch(/Nothing was written/);
    const noEnv = spawnSync(process.execPath, [join(installDir, "scripts", "cursor-config.mjs"), "--no-workspace-env"], { encoding: "utf8" });
    expect((JSON.parse(noEnv.stdout) as { mcpServers: Record<string, { env?: unknown }> }).mcpServers["localization-mcp"]?.env).toBeUndefined();
    expect(tree(installDir)).toEqual(before);
  });

  it("AC-149 the Claude Code helper prints the user-scope registration command with quoted absolute paths (spaces and quotes safe), no workspace variable, and writes nothing", () => {
    const before = tree(installDir);
    const r = spawnSync(process.execPath, [join(installDir, "scripts", "claude-code-config.mjs")], { cwd: repo.root, encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
    const node = realpathSync(process.execPath);
    const q = (s: string) => `'${s.replace(/'/g, `'"'"'`)}'`;
    expect(r.stdout).toBe(`claude mcp add --scope user localization-mcp -- ${q(node)} ${q(join(installDir, "dist", "index.js"))}\n`);
    expect(r.stdout).not.toMatch(/workspaceFolder|LOCALIZATION_MCP_WORKSPACE|CLAUDE_PROJECT_DIR/);
    expect(r.stderr).toContain(`build ${computeBuildId(join(PROJECT_ROOT, "dist"))}`);
    expect(r.stderr).toMatch(/Nothing was written/);
    const ps = spawnSync(process.execPath, [join(installDir, "scripts", "claude-code-config.mjs"), "--powershell"], { encoding: "utf8" });
    expect(ps.stdout).toBe(`claude mcp add --scope user localization-mcp -- '${node.replace(/'/g, "''")}' '${join(installDir, "dist", "index.js").replace(/'/g, "''")}'\n`);
    const json = spawnSync(process.execPath, [join(installDir, "scripts", "claude-code-config.mjs"), "--json"], { encoding: "utf8" });
    const payload = /^claude mcp add-json --scope user localization-mcp '(.*)'\n$/.exec(json.stdout)?.[1] as string;
    expect(JSON.parse(payload.replace(/'"'"'/g, "'"))).toEqual({ type: "stdio", command: node, args: [join(installDir, "dist", "index.js")] });
    expect(tree(installDir)).toEqual(before);
  });

  it("AC-149 the activation helper prints the one-time owner-only config commands (0700 directory, 0600 file) and writes nothing", () => {
    const home = makeTempDir("lmcp-act-print-");
    const r = spawnSync(process.execPath, [join(installDir, "scripts", "activation-config.mjs")], { encoding: "utf8", env: { PATH: process.env.PATH ?? "", HOME: home } });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("chmod 700");
    expect(r.stdout).toContain("chmod 600");
    expect(r.stdout).toContain('"stateDirectory": "ENABLED"');
    expect(r.stdout).toContain('"sourceWriter": "IN_PLACE"');
    expect(r.stderr).toMatch(/Nothing was written/);
    expect(readdirSync(home)).toEqual([]);
  });

  it("AC-117 the packaged server (path with spaces, foreign cwd): exact version and build identity, all tools strict, prerequisites, execution disabled without an owner policy", async () => {
    await packaged({ PATH: process.env.PATH ?? "" }, repo.root, async (c) => {
      const h = await call(c, "localization_health", {});
      expect(h.sc).toMatchObject({ server: { version: SERVER_VERSION }, readiness: "ready", mutations: { localizationApi: "disabled", sourceReplacement: "disabled", gitMutation: "disabled" } });
      const build = h.sc.build as { buildId: string; staleProcess: boolean; mode: string; entryPoint: string; registeredToolCount: number };
      expect(build).toMatchObject({ buildId: computeBuildId(join(PROJECT_ROOT, "dist")), staleProcess: false, mode: "compiled", entryPoint: "dist/index.js", registeredToolCount: TOOL_INFO.length });
      expect(h.sc.prerequisites).toMatchObject({ node: { status: "SUPPORTED", minimum: MINIMUM_NODE_VERSION }, git: { status: "SUPPORTED", minimum: MINIMUM_GIT_VERSION } });
      const { tools } = await c.listTools();
      expect(tools).toHaveLength(TOOL_INFO.length);
      expect(tools.every((t) => (t.inputSchema as { additionalProperties?: unknown }).additionalProperties === false)).toBe(true);
      expect((await call(c, "localization_health", { approved: true })).isError).toBe(true);
    });
  });

  it("AC-118 workspace resolution in the packaged server: never the cwd, an uninterpolated ${workspaceFolder} is ignored, conflicting sources are refused, an explicit path works; the repository is never modified", async () => {
    const before = snapshotRepo(repo.root);
    const other = e2eRepo();
    try {
      await packaged({ PATH: process.env.PATH ?? "", LOCALIZATION_MCP_WORKSPACE: "${workspaceFolder}" }, repo.root, async (c) => {
        const none = await call(c, "localization_scan_git_scope", { useRoots: false });
        expect(none.isError).toBe(true);
        expect(none.text).toMatch(/WORKSPACE_NOT_SPECIFIED/);
        const probe = await call(c, "localization_probe_workspace", { useRoots: false });
        expect(probe.sc).toMatchObject({ environment: { uninterpolatedPlaceholder: true }, processCwd: { usedForResolution: false } });
        const ok = await call(c, "localization_scan_git_scope", { workspacePath: repo.root, useRoots: false });
        expect(ok.sc).toMatchObject({ snapshotStatus: "CREATED" });
        expect((ok.sc.eligibleFiles as unknown[]).length).toBe(7);
      });
      await packaged({ PATH: process.env.PATH ?? "", LOCALIZATION_MCP_WORKSPACE: other.root }, makeTempDir("lmcp-cwd-"), async (c) => {
        const conflict = await call(c, "localization_scan_git_scope", { workspacePath: repo.root, useRoots: false });
        expect(conflict.isError).toBe(true);
        expect(conflict.text).toMatch(/WORKSPACE_AMBIGUOUS/);
        const relativePath = await call(c, "localization_scan_git_scope", { workspacePath: "atelier-nuxt", useRoots: false });
        expect(relativePath.isError).toBe(true);
      });
      expect(snapshotRepo(repo.root)).toEqual(before);
    } finally {
      other.cleanup();
    }
  });

  it("AC-119 missing or unsupported prerequisites are diagnosed and fail closed (Git not on PATH; Node below the engine minimum)", async () => {
    await packaged({ PATH: "" }, repo.root, async (c) => {
      const h = await call(c, "localization_health", {});
      expect(h.sc).toMatchObject({ readiness: "degraded", prerequisites: { git: { status: "UNAVAILABLE", version: null } } });
      expect(h.text).toMatch(/Git \? \(minimum verified 2\.54\.0\) UNAVAILABLE/);
      expect((await call(c, "localization_scan_git_scope", { workspacePath: repo.root, useRoots: false })).isError).toBe(true);
    });
    expect(nodePrerequisite("20.18.0")).toMatchObject({ status: "UNSUPPORTED", minimum: MINIMUM_NODE_VERSION });
    expect(nodePrerequisite("22.12.0").status).toBe("SUPPORTED");
    const pkg = JSON.parse(readFileSync(join(PROJECT_ROOT, "package.json"), "utf8")) as { engines: { node: string } };
    expect(pkg.engines.node).toBe(`>=${MINIMUM_NODE_VERSION}`);
  });
});
