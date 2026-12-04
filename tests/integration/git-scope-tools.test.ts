import { symlinkSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createGitRunner } from "../../src/git/git-runner.js";
import { connectHarness, PROJECT_ROOT, structured } from "../helpers/harness.js";
import { fixtureRepo, isolatedGitHome, snapshotRepo, type FixtureRepo } from "../helpers/temp-repo.js";
import { blockedAttempts } from "../setup/network-guard.js";

/** MCP-level tests of the read-only Git scope tools (MCP_TOOL_CONTRACTS §0a). */

const git = createGitRunner({ env: { ...process.env, HOME: isolatedGitHome() } });
const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

async function setup(files: Record<string, string> = { "page.html": "<h1>Merhaba</h1>\n<p>Eski metin</p>\n", "other.html": "<p>Diğer</p>\n" }, config: Record<string, unknown> = {}) {
  const repo = fixtureRepo(files);
  const h = await connectHarness({ git, config, clientCapabilities: {} });
  cleanups.push(repo.cleanup, h.close);
  return { repo, h };
}

type Sc = Record<string, unknown> & { scope: Record<string, unknown> & { scopeId: string; fingerprint: string; counts: Record<string, number> } };

async function scan(h: Awaited<ReturnType<typeof connectHarness>>, repo: FixtureRepo): Promise<Sc> {
  const r = await h.client.callTool({ name: "localization_scan_git_scope", arguments: { workspacePath: repo.root, useRoots: false } });
  expect(r.isError, JSON.stringify(r.structuredContent)).toBeFalsy();
  return structured(r) as Sc;
}

async function validate(h: Awaited<ReturnType<typeof connectHarness>>, scopeId: string) {
  return structured(await h.client.callTool({ name: "localization_validate_git_scope", arguments: { scopeId } })) as { status: string; reasons: Array<{ code: string; paths?: string[] }> };
}

function change(repo: FixtureRepo): void {
  repo.write("page.html", "<h1>Merhaba</h1>\n<p>Yeni metin</p>\n<button>Keşfet</button>\n");
  repo.write("other.html", "<p>Diğer</p>\n<p>Ek</p>\n");
  repo.write("new.html", "<p>Yeni dosya</p>\n");
}

describe("localization_scan_git_scope / get", () => {
  it("creates a server-owned snapshot with ranges, exclusions and no file contents; the repository is untouched", async () => {
    const { repo, h } = await setup();
    change(repo);
    repo.write("logo.png", "png");
    const before = snapshotRepo(repo.root);
    const sc = await scan(h, repo);
    expect(sc).toMatchObject({ snapshotStatus: "CREATED", authorization: "none", workspace: { repositoryRoot: repo.root, sources: ["argument"] } });
    expect(sc.scope.counts).toMatchObject({ eligibleFiles: 3, excludedFiles: 1, changedPaths: 4 });
    const got = structured(await h.client.callTool({ name: "localization_get_git_scope", arguments: { scopeId: sc.scope.scopeId } })) as {
      files: Array<{ path: string; ranges: Array<{ startLine: number; endLine: number; kind: string }> }>;
      excluded: Array<{ path: string; reason: string }>;
    };
    expect(got.files.find((f) => f.path === "page.html")?.ranges.map((r) => [r.kind, r.startLine, r.endLine])).toEqual([["modified", 1, 3]]);
    expect(got.excluded).toEqual([{ path: "logo.png", baselinePath: null, classification: "untracked", reason: "UNSUPPORTED_FILE_TYPE" }]);
    expect(JSON.stringify(got)).not.toContain("Yeni metin");
    expect(snapshotRepo(repo.root)).toEqual(before);
    expect(blockedAttempts).toEqual([]);
  });

  it("text output is concise and uses 1-based lines; structured output uses 0-based half-open ranges", async () => {
    const { repo, h } = await setup();
    change(repo);
    const r = await h.client.callTool({ name: "localization_scan_git_scope", arguments: { workspacePath: repo.root, useRoots: false } });
    const text = (r.content as Array<{ text: string }>)[0]?.text ?? "";
    expect(text).toContain("+ page.html [modified] L2–3 modified");
    expect(text).toContain("NOT localization candidates");
  });

  it("blocked repository states return BLOCKED without creating a scope", async () => {
    const { repo, h } = await setup();
    repo.write(".git/rebase-merge/x", "x");
    const sc = structured(await h.client.callTool({ name: "localization_scan_git_scope", arguments: { workspacePath: repo.root, useRoots: false } }));
    expect(sc).toMatchObject({ snapshotStatus: "BLOCKED", scope: null, blocking: [{ code: "OPERATION_IN_PROGRESS" }] });
  });

  it("rejects invalid, forbidden and missing workspaces before any scan", async () => {
    const { h } = await setup();
    for (const workspacePath of ["relative/path", PROJECT_ROOT, "/nonexistent/repo"]) {
      const r = await h.client.callTool({ name: "localization_scan_git_scope", arguments: { workspacePath, useRoots: false } });
      expect(r.isError, workspacePath).toBe(true);
    }
    const none = await h.client.callTool({ name: "localization_scan_git_scope", arguments: { useRoots: false } });
    expect(structured(none)).toMatchObject({ code: "WORKSPACE_NOT_SPECIFIED" });
  });

  it("rejects conflicting workspace sources (argument vs environment)", async () => {
    const a = fixtureRepo({ "a.html": "<p>a</p>\n" });
    const b = fixtureRepo({ "b.html": "<p>b</p>\n" });
    const h = await connectHarness({ git, env: { LOCALIZATION_MCP_WORKSPACE: b.root } });
    cleanups.push(a.cleanup, b.cleanup, h.close);
    const r = await h.client.callTool({ name: "localization_scan_git_scope", arguments: { workspacePath: a.root, useRoots: false } });
    expect(structured(r)).toMatchObject({ code: "WORKSPACE_AMBIGUOUS" });
  });

  it("unknown, malformed and foreign scope IDs are rejected", async () => {
    const { h } = await setup();
    for (const scopeId of ["aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", "latest", "*"]) {
      const r = await h.client.callTool({ name: "localization_get_git_scope", arguments: { scopeId } });
      expect(structured(r)).toMatchObject({ code: "SCOPE_NOT_FOUND" });
      expect(structured(await h.client.callTool({ name: "localization_validate_git_scope", arguments: { scopeId } }))).toMatchObject({ status: "UNKNOWN_SCOPE" });
    }
  });

  it("scopes of different repositories never mix", async () => {
    const { repo, h } = await setup();
    const other = fixtureRepo({ "x.html": "<p>x</p>\n" });
    cleanups.push(other.cleanup);
    change(repo);
    other.write("x.html", "<p>y</p>\n");
    const a = await scan(h, repo);
    const b = await scan(h, other);
    const ga = structured(await h.client.callTool({ name: "localization_get_git_scope", arguments: { scopeId: a.scope.scopeId } })) as { scope: { repository: { root: string } }; files: Array<{ path: string }> };
    const gb = structured(await h.client.callTool({ name: "localization_get_git_scope", arguments: { scopeId: b.scope.scopeId } })) as { scope: { repository: { root: string } }; files: Array<{ path: string }> };
    expect(ga.scope.repository.root).toBe(repo.root);
    expect(gb.scope.repository.root).toBe(other.root);
    expect(gb.files.map((f) => f.path)).toEqual(["x.html"]);
  });

  it("concurrent scope operations beyond the limit are refused, not queued", async () => {
    const { repo, h } = await setup(undefined, { scope: { maxConcurrentOperations: 1 } });
    change(repo);
    const call = () => h.client.callTool({ name: "localization_scan_git_scope", arguments: { workspacePath: repo.root, useRoots: false } });
    const results = await Promise.all([call(), call(), call()]);
    const busy = results.filter((r) => r.isError && (r.structuredContent as { code?: string }).code === "SCOPE_BUSY");
    expect(busy.length).toBeGreaterThan(0);
    expect(results.some((r) => !r.isError)).toBe(true);
  });
});

describe("localization_validate_git_scope", () => {
  it("VALID when nothing changed; repeated validation does not alter the repository", async () => {
    const { repo, h } = await setup();
    change(repo);
    const sc = await scan(h, repo);
    const before = snapshotRepo(repo.root);
    expect((await validate(h, sc.scope.scopeId)).status).toBe("VALID");
    expect((await validate(h, sc.scope.scopeId)).status).toBe("VALID");
    expect(snapshotRepo(repo.root)).toEqual(before);
  });

  it.each([
    ["file modification", (r: FixtureRepo) => r.write("page.html", "<p>changed again</p>\n"), "FILE_CONTENT_CHANGED"],
    ["file deletion", (r: FixtureRepo) => r.remove("new.html"), "INVENTORY_CHANGED"],
    ["new untracked file", (r: FixtureRepo) => r.write("late.html", "<p>late</p>\n"), "INVENTORY_CHANGED"],
    ["index change (staging)", (r: FixtureRepo) => r.git("add", "other.html"), "INDEX_CHANGED"],
    ["HEAD change (commit)", (r: FixtureRepo) => r.commit("dev commit"), "HEAD_CHANGED"],
    ["branch change", (r: FixtureRepo) => r.git("checkout", "-q", "-b", "elsewhere"), "BRANCH_CHANGED"],
  ])("STALE after %s, and stays stale", async (_label, mutate, code) => {
    const { repo, h } = await setup();
    change(repo);
    const sc = await scan(h, repo);
    mutate(repo);
    const v = await validate(h, sc.scope.scopeId);
    expect(v.status).toBe("STALE");
    expect(v.reasons.map((r) => r.code)).toContain(code);
    expect((await validate(h, sc.scope.scopeId)).status).toBe("STALE");
    // A new scan is a new identity.
    const again = await scan(h, repo);
    expect(again.scope.scopeId).not.toBe(sc.scope.scopeId);
  });

  it.skipIf(process.platform === "win32")("file type change (regular file → symlink) makes the scope STALE", async () => {
    const { repo, h } = await setup();
    change(repo);
    const sc = await scan(h, repo);
    repo.remove("new.html");
    symlinkSync(join(repo.root, "page.html"), join(repo.root, "new.html"));
    const v = await validate(h, sc.scope.scopeId);
    expect(v.status).toBe("STALE");
    // Same path and classification (untracked), but no longer an eligible regular file.
    expect(v.reasons).toContainEqual(expect.objectContaining({ code: "FILE_NO_LONGER_ELIGIBLE", paths: ["new.html"] }));
  });

  it("unsafe repository state during validation is reported as such", async () => {
    const { repo, h } = await setup();
    change(repo);
    const sc = await scan(h, repo);
    repo.write(".git/MERGE_HEAD", "0".repeat(40) + "\n");
    const v = await validate(h, sc.scope.scopeId);
    expect(v.status).toBe("UNSAFE_REPOSITORY_STATE");
    expect(v.reasons.map((r) => r.code)).toEqual(["UNSAFE_STATE"]);
  });

  it("a removed repository is REPOSITORY_UNAVAILABLE", async () => {
    const { repo, h } = await setup();
    change(repo);
    const sc = await scan(h, repo);
    repo.cleanup();
    expect((await validate(h, sc.scope.scopeId)).status).toBe("REPOSITORY_UNAVAILABLE");
  });
});

describe("PHASE 02 hardening: snapshot and response integrity", () => {
  it("a STALE scope never becomes VALID again, even after the repository is reverted; narrowed relatives are stale too", async () => {
    const { repo, h } = await setup();
    change(repo);
    const sc = await scan(h, repo);
    const child = structured(await h.client.callTool({ name: "localization_narrow_git_scope", arguments: { scopeId: sc.scope.scopeId, removePaths: ["other.html"] } })) as { scope: { scopeId: string } };
    const original = "<h1>Merhaba</h1>\n<p>Yeni metin</p>\n<button>Keşfet</button>\n";
    repo.write("page.html", "<p>temporary</p>\n");
    expect((await validate(h, sc.scope.scopeId)).status).toBe("STALE");
    repo.write("page.html", original); // back to the captured state
    const again = await validate(h, sc.scope.scopeId);
    expect(again.status).toBe("STALE");
    expect(again.reasons[0]?.code).toBe("PREVIOUSLY_INVALIDATED");
    expect((await validate(h, child.scope.scopeId)).status).toBe("STALE");
    // A fresh scan of the same state is a new, VALID family.
    const fresh = await scan(h, repo);
    expect((await validate(h, fresh.scope.scopeId)).status).toBe("VALID");
  });

  it("response truncation never truncates the server-owned scope", async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 12; i += 1) files[`f${String(i).padStart(2, "0")}.html`] = `<p>${i}</p>\n`;
    const { repo, h } = await setup(files, { scope: { maxResponseFiles: 10 } });
    for (let i = 0; i < 12; i += 1) repo.write(`f${String(i).padStart(2, "0")}.html`, `<p>${i} değişti</p>\n`);
    const sc = await scan(h, repo);
    expect(sc).toMatchObject({ eligibleFilesTruncated: true, scope: { counts: { eligibleFiles: 12 }, inventoryComplete: true } });
    const got = structured(await h.client.callTool({ name: "localization_get_git_scope", arguments: { scopeId: sc.scope.scopeId } })) as {
      files: unknown[];
      filesTruncated: boolean;
      totals: { files: number; returnedFiles: number };
    };
    expect(got.files).toHaveLength(10);
    expect(got).toMatchObject({ filesTruncated: true, totals: { files: 12, returnedFiles: 10 } });
    // f11.html is not in the truncated response, but it IS in the server-owned scope.
    const n = structured(await h.client.callTool({ name: "localization_narrow_git_scope", arguments: { scopeId: sc.scope.scopeId, keepPaths: ["f11.html"] } })) as { scope: { counts: { eligibleFiles: number } } };
    expect(n.scope.counts.eligibleFiles).toBe(1);
  });

  it("a file excluded for unresolved (coarse) ranges cannot be narrowed into scope", async () => {
    const big = Array.from({ length: 300 }, (_, i) => `<p>eski ${i}</p>\n`).join("");
    const { repo, h } = await setup({ "big.html": big, "page.html": "<p>a</p>\n" }, { scope: { maxEditDistance: 100 } });
    repo.write("big.html", Array.from({ length: 300 }, (_, i) => `<p>yeni ${i}</p>\n`).join(""));
    repo.write("page.html", "<p>b</p>\n");
    const sc = await scan(h, repo);
    expect(sc.scope.counts.eligibleFiles).toBe(1);
    const r = await h.client.callTool({ name: "localization_narrow_git_scope", arguments: { scopeId: sc.scope.scopeId, keepPaths: ["big.html"] } });
    expect(structured(r)).toMatchObject({ code: "SCOPE_EXPANSION_REJECTED" });
  });
});

describe("localization_narrow_git_scope", () => {
  it("narrows to a subset with a new identity; parent unchanged; child validates", async () => {
    const { repo, h } = await setup();
    change(repo);
    const sc = await scan(h, repo);
    const r = structured(await h.client.callTool({ name: "localization_narrow_git_scope", arguments: { scopeId: sc.scope.scopeId, removePaths: ["other.html"] } })) as {
      scope: { scopeId: string; parentScopeId: string; counts: Record<string, number>; fingerprint: string };
      removedPaths: string[];
    };
    expect(r.removedPaths).toEqual(["other.html"]);
    expect(r.scope).toMatchObject({ parentScopeId: sc.scope.scopeId, counts: { eligibleFiles: 2 } });
    expect(r.scope.fingerprint).not.toBe(sc.scope.fingerprint);
    const parent = structured(await h.client.callTool({ name: "localization_get_git_scope", arguments: { scopeId: sc.scope.scopeId } })) as { files: unknown[] };
    expect(parent.files).toHaveLength(3);
    expect((await validate(h, r.scope.scopeId)).status).toBe("VALID");
    const keep = structured(await h.client.callTool({ name: "localization_narrow_git_scope", arguments: { scopeId: sc.scope.scopeId, keepPaths: ["page.html"] } })) as { scope: { counts: Record<string, number> } };
    expect(keep.scope.counts.eligibleFiles).toBe(1);
  });

  it("can never expand: unknown, excluded or outside paths are rejected", async () => {
    const { repo, h } = await setup();
    change(repo);
    repo.write("logo.png", "png");
    const sc = await scan(h, repo);
    for (const keepPaths of [["page.html", "logo.png"], ["../outside.html"], ["/etc/passwd"], ["src/never-changed.html"]]) {
      const r = await h.client.callTool({ name: "localization_narrow_git_scope", arguments: { scopeId: sc.scope.scopeId, keepPaths } });
      expect(structured(r), JSON.stringify(keepPaths)).toMatchObject({ code: "SCOPE_EXPANSION_REJECTED" });
    }
    const both = await h.client.callTool({ name: "localization_narrow_git_scope", arguments: { scopeId: sc.scope.scopeId, keepPaths: ["page.html"], removePaths: ["other.html"] } });
    expect(both.isError).toBe(true);
  });

  it("a stale parent cannot produce a child", async () => {
    const { repo, h } = await setup();
    change(repo);
    const sc = await scan(h, repo);
    repo.write("page.html", "<p>moved on</p>\n");
    const r = await h.client.callTool({ name: "localization_narrow_git_scope", arguments: { scopeId: sc.scope.scopeId, removePaths: ["other.html"] } });
    expect(structured(r)).toMatchObject({ code: "SCOPE_STALE" });
  });
});
