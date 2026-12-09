import { describe, expect, it } from "vitest";
import { createRepositoryCoordinator } from "../../src/operation/coordinator.js";
import { classifyStoredManifests, createManifestStore, MANIFEST_MAX_BYTES, parseManifest, serializeManifest, type OperationManifest } from "../../src/operation/manifest.js";
import { allowedTransition, OPERATION_STATES, TERMINAL_STATES, TRANSITIONS } from "../../src/operation/model.js";
import { reconcileRecords, type ExpectedRecord, type RemoteReadback } from "../../src/operation/reconcile.js";
import { createOperationStore, type OperationIdentity } from "../../src/operation/store.js";

const H = "a".repeat(64);
/** PHASE 10: creation is attributed to an operation by body hash AND the receipt of its own submission. */
const A = { payloadSha256: H, receipt: "rcpt-1" };
const expected: ExpectedRecord[] = ["k.a.one", "k.a.two", "k.a.three"].flatMap((key) =>
  [
    [1, 1],
    [2, 3],
  ].map(([tenantId, storeId]) => ({ key, tenantId: tenantId as number, storeId: storeId as number, tr: `TR ${key}`, en: `EN ${key}` })),
);
const rb = (over: (r: RemoteReadback["rows"][number]) => RemoteReadback["rows"][number] | null = (r) => r, provenance: RemoteReadback["provenance"] = "SYNTHETIC_TEST", createOnly = true): RemoteReadback => ({
  provenance,
  createOnly,
  rows: expected.flatMap((e) => {
    const r = over({ key: e.key, tenantId: e.tenantId, storeId: e.storeId, state: "PRESENT", tr: e.tr, en: e.en, createdByRequestSha256: H, createdByReceipt: "rcpt-1", preExisting: false });
    return r ? [r] : [];
  }),
});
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
  it("allows only listed transitions with the right evidence; terminal states have none", () => {
    expect(allowedTransition("PREPARED", "EXPORTED", { kind: "EXPORT_OBSERVED" })).toBe(true);
    expect(allowedTransition("PREPARED", "REMOTE_VERIFIED", { kind: "RECONCILIATION", outcome: "VERIFIED" })).toBe(false);
    expect(allowedTransition("EXPORTED", "SUBMISSION_IN_PROGRESS", { kind: "API_AUTHORIZATION_CONSUMED" })).toBe(false); // no duplicate submission after export
    expect(allowedTransition("EXPORTED", "STALE", { kind: "EVIDENCE_STALE", reasons: [] })).toBe(false); // an exported payload keeps its record
    expect(allowedTransition("AWAITING_REMOTE_VERIFICATION", "REMOTE_VERIFIED", { kind: "RECONCILIATION", outcome: "PARTIAL" })).toBe(false);
    expect(allowedTransition("REMOTE_PARTIAL", "AWAITING_REPLACEMENT_APPROVAL", { kind: "REPLACEMENT_PLAN_CURRENT" })).toBe(false);
    expect(allowedTransition("REMOTE_OUTCOME_UNKNOWN", "SUBMISSION_IN_PROGRESS", { kind: "API_AUTHORIZATION_CONSUMED" })).toBe(false); // no automatic retry
    expect(allowedTransition("SUBMISSION_IN_PROGRESS", "REMOTE_VERIFIED", { kind: "SUBMISSION_RESULT", classification: "VERIFIED_SUCCESS", mutationOutcome: "VERIFIED_APPLIED", conflict: false })).toBe(false); // a response is never verification
    expect(allowedTransition("REPLACEMENT_IN_PROGRESS", "COMPLETED", { kind: "WRITER_REPORT", status: "PARTIAL", written: 1 })).toBe(false);
    expect(allowedTransition("REPLACEMENT_IN_PROGRESS", "BLOCKED", { kind: "WRITER_REPORT", status: "FAILED_BEFORE_WRITE", written: 0 })).toBe(true);
    for (const t of TERMINAL_STATES) expect(TRANSITIONS[t]).toEqual([]);
    expect(OPERATION_STATES).toHaveLength(15);
  });

  it("the store rejects impossible transitions, never repeats a mutation transition, records history and keeps identity and payload frozen", () => {
    const store = createOperationStore({ maxOperations: 4, ttlMs: 60_000 });
    const c = store.create(identity, { json: "[]", sha256: H, records: expected });
    if (!c.ok) throw new Error("x");
    const id = c.operation.operationId;
    expect(store.transition(id, "COMPLETED", { kind: "NO_REPLACEMENT_REQUESTED" })).toMatchObject({ ok: false });
    expect(store.transition(id, "SUBMISSION_IN_PROGRESS", { kind: "API_AUTHORIZATION_CONSUMED" }).ok).toBe(true);
    expect(store.transition(id, "REMOTE_OUTCOME_UNKNOWN", { kind: "SUBMISSION_RESULT", classification: "TIMEOUT", mutationOutcome: "UNKNOWN", conflict: false }).ok).toBe(true);
    expect(c.operation.history.map((x) => `${x.from}>${x.to}`)).toEqual(["PREPARED>SUBMISSION_IN_PROGRESS", "SUBMISSION_IN_PROGRESS>REMOTE_OUTCOME_UNKNOWN"]);
    expect(Object.isFrozen(c.operation.identity) && Object.isFrozen(c.operation.payload)).toBe(true);
    // Non-repeatable: even a hypothetical path back could never enter SUBMISSION_IN_PROGRESS twice.
    const c2 = store.create(identity, { json: "[]", sha256: H, records: expected });
    if (!c2.ok) throw new Error("x");
    c2.operation.submissionAttempted = true;
    expect(store.transition(c2.operation.operationId, "SUBMISSION_IN_PROGRESS", { kind: "API_AUTHORIZATION_CONSUMED" })).toMatchObject({ ok: false, reason: expect.stringMatching(/never repeated/) as unknown });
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

describe("REQ-REC-008 per-record reconciliation against the exact payload inventory", () => {
  it("all six records verified only when every record was created by THIS body with exact values; synthetic or non-create-only evidence is never production-eligible", () => {
    const r = reconcileRecords(expected, A, "AFTER_SUBMISSION", rb());
    expect(r).toMatchObject({ outcome: "VERIFIED", counts: { expected: 6, verified: 6 }, productionEligible: false });
    expect(reconcileRecords(expected, A, "AFTER_SUBMISSION", rb((x) => x, "ESTABLISHED_CONTRACT", true)).productionEligible).toBe(true);
    expect(reconcileRecords(expected, A, "AFTER_SUBMISSION", rb((x) => x, "ESTABLISHED_CONTRACT", false)).productionEligible).toBe(false);
  });

  it("missing, wrong tenant/store, Turkish or English mismatch, conflicts, partial brands, unattributed or foreign creation, absent read-back", () => {
    const missing = reconcileRecords(expected, A, "AFTER_SUBMISSION", rb((x) => (x.key === "k.a.two" ? { ...x, state: "ABSENT" } : x)));
    expect(missing).toMatchObject({ outcome: "PARTIAL", counts: { verified: 4, failed: 2 } });
    const wrongStore = reconcileRecords(expected, A, "AFTER_SUBMISSION", rb((x) => (x.tenantId === 2 ? { ...x, storeId: 99 } : x)));
    expect(wrongStore).toMatchObject({ outcome: "UNKNOWN", counts: { verified: 3, unknown: 3 } });
    expect(wrongStore.unexpectedRows).toHaveLength(3);
    const tr = reconcileRecords(expected, A, "AFTER_SUBMISSION", rb((x) => (x.key === "k.a.one" && x.tenantId === 1 ? { ...x, tr: "Başka" } : x)));
    expect(tr.records.find((x) => x.state === "VALUE_MISMATCH")?.detail).toMatch(/Turkish/);
    const en = reconcileRecords(expected, A, "AFTER_SUBMISSION", rb((x) => (x.key === "k.a.one" && x.tenantId === 2 ? { ...x, en: "Other" } : x)));
    expect(en).toMatchObject({ outcome: "PARTIAL" });
    expect(en.records.find((x) => x.state === "VALUE_MISMATCH")?.detail).toMatch(/English/);
    expect(reconcileRecords(expected, A, "AFTER_SUBMISSION", rb((x) => (x.key === "k.a.three" ? { ...x, preExisting: true } : x)))).toMatchObject({ outcome: "CONFLICT", counts: { conflicts: 2 } });
    const unattributed = reconcileRecords(expected, A, "AFTER_SUBMISSION", rb((x) => ({ ...x, createdByRequestSha256: null })));
    expect(unattributed).toMatchObject({ outcome: "UNKNOWN", counts: { verified: 0 } });
    expect(unattributed.records[0]?.detail).toMatch(/matching values are not creation proof/);
    expect(reconcileRecords(expected, A, "AFTER_SUBMISSION", rb((x) => ({ ...x, createdByRequestSha256: "b".repeat(64) }))).outcome).toBe("UNKNOWN");
    // PHASE 10: identical body bytes are reusable evidence — a different or missing receipt is never this operation's creation.
    const replayed = reconcileRecords(expected, A, "AFTER_SUBMISSION", rb((x) => ({ ...x, createdByReceipt: "rcpt-OTHER" })));
    expect(replayed).toMatchObject({ outcome: "UNKNOWN", counts: { verified: 0 } });
    expect(replayed.records[0]?.detail).toMatch(/DIFFERENT submission/);
    expect(reconcileRecords(expected, A, "AFTER_SUBMISSION", rb((x) => ({ ...x, createdByReceipt: null }))).counts.verified).toBe(0);
    const noReceipt = reconcileRecords(expected, { payloadSha256: H, receipt: null }, "AFTER_SUBMISSION", rb());
    expect(noReceipt).toMatchObject({ outcome: "UNKNOWN", counts: { verified: 0 } });
    expect(noReceipt.records[0]?.detail).toMatch(/no submission receipt/);
    expect(reconcileRecords(expected, A, "AFTER_SUBMISSION", rb((x) => ({ ...x, tr: null, en: null }))).records[0]?.state).toBe("CREATION_CONFIRMED");
    const none = reconcileRecords(expected, A, "AFTER_SUBMISSION", null);
    expect(none).toMatchObject({ outcome: "UNSUPPORTED", provenance: "NONE", counts: { unsupported: 6 } });
    expect(none.notes.join(" ")).toMatch(/BLK-002/);
  });

  it("before submission: absent everywhere is CLEAR (not a create-only guarantee), any existing record is a CONFLICT, unknown is UNKNOWN", () => {
    expect(reconcileRecords(expected, A, "BEFORE_SUBMISSION", rb((x) => ({ ...x, state: "ABSENT" }))).outcome).toBe("CLEAR");
    expect(reconcileRecords(expected, A, "BEFORE_SUBMISSION", rb((x) => (x.key === "k.a.one" ? x : { ...x, state: "ABSENT" }))).outcome).toBe("CONFLICT");
    expect(reconcileRecords(expected, A, "BEFORE_SUBMISSION", rb((x) => ({ ...x, state: "UNKNOWN" }))).outcome).toBe("UNKNOWN");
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
  const m: OperationManifest = { v: 1, operationId: "11111111-2222-4333-8444-555555555555", repository: { root: "/r", commonDir: "/r/.git", name: "r" }, payloadSha256: H, replacementFingerprint: null, state: "REPLACEMENT_IN_PROGRESS", inProgress: "REPLACEMENT", files: [{ path: "app/X.vue", beforeSha256: H, afterSha256: H, outcome: "PLANNED" }], remote: { expected: 6, verified: 6, failed: 0, conflicts: 0, unknown: 0, outcome: "VERIFIED" }, createdAt: "t", updatedAt: "t" };

  it("round-trips; rejects tampering, malformed text, oversized records, unsafe paths and unknown fields", () => {
    expect(parseManifest(serializeManifest(m))).toEqual({ ok: true, manifest: m });
    expect(parseManifest(serializeManifest(m).replace("app/X.vue", "app/Y.vue"))).toMatchObject({ ok: false, reason: "CHECKSUM_MISMATCH" });
    expect(parseManifest("{not json")).toMatchObject({ ok: false, reason: "MALFORMED" });
    expect(parseManifest("x".repeat(MANIFEST_MAX_BYTES + 1))).toMatchObject({ ok: false, reason: "TOO_LARGE" });
    for (const path of ["../outside.vue", "/etc/passwd", "a/./b", "a//b"]) expect(() => serializeManifest({ ...m, files: [{ ...m.files[0] as OperationManifest["files"][number], path }] })).toThrow();
    expect(() => serializeManifest({ ...m, secret: "x" } as unknown as OperationManifest)).toThrow();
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
