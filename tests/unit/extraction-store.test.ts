import { describe, expect, it } from "vitest";
import type { Candidate, ExtractionEvidence } from "../../src/extract/engine.js";
import { computeExtractionFingerprint, createExtractionStore } from "../../src/extract/store.js";

function candidate(n: number): Candidate {
  return {
    candidateId: "",
    fingerprint: `f${n}`,
    path: "a.html",
    adapter: "html@1",
    classification: "ADDED",
    kind: "text",
    element: "p",
    attribute: null,
    ancestry: "p",
    raw: "Keşfet",
    rawSha256: "r",
    value: "Keşfet",
    display: "Keşfet",
    baselineValue: null,
    leadingWhitespace: "",
    trailingWhitespace: "",
    preformatted: false,
    hasEntities: false,
    range: { start: n * 10, end: n * 10 + 6, startLine: n + 1, startColumn: 4, endLine: n + 1, endColumn: 10, byteStart: n * 10, byteEnd: n * 10 + 7 },
    readSpan: { start: n * 10, end: n * 10 + 6 },
    sourceSha256: "s",
    baseline: { path: null, blobOid: null, sha256: null },
    authorizingRange: { kind: "added", startLine: n, endLine: n + 1 },
    language: "LIKELY_TURKISH",
    languageReview: false,
    ruleRefs: [],
    localizationEvidence: { mechanisms: [], frameworks: [] },
    replacementContext: { kind: "html-text", element: "p", attribute: null, quote: null, outerQuote: null },
    warnings: [],
  };
}

function evidence(scopeId = "s1", profileId = "p1"): ExtractionEvidence {
  return {
    repository: { root: "/repo", commonDir: "/repo/.git" },
    baseline: { headOid: "a".repeat(40), branch: "main" },
    scope: { scopeId, rootScopeId: scopeId, fingerprint: "sf" },
    profile: { profileId, fingerprint: `pf-${profileId}`, inputsDigest: "pd" },
    adapters: [{ id: "html", version: 1 }],
    files: [],
    candidates: [candidate(0), candidate(1)],
    exclusions: [],
    exclusionsTruncated: false,
    counts: { candidates: 2 },
    coverage: { status: "COMPLETE", requiresReview: false, reasons: [] },
    inputs: [{ path: "a.html", role: "eligible", currentSha256: "s", baselineSha256: null }],
    warnings: [],
    consumption: { mode: "COMPLETE_FOR_SUPPORTED_FILES", candidatesOnly: true, rules: [] },
    outcome: { status: "PROCESSED_COMPLETE", eligibleFiles: 1, supportedFiles: 1, processedFiles: 1, detail: "" },
    vue: null,
  };
}

describe("PHASE 04 extraction snapshot store (EXTRACTION_POLICY §9)", () => {
  it("random extraction and candidate IDs; deterministic ID-free fingerprint; deep freeze", () => {
    const store = createExtractionStore({ maxExtractions: 4, ttlMs: 60_000 });
    const a = store.create(evidence());
    const b = store.create(evidence("s2", "p2"));
    expect(a.extractionId).not.toBe(b.extractionId);
    expect(a.candidates[0]!.candidateId).not.toBe(b.candidates[0]!.candidateId);
    expect(new Set(a.candidates.map((c) => c.candidateId)).size).toBe(2);
    expect(a.fingerprint).toBe(b.fingerprint); // same evidence, different random handles
    expect(a.fingerprint).toBe(computeExtractionFingerprint(a));
    expect(Object.isFrozen(a) && Object.isFrozen(a.candidates[0]) && Object.isFrozen(a.candidates[0]!.range)).toBe(true);
    expect(() => {
      (a.candidates).push(candidate(9));
    }).toThrow(TypeError);
  });

  it("narrowing keeps candidate identities, records removals and shares the family's sticky invalidation", () => {
    const store = createExtractionStore({ maxExtractions: 4, ttlMs: 60_000 });
    const parent = store.create(evidence());
    const child = store.narrow(parent, new Set([parent.candidates[1]!.candidateId]));
    expect(child.candidates).toEqual([parent.candidates[1]]);
    expect(child).toMatchObject({ parentExtractionId: parent.extractionId, rootExtractionId: parent.extractionId, narrowing: { parentFingerprint: parent.fingerprint, removedCandidateIds: [parent.candidates[0]!.candidateId] } });
    expect(child.fingerprint).not.toBe(parent.fingerprint);
    store.invalidate(child, [{ code: "SOURCE_CHANGED", detail: "x" }]);
    expect(store.invalidation(parent)?.reasons[0]?.code).toBe("SOURCE_CHANGED");
  });

  it("bounded retention, expiry, malformed and unknown IDs", () => {
    let t = 0;
    const store = createExtractionStore({ maxExtractions: 2, ttlMs: 1_000, now: () => t });
    const first = store.create(evidence());
    store.create(evidence());
    store.create(evidence());
    expect(store.size()).toBe(2);
    expect(store.lookup(first.extractionId)).toEqual({ ok: false, reason: "EXPIRED" });
    const live = store.create(evidence());
    t = 5_000;
    expect(store.lookup(live.extractionId)).toEqual({ ok: false, reason: "EXPIRED" });
    expect(store.lookup("nope")).toEqual({ ok: false, reason: "MALFORMED_ID" });
    expect(store.lookup("aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee")).toEqual({ ok: false, reason: "UNKNOWN_EXTRACTION" });
  });
});
