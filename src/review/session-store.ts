import { randomUUID } from "node:crypto";
import type { WorkflowMode } from "../payload/plan-identity.js";

/**
 * Server-owned review sessions (PHASE 07, UI_SPECIFICATION §2a). A session correlates ONE MCP Apps review view with
 * authoritative server state: the eligibility boundary (candidate IDs at opening), the current extraction / draft /
 * payload plan, the developer's brand, tag, mode and endpoint selection, the last proposals per candidate and the
 * review confirmation. The view is presentation only; every change goes through validated server operations.
 * Sessions are in memory, bounded and expire; nothing is persisted.
 */

export interface ReviewConfirmation {
  /** Server-internal identity of the frozen review (never a token: nothing accepts it as input). */
  reviewId: string;
  planId: string;
  planFingerprint: string;
  /** SHA-256 over every review-relevant value (see confirmation.ts bindingDigest). */
  bindingDigest: string;
  /** Human-comparable code derived from the binding digest, shown in the view and in the host dialog. */
  reviewCode: string;
  serverRevision: number;
  channel: "HOST_ELICITATION";
  scope: "REVIEW_ONLY";
  acknowledgements: { reviewedExactPlan: true; translationsReviewed: true; partialCoverageAcknowledged: boolean | null };
  confirmedAt: string;
  expiresAt: string;
  status: "CONFIRMED" | "INVALIDATED" | "EXPIRED";
  invalidatedReason: string | null;
  /** Replacement plan (source diff) fingerprint bound by this confirmation (PHASE 08), null when no diff existed. */
  replacementFingerprint: string | null;
}

export interface ReviewSession {
  sessionId: string;
  repository: { root: string; commonDir: string };
  createdAt: number;
  expiresAt: number;
  /** Eligibility boundary: candidate IDs of the draft the review was opened with (narrowing may only remove). */
  boundary: string[];
  rootExtractionId: string;
  extractionId: string;
  draftId: string;
  planId: string | null;
  planIssues: string[];
  selection: { brandIds: string[]; tags: string[]; workflowMode: WorkflowMode; endpoint: string };
  lastProposals: Map<string, { key: string; en: string }>;
  /** Highest request revision accepted from the view (stale/replayed requests are rejected). */
  lastRequestRevision: number;
  /** Incremented by every applied change; a confirmation is bound to the revision it froze. */
  serverRevision: number;
  confirmation: ReviewConfirmation | null;
  confirmationHistory: ReviewConfirmation[];
  pendingConfirmation: boolean;
  /** Set permanently when the review's evidence became stale (PHASE 08 hardening): the review then only reports. */
  stale: string[] | null;
}

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export type SessionLookup = { ok: true; session: ReviewSession } | { ok: false; reason: "UNKNOWN_SESSION" | "EXPIRED" | "MALFORMED_ID" };

export function createReviewSessionStore(options: { maxSessions: number; ttlMs: number; now?: () => number }) {
  const now = options.now ?? Date.now;
  const sessions = new Map<string, ReviewSession>();
  const expired = new Set<string>();
  const prune = (): void => {
    const t = now();
    for (const [id, s] of sessions) {
      if (s.expiresAt <= t) {
        sessions.delete(id);
        expired.add(id);
      }
    }
    while (sessions.size > options.maxSessions) {
      const oldest = sessions.keys().next().value as string;
      sessions.delete(oldest);
      expired.add(oldest);
    }
    while (expired.size > 256) expired.delete(expired.values().next().value as string);
  };
  return {
    create(init: Omit<ReviewSession, "sessionId" | "createdAt" | "expiresAt" | "lastRequestRevision" | "serverRevision" | "confirmation" | "confirmationHistory" | "pendingConfirmation" | "planId" | "planIssues" | "stale">): ReviewSession {
      const t = now();
      const s: ReviewSession = { ...init, sessionId: randomUUID(), createdAt: t, expiresAt: t + options.ttlMs, lastRequestRevision: 0, serverRevision: 1, confirmation: null, confirmationHistory: [], pendingConfirmation: false, planId: null, planIssues: [], stale: null };
      sessions.set(s.sessionId, s);
      prune();
      return s;
    },
    lookup(id: string): SessionLookup {
      if (!ID.test(id)) return { ok: false, reason: "MALFORMED_ID" };
      prune();
      const s = sessions.get(id);
      if (s) return { ok: true, session: s };
      return { ok: false, reason: expired.has(id) ? "EXPIRED" : "UNKNOWN_SESSION" };
    },
    /** Moves the current confirmation (if any) to the history with a reason. */
    invalidateConfirmation(s: ReviewSession, reason: string): void {
      const c = s.confirmation;
      if (!c) return;
      s.confirmationHistory = [...s.confirmationHistory, { ...c, status: "INVALIDATED" as const, invalidatedReason: reason }].slice(-10);
      s.confirmation = null;
    },
    /** Current confirmation, expiring it lazily. */
    confirmationOf(s: ReviewSession): ReviewConfirmation | null {
      const c = s.confirmation;
      if (c && Date.parse(c.expiresAt) <= now()) {
        s.confirmationHistory = [...s.confirmationHistory, { ...c, status: "EXPIRED" as const, invalidatedReason: "confirmation lifetime elapsed" }].slice(-10);
        s.confirmation = null;
        return null;
      }
      return c;
    },
    size(): number {
      prune();
      return sessions.size;
    },
  };
}

export type ReviewSessionStore = ReturnType<typeof createReviewSessionStore>;
