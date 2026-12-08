import { describe, expect, it } from "vitest";
import { compareProfiles, computeProfileFingerprint, createProfileStore, type ProfileEvidence, type ProfileInternals } from "../../src/intel/profile.js";

function evidence(inputs: ProfileEvidence["inputs"] = [{ path: "locales/tr.json", category: "resource", sha256: "a".repeat(64) }]): ProfileEvidence {
  return {
    repository: { root: "/repo", commonDir: "/repo/.git", worktreeKind: "main", objectFormat: "sha1" },
    baseline: { headOid: "d".repeat(40), branch: "main", detached: false },
    scope: { scopeId: "s", rootScopeId: "s", fingerprint: "f", eligibleFiles: ["a.tsx"] },
    inventory: { enumerated: 3, relevantRead: 1, byCategory: { resource: 1 }, notRelevant: { excludedDirectory: 0, lockfile: 0, otherFileTypes: 2 }, excluded: [], deletedInWorkingTree: 0 },
    rules: [],
    ruleApplicability: [],
    repositoryWideConstraints: [],
    frameworks: { applications: [], configFiles: [], installedVersionsVerified: false, extractionSupport: "html@1; vue-sfc@1", mechanisms: [], nuxt: [] },
    localization: { mechanismsUsed: [], helperBindings: [], separators: { i18nextNs: [":"], i18nextKey: ["."], provenance: "NOT_APPLICABLE", nextIntlNs: false }, configs: [], heuristicGroups: [], runtimeMessages: { count: 0, loaders: [] } },
    inferred: { provenance: "INFERRED_FROM_EXISTING_KEYS (observational, not enforced)", sampleSize: 0, segmentCaseStyles: {}, separators: {}, depth: {}, topLevelSegments: [], interpolation: { doubleBrace: 0, singleBrace: 0, printf: 0, nestedT: 0 }, pluralSuffixKeys: 0 },
    conventionConflicts: [],
    coverage: { status: "UNSUPPORTED", inventoryEnumeration: "COMPLETE", supportedFileProcessing: "COMPLETE", patternRecognition: "INCOMPLETE", uniqueness: "NOT_ESTABLISHED", reasons: [], messageSources: { repositoryLocal: "NONE_FOUND", runtimeLoading: "NOT_DETECTED", remoteApiChecked: false, remote: "NOT_CHECKED" }, counts: {} as never },
    indexDigest: "i".repeat(64),
    warnings: [],
    inputs,
  };
}
const internals = { index: {} as never, statusRawSha256: "x", stats: [] } satisfies ProfileInternals;

describe("REQ-KEY-016 server-owned profile store", () => {
  it("deterministic fingerprints, distinct random IDs, deep-frozen profiles", () => {
    const store = createProfileStore({ maxProfiles: 4, ttlMs: 60_000 });
    const a = store.create(evidence(), internals);
    const b = store.create(evidence(), internals);
    expect(a.profileId).not.toBe(b.profileId);
    expect(a.fingerprint).toBe(b.fingerprint);
    expect(a.fingerprint).toBe(computeProfileFingerprint(a));
    expect(Object.isFrozen(a) && Object.isFrozen(a.inputs) && Object.isFrozen(a.inputs[0])).toBe(true);
    expect(() => {
      (a.inputs as Array<{ sha256: string }>)[0]!.sha256 = "tampered";
    }).toThrow(TypeError);
    expect(store.create(evidence([{ path: "x.json", category: "resource", sha256: "b".repeat(64) }]), internals).fingerprint).not.toBe(a.fingerprint);
  });

  it("bounded retention, expiry, malformed and unknown IDs", () => {
    let t = 0;
    const store = createProfileStore({ maxProfiles: 2, ttlMs: 1_000, now: () => t });
    const first = store.create(evidence(), internals);
    store.create(evidence(), internals);
    store.create(evidence(), internals);
    expect(store.size()).toBe(2);
    expect(store.lookup(first.profileId)).toEqual({ ok: false, reason: "EXPIRED" });
    const live = store.create(evidence(), internals);
    t = 5_000;
    expect(store.lookup(live.profileId)).toEqual({ ok: false, reason: "EXPIRED" });
    expect(store.lookup("not-an-id")).toEqual({ ok: false, reason: "MALFORMED_ID" });
    expect(store.lookup("aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee")).toEqual({ ok: false, reason: "UNKNOWN_PROFILE" });
  });

  it("invalidation is sticky per profile", () => {
    const store = createProfileStore({ maxProfiles: 4, ttlMs: 60_000 });
    const p = store.create(evidence(), internals);
    expect(store.invalidation(p.profileId)).toBeNull();
    store.invalidate(p.profileId, [{ code: "RELEVANT_FILE_CHANGED", detail: "x" }]);
    store.invalidate(p.profileId, []);
    expect(store.invalidation(p.profileId)?.reasons).toEqual([{ code: "RELEVANT_FILE_CHANGED", detail: "x" }]);
  });

  it("full comparison reports added, removed and changed inputs plus integrity failures", () => {
    const store = createProfileStore({ maxProfiles: 4, ttlMs: 60_000 });
    const p = store.create(evidence([{ path: "a.json", category: "resource", sha256: "1" }, { path: "b.json", category: "resource", sha256: "2" }]), internals);
    const fresh = evidence([{ path: "a.json", category: "resource", sha256: "9" }, { path: "c.json", category: "resource", sha256: "3" }]);
    expect(compareProfiles(p, fresh).map((r) => `${r.code}:${(r.paths ?? []).join(",")}`)).toEqual(["RELEVANT_FILE_ADDED:c.json", "RELEVANT_FILE_REMOVED:b.json", "RELEVANT_FILE_CHANGED:a.json"]);
    expect(compareProfiles({ ...p, fingerprint: "0".repeat(64) }, evidence(p.inputs)).map((r) => r.code)).toContain("INTEGRITY_FAILURE");
  });
});
