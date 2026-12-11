import { describe, expect, it } from "vitest";
import { createBrowserSessions, TOKEN_PATTERN } from "../../src/browser/sessions.js";

function store(over: Partial<Parameters<typeof createBrowserSessions>[0]> = {}) {
  let t = 1_000_000;
  const s = createBrowserSessions({ bootstrapTtlMs: 60_000, idleTtlMs: 120_000, maxLifetimeMs: 600_000, maxSessions: 2, now: () => t, ...over });
  return { s, advance: (ms: number) => void (t += ms), now: () => t };
}

describe("REQ-SEC-014 Local Browser Review sessions (AC-146)", () => {
  it("AC-146 a bootstrap is high-entropy, single-use and exchanged for a separate session token bound to one review session", () => {
    const { s } = store();
    const b = s.issueBootstrap("review-1", Number.MAX_SAFE_INTEGER);
    expect(b.bootstrap).toMatch(TOKEN_PATTERN);
    const first = s.exchange(b.bootstrap);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.token).toMatch(TOKEN_PATTERN);
    expect(first.token).not.toBe(b.bootstrap);
    expect(first.session.reviewSessionId).toBe("review-1");
    // Replay of the same bootstrap is refused.
    expect(s.exchange(b.bootstrap)).toEqual({ ok: false, reason: "UNKNOWN_OR_USED" });
    expect(s.authenticate(first.token)).toMatchObject({ ok: true, session: { reviewSessionId: "review-1" } });
  });

  it("AC-146 expired, malformed and guessed values are refused; an expired bootstrap is consumed", () => {
    const { s, advance } = store();
    const b = s.issueBootstrap("review-1", Number.MAX_SAFE_INTEGER);
    expect(s.exchange("not-a-token")).toEqual({ ok: false, reason: "MALFORMED" });
    expect(s.exchange("A".repeat(43))).toEqual({ ok: false, reason: "UNKNOWN_OR_USED" });
    expect(s.authenticate("A".repeat(43))).toEqual({ ok: false, reason: "UNKNOWN" });
    expect(s.authenticate(undefined)).toEqual({ ok: false, reason: "MALFORMED" });
    advance(60_001);
    // An expired bootstrap is swept: it can never be exchanged later.
    expect(s.exchange(b.bootstrap).ok).toBe(false);
    expect(s.exchange(b.bootstrap)).toEqual({ ok: false, reason: "UNKNOWN_OR_USED" });
  });

  it("AC-146 idle expiry, absolute lifetime bounded by the review session, and explicit revocation", () => {
    const { s, advance, now } = store();
    const idle = s.exchange(s.issueBootstrap("r", Number.MAX_SAFE_INTEGER).bootstrap);
    if (!idle.ok) throw new Error("exchange failed");
    advance(119_000);
    expect(s.authenticate(idle.token).ok).toBe(true); // activity extends the idle window …
    advance(119_000);
    expect(s.authenticate(idle.token).ok).toBe(true);
    advance(120_001);
    expect(s.authenticate(idle.token)).toEqual({ ok: false, reason: "EXPIRED" }); // … but inactivity ends it
    const bounded = s.exchange(s.issueBootstrap("r2", now() + 30_000).bootstrap);
    if (!bounded.ok) throw new Error("exchange failed");
    expect(bounded.session.expiresAt).toBe(now() + 30_000);
    advance(30_001);
    expect(s.authenticate(bounded.token).ok).toBe(false);
    const revoked = s.exchange(s.issueBootstrap("r3", Number.MAX_SAFE_INTEGER).bootstrap);
    if (!revoked.ok) throw new Error("exchange failed");
    expect(s.revoke(revoked.token)).toBe(true);
    expect(s.authenticate(revoked.token).ok).toBe(false);
    expect(s.idle()).toBe(true);
  });

  it("AC-146 the number of browser sessions is bounded and sessions of one review can be revoked together", () => {
    const { s } = store();
    const a = s.exchange(s.issueBootstrap("r", Number.MAX_SAFE_INTEGER).bootstrap);
    const b = s.exchange(s.issueBootstrap("r", Number.MAX_SAFE_INTEGER).bootstrap);
    expect(a.ok && b.ok).toBe(true);
    expect(s.exchange(s.issueBootstrap("other", Number.MAX_SAFE_INTEGER).bootstrap)).toEqual({ ok: false, reason: "LIMIT" });
    s.revokeReview("r");
    expect(s.activeSessions()).toBe(0);
  });

  it("AC-146 waitForExchange reports the browser's own connection, and only for the matching link", async () => {
    const { s } = store();
    const one = s.issueBootstrap("r", Number.MAX_SAFE_INTEGER);
    const two = s.issueBootstrap("r", Number.MAX_SAFE_INTEGER);
    const waitOne = s.waitForExchange(one.digest, 1_000);
    const waitTwo = s.waitForExchange(two.digest, 50);
    s.exchange(one.bootstrap);
    await expect(waitOne).resolves.toBe(true);
    await expect(waitTwo).resolves.toBe(false);
  });

  it("AC-154 only EXECUTE sessions (launcher-delivered links) receive execution capabilities; a REVIEW session can never obtain or use one", () => {
    const { s } = store({ maxSessions: 4 });
    const review = s.exchange(s.issueBootstrap("r", Number.MAX_SAFE_INTEGER, "REVIEW").bootstrap);
    const exec = s.exchange(s.issueBootstrap("r", Number.MAX_SAFE_INTEGER, "EXECUTE").bootstrap);
    if (!review.ok || !exec.ok) throw new Error("exchange failed");
    expect(review.session.scope).toBe("REVIEW");
    expect(exec.session.scope).toBe("EXECUTE");
    expect(s.issueCapability(review.token, "binding-1", 60_000)).toBeNull();
    const cap = s.issueCapability(exec.token, "binding-1", 60_000);
    expect(cap?.capability).toMatch(TOKEN_PATTERN);
    // A review session cannot consume the execute session's capability (or any).
    expect(s.consumeCapability(review.token, cap?.capability, "binding-1")).toEqual({ ok: false, reason: "NOT_EXECUTE_SESSION" });
  });

  it("AC-154 an execution capability is single-use, bound to the exact plan binding, superseded by a newer one and expires", () => {
    const { s, advance } = store({ maxSessions: 4 });
    const exec = s.exchange(s.issueBootstrap("r", Number.MAX_SAFE_INTEGER, "EXECUTE").bootstrap);
    if (!exec.ok) throw new Error("exchange failed");
    const first = s.issueCapability(exec.token, "plan-A", 60_000);
    const second = s.issueCapability(exec.token, "plan-A", 60_000);
    expect(s.consumeCapability(exec.token, first?.capability, "plan-A")).toEqual({ ok: false, reason: "UNKNOWN_OR_USED" });
    expect(s.consumeCapability(exec.token, second?.capability, "plan-B")).toEqual({ ok: false, reason: "STALE_PLAN" });
    // The stale attempt consumed it: no replay.
    expect(s.consumeCapability(exec.token, second?.capability, "plan-A")).toEqual({ ok: false, reason: "UNKNOWN_OR_USED" });
    const third = s.issueCapability(exec.token, "plan-A", 60_000);
    expect(s.consumeCapability(exec.token, third?.capability, "plan-A")).toEqual({ ok: true });
    expect(s.consumeCapability(exec.token, third?.capability, "plan-A")).toEqual({ ok: false, reason: "UNKNOWN_OR_USED" });
    const fourth = s.issueCapability(exec.token, "plan-A", 1_000);
    advance(1_001);
    expect(s.consumeCapability(exec.token, fourth?.capability, "plan-A").ok).toBe(false);
    expect(s.consumeCapability(exec.token, "garbage", "plan-A")).toEqual({ ok: false, reason: "MALFORMED" });
  });
});

describe("REQ-UI-019 browser session lifecycle (AC-157)", () => {
  const ok = (r: ReturnType<ReturnType<typeof createBrowserSessions>["exchange"]>) => {
    if (!r.ok) throw new Error(r.reason);
    return r;
  };

  it("AC-157 Close Review frees its place at once; expired sessions are swept before the limit is applied", () => {
    const { s, advance } = store();
    const a = ok(s.exchange(s.issueBootstrap("r1", Number.MAX_SAFE_INTEGER).bootstrap));
    ok(s.exchange(s.issueBootstrap("r2", Number.MAX_SAFE_INTEGER).bootstrap));
    expect(s.admission("r3", "EXECUTE")).toEqual({ ok: false, active: 2, max: 2 });
    expect(s.exchange(s.issueBootstrap("r3", Number.MAX_SAFE_INTEGER).bootstrap)).toEqual({ ok: false, reason: "LIMIT" });
    expect(s.revoke(a.token)).toBe(true);
    expect(s.admission("r3", "EXECUTE")).toEqual({ ok: true });
    ok(s.exchange(s.issueBootstrap("r3", Number.MAX_SAFE_INTEGER).bootstrap));
    advance(120_001); // idle expiry of every session
    expect(s.admission("r4", "REVIEW")).toEqual({ ok: true });
    expect(s.activeSessions()).toBe(0);
  });

  it("AC-157 at the limit a new link of the SAME review replaces that review's least recently seen session; other reviews' sessions are never revoked to make room", () => {
    const { s, advance } = store({ maxSessions: 3 });
    const old = ok(s.exchange(s.issueBootstrap("r1", Number.MAX_SAFE_INTEGER, "EXECUTE").bootstrap));
    advance(1_000);
    const newer = ok(s.exchange(s.issueBootstrap("r1", Number.MAX_SAFE_INTEGER, "EXECUTE").bootstrap));
    const other = ok(s.exchange(s.issueBootstrap("r2", Number.MAX_SAFE_INTEGER, "EXECUTE").bootstrap));
    advance(1_000);
    s.authenticate(newer.token);
    expect(s.issueCapability(old.token, "plan", 60_000)).not.toBeNull();
    // A third review cannot take a place: nobody else is revoked.
    expect(s.exchange(s.issueBootstrap("r3", Number.MAX_SAFE_INTEGER, "EXECUTE").bootstrap)).toEqual({ ok: false, reason: "LIMIT" });
    // Reopening review r1 replaces r1's least recently seen session (old), never r2's.
    const reopened = ok(s.exchange(s.issueBootstrap("r1", Number.MAX_SAFE_INTEGER, "EXECUTE").bootstrap));
    expect(reopened.superseded).toBe(old.session.handle);
    expect(s.authenticate(old.token)).toEqual({ ok: false, reason: "UNKNOWN" });
    expect(s.consumeCapability(old.token, "x".repeat(43), "plan")).toEqual({ ok: false, reason: "NOT_EXECUTE_SESSION" });
    expect(s.authenticate(newer.token).ok).toBe(true);
    expect(s.authenticate(other.token).ok).toBe(true);
  });

  it("AC-157 no authority escalation and no interruption: a view-only link never replaces an execution-capable session, keeps its own REVIEW scope, and a review whose execution is running is never superseded", () => {
    const { s } = store({ maxSessions: 2 });
    const exec = ok(s.exchange(s.issueBootstrap("r1", Number.MAX_SAFE_INTEGER, "EXECUTE").bootstrap));
    ok(s.exchange(s.issueBootstrap("r2", Number.MAX_SAFE_INTEGER, "EXECUTE").bootstrap));
    expect(s.admission("r1", "REVIEW")).toMatchObject({ ok: false });
    expect(s.exchange(s.issueBootstrap("r1", Number.MAX_SAFE_INTEGER, "REVIEW").bootstrap)).toEqual({ ok: false, reason: "LIMIT" });
    expect(s.authenticate(exec.token).ok).toBe(true);
    // Running execution of r1: even a new EXECUTE link of r1 does not replace its session.
    const running = (id: string) => id === "r1";
    expect(s.admission("r1", "EXECUTE", running)).toMatchObject({ ok: false });
    expect(s.exchange(s.issueBootstrap("r1", Number.MAX_SAFE_INTEGER, "EXECUTE").bootstrap, running)).toEqual({ ok: false, reason: "LIMIT" });
    expect(s.authenticate(exec.token).ok).toBe(true);
    // A view-only session replaced by a view-only link stays view-only (scope comes only from the new link).
    const { s: t } = store({ maxSessions: 1 });
    ok(t.exchange(t.issueBootstrap("r1", Number.MAX_SAFE_INTEGER, "REVIEW").bootstrap));
    const view2 = ok(t.exchange(t.issueBootstrap("r1", Number.MAX_SAFE_INTEGER, "REVIEW").bootstrap));
    expect(view2.session.scope).toBe("REVIEW");
    expect(t.issueCapability(view2.token, "plan", 60_000)).toBeNull();
  });

  it("AC-157 a launched link stays pending until its browser connects or it expires", () => {
    const { s, advance } = store();
    const b = s.issueBootstrap("r1", Number.MAX_SAFE_INTEGER, "EXECUTE");
    expect(s.pendingBootstrap(b.digest)).toBe(true);
    ok(s.exchange(b.bootstrap));
    expect(s.pendingBootstrap(b.digest)).toBe(false);
    const c = s.issueBootstrap("r1", Number.MAX_SAFE_INTEGER, "EXECUTE");
    advance(60_001);
    expect(s.pendingBootstrap(c.digest)).toBe(false);
  });
});

