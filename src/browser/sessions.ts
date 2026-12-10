import { createHash, randomBytes } from "node:crypto";

/**
 * Local Browser Review sessions (in memory, per MCP server process).
 *
 * - A BOOTSTRAP capability (32 random bytes, base64url) is created for one review session and travels only in the URL
 *   fragment of the review link. It is single-use and short-lived: the page exchanges it once for a SESSION token.
 * - The SESSION token (32 random bytes) is returned only to the page, which keeps it in sessionStorage (origin-scoped,
 *   port included) and sends it in a custom request header. It never appears in MCP tool output or logs.
 * - Only SHA-256 digests of both values are stored; lookups are by digest.
 * - Every browser session is bound to exactly one review session (which is bound to one repository, scope and draft)
 *   and grants review / edit / export access only. Nothing here can authorize an API request or a source write.
 */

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
  createdAt: number;
  lastSeenAt: number;
  expiresAt: number;
}

interface Bootstrap {
  reviewSessionId: string;
  expiresAt: number;
  reviewExpiresAt: number;
}

export type ExchangeResult = { ok: true; token: string; session: BrowserSession } | { ok: false; reason: "MALFORMED" | "UNKNOWN_OR_USED" | "EXPIRED" | "LIMIT" };
export type AuthResult = { ok: true; session: BrowserSession } | { ok: false; reason: "MALFORMED" | "UNKNOWN" | "EXPIRED" };

const digest = (value: string): string => createHash("sha256").update(value, "utf8").digest("hex");

export function createBrowserSessions(options: BrowserSessionOptions) {
  const now = options.now ?? Date.now;
  const random = options.random ?? randomBytes;
  const token = () => random(32).toString("base64url");
  const bootstraps = new Map<string, Bootstrap>();
  const sessions = new Map<string, BrowserSession>();
  const exchangeListeners = new Set<(bootstrapDigest: string) => void>();
  const maxBootstraps = options.maxSessions * 2;

  function sweep(): void {
    const t = now();
    for (const [k, b] of bootstraps) if (b.expiresAt <= t) bootstraps.delete(k);
    for (const [k, s] of sessions) if (s.expiresAt <= t || s.lastSeenAt + options.idleTtlMs <= t) sessions.delete(k);
  }

  return {
    /** Issues a single-use bootstrap for a review session. The oldest pending bootstrap is dropped beyond the bound. */
    issueBootstrap(reviewSessionId: string, reviewExpiresAt: number): { bootstrap: string; expiresAt: number; digest: string } {
      sweep();
      while (bootstraps.size >= maxBootstraps) {
        const oldest = bootstraps.keys().next().value as string;
        bootstraps.delete(oldest);
      }
      const value = token();
      const expiresAt = Math.min(now() + options.bootstrapTtlMs, reviewExpiresAt);
      const d = digest(value);
      bootstraps.set(d, { reviewSessionId, expiresAt, reviewExpiresAt });
      return { bootstrap: value, expiresAt, digest: d };
    },

    /** Consumes a bootstrap exactly once (also when it turns out to be expired) and creates a browser session. */
    exchange(bootstrap: unknown): ExchangeResult {
      if (typeof bootstrap !== "string" || !TOKEN_PATTERN.test(bootstrap)) return { ok: false, reason: "MALFORMED" };
      const d = digest(bootstrap);
      const b = bootstraps.get(d);
      if (!b) return { ok: false, reason: "UNKNOWN_OR_USED" };
      bootstraps.delete(d);
      sweep();
      const t = now();
      if (b.expiresAt <= t) return { ok: false, reason: "EXPIRED" };
      if (sessions.size >= options.maxSessions) return { ok: false, reason: "LIMIT" };
      const value = token();
      const session: BrowserSession = { handle: random(6).toString("hex"), reviewSessionId: b.reviewSessionId, createdAt: t, lastSeenAt: t, expiresAt: Math.min(t + options.maxLifetimeMs, b.reviewExpiresAt) };
      sessions.set(digest(value), session);
      for (const listener of exchangeListeners) listener(d);
      return { ok: true, token: value, session };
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
      return TOKEN_PATTERN.test(sessionToken) ? sessions.delete(digest(sessionToken)) : false;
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
