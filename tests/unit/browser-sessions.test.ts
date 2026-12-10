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
});
