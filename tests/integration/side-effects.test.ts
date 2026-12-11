import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { connectHarness, PROJECT_ROOT, structured } from "../helpers/harness.js";
import { createTempRepo, snapshotRepo, type TempRepo } from "../helpers/temp-repo.js";
import { blockedAttempts } from "../setup/network-guard.js";
import { checkGitArgs } from "../../src/git/git-runner.js";

function sourceFiles(dir = join(PROJECT_ROOT, "src")): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? sourceFiles(full) : full.endsWith(".ts") ? [full] : [];
  });
}

const SOURCES = sourceFiles().map((file) => ({ file: relative(PROJECT_ROOT, file), text: readFileSync(file, "utf8") }));

describe("Static capability guards (activation: exactly the authorized execution paths; no generic network, shell, write or patch capability)", () => {
  it("AC-137 network primitives exist only in the one reviewed transport module; no fetch; no Beymen host outside the owner default constant", () => {
    const TRANSPORT = join("src", "api", "http-transport.ts");
    expect(SOURCES.some((s) => s.file === TRANSPORT)).toBe(true);
    const REVIEW_LISTENER = join("src", "browser", "review-server.ts");
    const BROWSER_BRIDGE = join("src", "ui", "browser-bridge.ts");
    for (const { file, text } of SOURCES) {
      // fetch() exists only in the page-side browser bridge script (it runs in the developer's browser, same-origin).
      if (file !== BROWSER_BRIDGE) expect(text, file).not.toMatch(/\bfetch\s*\(/);
      if (file === TRANSPORT) expect(text).toMatch(/from "node:http"/);
      else if (file === REVIEW_LISTENER) {
        // The Local Browser Review listener: node:http only, IPv4 loopback only, no CORS, no outbound modules.
        expect(text).toMatch(/from "node:http"/);
        expect(text).not.toMatch(/from\s+["']node:(https|net|tls|dgram|dns|dns\/promises|http2)["']/);
        expect(text).toMatch(/host: LOOPBACK_ADDRESS/);
        expect(text).not.toMatch(/0\.0\.0\.0|::|Access-Control-Allow/);
      } else expect(text, file).not.toMatch(/from\s+["']node:(http|https|net|tls|dgram|dns|dns\/promises|http2)["']/);
      expect(text, file).not.toMatch(/from\s+["']node:(tls|dgram|http2)["']/);
      expect(text, file).not.toMatch(/XMLHttpRequest|WebSocket|EventSource/);
      // (owner requirement): the owner-provided default TEST endpoint is displayed as an editable
      // default. It may appear exactly once, as this exact constant, in src/payload/endpoint.ts only — a file
      // that itself contains no network code (checked above). Every other source file stays free of Beymen hosts.
      const occurrences = text.match(/beymen\.com/gi) ?? [];
      if (file === join("src", "payload", "endpoint.ts")) {
        expect(occurrences).toHaveLength(1);
        expect(text).toContain('export const DEFAULT_LOCALIZATION_ENDPOINT = "http://test.internal.api.beymen.com/localization-api/api/Localization/bulkupsert";');
      } else {
        expect(occurrences, file).toHaveLength(0);
      }
    }
  });

  it("contains no filesystem write APIs", () => {
    // Matches identifiers used as calls or imports (not words in user-facing strings such as "chmod 600").
    const writeApis = /\b(writeFile|appendFile|createWriteStream|rename|unlink|rmSync|rm|rmdir|mkdir|copyFile|cp|truncate|chmod|chown|symlink|link|utimes)(Sync)?\s*\(|import\s*\{[^}]*\b(writeFile|appendFile|createWriteStream|rename|unlink|rm|mkdir|copyFile|truncate|chmod|symlink)(Sync)?\b[^}]*\}\s*from\s*["']node:fs/;
    // Self-check: the pattern does detect real write calls and imports.
    for (const sample of ["writeFileSync(p, d)", "await rm(dir)", 'import { writeFile } from "node:fs/promises"', "fs.renameSync(a, b)"]) {
      expect(sample).toMatch(writeApis);
    }
    expect("restrict it to the current user (chmod 600)").not.toMatch(writeApis);
    expect(SOURCES.length).toBeGreaterThan(10);
    // The guarded writer is the ONLY module allowed write primitives for target repositories (CLAUDE.md: "writes only
    // through the replacement engine"); the state-directory module may write ONLY inside its private state
    // directory. Write-capable open flags count as write primitives.
    const WRITER = join("src", "replace", "writer.ts");
    const STATE_DIR = join("src", "operation", "state-dir.ts");
    const writeFlags = /\bO_(WRONLY|RDWR|CREAT|APPEND|TRUNC)\b|\bopen(Sync)?\s*\([^)]*,\s*["'][wa]\+?["']/;
    expect("openSync(p, C.O_WRONLY | C.O_CREAT)").toMatch(writeFlags);
    expect('open(p, "w")').toMatch(writeFlags);
    expect(SOURCES.some((s) => s.file === WRITER)).toBe(true);
    expect(SOURCES.some((s) => s.file === STATE_DIR)).toBe(true);
    for (const { file, text } of SOURCES) {
      if (file === WRITER || file === STATE_DIR) continue;
      expect(text, file).not.toMatch(writeApis);
      expect(text, file).not.toMatch(writeFlags);
    }
  });

  it("AC-137 only the operation executor reaches the writer and the send function; only the executor and the server wiring reach the state directory; the transport is wired only by the server; no synthetic harness exists", () => {
    const WRITER = join("src", "replace", "writer.ts");
    const EXECUTOR = join("src", "operation", "executor.ts");
    const CLIENT = join("src", "api", "client.ts");
    const SERVER = join("src", "server", "create-server.ts");
    const INTERRUPTED = join("src", "operation", "interrupted.ts");
    const interrupted = SOURCES.find((s) => s.file === INTERRUPTED)?.text ?? "";
    expect(interrupted.match(/^import (?!type )[^\n]*state-dir(\.js)?";/gm)).toEqual(['import { inspectStateLock, lockName, type StateDirectory } from "./state-dir.js";']);
    expect(interrupted).not.toMatch(/\b(acquireStateLock|releaseStateLock|createDurableManifestStore|openStateDirectory|pruneSettled|save)\s*\(/);
    expect(SOURCES.some((s) => s.file.endsWith("synthetic-executor.ts"))).toBe(false);
    for (const { file, text } of SOURCES) {
      if (file !== WRITER && file !== EXECUTOR) {
        expect(text, file).not.toMatch(/replace\/writer(\.js)?["']/);
        expect(text, file).not.toMatch(/executeReplacementPlan/);
      }
      if (file !== CLIENT && file !== EXECUTOR) expect(text, file).not.toMatch(/sendBulkUpsert/);
      // Sending and source replacement are started ONLY by the one-click Send Request service (no tool calls them).
      if (file !== EXECUTOR && file !== join("src", "tools", "one-click.ts")) expect(text, file).not.toMatch(/\b(submitDirect|replaceSource)\s*\(/);
      // Runtime imports only (type-only imports carry no code).
      // interrupted.ts is the one READ-ONLY importer: lock inspection and the lock file name only (asserted below).
      if (file !== EXECUTOR && file !== SERVER && file !== INTERRUPTED && !file.endsWith("state-dir.ts")) expect(text, file).not.toMatch(/^import (?!type )[^\n]*state-dir(\.js)?";/m);
      if (file !== SERVER && !file.endsWith("http-transport.ts")) expect(text, file).not.toMatch(/createNodeHttpTransport\(/);
      // The TEST-ONLY loopback permission is never set by source code.
      expect(text, file).not.toMatch(/allowLoopback:\s*true/);
    }
    // No configuration or environment switch can enable writes (no bypass flags anywhere in the source).
    for (const { file, text } of SOURCES) expect(text, file).not.toMatch(/FORCE_REPLACE|SKIP_VERIFICATION|ALLOW_UNVERIFIED_WRITE/);
  });

  it("spawns processes only from the hardened Git runner and the fixed default-browser launcher, never with a shell", () => {
    for (const { file, text } of SOURCES) {
      if (file.endsWith(join("git", "git-runner.ts")) || file.endsWith(join("browser", "launch.ts"))) {
        expect(text).toContain("shell: false");
        expect(text).not.toMatch(/\bexec\(|execSync|spawn\(|spawnSync/);
        continue;
      }
      expect(text, file).not.toMatch(/node:child_process/);
    }
  });

  it("allowlists only read-only Git subcommands", () => {
    const runner = SOURCES.find((s) => s.file.endsWith(join("git", "git-runner.ts")))?.text ?? "";
    const allowlist = /ALLOWED_SUBCOMMANDS = new Set\(\[([^\]]*)\]\)/.exec(runner)?.[1];
    // Extended the allowlist with read-only subcommands only (GIT_SCOPE_POLICY §4).
    expect(allowlist?.replace(/\s/g, "")).toBe('"rev-parse","symbolic-ref","status","diff-index","cat-file","check-ignore","ls-files","config","version"');
    for (const mutating of ["add", "commit", "push", "pull", "fetch", "stash", "reset", "restore", "checkout", "switch", "clean", "rebase", "merge", "gc", "update-index", "apply", "rm", "mv", "hash-object", "write-tree"]) {
      expect(checkGitArgs([mutating])).toMatch(/not allowlisted/);
    }
    // config / ls-files / version are allowlisted ONLY with one exact read-only argument list.
    for (const args of [["config", "user.name", "x"], ["config", "--unset", "core.bare"], ["config", "-z", "--get-regexp", "."], ["ls-files", "--others"], ["version", "--build-options"]]) {
      expect(checkGitArgs(args)).toMatch(/only allowed as/);
    }
    expect(runner).toContain('"--no-optional-locks"');
  });

  it("AC-137 exposes no tool accepting an approval-like input; the only execution tools are the three narrowly scoped ones", async () => {
    const h = await connectHarness();
    try {
      const { tools } = await h.client.listTools();
      const EXECUTION = ["localization_record_manual_response"];
      for (const tool of tools) {
        const props = Object.keys((tool.inputSchema as { properties?: Record<string, unknown> }).properties ?? {});
        for (const p of props) expect(p, `${tool.name}.${p}`).not.toMatch(/approv|confirm(ed)?$|force|authori[sz]|^headers?$|^method$|^command|^state$|success/i);
        // Execution tools take identifiers and expected hashes only — never a URL, endpoint, body or path.
        if (EXECUTION.includes(tool.name)) for (const p of props) expect(p, `${tool.name}.${p}`).not.toMatch(/url|endpoint|body|path|destination/i);
        if (!EXECUTION.includes(tool.name)) expect(tool.name).not.toMatch(/execute|submit|replace|push|write|apply/);
        expect(tool.name).not.toMatch(/http|request|fetch|send|post|upload|command|shell|patch|write|apply|push/);
      }
      expect(tools.filter((t) => /execute|record_manual/.test(t.name)).map((t) => t.name).sort()).toEqual([...EXECUTION].sort());
    } finally {
      await h.close();
    }
  });
});

describe("runtime side effects", () => {
  let repo: TempRepo | undefined;
  afterEach(() => repo?.cleanup());

  it("diagnostics and read-only workflow tools change nothing in the target repository or its index", async () => {
    repo = createTempRepo();
    const before = snapshotRepo(repo.root);
    const h = await connectHarness({
      clientCapabilities: { elicitation: { form: {} }, roots: {} },
      setup: (client) => {
        client.setRequestHandler("roots/list", () => Promise.resolve({ roots: [] }));
      },
    });
    try {
      await h.client.callTool({ name: "localization_health", arguments: {} });
      await h.client.callTool({ name: "localization_get_capabilities", arguments: {} });
      const ws = structured(await h.client.callTool({ name: "localization_probe_workspace", arguments: { workspacePath: repo.root } }));
      expect(ws).toMatchObject({ resolution: { status: "resolved" } });
      await h.client.callTool({ name: "localization_scan_git_scope", arguments: { workspacePath: repo.root, useRoots: false } });
      await h.client.listPrompts();
      await h.client.getPrompt({ name: "localization" });
      expect(structured(await h.client.callTool({ name: "localization_health", arguments: {} }))).toMatchObject({
        mutations: { localizationApi: "disabled", sourceReplacement: "disabled", gitMutation: "disabled" },
      });
    } finally {
      await h.close();
    }
    expect(snapshotRepo(repo.root)).toEqual(before);
    expect(blockedAttempts).toEqual([]);
  });
});
