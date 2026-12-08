import { describe, expect, it } from "vitest";
import type { DraftCandidate, DraftEvidence } from "../../src/draft/model.js";
import { createDraftStore } from "../../src/draft/store.js";
import type { ValidationOutput } from "../../src/draft/validate.js";

function cand(id: string, tr: string): DraftCandidate {
  return {
    candidateId: id,
    candidateFingerprint: `fp-${tr}`,
    path: "app/A.vue",
    adapter: "vue-sfc@1",
    classification: "ADDED",
    kind: "text",
    element: "p",
    attribute: null,
    tr,
    source: { raw: tr, decoded: tr, display: tr, hasEntities: false, preformatted: false, baselineValue: null, range: { start: 0, end: 1, startLine: 1, startColumn: 1, endLine: 1, endColumn: 2, byteStart: 0, byteEnd: 1 }, sourceSha256: "s" },
    language: "LIKELY_TURKISH",
    trReview: [],
    context: { component: "A", featureHints: [], application: null, frameworks: [], purpose: "text (p)", element: "p", attribute: null, ancestry: "p", sourceExcerpt: "", existingKeysNearby: [], applicableRules: [] },
  };
}

function evidence(root = "/repo", ids = ["c1", "c2"]): DraftEvidence {
  return {
    repository: { root, commonDir: `${root}/.git` },
    baseline: { headOid: "a".repeat(40) },
    extraction: { extractionId: "e1", rootExtractionId: "e1", fingerprint: "ef", coverage: "COMPLETE", consumptionMode: "COMPLETE_FOR_SUPPORTED_FILES", outcome: "PROCESSED_COMPLETE" },
    scope: { scopeId: "s1", fingerprint: "sf" },
    profile: { profileId: "p1", fingerprint: "pf", inputsDigest: "pd" },
    candidates: ids.map((id, i) => cand(id, i === 0 ? "Keşfet" : "Ücretsiz Kargo")),
    rules: [],
    conventions: { provenance: "x", segmentCaseStyles: {}, separators: {}, topLevelSegments: [] },
    keyIndex: { coverage: "COMPLETE_FOR_SUPPORTED_PATTERNS", reasons: [], messageSources: { repositoryLocal: "NONE_FOUND", runtimeLoading: "NOT_DETECTED", remoteApiChecked: false, remote: "NOT_CHECKED" } },
    baselineKeyEvidence: { status: "NOT_APPLICABLE", filesRead: 0, keys: 0, unreadable: [] },
    restrictions: { partialExtraction: false, acknowledgementRequired: false, rules: [] },
  };
}

function validated(d: { entries: readonly { candidateId: string }[] }, candidateId: string, key: string): ValidationOutput {
  const entries = d.entries.map((e) => (e.candidateId === candidateId ? { ...e, status: "LOCALLY_VALIDATED" as const, key, en: "X", reservation: "HELD" as const, proposedInRevision: 2 } : { ...e })) as ValidationOutput["entries"];
  return { entries, reserve: [{ folded: key.toLowerCase(), key, candidateId }], release: [], results: [] };
}

describe("REQ-TR-009 server-owned drafts and same-session reservations (PHASE 05)", () => {
  it("creates frozen revision 1; commits produce new immutable revisions; stale revisions cannot commit", () => {
    const store = createDraftStore({ maxDrafts: 4, ttlMs: 60_000, maxReservations: 10 });
    const d1 = store.create(evidence(), { baselineIndex: null });
    expect(d1).toMatchObject({ revision: 1, status: "AWAITING_PROPOSALS", parentFingerprint: null, counts: { AWAITING_PROPOSAL: 2, candidates: 2 } });
    expect(Object.isFrozen(d1) && Object.isFrozen(d1.entries[0])).toBe(true);
    const d2 = store.commit(d1, validated(d1, "c1", "a.b.c"));
    expect(d2).toMatchObject({ revision: 2, status: "INCOMPLETE", parentFingerprint: d1.fingerprint });
    expect(d2?.fingerprint).not.toBe(d1.fingerprint);
    expect(d1.entries[0]?.status).toBe("AWAITING_PROPOSAL"); // old revision unchanged
    expect(store.commit(d1, validated(d1, "c2", "a.b.d"))).toBeNull(); // stale revision
    expect(store.lookup(d1.draftId)).toMatchObject({ ok: true, draft: { revision: 2 } });
  });

  it("deterministic fingerprints: identical evidence and proposals give identical content identity despite random IDs and times", () => {
    let t = 0;
    const a = createDraftStore({ maxDrafts: 4, ttlMs: 60_000, maxReservations: 10, now: () => t });
    const x = a.create(evidence("/r", ["c1", "c2"]), { baselineIndex: null });
    t = 5_000;
    const y = a.create(evidence("/r", ["k1", "k2"]), { baselineIndex: null });
    expect(x.draftId).not.toBe(y.draftId);
    expect(x.fingerprint).toBe(y.fingerprint);
    const x2 = a.commit(x, validated(x, "c1", "a.b.c"));
    a.invalidate(x.draftId, [{ code: "T", detail: "t" }]); // release so the second draft may reserve the same key
    const y2 = a.commit(y, validated(y, "k1", "a.b.c"));
    expect(x2?.fingerprint).toBe(y2?.fingerprint);
  });

  it("reservations are per repository, released on replacement, invalidation and expiry; capacity is reported", () => {
    let t = 0;
    const store = createDraftStore({ maxDrafts: 4, ttlMs: 1_000, maxReservations: 3, now: () => t });
    const d = store.create(evidence("/repo"), { baselineIndex: null });
    const other = store.create(evidence("/other"), { baselineIndex: null });
    store.commit(d, validated(d, "c1", "a.b.c"));
    expect(store.holderOf(d, "a.b.c")).toEqual({ draftId: d.draftId, candidateId: "c1" });
    expect(store.holderOf(other, "a.b.c")).toBeNull(); // repository isolation
    expect(store.freeCapacity()).toBe(2);
    const cur = (store.lookup(d.draftId) as { ok: true; draft: typeof d }).draft;
    store.commit(cur, { ...validated(cur, "c1", "a.b.e"), release: ["a.b.c"] });
    expect(store.holderOf(d, "a.b.c")).toBeNull();
    expect(store.holderOf(d, "a.b.e")?.candidateId).toBe("c1");
    store.invalidate(d.draftId, [{ code: "SOURCE_CHANGED", detail: "x" }]);
    expect(store.holderOf(d, "a.b.e")).toBeNull();
    expect(store.invalidation(d.draftId)?.reasons[0]?.code).toBe("SOURCE_CHANGED");
    const cur2 = (store.lookup(d.draftId) as { ok: true; draft: typeof d }).draft;
    expect(store.commit(cur2, validated(cur2, "c2", "a.b.f"))).toBeNull(); // invalidated drafts never commit
    const o2 = store.commit(other, validated(other, "c1", "x.y.z"));
    expect(o2).not.toBeNull();
    t = 5_000;
    expect(store.lookup(other.draftId)).toEqual({ ok: false, reason: "EXPIRED" });
    expect(store.reservationCount()).toBe(0);
  });

  it("bounded retention and malformed/unknown IDs", () => {
    const store = createDraftStore({ maxDrafts: 2, ttlMs: 60_000, maxReservations: 10 });
    const first = store.create(evidence(), { baselineIndex: null });
    store.create(evidence(), { baselineIndex: null });
    store.create(evidence(), { baselineIndex: null });
    expect(store.size()).toBe(2);
    expect(store.lookup(first.draftId)).toEqual({ ok: false, reason: "EXPIRED" });
    expect(store.lookup("nope")).toEqual({ ok: false, reason: "MALFORMED_ID" });
    expect(store.lookup("aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee")).toEqual({ ok: false, reason: "UNKNOWN_DRAFT" });
  });
});
