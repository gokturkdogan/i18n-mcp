import { chmodSync, mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ConfigSchema } from "../../src/config/schema.js";
import { createGitRunner } from "../../src/git/git-runner.js";
import { collectScope, type ScopeEvidence } from "../../src/scope/scope-engine.js";
import { fixtureRepo, isolatedGitHome, snapshotRepo, type FixtureRepo } from "../helpers/temp-repo.js";

/** PHASE 02 Git state matrix (TEST_STRATEGY §3, brief §22.1) on synthetic repositories only. */

const cfg = ConfigSchema.parse({}).scope;
const policy = { sourceExtensions: cfg.sourceExtensions, excludedDirectories: cfg.excludedDirectories, maxFileBytes: cfg.maxFileBytes };
const limits = { maxChangedFiles: cfg.maxChangedFiles, maxFileBytes: cfg.maxFileBytes, maxTotalBytes: cfg.maxTotalBytes, maxEditDistance: cfg.maxEditDistance };
const git = createGitRunner({ env: { ...process.env, HOME: isolatedGitHome() } });

const repos: FixtureRepo[] = [];
afterEach(() => {
  for (const r of repos.splice(0)) r.cleanup();
});
function repo(files: Record<string, string | Buffer> = {}, options: { commit?: boolean } = {}): FixtureRepo {
  const r = fixtureRepo(files, options);
  repos.push(r);
  return r;
}

async function scan(r: FixtureRepo, overrides: Partial<typeof limits> = {}): Promise<ScopeEvidence> {
  const before = snapshotRepo(r.root);
  const outcome = await collectScope(git, r.root, policy, { ...limits, ...overrides });
  expect(snapshotRepo(r.root)).toEqual(before); // every scan is read-only
  if (outcome.kind !== "ok") throw new Error(`blocked: ${JSON.stringify(outcome.blocking)}`);
  return outcome.evidence;
}
async function blocked(r: FixtureRepo) {
  const outcome = await collectScope(git, r.root, policy, limits);
  if (outcome.kind !== "blocked") throw new Error("expected blocked");
  return outcome.blocking.map((b) => b.code);
}
const file = (e: ScopeEvidence, path: string) => e.files.find((f) => f.path === path);
const exclusion = (e: ScopeEvidence, path: string) => e.excluded.find((x) => x.path === path)?.reason;

const BASE = "<button>Sepete Ekle</button>\n<p>Ücretsiz Kargo</p>\n";

describe("Git state matrix", () => {
  it("clean repository: empty scope", async () => {
    const e = await scan(repo({ "a.html": BASE }));
    expect(e.files).toEqual([]);
    expect(e.inventory).toEqual([]);
    expect(e.baseline).toMatchObject({ mode: "WORKING_TREE_VS_HEAD", detached: false, branch: "main" });
  });

  it("single and multiple modified tracked files", async () => {
    const r = repo({ "a.html": BASE, "b.html": "<p>Keşfet</p>\n" });
    r.write("a.html", "<button>Sepete Ekle</button>\n<p>Hızlı Kargo</p>\n");
    r.write("b.html", "<p>Keşfet</p>\n<p>Yeni</p>\n");
    const e = await scan(r);
    expect(e.files.map((f) => [f.path, f.classification])).toEqual([["a.html", "modified"], ["b.html", "modified"]]);
    expect(file(e, "a.html")?.ranges).toEqual([{ kind: "modified", startLine: 1, endLine: 2, startOffset: 29, endOffset: 48, baseStartLine: 1, baseEndLine: 2 }]);
    expect(file(e, "b.html")?.ranges.map((x) => [x.kind, x.startLine, x.endLine])).toEqual([["added", 1, 2]]);
  });

  it("staged-only and unstaged-only provenance", async () => {
    const r = repo({ "a.html": BASE, "b.html": BASE });
    r.write("a.html", "<p>staged</p>\n");
    r.git("add", "a.html");
    r.write("b.html", "<p>unstaged</p>\n");
    const e = await scan(r);
    expect(file(e, "a.html")?.provenance).toEqual({ staged: true, unstaged: false, untracked: false });
    expect(file(e, "b.html")?.provenance).toEqual({ staged: false, unstaged: true, untracked: false });
  });

  it("staged then further modified: only HEAD vs final working tree counts (Sepete Ekle → Satın Al → Alışverişe Başla)", async () => {
    const r = repo({ "a.html": "<button>Sepete Ekle</button>\n" });
    r.write("a.html", "<button>Satın Al</button>\n");
    r.git("add", "a.html");
    r.write("a.html", "<button>Alışverişe Başla</button>\n");
    const e = await scan(r);
    expect(e.files).toHaveLength(1);
    const f = file(e, "a.html");
    expect(f?.provenance).toEqual({ staged: true, unstaged: true, untracked: false });
    expect(f?.ranges).toHaveLength(1);
    expect(f?.ranges[0]).toMatchObject({ kind: "modified", startLine: 0, endLine: 1, baseStartLine: 0, baseEndLine: 1 });
  });

  it("staged modification reverted in the working tree: no net change", async () => {
    const r = repo({ "a.html": BASE });
    r.write("a.html", "<p>temporary</p>\n");
    r.git("add", "a.html");
    r.write("a.html", BASE);
    const e = await scan(r);
    expect(e.files).toEqual([]);
    expect(exclusion(e, "a.html")).toBe("NO_NET_CHANGE");
  });

  it("new tracked, untracked, ignored and empty files", async () => {
    const r = repo({ ".gitignore": "ignored.html\n", "a.html": BASE });
    r.write("added.html", "<p>Yeni</p>\n");
    r.git("add", "added.html");
    r.write("untracked.html", "<p>Bir</p>\n<p>İki</p>\n");
    r.write("ignored.html", "<p>gizli</p>\n");
    r.write("empty.html", "");
    const e = await scan(r);
    expect(file(e, "added.html")).toMatchObject({ classification: "added", wholeFile: true, provenance: { staged: true } });
    expect(file(e, "untracked.html")).toMatchObject({ classification: "untracked", wholeFile: true, provenance: { untracked: true } });
    expect(file(e, "untracked.html")?.ranges).toEqual([{ kind: "added", startLine: 0, endLine: 2, startOffset: 0, endOffset: 22, baseStartLine: 0, baseEndLine: 0 }]);
    expect(file(e, "empty.html")).toMatchObject({ ranges: [], wholeFile: true });
    expect(e.inventory.find((i) => i.path === "ignored.html")).toBeUndefined();
  });

  it("deleted files are never targets", async () => {
    const r = repo({ "a.html": BASE, "b.html": BASE });
    r.remove("a.html");
    r.git("rm", "-q", "b.html");
    const e = await scan(r);
    expect(e.files).toEqual([]);
    expect(exclusion(e, "a.html")).toBe("DELETED");
    expect(exclusion(e, "b.html")).toBe("DELETED");
  });

  it("rename without and with content changes", async () => {
    const big = Array.from({ length: 20 }, (_, i) => `<p>Satır ${i}</p>\n`).join("");
    const r = repo({ "old.html": big, "keep.html": big.replace(/Satır/g, "Line") });
    r.git("mv", "old.html", "moved.html");
    r.git("mv", "keep.html", "renamed.html");
    r.write("renamed.html", big.replace(/Satır/g, "Line").replace("Line 5", "Line five"));
    const e = await scan(r);
    expect(exclusion(e, "moved.html")).toBe("PURE_RENAME");
    const f = file(e, "renamed.html");
    expect(f).toMatchObject({ classification: "renamed", baselinePath: "keep.html", wholeFile: false });
    expect(f?.ranges.map((x) => [x.startLine, x.endLine])).toEqual([[5, 6]]);
  });

  it("rename without git mv (exact content) is detected as a pure rename; ambiguous matches are excluded", async () => {
    const r = repo({ "a.html": BASE, "x.html": "<p>X</p>\n", "y.html": "<p>X</p>\n" });
    r.remove("a.html");
    r.write("b.html", BASE);
    r.remove("x.html");
    r.remove("y.html");
    r.write("z.html", "<p>X</p>\n");
    const e = await scan(r);
    expect(exclusion(e, "b.html")).toBe("PURE_RENAME");
    expect(exclusion(e, "z.html")).toBe("AMBIGUOUS_RENAME");
    expect(e.files).toEqual([]);
  });

  it("copied file keeps copy-source evidence", async () => {
    const content = Array.from({ length: 30 }, (_, i) => `<li>Öğe ${i}</li>\n`).join("");
    const r = repo({ "list.html": content });
    r.write("list.html", content + "<li>Yeni</li>\n");
    r.write("copy.html", content);
    r.git("add", "-A");
    const e = await scan(r);
    // PHASE 02 hardening: a copy is a NEW UI context — whole-file ranges; the copy source and the
    // (empty) ranges relative to it are kept as PHASE 04 evidence, never used to exclude new occurrences.
    const copy = file(e, "copy.html");
    expect(copy).toMatchObject({ classification: "copied", baselinePath: null, wholeFile: true, copySource: { path: "list.html", rangesVsSource: [], precision: "exact" } });
    expect(copy?.ranges.map((r) => [r.kind, r.startLine, r.endLine])).toEqual([["added", 0, 30]]);
  });

  it("staged addition followed by modification uses the final content", async () => {
    const r = repo({ "a.html": BASE });
    r.write("n.html", "<p>bir</p>\n");
    r.git("add", "n.html");
    r.write("n.html", "<p>bir</p>\n<p>iki</p>\n");
    const e = await scan(r);
    expect(file(e, "n.html")).toMatchObject({ classification: "added", provenance: { staged: true, unstaged: true } });
    expect(file(e, "n.html")?.current.lineCount).toBe(2);
  });

  it("staged deletion followed by recreation is a modification of HEAD content", async () => {
    const r = repo({ "a.html": BASE });
    r.git("rm", "-q", "a.html");
    r.write("a.html", BASE + "<p>Ek</p>\n");
    const e = await scan(r);
    expect(file(e, "a.html")).toMatchObject({ classification: "recreated", baselinePath: "a.html" });
    expect(file(e, "a.html")?.ranges.map((x) => [x.kind, x.startLine, x.endLine])).toEqual([["added", 2, 3]]);
  });

  it.skipIf(process.platform === "win32")("mode-only change is excluded", async () => {
    const r = repo({ "a.html": BASE });
    chmodSync(join(r.root, "a.html"), 0o755);
    const e = await scan(r);
    expect(exclusion(e, "a.html")).toBe("MODE_ONLY_CHANGE");
  });

  it("binary content and unsupported types are excluded without becoming targets", async () => {
    const r = repo({ "a.html": BASE });
    r.write("bin.html", Buffer.from([0x3c, 0x70, 0x00, 0x3e]));
    r.write("logo.png", Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    r.write(".env.local", "SECRET=should-never-be-read\n");
    r.write("pnpm-lock.yaml", "lockfileVersion: 9\n");
    r.write("app.min.js", "var a=1;");
    r.write("dist/out.js", "x");
    r.write("latin1.html", Buffer.from([0x3c, 0x70, 0x3e, 0xfe, 0x0a]));
    const e = await scan(r);
    expect(e.files).toEqual([]);
    expect(exclusion(e, "bin.html")).toBe("BINARY");
    expect(exclusion(e, "logo.png")).toBe("UNSUPPORTED_FILE_TYPE");
    expect(exclusion(e, ".env.local")).toBe("SECRET_OR_CREDENTIAL_FILE");
    expect(exclusion(e, "pnpm-lock.yaml")).toBe("LOCKFILE");
    expect(exclusion(e, "app.min.js")).toBe("MINIFIED_OR_GENERATED");
    expect(exclusion(e, "dist/out.js")).toBe("EXCLUDED_DIRECTORY");
    expect(exclusion(e, "latin1.html")).toBe("UNSUPPORTED_ENCODING");
  });

  it("tracked files matching ignore rules are excluded", async () => {
    const r = repo({ "gen/a.html": BASE });
    r.write(".gitignore", "gen/\n");
    r.write("gen/a.html", BASE + "<p>x</p>\n");
    const e = await scan(r);
    expect(exclusion(e, "gen/a.html")).toBe("TRACKED_BUT_IGNORED");
  });

  it("mixed statuses in one scan, each current path exactly once", async () => {
    const r = repo({ "m.html": BASE, "d.html": BASE, "r.html": BASE.repeat(5) });
    r.write("m.html", BASE + "<p>m</p>\n");
    r.git("add", "m.html");
    r.write("m.html", BASE + "<p>m2</p>\n");
    r.remove("d.html");
    r.git("mv", "r.html", "r2.html");
    r.write("u.html", "<p>u</p>\n");
    const e = await scan(r);
    const paths = e.inventory.map((i) => i.path);
    expect(new Set(paths).size).toBe(paths.length);
    expect(e.files.map((f) => f.path)).toEqual(["m.html", "u.html"]);
    expect(e.excluded.map((x) => [x.path, x.reason])).toEqual([["d.html", "DELETED"], ["r2.html", "PURE_RENAME"]]);
  });

  it("committed branch changes with a clean working tree are not included", async () => {
    const r = repo({ "a.html": BASE });
    r.git("checkout", "-q", "-b", "feature");
    r.write("a.html", BASE + "<p>committed</p>\n");
    r.commit("feature work");
    const e = await scan(r);
    expect(e.files).toEqual([]);
    expect(e.baseline.branch).toBe("feature");
  });

  it("detached HEAD is reported explicitly", async () => {
    const r = repo({ "a.html": BASE });
    r.git("checkout", "-q", "--detach");
    r.write("a.html", BASE + "<p>x</p>\n");
    const e = await scan(r);
    expect(e.baseline).toMatchObject({ detached: true, branch: null });
    expect(e.baseline.headOid).toMatch(/^[0-9a-f]{40}$/);
  });

  it("repository without HEAD is blocked (no empty-tree substitution)", async () => {
    const r = repo({ "a.html": BASE }, { commit: false });
    expect(await blocked(r)).toEqual(["NO_HEAD"]);
  });

  it("merge conflict and in-progress operations are blocked", async () => {
    const r = repo({ "a.html": "<p>base</p>\n" });
    r.git("checkout", "-q", "-b", "other");
    r.write("a.html", "<p>other</p>\n");
    r.commit("other");
    r.git("checkout", "-q", "main");
    r.write("a.html", "<p>main</p>\n");
    r.commit("main");
    try {
      r.git("merge", "-q", "other");
    } catch {
      // expected conflict
    }
    const codes = await blocked(r);
    expect(codes.some((c) => c === "OPERATION_IN_PROGRESS" || c === "UNMERGED_ENTRIES")).toBe(true);

    const r2 = repo({ "a.html": BASE });
    mkdirSync(join(r2.root, ".git", "rebase-merge"));
    expect(await blocked(r2)).toEqual(["OPERATION_IN_PROGRESS"]);
    const r3 = repo({ "a.html": BASE });
    mkdirSync(join(r3.root, ".git", "info"), { recursive: true });
    r3.write(".git/info/sparse-checkout", "/*\n");
    expect(await blocked(r3)).toEqual(["SPARSE_CHECKOUT_UNSUPPORTED"]);
  });

  it("symlinks, nested repositories and submodule entries are not traversed", async () => {
    const r = repo({ "a.html": BASE });
    const outside = fixtureRepo({ "secret.html": "<p>outside</p>\n" });
    repos.push(outside);
    symlinkSync(join(outside.root, "secret.html"), join(r.root, "link.html"));
    symlinkSync(outside.root, join(r.root, "linkdir"));
    mkdirSync(join(r.root, "nested"));
    r.git("init", "-q", join(r.root, "nested"));
    r.write("nested/inner.html", "<p>inner</p>\n");
    const oid = r.git("rev-parse", "HEAD").trim();
    r.git("update-index", "--add", "--cacheinfo", `160000,${oid},sub`);
    const e = await scan(r);
    expect(e.files).toEqual([]);
    expect(exclusion(e, "link.html")).toBe("SYMLINK");
    expect(exclusion(e, "linkdir")).toBe("SYMLINK");
    expect(exclusion(e, "nested/")).toBe("NESTED_REPOSITORY");
    expect(exclusion(e, "sub")).toBe("SUBMODULE");
    expect(e.inventory.some((i) => i.path.startsWith("nested/inner"))).toBe(false);
  });

  it("paths with spaces, Turkish characters and option-like names are handled exactly", async () => {
    const r = repo({ "a.html": BASE });
    r.write("Sayfa Başlığı/Ürün Kartı.html", "<p>Ürün</p>\n");
    r.write("--output=pwned.html", "<p>dash</p>\n");
    r.git("add", "--", "--output=pwned.html");
    const e = await scan(r);
    expect(e.files.map((f) => f.path).sort()).toEqual(["--output=pwned.html", "Sayfa Başlığı/Ürün Kartı.html"]);
  });

  it("linked worktrees are supported and reported", async () => {
    const r = repo({ "a.html": BASE });
    const wt = join(r.root, "..", "wt");
    r.git("worktree", "add", "-q", wt);
    const { realpathSync, writeFileSync } = await import("node:fs");
    const wtRoot = realpathSync(wt);
    writeFileSync(join(wtRoot, "a.html"), BASE + "<p>wt</p>\n");
    const outcome = await collectScope(git, wtRoot, policy, limits);
    expect(outcome.kind).toBe("ok");
    if (outcome.kind !== "ok") return;
    expect(outcome.evidence.repository.worktreeKind).toBe("linked");
    expect(outcome.evidence.files.map((f) => f.path)).toEqual(["a.html"]);
  });
});

describe("PHASE 02 hardening: hidden index flags", () => {
  it.each([
    ["assume-unchanged", "--assume-unchanged"],
    ["skip-worktree", "--skip-worktree"],
  ])("%s on an eligible file blocks the scan (its change would be invisible); flags are never cleared", async (_label, flag) => {
    const r = repo({ "a.html": BASE, "b.html": BASE });
    r.git("update-index", flag, "a.html");
    r.write("a.html", BASE + "<p>hidden change</p>\n");
    r.write("b.html", BASE + "<p>visible</p>\n");
    const before = snapshotRepo(r.root);
    expect(await blocked(r)).toEqual(["HIDDEN_INDEX_FLAGS"]);
    expect(snapshotRepo(r.root)).toEqual(before);
    expect(r.git("ls-files", "-v", "a.html").trim()).toMatch(/^[hSs] a\.html$/);
  });

  it("flags on non-eligible paths are reported as a warning, not inspected", async () => {
    const r = repo({ "a.html": BASE, "config/.env.local": "X=1\n" });
    r.git("update-index", "--assume-unchanged", "config/.env.local");
    r.write("a.html", BASE + "<p>x</p>\n");
    const e = await scan(r);
    expect(e.files.map((f) => f.path)).toEqual(["a.html"]);
    expect(e.warnings.join(" ")).toMatch(/1 index entr\(y\/ies\) flagged/);
  });
});

describe("PHASE 02 hardening: moves without git mv (OD-034)", () => {
  const page = (n: number) => Array.from({ length: 20 }, (_, i) => `<p>Satır ${n}-${i}</p>\n`).join("");

  it("exact filesystem move is a pure rename", async () => {
    const r = repo({ "old/Card.html": page(1) });
    r.remove("old/Card.html");
    r.write("new/Card.html", page(1));
    const e = await scan(r);
    expect(e.files).toEqual([]);
    expect(e.excluded.find((x) => x.path === "new/Card.html")).toMatchObject({ reason: "PURE_RENAME", baselinePath: "old/Card.html" });
    expect(e.excluded.find((x) => x.path === "old/Card.html")).toMatchObject({ reason: "DELETED", detail: "moved to new/Card.html" });
  });

  it("move followed by edits: reliable correspondence ⇒ renamed, ranges only for the edits", async () => {
    const r = repo({ "old/Card.html": page(1) });
    r.remove("old/Card.html");
    r.write("new/Card.html", page(1).replace("Satır 1-5", "Satır yeni") + "<p>Eklendi</p>\n");
    const e = await scan(r);
    const f = file(e, "new/Card.html");
    expect(f).toMatchObject({ classification: "renamed", baselinePath: "old/Card.html", renameDetection: "untracked-similarity", wholeFile: false });
    expect(f?.ranges.map((x) => [x.kind, x.startLine, x.endLine])).toEqual([["modified", 5, 6], ["added", 20, 21]]);
  });

  it("rename with repeated identical Turkish text marks only the genuinely new line", async () => {
    const base = "<button>Keşfet</button>\n".repeat(6) + page(2);
    const r = repo({ "a/List.html": base });
    r.remove("a/List.html");
    r.write("b/List.html", base + "<button>Keşfet</button>\n");
    const f = file(await scan(r), "b/List.html");
    expect(f).toMatchObject({ classification: "renamed", baselinePath: "a/List.html" });
    expect(f?.ranges.map((x) => [x.kind, x.startLine, x.endLine])).toEqual([["added", 26, 27]]);
  });

  it("multiple plausible baseline files ⇒ ambiguous, excluded (not a new file)", async () => {
    const shared = page(3);
    const r = repo({ "x/A.html": shared + "<p>a</p>\n", "y/B.html": shared + "<p>b</p>\n" });
    r.remove("x/A.html");
    r.remove("y/B.html");
    r.write("z/C.html", shared + "<p>c</p>\n");
    const e = await scan(r);
    expect(e.files).toEqual([]);
    expect(e.excluded.find((x) => x.path === "z/C.html")).toMatchObject({ reason: "AMBIGUOUS_RENAME", classification: "untracked" });
  });

  it("one source similar to two destinations ⇒ both ambiguous", async () => {
    const r = repo({ "src/Card.html": page(4) });
    r.remove("src/Card.html");
    r.write("one/Card.html", page(4) + "<p>1</p>\n");
    r.write("two/Card.html", page(4) + "<p>2</p>\n");
    const e = await scan(r);
    expect(e.files).toEqual([]);
    expect(e.excluded.filter((x) => x.reason === "AMBIGUOUS_RENAME").map((x) => x.path)).toEqual(["one/Card.html", "two/Card.html"]);
  });

  it("weak similarity (possible but not reliable) ⇒ ambiguous", async () => {
    const half = Array.from({ length: 10 }, (_, i) => `<p>Ortak ${i}</p>\n`).join("");
    const r = repo({ "old.html": half + Array.from({ length: 10 }, (_, i) => `<p>Eski ${i}</p>\n`).join("") });
    r.remove("old.html");
    r.write("new.html", half + Array.from({ length: 14 }, (_, i) => `<p>Yeni ${i}</p>\n`).join(""));
    const e = await scan(r);
    expect(e.excluded.find((x) => x.path === "new.html")?.reason).toBe("AMBIGUOUS_RENAME");
  });

  it("unrelated new file and deleted file stay independent", async () => {
    const r = repo({ "old.html": page(5) });
    r.remove("old.html");
    r.write("brand-new.html", "<h2>Tamamen yeni bileşen</h2>\n<p>Başka içerik</p>\n");
    const e = await scan(r);
    expect(file(e, "brand-new.html")).toMatchObject({ classification: "untracked", wholeFile: true, renameDetection: null });
    expect(e.excluded.find((x) => x.path === "old.html")).toMatchObject({ reason: "DELETED" });
  });

  it("rename analysis that cannot be completed excludes destinations conservatively", async () => {
    const r = repo({ "big-old.html": "x".repeat(3000) });
    r.remove("big-old.html");
    r.write("maybe-moved.html", "<p>y</p>\n");
    const e = await collectScope(git, r.root, { ...policy, maxFileBytes: 2048 }, { ...limits, maxFileBytes: 2048 });
    expect(e.kind === "ok" && e.evidence.excluded.find((x) => x.path === "maybe-moved.html")).toMatchObject({ reason: "AMBIGUOUS_RENAME" });
  });
});

describe("PHASE 02 hardening: coarse diff never widens eligibility", () => {
  it("a file whose ranges cannot be resolved exactly is excluded RANGES_UNRESOLVED, never eligible", async () => {
    const before = Array.from({ length: 300 }, (_, i) => `<p>eski ${i}</p>\n`).join("");
    const r = repo({ "big.html": before, "small.html": BASE });
    r.write("big.html", Array.from({ length: 300 }, (_, i) => `<p>yeni ${i}</p>\n`).join(""));
    r.write("small.html", BASE + "<p>x</p>\n");
    const e = await scan(r, { maxEditDistance: 100 });
    expect(file(e, "big.html")).toBeUndefined();
    expect(e.excluded.find((x) => x.path === "big.html")).toMatchObject({ reason: "RANGES_UNRESOLVED", classification: "modified" });
    expect(e.files.every((f) => f.precision === "exact")).toBe(true);
    expect(file(e, "small.html")?.ranges).toHaveLength(1);
  });
});

describe("PHASE 02 hardening: EOL normalization", () => {
  it("with core.autocrlf, a CRLF working copy is never omitted; it appears as raw changed ranges", async () => {
    const r = repo({ "a.html": "<p>a</p>\n<p>b</p>\n" });
    r.git("config", "core.autocrlf", "true");
    r.write("a.html", "<p>a</p>\r\n<p>b</p>\r\n");
    const e = await scan(r);
    expect(file(e, "a.html")).toMatchObject({ classification: "modified", current: { eol: "crlf" } });
  });
});

describe("resource limits", () => {
  it("too many changed paths blocks the scan (no partial scope)", async () => {
    const r = repo({ "a.html": BASE });
    r.write("b.html", "1");
    r.write("c.html", "2");
    const outcome = await collectScope(git, r.root, policy, { ...limits, maxChangedFiles: 1 });
    expect(outcome).toMatchObject({ kind: "blocked", blocking: [{ code: "LIMIT_EXCEEDED" }] });
  });

  it("oversized files are excluded explicitly; aggregate overflow blocks", async () => {
    const r = repo({ "a.html": BASE });
    r.write("big.html", "x".repeat(5000));
    const e = await collectScope(git, r.root, { ...policy, maxFileBytes: 2048 }, { ...limits, maxFileBytes: 2048 });
    expect(e.kind === "ok" && e.evidence.excluded.find((x) => x.path === "big.html")?.reason).toBe("FILE_TOO_LARGE");
    r.write("c.html", "y".repeat(1500));
    r.write("d.html", "y".repeat(1500));
    const agg = await collectScope(git, r.root, policy, { ...limits, maxTotalBytes: 2048 });
    expect(agg).toMatchObject({ kind: "blocked", blocking: [{ code: "LIMIT_EXCEEDED" }] });
  });

  it("Git output and time limits fail closed", async () => {
    const r = repo({ "a.html": BASE });
    r.write("a.html", BASE + "<p>x</p>\n");
    const tiny = createGitRunner({ env: { ...process.env, HOME: isolatedGitHome() }, maxOutputBytes: 8 });
    expect(await collectScope(tiny, r.root, policy, limits)).toMatchObject({ kind: "blocked", blocking: [{ code: "LIMIT_EXCEEDED" }] });
    const slow = createGitRunner({ env: { ...process.env, HOME: isolatedGitHome() }, timeoutMs: 1 });
    expect(await collectScope(slow, r.root, policy, limits)).toMatchObject({ kind: "blocked", blocking: [{ code: "GIT_FAILURE" }] });
  });
});

describe("snapshot consistency", () => {
  it("a repository that keeps changing during collection is rejected after bounded attempts", async () => {
    const r = repo({ "a.html": BASE });
    r.write("a.html", BASE + "<p>0</p>\n");
    let n = 0;
    const flaky: typeof git = async (args, cwd, options) => {
      const result = await git(args, cwd, options);
      if (args[0] === "status") r.write("a.html", `${BASE}<p>${(n += 1)}</p>\n`);
      return result;
    };
    const outcome = await collectScope(flaky, r.root, policy, limits);
    expect(outcome).toMatchObject({ kind: "blocked", blocking: [{ code: "INCONSISTENT_STATE" }] });
  });

  it("a single concurrent change is absorbed by one bounded retry", async () => {
    const r = repo({ "a.html": BASE });
    r.write("a.html", BASE + "<p>0</p>\n");
    let changed = false;
    const once: typeof git = async (args, cwd, options) => {
      const result = await git(args, cwd, options);
      if (args[0] === "status" && !changed) {
        changed = true;
        r.write("a.html", BASE + "<p>final</p>\n");
      }
      return result;
    };
    const outcome = await collectScope(once, r.root, policy, limits);
    expect(outcome.kind).toBe("ok");
  });
});
