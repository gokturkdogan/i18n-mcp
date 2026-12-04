import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ConfigSchema } from "../../src/config/schema.js";
import { checkGitArgs, compareVersions, createGitRunner, GitExecutionError, MINIMUM_GIT_VERSION } from "../../src/git/git-runner.js";
import { collectScope } from "../../src/scope/scope-engine.js";
import { fixtureRepo, isolatedGitHome, makeTempDir, snapshotRepo, type FixtureRepo } from "../helpers/temp-repo.js";

/**
 * Git runner security (brief §22.4). Synthetic "malicious" repositories whose
 * LOCAL config defines command-running helpers; each helper would create a
 * marker file if executed. The scan must not run any of them.
 */

const cfg = ConfigSchema.parse({}).scope;
const policy = { sourceExtensions: cfg.sourceExtensions, excludedDirectories: cfg.excludedDirectories, maxFileBytes: cfg.maxFileBytes };
const limits = { maxChangedFiles: cfg.maxChangedFiles, maxFileBytes: cfg.maxFileBytes, maxTotalBytes: cfg.maxTotalBytes, maxEditDistance: cfg.maxEditDistance };

const cleanup: Array<() => void> = [];
afterEach(() => {
  for (const c of cleanup.splice(0)) c();
});

function hostileRepo(): { repo: FixtureRepo; markers: string } {
  const repo = fixtureRepo({ "a.html": "<p>a</p>\n", ".gitattributes": "*.html filter=evil diff=evil\n" });
  const markers = makeTempDir("lmcp-markers-");
  const hooksDir = makeTempDir("lmcp-hooks-");
  cleanup.push(repo.cleanup, () => rmSync(markers, { recursive: true, force: true }), () => rmSync(hooksDir, { recursive: true, force: true }));
  const hook = join(hooksDir, "hook.sh");
  writeFileSync(hook, `#!/bin/sh\ntouch "${markers}/$1"\ncat\n`);
  chmodSync(hook, 0o755);
  repo.git("config", "filter.evil.clean", `${hook} clean`);
  repo.git("config", "filter.evil.smudge", "cat");
  repo.git("config", "filter.evil.process", `${hook} process`);
  repo.git("config", "diff.evil.textconv", `${hook} textconv`);
  repo.git("config", "diff.external", `${hook} extdiff`);
  repo.git("config", "core.fsmonitor", `${hook} fsmonitor`);
  repo.git("config", "core.pager", `${hook} pager`);
  repo.git("config", "pager.status", `${hook} pagerstatus`);
  const hooks = join(repo.root, ".git", "hooks");
  mkdirSync(hooks, { recursive: true });
  writeFileSync(join(hooks, "post-index-change"), `#!/bin/sh\ntouch "${markers}/post-index-change"\n`);
  chmodSync(join(hooks, "post-index-change"), 0o755);
  // Dirty the file and its stat information so Git would need to consult filters.
  repo.write("a.html", "<p>b</p>\n");
  return { repo, markers };
}

describe.skipIf(process.platform === "win32")("repository-controlled command execution is not triggered", () => {
  it("a scan of a hostile repository runs no filter, textconv, external diff, fsmonitor, pager or hook", async () => {
    const { repo, markers } = hostileRepo();
    const git = createGitRunner({ env: { ...process.env, HOME: isolatedGitHome() } });
    const before = snapshotRepo(repo.root, { hardened: true });
    expect(readdirSync(markers)).toEqual([]);
    const outcome = await collectScope(git, repo.root, policy, limits);
    expect(readdirSync(markers)).toEqual([]);
    expect(outcome.kind).toBe("ok");
    if (outcome.kind === "ok") expect(outcome.evidence.files.map((f) => f.path)).toEqual(["a.html"]);
    expect(snapshotRepo(repo.root, { hardened: true })).toEqual(before);
    expect(readdirSync(markers)).toEqual([]);
  });

  it("control: the same repository DOES run helpers for unprotected Git commands (proves the fixture is effective)", () => {
    const { repo, markers } = hostileRepo();
    try {
      repo.git("-c", "filter.evil.process=", "status", "--porcelain");
    } catch {
      // the hostile helpers may make plain Git fail; only the markers matter here
    }
    expect(readdirSync(markers).some((f) => f === "clean" || f === "fsmonitor")).toBe(true);
  });
});

describe.skipIf(process.platform === "win32")("attribute sources outside --attr-source (PHASE 02 hardening)", () => {
  function hostileVia(source: "info-attributes" | "attributes-file"): { repo: FixtureRepo; markers: string } {
    const repo = fixtureRepo({ "a.html": "<p>a</p>\n" });
    const markers = makeTempDir("lmcp-markers-");
    const hooksDir = makeTempDir("lmcp-hooks-");
    cleanup.push(repo.cleanup, () => rmSync(markers, { recursive: true, force: true }), () => rmSync(hooksDir, { recursive: true, force: true }));
    const hook = join(hooksDir, "hook.sh");
    writeFileSync(hook, `#!/bin/sh\ntouch "${markers}/$1"\ncat\n`);
    chmodSync(hook, 0o755);
    repo.git("config", "filter.evil.clean", `${hook} clean`);
    repo.git("config", "filter.evil.process", `${hook} process`);
    repo.git("config", "filter.evil.required", "true");
    repo.git("config", "filter.dot.ted.clean", `${hook} dotted`);
    const attrs = "*.html filter=evil\n*.htm filter=dot.ted\n";
    if (source === "info-attributes") {
      mkdirSync(join(repo.root, ".git", "info"), { recursive: true });
      writeFileSync(join(repo.root, ".git", "info", "attributes"), attrs);
    } else {
      const file = join(hooksDir, "attributes");
      writeFileSync(file, attrs);
      repo.git("config", "core.attributesFile", file);
    }
    repo.write("a.html", "<p>b</p>\n");
    repo.write("b.htm", "<p>new</p>\n");
    return { repo, markers };
  }

  it.each(["info-attributes", "attributes-file"] as const)("filters named via %s never run during a scan (all drivers neutralized)", async (source) => {
    const { repo, markers } = hostileVia(source);
    const git = createGitRunner({ env: { ...process.env, HOME: isolatedGitHome() } });
    const before = snapshotRepo(repo.root, { hardened: true });
    expect(readdirSync(markers)).toEqual([]);
    const outcome = await collectScope(git, repo.root, policy, limits);
    expect(readdirSync(markers)).toEqual([]);
    expect(outcome.kind).toBe("ok");
    if (outcome.kind === "ok") {
      expect(outcome.evidence.files.map((f) => f.path)).toEqual(["a.html", "b.htm"]);
      expect(outcome.evidence.warnings.join(" ")).toMatch(/2 configured Git filter driver\(s\) were neutralized/);
    }
    expect(snapshotRepo(repo.root, { hardened: true })).toEqual(before);
  });

  it.each(["info-attributes", "attributes-file"] as const)("control: --attr-source alone does NOT stop filters named via %s", (source) => {
    const { repo, markers } = hostileVia(source);
    try {
      repo.git("--attr-source=4b825dc642cb6eb9a060e54bf8d69288fbee4904", "status", "--porcelain");
    } catch {
      // the hostile process filter may make Git fail; only the marker matters
    }
    expect(readdirSync(markers).some((m) => m === "clean" || m === "process")).toBe(true);
  });
});

describe("partial clones: no lazy object fetching", () => {
  it("a missing object is not fetched from the promisor remote; the call fails closed", async () => {
    const src = fixtureRepo({ "old.html": "<p>v1</p>\n" });
    cleanup.push(src.cleanup);
    src.git("config", "uploadpack.allowFilter", "true");
    const oldOid = src.git("rev-parse", "HEAD:old.html").trim();
    src.remove("old.html");
    src.write("new.html", "<p>v2</p>\n");
    src.commit("second");
    const parent = makeTempDir("lmcp-partial-");
    cleanup.push(() => rmSync(parent, { recursive: true, force: true }));
    const clone = join(parent, "pc");
    execFileSync("git", ["clone", "-q", "--no-local", "--filter=blob:none", `file://${src.root}`, clone], { env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } });
    const present = () => {
      try {
        execFileSync("git", ["cat-file", "-e", oldOid], { cwd: clone, env: { ...process.env, GIT_NO_LAZY_FETCH: "1" }, stdio: "ignore" });
        return true;
      } catch {
        return false;
      }
    };
    expect(present()).toBe(false);
    const git = createGitRunner({ env: { ...process.env, HOME: isolatedGitHome() } });
    const r = await git(["cat-file", "-s", oldOid], clone);
    expect(r.exitCode).not.toBe(0);
    expect(present()).toBe(false);
    // The scan itself works on a partial clone (HEAD blobs of checked-out files are present).
    writeFileSync(join(clone, "new.html"), "<p>v3</p>\n");
    const outcome = await collectScope(git, realpathSync(clone), policy, limits);
    expect(outcome.kind === "ok" && outcome.evidence.files.map((f) => f.path)).toEqual(["new.html"]);
    expect(present()).toBe(false);
  });
});

describe("minimum Git version and feature probe (OD-032)", () => {
  it("an unsupported Git version blocks the scan; nothing runs with weaker settings", async () => {
    const repo = fixtureRepo({ "a.html": "<p>a</p>\n" });
    cleanup.push(repo.cleanup);
    repo.write("a.html", "<p>b</p>\n");
    const old = createGitRunner({ env: { ...process.env, HOME: isolatedGitHome() }, minimumVersion: "99.0.0" });
    const outcome = await collectScope(old, repo.root, policy, limits);
    expect(outcome).toMatchObject({ kind: "blocked", blocking: [{ code: "GIT_UNSUPPORTED" }] });
    await expect(old(["rev-parse", "--show-toplevel"], repo.root)).rejects.toMatchObject({ kind: "unsupported" });
  });

  it("the installed Git passes the probe and meets the documented minimum", async () => {
    const git = createGitRunner({ env: { ...process.env, HOME: isolatedGitHome() } });
    const repo = fixtureRepo({ "a.html": "<p>a</p>\n" });
    cleanup.push(repo.cleanup);
    const r = await git(["version"], repo.root);
    const v = /git version (\d+\.\d+\.\d+)/.exec(r.stdout)?.[1] ?? "0.0.0";
    expect(compareVersions(v, MINIMUM_GIT_VERSION)).toBeGreaterThanOrEqual(0);
  });

  it("filter overrides are validated and mandatory for attribute-sensitive commands", () => {
    const attrSource = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
    expect(checkGitArgs(["status"], { attrSource })).toMatch(/filter-driver neutralization/);
    expect(checkGitArgs(["status"], { attrSource, filterOverrides: [] })).toBeNull();
    expect(checkGitArgs(["status"], { attrSource, filterOverrides: ["filter.x.clean=evil"] })).toMatch(/invalid filter override/);
    expect(checkGitArgs(["status"], { attrSource, filterOverrides: ["core.pager=x"] })).toMatch(/invalid filter override/);
    expect(checkGitArgs(["status"], { attrSource, filterOverrides: ["filter.x.clean=", "filter.x.required=false"] })).toBeNull();
  });
});

describe("runner argument and environment controls", () => {
  it("only allowlisted read-only subcommands; forbidden options and NUL bytes rejected", () => {
    expect(checkGitArgs(["diff"])).toMatch(/not allowlisted/);
    expect(checkGitArgs(["status", "--output=/tmp/x"], { attrSource: "4b825dc642cb6eb9a060e54bf8d69288fbee4904" })).toMatch(/not allowed/);
    expect(checkGitArgs(["diff-index", "--ext-diff", "HEAD"], { attrSource: "4b825dc642cb6eb9a060e54bf8d69288fbee4904" })).toMatch(/not allowed/);
    expect(checkGitArgs(["diff-index", "--textconv", "HEAD"], { attrSource: "4b825dc642cb6eb9a060e54bf8d69288fbee4904" })).toMatch(/not allowed/);
    expect(checkGitArgs(["rev-parse", "-c", "core.pager=x"])).toMatch(/not allowed/);
    expect(checkGitArgs(["rev-parse", "--git-dir=/elsewhere"])).toMatch(/not allowed/);
    expect(checkGitArgs(["cat-file", "blob", "a\0b"])).toMatch(/NUL/);
    // Option-like values are safe after "--" (treated as paths).
    expect(checkGitArgs(["rev-parse", "--", "--output=x"])).toBeNull();
  });

  it("status and diff-index require the empty-tree attribute source", () => {
    expect(checkGitArgs(["status"])).toMatch(/attribute source/);
    expect(checkGitArgs(["diff-index", "HEAD"], { attrSource: "HEAD" })).toMatch(/attribute source/);
  });

  it("rejected calls never spawn Git", async () => {
    const git = createGitRunner();
    await expect(git(["commit", "-m", "x"], "/")).rejects.toBeInstanceOf(GitExecutionError);
  });

  it("inherited GIT_DIR / GIT_WORK_TREE / GIT_INDEX_FILE cannot redirect the scan", async () => {
    const target = fixtureRepo({ "a.html": "<p>a</p>\n" });
    const decoy = fixtureRepo({ "decoy.html": "<p>decoy</p>\n" });
    cleanup.push(target.cleanup, decoy.cleanup);
    target.write("a.html", "<p>changed</p>\n");
    decoy.write("decoy.html", "<p>decoy changed</p>\n");
    const git = createGitRunner({
      env: { ...process.env, HOME: isolatedGitHome(), GIT_DIR: join(decoy.root, ".git"), GIT_WORK_TREE: decoy.root, GIT_INDEX_FILE: join(decoy.root, ".git", "index") },
    });
    const outcome = await collectScope(git, target.root, policy, limits);
    expect(outcome.kind === "ok" && outcome.evidence.files.map((f) => f.path)).toEqual(["a.html"]);
    expect(existsSync(join(target.root, "decoy.html"))).toBe(false);
  });
});
