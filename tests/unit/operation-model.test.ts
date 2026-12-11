import { describe, expect, it } from "vitest";
import { createRepositoryCoordinator } from "../../src/operation/coordinator.js";
import { classifyStoredManifests, createManifestStore, MANIFEST_MAX_BYTES, parseManifest, serializeManifest, type OperationManifest } from "../../src/operation/manifest.js";
import { allowedTransition, OPERATION_STATES, TERMINAL_STATES, TRANSITIONS } from "../../src/operation/model.js";
import { analyzeBulkUpsertResponse } from "../../src/api/bulkupsert-response.js";
import { recordResponse } from "../../src/operation/lifecycle.js";
import { createOperationStore, type ExpectedRecord, type OperationIdentity } from "../../src/operation/store.js";

const H = "a".repeat(64);
const expected: ExpectedRecord[] = ["k.a.one", "k.a.two", "k.a.three"].flatMap((key) =>
  [
    [1, 1],
    [2, 3],
  ].map(([tenantId, storeId]) => ({ key, tenantId: tenantId as number, storeId: storeId as number, tr: `TR ${key}`, en: `EN ${key}` })),
);
/** Owner-shaped bulkupsert response (two languages: synthetic) for the given expected records. */
const response = (rows: ExpectedRecord[], isSuccess: unknown = true) => JSON.stringify({ data: { upsertedDataList: rows.map((e) => ({ key: e.key, storeId: e.storeId, tenantId: e.tenantId, createTime: "0001-01-01T00:00:00", lastModifiedId: 0, tags: ["atlas"], values: [{ value: e.tr, languageCode: "tr", id: "x" }, { value: e.en, languageCode: "en", id: "y" }], id: "z" })) }, isSuccess });
const withTags = expected.map((e) => ({ ...e, tags: ["atlas"] }));
const identity: OperationIdentity = {
  repository: { root: "/r", commonDir: "/r/.git", name: "r" },
  scope: { scopeId: "s", fingerprint: "f" },
  profile: { profileId: "p", fingerprint: "f" },
  extraction: { extractionId: "e", fingerprint: "f", coverage: "COMPLETE" },
  draft: { draftId: "d", revision: 2, fingerprint: "f" },
  payloadPlan: { planId: "plan-1", fingerprint: "pf", sha256: H },
  workflowMode: "MANUAL_EXPORT",
  candidateIds: ["c1"],
  brands: [{ id: "beymen", tenantId: 1, storeId: 1 }],
  tags: ["atlas"],
  destination: null,
  replacementPlan: null,
  reviewRequirements: [],
};

describe("REQ-REC-007 operation state machine (explicit transitions, evidence, terminal states)", () => {
  it("AC-135 allows only listed transitions with the right evidence; terminal states have none; response-confirmed states replace remote verification", () => {
    expect(allowedTransition("PREPARED", "EXPORTED", { kind: "EXPORT_OBSERVED" })).toBe(true);
    expect(allowedTransition("PREPARED", "DIRECT_RESPONSE_CONFIRMED", { kind: "SUBMISSION_RESULT", classification: "UPSERT_CONFIRMED", mutationOutcome: "CONFIRMED" })).toBe(false); // only after SUBMISSION_IN_PROGRESS
    expect(allowedTransition("EXPORTED", "SUBMISSION_IN_PROGRESS", { kind: "API_AUTHORIZATION_CONSUMED" })).toBe(false); // no duplicate submission after export
    expect(allowedTransition("EXPORTED", "STALE", { kind: "EVIDENCE_STALE", reasons: [] })).toBe(false); // an exported payload keeps its record
    expect(allowedTransition("EXPORTED", "MANUAL_RESPONSE_CONFIRMED", { kind: "MANUAL_RESPONSE", outcome: "CONFIRMED" })).toBe(true);
    expect(allowedTransition("EXPORTED", "DIRECT_RESPONSE_CONFIRMED", { kind: "MANUAL_RESPONSE", outcome: "CONFIRMED" })).toBe(false); // a pasted response is never "direct"
    expect(allowedTransition("SUBMISSION_IN_PROGRESS", "DIRECT_RESPONSE_CONFIRMED", { kind: "SUBMISSION_RESULT", classification: "UPSERT_CONFIRMED", mutationOutcome: "CONFIRMED" })).toBe(true);
    expect(allowedTransition("SUBMISSION_IN_PROGRESS", "DIRECT_RESPONSE_CONFIRMED", { kind: "SUBMISSION_RESULT", classification: "INCOMPLETE_RESPONSE", mutationOutcome: "PARTIAL" })).toBe(false);
    expect(allowedTransition("REMOTE_PARTIAL", "REPLACEMENT_IN_PROGRESS", { kind: "REPLACEMENT_AUTHORIZATION_CONSUMED" })).toBe(false); // partial never enables replacement
    expect(allowedTransition("REMOTE_OUTCOME_UNKNOWN", "SUBMISSION_IN_PROGRESS", { kind: "API_AUTHORIZATION_CONSUMED" })).toBe(false); // no automatic retry
    expect(allowedTransition("REMOTE_OUTCOME_UNKNOWN", "MANUAL_RESPONSE_CONFIRMED", { kind: "MANUAL_RESPONSE", outcome: "CONFIRMED" })).toBe(true);
    expect(allowedTransition("DIRECT_RESPONSE_CONFIRMED", "REPLACEMENT_IN_PROGRESS", { kind: "REPLACEMENT_AUTHORIZATION_CONSUMED" })).toBe(true);
    expect(allowedTransition("DIRECT_RESPONSE_CONFIRMED", "BLOCKED", { kind: "EVIDENCE_STALE", reasons: [] })).toBe(false); // a stale diff keeps the API result
    expect(allowedTransition("REPLACEMENT_IN_PROGRESS", "COMPLETED", { kind: "WRITER_REPORT", status: "PARTIAL", written: 1 })).toBe(false);
    expect(allowedTransition("REPLACEMENT_IN_PROGRESS", "BLOCKED", { kind: "WRITER_REPORT", status: "FAILED_BEFORE_WRITE", written: 0 })).toBe(true);
    for (const t of TERMINAL_STATES) expect(TRANSITIONS[t]).toEqual([]);
    expect(OPERATION_STATES).toHaveLength(13);
    expect(OPERATION_STATES).not.toContain("REMOTE_CONFLICT");
  });

  it("the store rejects impossible transitions, never repeats a mutation transition, records history and keeps identity and payload frozen", () => {
    const store = createOperationStore({ maxOperations: 4, ttlMs: 60_000 });
    const c = store.create(identity, { json: "[]", sha256: H, records: expected });
    if (!c.ok) throw new Error("x");
    const id = c.operation.operationId;
    expect(store.transition(id, "COMPLETED", { kind: "CANCEL_REQUEST" })).toMatchObject({ ok: false });
    expect(store.transition(id, "SUBMISSION_IN_PROGRESS", { kind: "API_AUTHORIZATION_CONSUMED" }).ok).toBe(true);
    expect(store.transition(id, "REMOTE_OUTCOME_UNKNOWN", { kind: "SUBMISSION_RESULT", classification: "TIMEOUT", mutationOutcome: "UNKNOWN" }).ok).toBe(true);
    expect(c.operation.history.map((x) => `${x.from}>${x.to}`)).toEqual(["PREPARED>SUBMISSION_IN_PROGRESS", "SUBMISSION_IN_PROGRESS>REMOTE_OUTCOME_UNKNOWN"]);
    expect(Object.isFrozen(c.operation.identity) && Object.isFrozen(c.operation.payload)).toBe(true);
    // Non-repeatable: even a hypothetical path back could never enter SUBMISSION_IN_PROGRESS twice.
    const c2 = store.create(identity, { json: "[]", sha256: H, records: expected });
    if (!c2.ok) throw new Error("x");
    c2.operation.submissionAttempted = true;
    expect(store.transition(c2.operation.operationId, "SUBMISSION_IN_PROGRESS", { kind: "API_AUTHORIZATION_CONSUMED" })).toMatchObject({ ok: false, reason: expect.stringMatching(/never repeated/) as unknown });
  });

  it("REQ-ACT-005 AC-135 a host-confirmed pasted response (MANUAL_RESPONSE_CONFIRMED) never leads to source replacement: no such transition exists and the store refuses it", () => {
    expect(TRANSITIONS.MANUAL_RESPONSE_CONFIRMED).toEqual([]);
    expect(allowedTransition("MANUAL_RESPONSE_CONFIRMED", "REPLACEMENT_IN_PROGRESS", { kind: "REPLACEMENT_AUTHORIZATION_CONSUMED" })).toBe(false);
    // The only way into source replacement is a complete verified DIRECT response.
    const into = OPERATION_STATES.filter((from) => TRANSITIONS[from].some((r) => r.to === "REPLACEMENT_IN_PROGRESS"));
    expect(into).toEqual(["DIRECT_RESPONSE_CONFIRMED"]);
    // The state itself stays (stored records keep parsing) and is not reinterpreted as terminal.
    expect(OPERATION_STATES).toContain("MANUAL_RESPONSE_CONFIRMED");
    expect(TERMINAL_STATES.has("MANUAL_RESPONSE_CONFIRMED")).toBe(false);

    const store = createOperationStore({ maxOperations: 4, ttlMs: 60_000 });
    const c = store.create(identity, { json: "[]", sha256: H, records: expected });
    if (!c.ok) throw new Error("x");
    const id = c.operation.operationId;
    expect(store.transition(id, "EXPORTED", { kind: "EXPORT_OBSERVED" }).ok).toBe(true);
    expect(store.transition(id, "MANUAL_RESPONSE_CONFIRMED", { kind: "MANUAL_RESPONSE", outcome: "CONFIRMED" }).ok).toBe(true);
    expect(store.transition(id, "REPLACEMENT_IN_PROGRESS", { kind: "REPLACEMENT_AUTHORIZATION_CONSUMED" })).toMatchObject({ ok: false, reason: expect.stringMatching(/MANUAL_RESPONSE_CONFIRMED → REPLACEMENT_IN_PROGRESS .* not allowed/) as unknown });
    expect(c.operation.state).toBe("MANUAL_RESPONSE_CONFIRMED");
    expect(c.operation.history.map((x) => `${x.from}>${x.to}`)).toEqual(["PREPARED>EXPORTED", "EXPORTED>MANUAL_RESPONSE_CONFIRMED"]);
  });

  it("bounded retention: expiry, eviction of terminal operations only, refusal when every operation is in progress", () => {
    let t = 0;
    const store = createOperationStore({ maxOperations: 2, ttlMs: 1_000, now: () => t });
    const a = store.create(identity, { json: "[]", sha256: H, records: [] });
    const b = store.create(identity, { json: "[]", sha256: H, records: [] });
    if (!a.ok || !b.ok) throw new Error("x");
    expect(store.create(identity, { json: "[]", sha256: H, records: [] })).toMatchObject({ ok: false });
    store.transition(a.operation.operationId, "CANCELLED", { kind: "CANCEL_REQUEST" });
    const c = store.create(identity, { json: "[]", sha256: H, records: [] });
    expect(c.ok).toBe(true);
    expect(store.lookup(a.operation.operationId)).toMatchObject({ ok: false, reason: "EXPIRED" });
    expect(store.lookup(b.operation.operationId).ok).toBe(true);
    t = 1_000;
    expect(store.lookup(b.operation.operationId)).toMatchObject({ ok: false, reason: "EXPIRED" });
    expect(store.lookup("latest")).toMatchObject({ ok: false, reason: "MALFORMED_ID" });
  });
});

describe("REQ-REC-008 per-record results come only from the bulkupsert response (no lookup, no read-back)", () => {
  const op = () => {
    const store = createOperationStore({ maxOperations: 4, ttlMs: 60_000 });
    const c = store.create(identity, { json: "[]", sha256: H, records: expected });
    if (!c.ok) throw new Error("x");
    return { store, o: c.operation };
  };

  it("AC-135 a complete response confirms every key × tenant/store; an incomplete one records exactly which records are missing", () => {
    const a = op();
    recordResponse(a.store, a.o, "DIRECT_RESPONSE", analyzeBulkUpsertResponse(response(expected), withTags), []);
    expect(a.o.remote).toMatchObject({ outcome: "CONFIRMED", origin: "DIRECT_RESPONSE" });
    expect(a.o.remote.records.every((r) => r.state === "CONFIRMED")).toBe(true);
    const b = op();
    recordResponse(b.store, b.o, "MANUAL_RESPONSE", analyzeBulkUpsertResponse(response(expected.filter((e) => e.tenantId === 1)), withTags), ["pasted"]);
    expect(b.o.remote).toMatchObject({ outcome: "INCOMPLETE", origin: "MANUAL_RESPONSE" });
    expect(b.o.remote.records.filter((r) => r.state === "MISSING_IN_RESPONSE").map((r) => `${r.tenantId}/${r.storeId}`)).toEqual(["2/3", "2/3", "2/3"]);
  });

  it("AC-135 a failed or malformed response (or none: timeout) leaves every record UNKNOWN_OUTCOME — never confirmed, never NOT_SUBMITTED", () => {
    for (const a of [analyzeBulkUpsertResponse(response(expected, false), withTags), analyzeBulkUpsertResponse("{", withTags), null]) {
      const x = op();
      recordResponse(x.store, x.o, "DIRECT_RESPONSE", a, ["timeout"]);
      expect(x.o.remote.outcome).toBe("UNKNOWN");
      expect(new Set(x.o.remote.records.map((r) => r.state))).toEqual(new Set(["UNKNOWN_OUTCOME"]));
    }
  });
});

describe("REQ-REC-009 repository coordination (in-process, explicit, no stealing)", () => {
  it("one holder per repository; independent repositories; only the owner token releases; no expiry", () => {
    let t = 0;
    const c = createRepositoryCoordinator(() => t);
    const a = c.acquire("/r1/.git", "op-a", "SOURCE_REPLACEMENT");
    expect(a.ok).toBe(true);
    expect(c.acquire("/r1/.git", "op-b", "API_SUBMISSION")).toMatchObject({ ok: false, heldBy: { operationId: "op-a", purpose: "SOURCE_REPLACEMENT" } });
    expect(c.acquire("/r2/.git", "op-b", "API_SUBMISSION").ok).toBe(true);
    t = 10 ** 12; // an old lock is never stolen
    expect(c.acquire("/r1/.git", "op-c", "API_SUBMISSION").ok).toBe(false);
    expect(c.release("/r1/.git", "not-the-token")).toBe(false);
    if (a.ok) expect(c.release("/r1/.git", a.token)).toBe(true);
    expect(c.holder("/r1/.git")).toBeNull();
  });
});

describe("REQ-REC-010 recovery manifest codec (strict, bounded, checksummed, no values)", () => {
  const m: OperationManifest = { v: 2, operationId: "11111111-2222-4333-8444-555555555555", repository: { root: "/r", commonDir: "/r/.git", name: "r" }, payloadSha256: H, replacementFingerprint: null, state: "REPLACEMENT_IN_PROGRESS", inProgress: "REPLACEMENT", files: [{ path: "app/X.vue", beforeSha256: H, afterSha256: H, outcome: "PLANNED" }], remote: { expected: 6, confirmed: 6, failed: 0, unknown: 0, outcome: "CONFIRMED" }, createdAt: "t", updatedAt: "t" };

  it("round-trips; rejects tampering, malformed text, oversized records, unsafe paths and unknown fields", () => {
    expect(parseManifest(serializeManifest(m))).toEqual({ ok: true, manifest: m });
    expect(parseManifest(serializeManifest(m).replace("app/X.vue", "app/Y.vue"))).toMatchObject({ ok: false, reason: "CHECKSUM_MISMATCH" });
    expect(parseManifest("{not json")).toMatchObject({ ok: false, reason: "MALFORMED" });
    expect(parseManifest("x".repeat(MANIFEST_MAX_BYTES + 1))).toMatchObject({ ok: false, reason: "TOO_LARGE" });
    for (const path of ["../outside.vue", "/etc/passwd", "a/./b", "a//b"]) expect(() => serializeManifest({ ...m, files: [{ ...m.files[0] as OperationManifest["files"][number], path }] })).toThrow();
    expect(() => serializeManifest({ ...m, secret: "x" } as unknown as OperationManifest)).toThrow();
  });

  it("REQ-ACT-005 a stored MANUAL_RESPONSE_CONFIRMED record still parses unchanged and is classified as settled (historical compatibility, nothing resumed)", () => {
    const manual: OperationManifest = { ...m, state: "MANUAL_RESPONSE_CONFIRMED", inProgress: null, files: [] };
    expect(parseManifest(serializeManifest(manual))).toEqual({ ok: true, manifest: manual });
    const backing = new Map<string, string>();
    createManifestStore(backing, "SIMULATED_DURABLE_TEST").save(manual);
    expect(classifyStoredManifests(createManifestStore(backing)).map((x) => x.status)).toEqual(["SETTLED"]);
  });

  it("classifies interrupted, settled and corrupt records after a simulated restart; nothing is resumed", () => {
    const backing = new Map<string, string>();
    const store = createManifestStore(backing, "SIMULATED_DURABLE_TEST");
    store.save(m);
    store.save({ ...m, operationId: "22222222-2222-4333-8444-555555555555", inProgress: "SUBMISSION", state: "SUBMISSION_IN_PROGRESS" });
    store.save({ ...m, operationId: "33333333-2222-4333-8444-555555555555", inProgress: null, state: "COMPLETED" });
    backing.set("broken", "garbage");
    const out = classifyStoredManifests(createManifestStore(backing));
    expect(out.map((x) => `${x.key.slice(0, 8)}:${x.status}${x.status === "INTERRUPTED" ? `:${x.recoveryState}` : ""}`)).toEqual(["11111111:INTERRUPTED:RECOVERY_REQUIRED", "22222222:INTERRUPTED:REMOTE_OUTCOME_UNKNOWN", "33333333:SETTLED", "broken:CORRUPT"]);
    expect(createManifestStore().durability).toBe("MEMORY_ONLY");
  });
});
