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

describe("PHASE 01 has no mutation, network or shell capability (static source checks)", () => {
  it("contains no network client code and no Beymen host", () => {
    for (const { file, text } of SOURCES) {
      expect(text, file).not.toMatch(/\bfetch\s*\(/);
      expect(text, file).not.toMatch(/from\s+["']node:(http|https|net|tls|dgram|dns)["']/);
      expect(text, file).not.toMatch(/XMLHttpRequest|WebSocket|EventSource/);
      // PHASE 03.1 (owner requirement): the owner-provided default TEST endpoint is displayed as an editable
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
    // PHASE 08: the guarded internal replacement writer is the ONLY module allowed write primitives for target
    // repositories (CLAUDE.md: "writes only through the replacement engine"); it has no production caller (next test).
    // PHASE 10: the owner-local state-directory foundation (OD-016) may write ONLY inside its private state directory;
    // like the writer it has no production importer (next test). Write-capable open flags count as write primitives.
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

  it("PHASE 08/09: no production module reaches the internal writer or a request path (only the test-only synthetic harness does, and nothing imports it)", () => {
    const WRITER = join("src", "replace", "writer.ts");
    const HARNESS = join("src", "operation", "synthetic-executor.ts");
    expect(SOURCES.some((s) => s.file === HARNESS)).toBe(true);
    for (const { file, text } of SOURCES) {
      if (file === WRITER) continue;
      // PHASE 09: the synthetic execution harness is the only importer of the writer and the only caller of the client's send function.
      if (file !== HARNESS) {
        expect(text, file).not.toMatch(/replace\/writer(\.js)?["']/);
        expect(text, file).not.toMatch(/executeReplacementPlan/);
        if (file !== join("src", "api", "client.ts")) expect(text, file).not.toMatch(/sendBulkUpsert/);
      }
      expect(text, file).not.toMatch(/synthetic-executor(\.js)?["']/);
      // PHASE 10: nothing imports the state-directory foundation (durable storage stays inactive in production).
      expect(text, file).not.toMatch(/state-dir(\.js)?["']/);
    }
    // No configuration or environment switch can enable writes (no bypass flags anywhere in the source).
    for (const { file, text } of SOURCES) expect(text, file).not.toMatch(/FORCE_REPLACE|SKIP_VERIFICATION|ALLOW_UNVERIFIED_WRITE/);
  });

  it("spawns processes only from the hardened Git runner, never with a shell", () => {
    for (const { file, text } of SOURCES) {
      if (file.endsWith(join("git", "git-runner.ts"))) {
        expect(text).toContain("shell: false");
        expect(text).not.toMatch(/\bexec\(|execSync|spawn\(/);
        continue;
      }
      expect(text, file).not.toMatch(/node:child_process/);
    }
  });

  it("allowlists only read-only Git subcommands", () => {
    const runner = SOURCES.find((s) => s.file.endsWith(join("git", "git-runner.ts")))?.text ?? "";
    const allowlist = /ALLOWED_SUBCOMMANDS = new Set\(\[([^\]]*)\]\)/.exec(runner)?.[1];
    // PHASE 02 extended the allowlist with read-only subcommands only (GIT_SCOPE_POLICY §4).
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

  it("exposes no tool accepting an approval-like input", async () => {
    const h = await connectHarness();
    try {
      const { tools } = await h.client.listTools();
      for (const tool of tools) {
        const props = Object.keys((tool.inputSchema as { properties?: Record<string, unknown> }).properties ?? {});
        for (const p of props) expect(p).not.toMatch(/approv|confirm(ed)?$|force|authori[sz]/i);
        expect(tool.name).not.toMatch(/execute|submit|replace|push|write|apply/);
      }
    } finally {
      await h.close();
    }
  });
});

describe("runtime side effects", () => {
  let repo: TempRepo | undefined;
  afterEach(() => repo?.cleanup());

  it("a full probe session, including an ACCEPTED confirmation, changes nothing in the target repository or its index", async () => {
    repo = createTempRepo();
    const before = snapshotRepo(repo.root);
    const h = await connectHarness({
      clientCapabilities: { elicitation: { form: {} }, roots: {} },
      setup: (client) => {
        client.setRequestHandler("elicitation/create", () => Promise.resolve({ action: "accept", content: { confirmDiagnostic: true } } as never));
        client.setRequestHandler("roots/list", () => Promise.resolve({ roots: [] }));
      },
    });
    try {
      await h.client.callTool({ name: "localization_health", arguments: {} });
      await h.client.callTool({ name: "localization_get_capabilities", arguments: {} });
      const ws = structured(await h.client.callTool({ name: "localization_probe_workspace", arguments: { workspacePath: repo.root } }));
      expect(ws).toMatchObject({ resolution: { status: "resolved" } });
      const approval = structured(await h.client.callTool({ name: "localization_probe_approval", arguments: {} }));
      expect(approval).toMatchObject({ outcome: "accepted", authorization: "none", mutationPathExists: false });
      const { probeSessionId } = structured(await h.client.callTool({ name: "localization_probe_app", arguments: {} }));
      await h.client.callTool({ name: "localization_probe_app_state", arguments: { probeSessionId } });
      const action = structured(
        await h.client.callTool({
          name: "localization_probe_app_action",
          arguments: { probeSessionId, selectedBrandIds: ["beymen", "beymen-club", "beymen-beauty", "network", "divarese"], requestConfirmation: true },
        }),
      );
      expect(action).toMatchObject({ apiRequestSent: false, repositoryModified: false, confirmation: { outcome: "accepted" } });
      // Accepted confirmations leave the server's mutation status unchanged.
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
