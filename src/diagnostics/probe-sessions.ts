import { randomUUID } from "node:crypto";

/**
 * Server-held state for MCP Apps compatibility-probe instances (FIX-001).
 *
 * Each `localization_probe_app` call creates one session with a random,
 * server-generated ID. A view can only read the session whose ID reached it
 * through the tool result of that same call. There is no "latest session"
 * lookup. A session ID is a correlation handle for harmless diagnostic data,
 * never an authorization.
 */

export const PROBE_SESSION_TTL_MS = 15 * 60 * 1000;
export const MAX_PROBE_SESSIONS = 32;
const ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export interface ProbeSession {
  id: string;
  createdAt: number;
  expiresAt: number;
  stateFetches: number;
  actions: number;
}

export type SessionLookup = { ok: true; session: ProbeSession } | { ok: false; reason: "malformed" | "unknown" | "expired" };

export function isProbeSessionId(value: string): boolean {
  return ID_PATTERN.test(value);
}

export function createProbeSessionStore(now: () => number = Date.now) {
  const sessions = new Map<string, ProbeSession>();

  function prune(): void {
    const t = now();
    for (const [id, s] of sessions) if (s.expiresAt <= t) sessions.delete(id);
    while (sessions.size > MAX_PROBE_SESSIONS) {
      const oldest = sessions.keys().next().value;
      if (oldest === undefined) break;
      sessions.delete(oldest);
    }
  }

  return {
    create(): ProbeSession {
      const t = now();
      const session: ProbeSession = { id: randomUUID(), createdAt: t, expiresAt: t + PROBE_SESSION_TTL_MS, stateFetches: 0, actions: 0 };
      sessions.set(session.id, session);
      prune();
      return session;
    },
    lookup(id: string): SessionLookup {
      if (!isProbeSessionId(id)) return { ok: false, reason: "malformed" };
      const session = sessions.get(id);
      if (!session) return { ok: false, reason: "unknown" };
      if (session.expiresAt <= now()) {
        sessions.delete(id);
        return { ok: false, reason: "expired" };
      }
      return { ok: true, session };
    },
    size(): number {
      prune();
      return sessions.size;
    },
  };
}

export type ProbeSessionStore = ReturnType<typeof createProbeSessionStore>;
