import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { decodePath } from "../../src/scope/git-state.js";
import { diffLines, splitLines, type Hunk } from "../../src/scope/line-diff.js";
import { isInside, pathExclusion, relativePathProblem, safeReadRepoFile } from "../../src/scope/path-policy.js";
import { decodeSource, lineStartOffsets } from "../../src/scope/source-text.js";
import { makeTempDir } from "../helpers/temp-repo.js";

const L = (s: string) => splitLines(s);
const shape = (hunks: Hunk[]) => hunks.map((h) => [h.baseStart, h.baseEnd, h.curStart, h.curEnd]);

describe("line diff and coordinates (GIT_SCOPE_POLICY §7)", () => {
  it("splits lines keeping terminators; a final line without newline is its own line", () => {
    expect(L("a\r\nb\nc")).toEqual(["a\r\n", "b\n", "c"]);
    expect(L("")).toEqual([]);
  });

  it.each([
    ["single added line", "a\nb\n", "a\nX\nb\n", [[1, 1, 1, 2]]],
    ["single modified line", "a\nb\nc\n", "a\nB\nc\n", [[1, 2, 1, 2]]],
    ["insertion at start", "a\nb\n", "X\na\nb\n", [[0, 0, 0, 1]]],
    ["insertion at end", "a\nb\n", "a\nb\nX\n", [[2, 2, 2, 3]]],
    ["deletion only", "a\nb\nc\n", "a\nc\n", [[1, 2, 1, 1]]],
    ["multiple separated hunks", "a\nb\nc\nd\ne\n", "A\nb\nc\nd\nE\n", [[0, 1, 0, 1], [4, 5, 4, 5]]],
    ["missing final newline gains one line", "a\nb", "a\nb\nc", [[1, 2, 1, 3]]],
    ["CRLF line-ending change is raw evidence", "a\nb\n", "a\r\nb\n", [[0, 1, 0, 1]]],
  ])("%s", (_name, base, cur, expected) => {
    expect(shape(diffLines(L(base), L(cur)).hunks)).toEqual(expected);
  });

  it("copying an existing line into a new block marks only the new lines (Keşfet example — raw evidence only)", () => {
    const base = "<button>Keşfet</button>\n";
    const cur = '<button>Keşfet</button>\n<div class="campaign">\n  <button>Keşfet</button>\n</div>\n';
    expect(shape(diffLines(L(base), L(cur)).hunks)).toEqual([[1, 1, 1, 4]]);
  });

  it("repeated identical lines are aligned deterministically", () => {
    const a = diffLines(L("x\nx\nx\n"), L("x\nx\nx\nx\n"));
    const b = diffLines(L("x\nx\nx\n"), L("x\nx\nx\nx\n"));
    expect(a).toEqual(b);
    expect(a.hunks).toHaveLength(1);
  });

  it("formatting-only and moved lines produce raw changed ranges (semantic filtering is extraction)", () => {
    expect(diffLines(L("<p>a</p>\n"), L("  <p>a</p>\n")).hunks).toHaveLength(1);
    expect(diffLines(L("a\nb\nc\n"), L("b\nc\na\n")).hunks.length).toBeGreaterThan(0);
  });

  it("applying the hunks to the baseline always reproduces the current lines (fuzz)", () => {
    let seed = 42;
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    for (let t = 0; t < 400; t += 1) {
      const gen = () => Array.from({ length: Math.floor(rand() * 15) }, () => "abcd"[Math.floor(rand() * 4)] + "\n");
      const A = gen();
      const B = gen();
      const { hunks, precision } = diffLines(A, B);
      expect(precision).toBe("exact");
      const out: string[] = [];
      let ai = 0;
      for (const h of hunks) {
        expect(A.slice(ai, h.baseStart)).toEqual(B.slice(out.length, out.length + (h.baseStart - ai)));
        out.push(...A.slice(ai, h.baseStart), ...B.slice(h.curStart, h.curEnd));
        ai = h.baseEnd;
      }
      out.push(...A.slice(ai));
      expect(out).toEqual(B);
    }
  });

  it("reports coarse precision instead of approximating when the edit distance bound is exceeded", () => {
    const base = Array.from({ length: 300 }, (_, i) => `a${i}\n`);
    const cur = Array.from({ length: 300 }, (_, i) => `b${i}\n`);
    const r = diffLines(base, cur, 100);
    expect(r.precision).toBe("coarse");
    expect(shape(r.hunks)).toEqual([[0, 300, 0, 300]]);
  });
});

describe("source decoding (no normalization)", () => {
  it("handles UTF-8 BOM, Turkish characters, CRLF, mixed EOL and missing final newline", () => {
    const bom = decodeSource(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("Şçğ\r\nİı\r\n")]));
    expect(bom).toMatchObject({ ok: true, bom: true, eol: "crlf", finalNewline: true, text: "Şçğ\r\nİı\r\n" });
    expect(decodeSource(Buffer.from("a\nb\r\nc"))).toMatchObject({ ok: true, eol: "mixed", finalNewline: false });
    expect(decodeSource(Buffer.from("tek satır"))).toMatchObject({ ok: true, eol: "none" });
    expect(decodeSource(Buffer.from([0x61, 0x00]))).toEqual({ ok: false, reason: "BINARY" });
    expect(decodeSource(Buffer.from([0xc3, 0x28]))).toEqual({ ok: false, reason: "UNSUPPORTED_ENCODING" });
  });

  it("hashes raw bytes and gives UTF-16 line offsets relative to the decoded text", () => {
    const a = decodeSource(Buffer.from("x\n"));
    const b = decodeSource(Buffer.from("x\r\n"));
    expect(a.ok && b.ok && a.sha256 !== b.sha256).toBe(true);
    expect(lineStartOffsets(L("ab\nçd\n"))).toEqual([0, 3, 6]);
  });

  it("never alters undecodable Git paths silently", () => {
    expect(decodePath(Buffer.from("Ürün.html"))).toBe("Ürün.html");
    expect(decodePath(Buffer.from([0x61, 0xff]))).toBe("<non-utf8:61ff>");
  });
});

describe("path policy and filesystem boundary", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });
  const policy = { sourceExtensions: [".html", ".tsx"], excludedDirectories: ["node_modules", "dist"], maxFileBytes: 1000 };

  it("rejects absolute, traversal, .git and control-character paths", () => {
    for (const p of ["/etc/passwd", "../x.html", "a/../../x.html", "a//b.html", "./a.html", ".git/config", "a/.git/x", "C:\\x.html", "a\nb.html"]) {
      expect(relativePathProblem(p), p).toBe("UNSAFE_PATH");
    }
    expect(relativePathProblem("src/Ürün Kartı.html")).toBeNull();
  });

  it("classifies by path before any read", () => {
    expect(pathExclusion("node_modules/x/a.html", policy)).toBe("EXCLUDED_DIRECTORY");
    expect(pathExclusion("config/.env.production", policy)).toBe("SECRET_OR_CREDENTIAL_FILE");
    expect(pathExclusion("certs/server.key", policy)).toBe("SECRET_OR_CREDENTIAL_FILE");
    expect(pathExclusion("yarn.lock", policy)).toBe("LOCKFILE");
    expect(pathExclusion("a.bundle.js", { ...policy, sourceExtensions: [".js"] })).toBe("MINIFIED_OR_GENERATED");
    expect(pathExclusion("img.png", policy)).toBe("UNSUPPORTED_FILE_TYPE");
    expect(pathExclusion("src/App.tsx", policy)).toBeNull();
  });

  it("containment is immune to sibling-prefix tricks", () => {
    expect(isInside("/projects/atlas", "/projects/atlas-backup/a.html")).toBe(false);
    expect(isInside("/projects/atlas", "/projects/atlas/a.html")).toBe(true);
    expect(isInside("/projects/atlas", "/projects/atlas")).toBe(false);
  });

  it("safe read refuses symlinks (file and parent), directories, FIFOs and oversize files", async () => {
    const root = makeTempDir("lmcp-safe-");
    const outside = makeTempDir("lmcp-outside-");
    dirs.push(root, outside);
    writeFileSync(join(outside, "secret.html"), "outside");
    writeFileSync(join(root, "ok.html"), "<p>ok</p>");
    writeFileSync(join(root, "big.html"), "x".repeat(2000));
    mkdirSync(join(root, "dir.html"));
    symlinkSync(join(outside, "secret.html"), join(root, "link.html"));
    symlinkSync(outside, join(root, "linkdir"));
    expect(await safeReadRepoFile(root, "ok.html", 1000)).toMatchObject({ ok: true });
    expect(await safeReadRepoFile(root, "link.html", 1000)).toMatchObject({ ok: false, reason: "SYMLINK" });
    expect(await safeReadRepoFile(root, "linkdir/secret.html", 1000)).toMatchObject({ ok: false, reason: "SYMLINK" });
    expect(await safeReadRepoFile(root, "dir.html", 1000)).toMatchObject({ ok: false, reason: "NOT_REGULAR_FILE" });
    expect(await safeReadRepoFile(root, "big.html", 1000)).toMatchObject({ ok: false, reason: "FILE_TOO_LARGE" });
    expect(await safeReadRepoFile(root, "missing.html", 1000)).toMatchObject({ ok: false, reason: "MISSING" });
    if (process.platform !== "win32") {
      execFileSync("mkfifo", [join(root, "pipe.html")]);
      expect(await safeReadRepoFile(root, "pipe.html", 1000)).toMatchObject({ ok: false, reason: "NOT_REGULAR_FILE" });
    }
  });
});
