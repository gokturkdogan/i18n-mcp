import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { createGitRunner } from "../../src/git/git-runner.js";
import { probeWorkspace, type ProbeContext } from "../../src/workspace/workspace-probe.js";
import { connectHarness, PROJECT_ROOT, structured } from "../helpers/harness.js";
import { createTempRepo, makeTempDir, snapshotRepo, type TempRepo } from "../helpers/temp-repo.js";
import { rmSync } from "node:fs";

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const c of cleanups.splice(0)) c();
});

function repo(name?: string, options?: { commit?: boolean }): TempRepo {
  const r = createTempRepo(name, options);
  cleanups.push(r.cleanup);
  return r;
}

function ctx(overrides: Partial<ProbeContext> = {}): ProbeContext {
  return {
    git: createGitRunner(),
    installDir: PROJECT_ROOT,
    homedir: "/nonexistent-home-for-tests",
    allowedRoots: [],
    cwd: PROJECT_ROOT,
    envValue: undefined,
    roots: { status: "not-requested", uris: [] },
    ...overrides,
  };
}

describe("workspace probe (OD-004, diagnostic level)", () => {
  it("resolves a valid repository root with branch and HEAD", async () => {
    const r = repo();
    const report = await probeWorkspace(r.root, ctx());
    expect(report.resolution).toMatchObject({ status: "resolved", repositoryRoot: r.root, sources: ["argument"] });
    expect(report.candidates[0]).toMatchObject({ status: "valid", branch: "main", headState: "valid", nestedInRepository: false });
    expect(report.processCwd.usedForResolution).toBe(false);
  });

  it("handles paths with spaces and non-ASCII characters", async () => {
    const r = repo("Proje Ağacı ş ü");
    const report = await probeWorkspace(r.root, ctx());
    expect(report.resolution.status).toBe("resolved");
    expect(report.resolution.repositoryRoot).toBe(r.root);
  });

  it("resolves a nested path to the canonical repository root", async () => {
    const r = repo();
    const report = await probeWorkspace(join(r.root, "src", "components"), ctx());
    expect(report.resolution.repositoryRoot).toBe(r.root);
    expect(report.candidates[0]?.nestedInRepository).toBe(true);
  });

  it("reports an unborn HEAD without failing", async () => {
    const r = repo("unborn", { commit: false });
    const report = await probeWorkspace(r.root, ctx());
    expect(report.candidates[0]).toMatchObject({ status: "valid", headState: "unborn", headOid: null });
  });

  it.each([
    ["relative path", "relative/path", "WORKSPACE_INVALID"],
    ["traversal", "/tmp/../etc", "PATH_ESCAPE"],
    ["control characters", "/tmp/a\u0007b", "INVALID_INPUT"],
    ["missing path", "/nonexistent/definitely/missing", "WORKSPACE_INVALID"],
  ])("rejects %s", async (_label, input, code) => {
    const report = await probeWorkspace(input, ctx());
    expect(report.resolution).toMatchObject({ status: "invalid", code });
  });

  it("rejects a non-Git directory", async () => {
    const dir = makeTempDir("lmcp-nogit-");
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const report = await probeWorkspace(dir, ctx({ homedir: dir }));
    expect(report.resolution).toMatchObject({ status: "invalid", code: "WORKSPACE_INVALID" });
  });

  it("refuses the Localization MCP installation directory itself", async () => {
    const report = await probeWorkspace(PROJECT_ROOT, ctx());
    expect(report.resolution).toMatchObject({ status: "invalid", code: "WORKSPACE_FORBIDDEN" });
  });

  it("refuses a repository rooted at the home directory", async () => {
    const r = repo();
    const report = await probeWorkspace(r.root, ctx({ homedir: r.root }));
    expect(report.resolution.code).toBe("WORKSPACE_FORBIDDEN");
  });

  it.skipIf(process.platform === "win32")("canonicalizes symlinks and blocks symlink escape from allowed roots", async () => {
    const r = repo();
    const allowed = makeTempDir("lmcp-allowed-");
    cleanups.push(() => rmSync(allowed, { recursive: true, force: true }));
    const link = join(allowed, "link-to-repo");
    symlinkSync(r.root, link);
    const viaLink = await probeWorkspace(link, ctx());
    expect(viaLink.candidates[0]).toMatchObject({ status: "valid", symlinkResolved: true, repositoryRoot: r.root });
    const escaped = await probeWorkspace(link, ctx({ allowedRoots: [allowed] }));
    expect(escaped.resolution).toMatchObject({ status: "invalid", code: "WORKSPACE_FORBIDDEN" });
  });

  it("accepts a repository inside a configured allowed root", async () => {
    const r = repo();
    const report = await probeWorkspace(r.root, ctx({ allowedRoots: [join(r.root, "..")] }));
    expect(report.resolution.status).toBe("resolved");
  });

  it("reports ambiguity when argument and environment disagree", async () => {
    const a = repo("a");
    const b = repo("b");
    const report = await probeWorkspace(a.root, ctx({ envValue: b.root }));
    expect(report.resolution).toMatchObject({ status: "ambiguous", code: "WORKSPACE_AMBIGUOUS" });
  });

  it("treats an uninterpolated ${workspaceFolder} placeholder as unavailable, never as a path (FIX-004)", async () => {
    // Changed in PHASE 01.1: previously the placeholder made the whole resolution "invalid", which also
    // blocked an otherwise valid explicit path. A placeholder identifies no repository, so it is now
    // reported as an unavailable source with an actionable note; it is never resolved against any directory.
    const report = await probeWorkspace(undefined, ctx({ envValue: "${workspaceFolder}" }));
    expect(report.environment.uninterpolatedPlaceholder).toBe(true);
    expect(report.candidates[0]).toMatchObject({ source: "environment", status: "unavailable" });
    expect(report.candidates[0]?.canonicalPath).toBeUndefined();
    expect(report.resolution).toMatchObject({ status: "not-specified", code: "WORKSPACE_NOT_SPECIFIED" });
    expect(report.notes.join(" ")).toMatch(/uninterpolated/);
    expect(report.authorization).toBe("none");
  });

  it("resolves from a valid (interpolated) environment path alone (FIX-004)", async () => {
    const r = repo();
    const report = await probeWorkspace(undefined, ctx({ envValue: r.root }));
    expect(report.resolution).toMatchObject({ status: "resolved", repositoryRoot: r.root, sources: ["environment"] });
  });

  it("an uninterpolated placeholder does not block a valid explicit path (FIX-004)", async () => {
    const r = repo();
    const report = await probeWorkspace(r.root, ctx({ envValue: "${workspaceFolder}" }));
    expect(report.resolution).toMatchObject({ status: "resolved", repositoryRoot: r.root, sources: ["argument"] });
    expect(report.candidates.find((c) => c.source === "environment")?.status).toBe("unavailable");
  });

  it("other placeholder forms are also never resolved", async () => {
    for (const envValue of ["${workspaceFolder}/sub", "${env:HOME}", "prefix-${userHome}"]) {
      const report = await probeWorkspace(undefined, ctx({ envValue }));
      expect(report.candidates[0]?.status, envValue).toBe("unavailable");
      expect(report.resolution.status).toBe("not-specified");
    }
  });

  it("a non-placeholder invalid environment value still fails closed", async () => {
    const r = repo();
    const report = await probeWorkspace(r.root, ctx({ envValue: "relative/path" }));
    expect(report.resolution).toMatchObject({ status: "invalid" });
  });

  it("environment and roots identifying different repositories are rejected as ambiguous", async () => {
    const a = repo("a");
    const b = repo("b");
    const report = await probeWorkspace(undefined, ctx({ envValue: a.root, roots: { status: "ok", uris: [pathToFileURL(b.root).href] } }));
    expect(report.resolution).toMatchObject({ status: "ambiguous", code: "WORKSPACE_AMBIGUOUS" });
  });

  it("argument, environment and roots agreeing on one repository resolve with all sources", async () => {
    const r = repo();
    const report = await probeWorkspace(join(r.root, "src"), ctx({ envValue: r.root, roots: { status: "ok", uris: [pathToFileURL(r.root).href] } }));
    expect(report.resolution).toMatchObject({ status: "resolved", repositoryRoot: r.root });
    expect(report.resolution.sources?.sort()).toEqual(["argument", "environment", "roots"]);
  });

  it("resolves from a single MCP root and rejects multi-root ambiguity", async () => {
    const a = repo("a");
    const b = repo("b");
    const single = await probeWorkspace(undefined, ctx({ roots: { status: "ok", uris: [pathToFileURL(a.root).href] } }));
    expect(single.resolution).toMatchObject({ status: "resolved", repositoryRoot: a.root, sources: ["roots"] });
    const multi = await probeWorkspace(undefined, ctx({ roots: { status: "ok", uris: [pathToFileURL(a.root).href, pathToFileURL(b.root).href] } }));
    expect(multi.resolution).toMatchObject({ status: "ambiguous" });
    const chosen = await probeWorkspace(b.root, ctx({ roots: { status: "ok", uris: [pathToFileURL(a.root).href, pathToFileURL(b.root).href] } }));
    expect(chosen.resolution).toMatchObject({ status: "resolved", repositoryRoot: b.root });
    const outsideRoots = await probeWorkspace(b.root, ctx({ roots: { status: "ok", uris: [pathToFileURL(a.root).href] } }));
    expect(outsideRoots.resolution.status).toBe("ambiguous");
  });

  it("reports not-specified when no source exists (never falls back to cwd)", async () => {
    const report = await probeWorkspace(undefined, ctx());
    expect(report.resolution).toMatchObject({ status: "not-specified", code: "WORKSPACE_NOT_SPECIFIED" });
  });

  it("does not modify the target repository or its Git index", async () => {
    const r = repo();
    mkdirSync(join(r.root, "nested"), { recursive: true });
    const before = snapshotRepo(r.root);
    await probeWorkspace(r.root, ctx());
    await probeWorkspace(join(r.root, "nested"), ctx());
    expect(snapshotRepo(r.root)).toEqual(before);
  });
});

describe("localization_probe_workspace tool with client roots", () => {
  it("calls roots/list on the test client and records the observation", async () => {
    const r = repo();
    const h = await connectHarness({
      clientCapabilities: { roots: { listChanged: false } },
      setup: (client) => client.setRequestHandler("roots/list", () => Promise.resolve({ roots: [{ uri: pathToFileURL(r.root).href, name: "repo" }] })),
    });
    try {
      const sc = structured(await h.client.callTool({ name: "localization_probe_workspace", arguments: {} }));
      expect(sc).toMatchObject({ resolution: { status: "resolved", repositoryRoot: r.root, sources: ["roots"] }, roots: { status: "ok" } });
      expect(h.observations.roots).toMatchObject({ status: "ok", count: 1 });
    } finally {
      await h.close();
    }
  });

  it("reports roots as not advertised for clients without the capability", async () => {
    const h = await connectHarness();
    try {
      const sc = structured(await h.client.callTool({ name: "localization_probe_workspace", arguments: {} }));
      expect(sc).toMatchObject({ roots: { status: "not-advertised" }, resolution: { status: "not-specified" } });
    } finally {
      await h.close();
    }
  });
});
