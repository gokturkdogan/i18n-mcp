import { createHash, randomBytes } from "node:crypto";

/**
 * Local Browser Review sessions (in memory, per MCP server process).
 *
 * - A BOOTSTRAP capability (32 random bytes, base64url) is created for one review session and travels only in the URL
 *   fragment of the review link. It is single-use and short-lived: the page exchanges it once for a SESSION token.
 * - The SESSION token (32 random bytes) is returned only to the page, which keeps it in sessionStorage (origin-scoped,
 *   port included) and sends it in a custom request header. It never appears in MCP tool output or logs.
 * - Only SHA-256 digests of both values are stored; lookups are by digest.
 * - Every browser session is bound to exactly one review session (which is bound to one repository, scope and draft).
 * - Access scope: REVIEW sessions (links that may be shown to the agent) can review, edit and export only. EXECUTE sessions
 *   are created only from a bootstrap that was handed to the operating system's browser launcher and never appears in
 *   any tool output; only they receive EXECUTION CAPABILITIES — single-use, short-lived values bound to the exact plan
 *   binding shown on the page, consumed atomically by Send Request. A REVIEW session can never obtain one.
 */

export type AccessScope = "REVIEW" | "EXECUTE";

export const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export interface BrowserSessionOptions {
  bootstrapTtlMs: number;
  idleTtlMs: number;
  maxLifetimeMs: number;
  maxSessions: number;
  now?: () => number;
  random?: (bytes: number) => Buffer;
}

export interface BrowserSession {
  /** Non-secret correlation handle for logs and diagnostics. */
  handle: string;
  reviewSessionId: string;
  scope: AccessScope;
  createdAt: number;
  lastSeenAt: number;
  expiresAt: number;
}

interface Bootstrap {
  reviewSessionId: string;
  scope: AccessScope;
  expiresAt: number;
  reviewExpiresAt: number;
}

export type ExchangeResult = { ok: true; token: string; session: BrowserSession; superseded: string | null } | { ok: false; reason: "MALFORMED" | "UNKNOWN_OR_USED" | "EXPIRED" | "LIMIT" };
export type AuthResult = { ok: true; session: BrowserSession } | { ok: false; reason: "MALFORMED" | "UNKNOWN" | "EXPIRED" };

const digest = (value: string): string => createHash("sha256").update(value, "utf8").digest("hex");

export function createBrowserSessions(options: BrowserSessionOptions) {
  const now = options.now ?? Date.now;
  const random = options.random ?? randomBytes;
  const token = () => random(32).toString("base64url");
  const bootstraps = new Map<string, Bootstrap>();
  const sessions = new Map<string, BrowserSession>();
  /** Session digest → the one currently valid execution capability (digest, plan binding, expiry). */
  const capabilities = new Map<string, { digest: string; binding: string; expiresAt: number }>();
  const exchangeListeners = new Set<(bootstrapDigest: string) => void>();
  const maxBootstraps = options.maxSessions * 2;

  function sweep(): void {
    const t = now();
    for (const [k, b] of bootstraps) if (b.expiresAt <= t) bootstraps.delete(k);
    for (const [k, s] of sessions) if (s.expiresAt <= t || s.lastSeenAt + options.idleTtlMs <= t) sessions.delete(k);
    for (const [k, c] of capabilities) if (c.expiresAt <= t || !sessions.has(k)) capabilities.delete(k);
  }

  /**
   * Session limit reached: the one session a NEW link of the same review may replace — the least recently seen session
   * of that same review (same repository by construction), never one with more authority than the new link — a view-only
   * link never replaces an execution-capable session — and never while that review's execution is running. Sessions of
   * other reviews are never revoked to make room.
   */
  function supersedable(reviewSessionId: string, scope: AccessScope, protect?: (reviewSessionId: string) => boolean): string | null {
    if (protect?.(reviewSessionId)) return null;
    let pick: [string, BrowserSession] | null = null;
    for (const entry of sessions) {
      const s = entry[1];
      if (s.reviewSessionId !== reviewSessionId || (scope === "REVIEW" && s.scope === "EXECUTE")) continue;
      if (!pick || s.lastSeenAt < pick[1].lastSeenAt) pick = entry;
    }
    return pick ? pick[0] : null;
  }

  return {
    /** Issues a single-use bootstrap for a review session. The oldest pending bootstrap is dropped beyond the bound. */
    issueBootstrap(reviewSessionId: string, reviewExpiresAt: number, scope: AccessScope = "REVIEW"): { bootstrap: string; expiresAt: number; digest: string } {
      sweep();
      while (bootstraps.size >= maxBootstraps) {
        const oldest = bootstraps.keys().next().value as string;
        bootstraps.delete(oldest);
      }
      const value = token();
      const expiresAt = Math.min(now() + options.bootstrapTtlMs, reviewExpiresAt);
      const d = digest(value);
      bootstraps.set(d, { reviewSessionId, scope, expiresAt, reviewExpiresAt });
      return { bootstrap: value, expiresAt, digest: d };
    },

    /** Consumes a bootstrap exactly once (also when it turns out to be expired) and creates a browser session. */
    exchange(bootstrap: unknown, protect?: (reviewSessionId: string) => boolean): ExchangeResult {
      if (typeof bootstrap !== "string" || !TOKEN_PATTERN.test(bootstrap)) return { ok: false, reason: "MALFORMED" };
      const d = digest(bootstrap);
      const b = bootstraps.get(d);
      if (!b) return { ok: false, reason: "UNKNOWN_OR_USED" };
      bootstraps.delete(d);
      sweep();
      const t = now();
      if (b.expiresAt <= t) return { ok: false, reason: "EXPIRED" };
      let superseded: string | null = null;
      if (sessions.size >= options.maxSessions) {
        const victim = supersedable(b.reviewSessionId, b.scope, protect);
        if (!victim) return { ok: false, reason: "LIMIT" };
        superseded = (sessions.get(victim) as BrowserSession).handle;
        sessions.delete(victim);
        capabilities.delete(victim);
      }
      const value = token();
      const session: BrowserSession = { handle: random(6).toString("hex"), reviewSessionId: b.reviewSessionId, scope: b.scope, createdAt: t, lastSeenAt: t, expiresAt: Math.min(t + options.maxLifetimeMs, b.reviewExpiresAt) };
      sessions.set(digest(value), session);
      for (const listener of exchangeListeners) listener(d);
      return { ok: true, token: value, session, superseded };
    },

    /** Whether a new link of this review and scope could open a browser session right now (after sweeping expired ones). */
    admission(reviewSessionId: string, scope: AccessScope, protect?: (reviewSessionId: string) => boolean): { ok: true } | { ok: false; active: number; max: number } {
      sweep();
      if (sessions.size < options.maxSessions || supersedable(reviewSessionId, scope, protect)) return { ok: true };
      return { ok: false, active: sessions.size, max: options.maxSessions };
    },

    /** True while the bootstrap with this digest is still unused and unexpired (its browser may still be starting). */
    pendingBootstrap(bootstrapDigest: string): boolean {
      sweep();
      return bootstraps.has(bootstrapDigest);
    },

    /** Validates a session token (absolute and idle expiry) and records activity. */
    authenticate(sessionToken: unknown): AuthResult {
      if (typeof sessionToken !== "string" || !TOKEN_PATTERN.test(sessionToken)) return { ok: false, reason: "MALFORMED" };
      const d = digest(sessionToken);
      const s = sessions.get(d);
      if (!s) return { ok: false, reason: "UNKNOWN" };
      const t = now();
      if (s.expiresAt <= t || s.lastSeenAt + options.idleTtlMs <= t) {
        sessions.delete(d);
        return { ok: false, reason: "EXPIRED" };
      }
      s.lastSeenAt = t;
      return { ok: true, session: s };
    },

    /** Explicit revocation (Close Review). Unknown tokens are ignored. */
    revoke(sessionToken: string): boolean {
      if (!TOKEN_PATTERN.test(sessionToken)) return false;
      capabilities.delete(digest(sessionToken));
      return sessions.delete(digest(sessionToken));
    },

    /**
     * Issues the execution capability for an EXECUTE session and the given plan binding, replacing any earlier one
     * (only the latest is valid). Returns null for REVIEW sessions: they can never execute.
     */
    issueCapability(sessionToken: string, binding: string, ttlMs: number): { capability: string; expiresAt: number } | null {
      const d = digest(sessionToken);
      const s = sessions.get(d);
      if (!s || s.scope !== "EXECUTE") return null;
      const value = token();
      const expiresAt = Math.min(now() + ttlMs, s.expiresAt);
      capabilities.set(d, { digest: digest(value), binding, expiresAt });
      return { capability: value, expiresAt };
    },

    /** Atomically consumes the session's execution capability if it matches value, binding and lifetime. */
    consumeCapability(sessionToken: string, capability: unknown, binding: string): { ok: true } | { ok: false; reason: "NOT_EXECUTE_SESSION" | "MALFORMED" | "UNKNOWN_OR_USED" | "STALE_PLAN" | "EXPIRED" } {
      const d = digest(sessionToken);
      const s = sessions.get(d);
      if (!s || s.scope !== "EXECUTE") return { ok: false, reason: "NOT_EXECUTE_SESSION" };
      if (typeof capability !== "string" || !TOKEN_PATTERN.test(capability)) return { ok: false, reason: "MALFORMED" };
      const c = capabilities.get(d);
      if (!c || c.digest !== digest(capability)) return { ok: false, reason: "UNKNOWN_OR_USED" };
      capabilities.delete(d);
      if (c.expiresAt <= now()) return { ok: false, reason: "EXPIRED" };
      if (c.binding !== binding) return { ok: false, reason: "STALE_PLAN" };
      return { ok: true };
    },

    /** Revokes every browser session and pending bootstrap of one review session. */
    revokeReview(reviewSessionId: string): void {
      for (const [k, b] of bootstraps) if (b.reviewSessionId === reviewSessionId) bootstraps.delete(k);
      for (const [k, s] of sessions) if (s.reviewSessionId === reviewSessionId) sessions.delete(k);
    },

    /** Resolves true once the bootstrap with this digest was exchanged, false after `timeoutMs`. */
    waitForExchange(bootstrapDigest: string, timeoutMs: number): Promise<boolean> {
      return new Promise((resolve) => {
        const listener = (d: string) => {
          if (d !== bootstrapDigest) return;
          clearTimeout(timer);
          exchangeListeners.delete(listener);
          resolve(true);
        };
        const timer = setTimeout(() => {
          exchangeListeners.delete(listener);
          resolve(false);
        }, timeoutMs);
        timer.unref?.();
        exchangeListeners.add(listener);
      });
    },

    sweep,
    activeSessions(): number {
      sweep();
      return sessions.size;
    },
    pendingBootstraps(): number {
      sweep();
      return bootstraps.size;
    },
    /** True when nothing needs the listener any more. */
    idle(): boolean {
      sweep();
      return sessions.size === 0 && bootstraps.size === 0;
    },
  };
}

export type BrowserSessions = ReturnType<typeof createBrowserSessions>;
