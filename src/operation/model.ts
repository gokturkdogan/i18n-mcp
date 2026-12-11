/**
 * Localization operation lifecycle (revised for activation, ARCHITECTURE).
 *
 * One operation ties together the EXISTING server-owned artifacts (draft, payload plan, replacement plan) with the
 * execution evidence collected for them. States change exclusively through `transition()` with typed server-produced
 * evidence; no tool accepts a state, a success flag, an authorization or remote results.
 *
 * Activation (owner decisions): remote persistence is evidenced by the bulkupsert SUCCESS RESPONSE itself — from the
 * direct submission (DIRECT_RESPONSE_CONFIRMED) or a response the developer pastes after a manual submission and
 * confirms in the host dialog (MANUAL_RESPONSE_CONFIRMED). There is no remote lookup, read-back or conflict state (the
 * API upserts). "Confirmed" means the response covers every record — it never claims a record was newly created.
 */

export const OPERATION_STATES = [
  "PREPARED",
  "EXPORTED",
  "SUBMISSION_IN_PROGRESS",
  "REMOTE_OUTCOME_UNKNOWN",
  "REMOTE_PARTIAL",
  "DIRECT_RESPONSE_CONFIRMED",
  "MANUAL_RESPONSE_CONFIRMED",
  "REPLACEMENT_IN_PROGRESS",
  "COMPLETED",
  "RECOVERY_REQUIRED",
  "BLOCKED",
  "STALE",
  "CANCELLED",
] as const;
export type OperationState = (typeof OPERATION_STATES)[number];

export const TERMINAL_STATES: ReadonlySet<OperationState> = new Set(["COMPLETED", "RECOVERY_REQUIRED", "BLOCKED", "STALE", "CANCELLED"]);
export const RESPONSE_CONFIRMED_STATES: ReadonlySet<OperationState> = new Set(["DIRECT_RESPONSE_CONFIRMED", "MANUAL_RESPONSE_CONFIRMED"]);

/** Server-produced evidence for a transition (never constructed from tool input). */
export type TransitionEvidence =
  | { kind: "EXPORT_OBSERVED" }
  | { kind: "API_AUTHORIZATION_CONSUMED" }
  | { kind: "SUBMISSION_RESULT"; classification: string; mutationOutcome: "CONFIRMED" | "PARTIAL" | "UNKNOWN" | "NOT_SENT" }
  /** A pasted response, analysed against the exact payload AND confirmed by the developer in the host dialog. */
  | { kind: "MANUAL_RESPONSE"; outcome: "CONFIRMED" | "INCOMPLETE" }
  | { kind: "REPLACEMENT_AUTHORIZATION_CONSUMED" }
  | { kind: "WRITER_REPORT"; status: "COMPLETE" | "PARTIAL" | "FAILED_BEFORE_WRITE"; written: number }
  | { kind: "EVIDENCE_STALE"; reasons: string[] }
  | { kind: "BLOCKED_REASON"; reasons: string[] }
  | { kind: "CANCEL_REQUEST" }
  | { kind: "INTERRUPTED"; detail: string };

type Rule = { to: OperationState; evidence: TransitionEvidence["kind"]; when?: (e: TransitionEvidence) => boolean };

const submission = (o: "CONFIRMED" | "PARTIAL" | "UNKNOWN" | "NOT_SENT") => (e: TransitionEvidence) => e.kind === "SUBMISSION_RESULT" && e.mutationOutcome === o;
const manual = (o: "CONFIRMED" | "INCOMPLETE") => (e: TransitionEvidence) => e.kind === "MANUAL_RESPONSE" && e.outcome === o;
const writer = (status: "COMPLETE" | "PARTIAL" | "FAILED_BEFORE_WRITE", anyWritten?: boolean) => (e: TransitionEvidence) =>
  e.kind === "WRITER_REPORT" && e.status === status && (anyWritten === undefined || (e.written > 0) === anyWritten);
const manualOutcomes: Rule[] = [
  { to: "MANUAL_RESPONSE_CONFIRMED", evidence: "MANUAL_RESPONSE", when: manual("CONFIRMED") },
  { to: "REMOTE_PARTIAL", evidence: "MANUAL_RESPONSE", when: manual("INCOMPLETE") },
];

/**
 * Allowed transitions. Notes:
 * - EXPORTED never leads to a direct submission (the exported JSON may already have been submitted manually) and never
 *   becomes STALE (a possibly submitted payload keeps its record); it waits for a pasted response.
 * - SUBMISSION_IN_PROGRESS and REPLACEMENT_IN_PROGRESS can each be entered at most once per operation; nothing is
 *   retried automatically. After an UNKNOWN or PARTIAL outcome only a developer-pasted response (after the developer
 *   chose to submit again independently) can move the operation on.
 * - A stale source diff after a confirmed response does NOT change the state: the API result and the JSON are kept and
 *   only the replacement is refused.
 * - Only DIRECT_RESPONSE_CONFIRMED (complete verified response of the one-click Send Request) leads to
 *   REPLACEMENT_IN_PROGRESS. MANUAL_RESPONSE_CONFIRMED (a pasted, host-confirmed response) is owner-provided evidence
 *   only and has no outgoing transition: it never grants source-writing authority.
 * - Terminal states have no outgoing transitions (inspection only).
 */
export const TRANSITIONS: Readonly<Record<OperationState, readonly Rule[]>> = Object.freeze({
  PREPARED: [
    { to: "EXPORTED", evidence: "EXPORT_OBSERVED" },
    { to: "SUBMISSION_IN_PROGRESS", evidence: "API_AUTHORIZATION_CONSUMED" },
    { to: "STALE", evidence: "EVIDENCE_STALE" },
    { to: "BLOCKED", evidence: "BLOCKED_REASON" },
    { to: "CANCELLED", evidence: "CANCEL_REQUEST" },
  ],
  EXPORTED: [...manualOutcomes, { to: "CANCELLED", evidence: "CANCEL_REQUEST" }],
  SUBMISSION_IN_PROGRESS: [
    { to: "DIRECT_RESPONSE_CONFIRMED", evidence: "SUBMISSION_RESULT", when: submission("CONFIRMED") },
    { to: "REMOTE_PARTIAL", evidence: "SUBMISSION_RESULT", when: submission("PARTIAL") },
    { to: "REMOTE_OUTCOME_UNKNOWN", evidence: "SUBMISSION_RESULT", when: submission("UNKNOWN") },
    { to: "BLOCKED", evidence: "SUBMISSION_RESULT", when: submission("NOT_SENT") },
    { to: "REMOTE_OUTCOME_UNKNOWN", evidence: "INTERRUPTED" },
  ],
  REMOTE_OUTCOME_UNKNOWN: manualOutcomes,
  REMOTE_PARTIAL: [{ to: "MANUAL_RESPONSE_CONFIRMED", evidence: "MANUAL_RESPONSE", when: manual("CONFIRMED") }],
  DIRECT_RESPONSE_CONFIRMED: [{ to: "REPLACEMENT_IN_PROGRESS", evidence: "REPLACEMENT_AUTHORIZATION_CONSUMED" }],
  MANUAL_RESPONSE_CONFIRMED: [],
  REPLACEMENT_IN_PROGRESS: [
    { to: "COMPLETED", evidence: "WRITER_REPORT", when: writer("COMPLETE") },
    { to: "RECOVERY_REQUIRED", evidence: "WRITER_REPORT", when: writer("PARTIAL") },
    { to: "BLOCKED", evidence: "WRITER_REPORT", when: writer("FAILED_BEFORE_WRITE", false) },
    { to: "RECOVERY_REQUIRED", evidence: "INTERRUPTED" },
  ],
  COMPLETED: [],
  RECOVERY_REQUIRED: [],
  BLOCKED: [],
  STALE: [],
  CANCELLED: [],
});

export interface HistoryEntry {
  at: string;
  from: OperationState;
  to: OperationState;
  evidence: TransitionEvidence["kind"];
  detail: string;
}

export function allowedTransition(from: OperationState, to: OperationState, e: TransitionEvidence): boolean {
  return TRANSITIONS[from].some((r) => r.to === to && r.evidence === e.kind && (!r.when || r.when(e)));
}

/** Per key × tenant/store record state, from the bulkupsert response (never from a lookup or read-back). */
export const RECORD_STATES = ["NOT_SUBMITTED", "AWAITING_RESPONSE", "CONFIRMED", "MISSING_IN_RESPONSE", "DUPLICATE_IN_RESPONSE", "VALUE_MISMATCH", "LANGUAGE_NOT_RETURNED", "TAG_MISMATCH", "UNKNOWN_OUTCOME"] as const;
export type RecordState = (typeof RECORD_STATES)[number];

export interface RecordVerification {
  key: string;
  tenantId: number;
  storeId: number;
  state: RecordState;
  detail: string;
}
