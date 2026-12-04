import { describe, expect, it } from "vitest";
import type { ScopeEvidence, ScopeFile } from "../../src/scope/scope-engine.js";
import { canonicalJson, compareWithFresh, computeFingerprint, createScopeStore } from "../../src/scope/scope-store.js";

function file(path: string, sha = "a".repeat(64)): ScopeFile {
  return {
    path,
    baselinePath: path,
    classification: "modified",
    renameScore: null,
    provenance: { staged: false, unstaged: true, untracked: false },
    baseline: { blobOid: "b".repeat(40), sha256: "c".repeat(64), mode: "100644" },
    current: { sha256: sha, byteSize: 10, lineCount: 1, encoding: "utf-8", bom: false, eol: "lf", finalNewline: true },
    ranges: [{ kind: "modified", startLine: 0, endLine: 1, startOffset: 0, endOffset: 10, baseStartLine: 0, baseEndLine: 1 }],
    deletions: [],
    precision: "exact",
    wholeFile: false,
    renameDetection: null,
    copySource: null,
  };
}

function evidence(files: ScopeFile[] = [file("a.html"), file("b.html")]): ScopeEvidence {
  return {
    repository: { root: "/repo", commonDir: "/repo/.git", worktreeKind: "main", objectFormat: "sha1" },
    baseline: { mode: "WORKING_TREE_VS_HEAD", headOid: "d".repeat(40), branch: "main", detached: false },
    indexIdentity: "e".repeat(64),
    inventory: files.map((f) => ({ path: f.path, classification: f.classification })),
    files,
    excluded: [],
    warnings: [],
  };
}

describe("scope snapshots (GIT_SCOPE_POLICY §9)", () => {
  it("canonical JSON is key-order independent", () => {
    expect(canonicalJson({ b: 1, a: [{ d: 2, c: 3 }] })).toBe(canonicalJson({ a: [{ c: 3, d: 2 }], b: 1 }));
  });

  it("identical evidence ⇒ identical fingerprint, distinct random scope IDs; different content ⇒ different fingerprint", () => {
    const store = createScopeStore({ maxScopes: 8, ttlMs: 60_000 });
    const a = store.create(evidence());
    const b = store.create(evidence());
    expect(a.scopeId).not.toBe(b.scopeId);
    expect(a.fingerprint).toBe(b.fingerprint);
    expect(a.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    const c = store.create(evidence([file("a.html", "f".repeat(64)), file("b.html")]));
    expect(c.fingerprint).not.toBe(a.fingerprint);
  });

  it("snapshots are deeply immutable", () => {
    const store = createScopeStore({ maxScopes: 8, ttlMs: 60_000 });
    const s = store.create(evidence());
    expect(Object.isFrozen(s)).toBe(true);
    expect(() => {
      (s.files[0] as { path: string }).path = "evil.html";
    }).toThrow();
    expect(() => (s.files).push(file("x.html"))).toThrow();
  });

  it("lookup fails closed for malformed, unknown and expired IDs; storage is bounded", () => {
    let now = 0;
    const store = createScopeStore({ maxScopes: 2, ttlMs: 1000, now: () => now });
    const s = store.create(evidence());
    expect(store.lookup("latest")).toEqual({ ok: false, reason: "MALFORMED_ID" });
    expect(store.lookup("aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee")).toEqual({ ok: false, reason: "UNKNOWN_SCOPE" });
    now = 1000;
    expect(store.lookup(s.scopeId)).toEqual({ ok: false, reason: "EXPIRED" });
    now = 0;
    const a = store.create(evidence());
    store.create(evidence());
    store.create(evidence());
    expect(store.size()).toBe(2);
    expect(store.lookup(a.scopeId).ok).toBe(false);
  });

  it("narrowing keeps a subset with identical file evidence, records provenance and gets its own identity", () => {
    const store = createScopeStore({ maxScopes: 8, ttlMs: 60_000 });
    const parent = store.create(evidence());
    const child = store.narrow(parent, new Set(["b.html"]));
    expect(child.files.map((f) => f.path)).toEqual(["b.html"]);
    expect(child.files[0]).toEqual(parent.files[1]);
    expect(child.excluded).toEqual([{ path: "a.html", baselinePath: "a.html", classification: "modified", reason: "NARROWED_OUT" }]);
    expect(child).toMatchObject({ parentScopeId: parent.scopeId, rootScopeId: parent.scopeId, narrowing: { parentFingerprint: parent.fingerprint, removedPaths: ["a.html"] } });
    expect(child.baseline).toEqual(parent.baseline);
    expect(child.fingerprint).not.toBe(parent.fingerprint);
    expect(computeFingerprint(child)).toBe(child.fingerprint);
    expect(parent.files).toHaveLength(2);
  });

  it("comparison reports each invalidation reason precisely", () => {
    const store = createScopeStore({ maxScopes: 8, ttlMs: 60_000 });
    const s = store.create(evidence());
    expect(compareWithFresh(s, evidence())).toEqual([]);
    const changed = evidence([file("a.html", "9".repeat(64)), file("b.html")]);
    changed.baseline = { ...changed.baseline, headOid: "1".repeat(40), branch: "other" };
    changed.indexIdentity = "2".repeat(64);
    changed.inventory = [...changed.inventory, { path: "new.html", classification: "untracked" }];
    const codes = compareWithFresh(s, changed).map((r) => r.code);
    expect(codes).toEqual(["HEAD_CHANGED", "BRANCH_CHANGED", "INDEX_CHANGED", "INVENTORY_CHANGED", "FILE_CONTENT_CHANGED"]);
    const gone = evidence([file("a.html")]);
    expect(compareWithFresh(s, gone).map((r) => r.code)).toEqual(["INVENTORY_CHANGED", "FILE_NO_LONGER_ELIGIBLE"]);
  });
});
