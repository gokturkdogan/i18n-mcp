import { ProtocolError, ProtocolErrorCode, SdkError, SdkErrorCode } from "@modelcontextprotocol/server";
import { describe, expect, it } from "vitest";
import type { ElicitFn } from "../../src/diagnostics/elicitation-probe.js";
import { createExecutionAuthorizationStore, type ExecutionBinding } from "../../src/review/authorization.js";
import { FIELD_PARTIAL, FIELD_REVIEWED, FIELD_TRANSLATIONS, reviewCodeOf, runReviewElicitation } from "../../src/review/confirmation.js";
import { createReviewSessionStore, type ReviewConfirmation } from "../../src/review/session-store.js";

const FORM = { elicitation: { form: {} } };
type Params = Parameters<ElicitFn>[0];
function run(answer: (p: Params) => Promise<{ action: string; content?: Record<string, unknown> }>, partial = false, caps: object | undefined = FORM) {
  const seen: Params[] = [];
  const elicit = ((p: Params) => {
    seen.push(p);
    return answer(p);
  }) as unknown as ElicitFn;
  return runReviewElicitation({ clientCapabilities: caps, elicit, timeoutMs: 1000, message: "m", partial }).then((r) => ({ ...r, seen }));
}

describe("REQ-APR-010 host elicitation outcomes (review confirmation)", () => {
  it("accepted only when every required box is ticked; the PARTIAL acknowledgement is required only for PARTIAL coverage", async () => {
    const ok = await run(() => Promise.resolve({ action: "accept", content: { [FIELD_REVIEWED]: true, [FIELD_TRANSLATIONS]: true } }));
    expect(ok.outcome).toBe("accepted");
    expect(ok.seen[0]?.requestedSchema.required).toEqual([FIELD_REVIEWED, FIELD_TRANSLATIONS]);
    expect(ok.acknowledgements).toEqual({ reviewedExactPlan: true, translationsReviewed: true, partialCoverageAcknowledged: null });
    const partial = await run(() => Promise.resolve({ action: "accept", content: { [FIELD_REVIEWED]: true, [FIELD_TRANSLATIONS]: true } }), true);
    expect(partial.seen[0]?.requestedSchema.required).toContain(FIELD_PARTIAL);
    expect(partial.outcome).toBe("invalid"); // missing required field
    const partialOk = await run(() => Promise.resolve({ action: "accept", content: { [FIELD_REVIEWED]: true, [FIELD_TRANSLATIONS]: true, [FIELD_PARTIAL]: true } }), true);
    expect(partialOk).toMatchObject({ outcome: "accepted", acknowledgements: { partialCoverageAcknowledged: true } });
  });

  it("accept with an unticked box, decline, cancel and unknown actions never confirm", async () => {
    expect((await run(() => Promise.resolve({ action: "accept", content: { [FIELD_REVIEWED]: true, [FIELD_TRANSLATIONS]: false } }))).outcome).toBe("accepted_unconfirmed");
    expect((await run(() => Promise.resolve({ action: "accept", content: { [FIELD_REVIEWED]: "yes", [FIELD_TRANSLATIONS]: true } }))).outcome).toBe("invalid");
    expect((await run(() => Promise.resolve({ action: "decline" }))).outcome).toBe("declined");
    expect((await run(() => Promise.resolve({ action: "cancel" }))).outcome).toBe("cancelled");
    expect((await run(() => Promise.resolve({ action: "approve" }))).outcome).toBe("invalid");
  });

  it("no capability → unsupported without any request; protocol failures map to aborted/timed_out/invalid/unsupported/unknown", async () => {
    const none = await run(() => Promise.reject(new Error("must not be called")), false, {});
    expect(none.outcome).toBe("unsupported");
    expect(none.seen).toHaveLength(0);
    expect((await run(() => Promise.reject(new SdkError(SdkErrorCode.ConnectionClosed, "closed")))).outcome).toBe("aborted");
    expect((await run(() => Promise.reject(new SdkError(SdkErrorCode.RequestTimeout, "t")))).outcome).toBe("timed_out");
    expect((await run(() => Promise.reject(new ProtocolError(ProtocolErrorCode.InvalidParams, "bad")))).outcome).toBe("invalid");
    expect((await run(() => Promise.reject(new ProtocolError(ProtocolErrorCode.MethodNotFound, "nope")))).outcome).toBe("unsupported");
    expect((await run(() => Promise.reject(new ProtocolError(ProtocolErrorCode.InternalError, "x")))).outcome).toBe("unknown");
  });

  it("review code is a short uppercase digest prefix", () => {
    expect(reviewCodeOf("7f3a91c2" + "0".repeat(56))).toBe("7F3A-91C2");
  });
});

describe("REQ-APR-011 review session store (correlation handles, bounded, fail closed)", () => {
  const init = { repository: { root: "/r", commonDir: "/r/.git" }, boundary: ["a"], rootExtractionId: "e", extractionId: "e", draftId: "d", selection: { brandIds: [], tags: ["atlas"], workflowMode: "MANUAL_EXPORT" as const, endpoint: "x" }, lastProposals: new Map<string, { key: string; en: string }>() };
  const conf = (expiresAt: string): ReviewConfirmation => ({ reviewId: "r", planId: "p", planFingerprint: "f", bindingDigest: "b", reviewCode: "B", serverRevision: 1, channel: "HOST_ELICITATION", scope: "REVIEW_ONLY", acknowledgements: { reviewedExactPlan: true, translationsReviewed: true, partialCoverageAcknowledged: null }, confirmedAt: "x", expiresAt, status: "CONFIRMED", invalidatedReason: null, replacementFingerprint: null });

  it("malformed, unknown, expired and evicted ids fail closed; no 'latest session' fallback", () => {
    let t = 1000;
    const store = createReviewSessionStore({ maxSessions: 2, ttlMs: 100, now: () => t });
    const a = store.create(init);
    expect(store.lookup("latest")).toEqual({ ok: false, reason: "MALFORMED_ID" });
    expect(store.lookup("11111111-2222-4333-8444-555555555555")).toEqual({ ok: false, reason: "UNKNOWN_SESSION" });
    expect(store.lookup(a.sessionId).ok).toBe(true);
    t += 100;
    expect(store.lookup(a.sessionId)).toEqual({ ok: false, reason: "EXPIRED" });
    const b = store.create(init);
    store.create(init);
    store.create(init);
    expect(store.lookup(b.sessionId)).toEqual({ ok: false, reason: "EXPIRED" });
    expect(store.size()).toBe(2);
  });

  it("confirmations expire lazily and invalidation moves them to the history", () => {
    let t = Date.parse("2026-01-01T00:00:00Z");
    const store = createReviewSessionStore({ maxSessions: 2, ttlMs: 10 ** 9, now: () => t });
    const s = store.create(init);
    s.confirmation = conf(new Date(t + 50).toISOString());
    expect(store.confirmationOf(s)?.status).toBe("CONFIRMED");
    t += 50;
    expect(store.confirmationOf(s)).toBeNull();
    expect(s.confirmationHistory[0]).toMatchObject({ status: "EXPIRED" });
    s.confirmation = conf(new Date(t + 50).toISOString());
    store.invalidateConfirmation(s, "brands changed");
    expect(s.confirmation).toBeNull();
    expect(s.confirmationHistory[1]).toMatchObject({ status: "INVALIDATED", invalidatedReason: "brands changed" });
  });
});

describe("REQ-APR-012 future execution authorization foundation (single use; never from a review)", () => {
  const binding: ExecutionBinding = { purpose: "SOURCE_REPLACEMENT", sessionId: "s", planFingerprint: "f", bindingDigest: "b", sourcePatchId: "patch", apiContractEvidenceDigest: "api" };

  it("requires a READY gate and an exact source patch; consumes at most once; binding mismatches, expiry and revocation fail", () => {
    let t = 0;
    const store = createExecutionAuthorizationStore({ ttlMs: 100, now: () => t });
    expect(() => store.grant(binding, { status: "BLOCKED" } as never)).toThrow(/READY/);
    expect(() => store.grant({ ...binding, sourcePatchId: "" }, { status: "READY" })).toThrow(/source patch/);
    store.grant(binding, { status: "READY" });
    expect(store.consume({ ...binding, planFingerprint: "other" })).toBe(false);
    expect(store.consume({ ...binding, sourcePatchId: "other" })).toBe(false);
    expect(store.consume({ ...binding, sessionId: "other" })).toBe(false);
    expect(store.consume(binding)).toBe(true);
    expect(store.consume(binding)).toBe(false); // replay
    store.grant(binding, { status: "READY" });
    t += 100;
    expect(store.consume(binding)).toBe(false); // expired
    store.grant(binding, { status: "READY" });
    store.revokeSession("s");
    expect(store.size()).toBe(0);
    expect(store.consume(binding)).toBe(false);
  });
});
