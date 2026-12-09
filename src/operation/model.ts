/**
 * Localization operation lifecycle (PHASE 09, OPERATION_LIFECYCLE in ARCHITECTURE §7a).
 *
 * One operation ties together the EXISTING server-owned artifacts (draft, payload plan, replacement plan) with the
 * execution evidence collected for them. It never re-implements those models: it only references their immutable
 * identities and fingerprints. States change exclusively through `transition()` with typed server-produced evidence;
 * no tool accepts a state, a success flag, an authorization or remote results.
 */

export const OPERATION_STATES = [
  "PREPARED",
  "EXPORTED",
  "AWAITING_REMOTE_VERIFICATION",
  "SUBMISSION_IN_PROGRESS",
  "REMOTE_OUTCOME_UNKNOWN",
  "REMOTE_PARTIAL",
  "REMOTE_CONFLICT",
  "REMOTE_VERIFIED",
  "AWAITING_REPLACEMENT_APPROVAL",
  "REPLACEMENT_IN_PROGRESS",
  "COMPLETED",
  "RECOVERY_REQUIRED",
  "BLOCKED",
  "STALE",
  "CANCELLED",
] as const;
export type OperationState = (typeof OPERATION_STATES)[number];

export const TERMINAL_STATES: ReadonlySet<OperationState> = new Set(["COMPLETED", "REMOTE_CONFLICT", "RECOVERY_REQUIRED", "BLOCKED", "STALE", "CANCELLED"]);

export type ReconciliationOutcome = "VERIFIED" | "PARTIAL" | "CONFLICT" | "UNKNOWN" | "UNSUPPORTED" | "CLEAR";

/** Server-produced evidence for a transition (never constructed from tool input). */
export type TransitionEvidence =
  | { kind: "EXPORT_OBSERVED" }
  | { kind: "PRE_SUBMISSION_CHECK"; outcome: "CONFLICT" }
  | { kind: "API_AUTHORIZATION_CONSUMED" }
  | { kind: "SUBMISSION_RESULT"; classification: string; mutationOutcome: "VERIFIED_APPLIED" | "VERIFIED_NOT_APPLIED" | "PARTIAL" | "UNKNOWN" | "NOT_SENT"; conflict: boolean }
  | { kind: "RECONCILIATION"; outcome: ReconciliationOutcome }
  | { kind: "REPLACEMENT_PLAN_CURRENT" }
  | { kind: "NO_REPLACEMENT_REQUESTED" }
  | { kind: "REPLACEMENT_AUTHORIZATION_CONSUMED" }
  | { kind: "WRITER_REPORT"; status: "COMPLETE" | "PARTIAL" | "FAILED_BEFORE_WRITE"; written: number }
  | { kind: "EVIDENCE_STALE"; reasons: string[] }
  | { kind: "BLOCKED_REASON"; reasons: string[] }
  | { kind: "CANCEL_REQUEST" }
  | { kind: "INTERRUPTED"; detail: string };

type Rule = { to: OperationState; evidence: TransitionEvidence["kind"]; when?: (e: TransitionEvidence) => boolean };

const rec = (outcome: ReconciliationOutcome) => (e: TransitionEvidence) => e.kind === "RECONCILIATION" && e.outcome === outcome;
const submission = (pred: (e: Extract<TransitionEvidence, { kind: "SUBMISSION_RESULT" }>) => boolean) => (e: TransitionEvidence) => e.kind === "SUBMISSION_RESULT" && pred(e);
const writer = (status: "COMPLETE" | "PARTIAL" | "FAILED_BEFORE_WRITE", anyWritten?: boolean) => (e: TransitionEvidence) =>
  e.kind === "WRITER_REPORT" && e.status === status && (anyWritten === undefined || (e.written > 0) === anyWritten);
const remoteOutcomes: Rule[] = [
  { to: "REMOTE_VERIFIED", evidence: "RECONCILIATION", when: rec("VERIFIED") },
  { to: "REMOTE_PARTIAL", evidence: "RECONCILIATION", when: rec("PARTIAL") },
  { to: "REMOTE_CONFLICT", evidence: "RECONCILIATION", when: rec("CONFLICT") },
  { to: "REMOTE_OUTCOME_UNKNOWN", evidence: "RECONCILIATION", when: rec("UNKNOWN") },
];

/**
 * Allowed transitions. Notes:
 * - EXPORTED never leads to a direct submission (the exported JSON may already have been submitted manually: a second
 *   bulkupsert would be a duplicate submission) and never becomes STALE (a possibly submitted payload keeps its record).
 * - SUBMISSION_IN_PROGRESS and REPLACEMENT_IN_PROGRESS can each be entered at most once per operation.
 * - Terminal states have no outgoing transitions (inspection only).
 */
export const TRANSITIONS: Readonly<Record<OperationState, readonly Rule[]>> = Object.freeze({
  PREPARED: [
    { to: "EXPORTED", evidence: "EXPORT_OBSERVED" },
    { to: "SUBMISSION_IN_PROGRESS", evidence: "API_AUTHORIZATION_CONSUMED" },
    { to: "REMOTE_CONFLICT", evidence: "PRE_SUBMISSION_CHECK" },
    { to: "STALE", evidence: "EVIDENCE_STALE" },
    { to: "BLOCKED", evidence: "BLOCKED_REASON" },
    { to: "CANCELLED", evidence: "CANCEL_REQUEST" },
  ],
  EXPORTED: [{ to: "AWAITING_REMOTE_VERIFICATION", evidence: "RECONCILIATION", when: (e) => rec("UNSUPPORTED")(e) || rec("CLEAR")(e) }, ...remoteOutcomes, { to: "CANCELLED", evidence: "CANCEL_REQUEST" }],
  AWAITING_REMOTE_VERIFICATION: remoteOutcomes,
  SUBMISSION_IN_PROGRESS: [
    { to: "AWAITING_REMOTE_VERIFICATION", evidence: "SUBMISSION_RESULT", when: submission((e) => !e.conflict && (e.mutationOutcome === "VERIFIED_APPLIED" || e.mutationOutcome === "PARTIAL")) },
    { to: "REMOTE_CONFLICT", evidence: "SUBMISSION_RESULT", when: submission((e) => e.conflict) },
    { to: "BLOCKED", evidence: "SUBMISSION_RESULT", when: submission((e) => !e.conflict && (e.mutationOutcome === "NOT_SENT" || e.mutationOutcome === "VERIFIED_NOT_APPLIED")) },
    { to: "REMOTE_OUTCOME_UNKNOWN", evidence: "SUBMISSION_RESULT", when: submission((e) => !e.conflict && e.mutationOutcome === "UNKNOWN") },
    { to: "REMOTE_OUTCOME_UNKNOWN", evidence: "INTERRUPTED" },
  ],
  REMOTE_OUTCOME_UNKNOWN: remoteOutcomes.filter((r) => r.to !== "REMOTE_OUTCOME_UNKNOWN"),
  REMOTE_PARTIAL: [
    { to: "REMOTE_VERIFIED", evidence: "RECONCILIATION", when: rec("VERIFIED") },
    { to: "REMOTE_CONFLICT", evidence: "RECONCILIATION", when: rec("CONFLICT") },
  ],
  REMOTE_VERIFIED: [
    { to: "AWAITING_REPLACEMENT_APPROVAL", evidence: "REPLACEMENT_PLAN_CURRENT" },
    { to: "COMPLETED", evidence: "NO_REPLACEMENT_REQUESTED" },
    { to: "BLOCKED", evidence: "BLOCKED_REASON" },
    { to: "BLOCKED", evidence: "EVIDENCE_STALE" },
  ],
  AWAITING_REPLACEMENT_APPROVAL: [
    { to: "REPLACEMENT_IN_PROGRESS", evidence: "REPLACEMENT_AUTHORIZATION_CONSUMED" },
    { to: "BLOCKED", evidence: "BLOCKED_REASON" },
    { to: "BLOCKED", evidence: "EVIDENCE_STALE" },
  ],
  REPLACEMENT_IN_PROGRESS: [
    { to: "COMPLETED", evidence: "WRITER_REPORT", when: writer("COMPLETE") },
    { to: "RECOVERY_REQUIRED", evidence: "WRITER_REPORT", when: writer("PARTIAL") },
    { to: "BLOCKED", evidence: "WRITER_REPORT", when: writer("FAILED_BEFORE_WRITE", false) },
    { to: "RECOVERY_REQUIRED", evidence: "INTERRUPTED" },
  ],
  REMOTE_CONFLICT: [],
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

/** Remote record verification per key × tenant/store (PHASE 09 §9). */
export const RECORD_STATES = [
  "NOT_CHECKED",
  "NOT_FOUND_BEFORE_CREATION",
  "EXISTING_KEY_CONFLICT",
  "CREATION_CONFIRMED",
  "VALUES_VERIFIED",
  "MISSING_AFTER_SUBMISSION",
  "VALUE_MISMATCH",
  "UNKNOWN_OUTCOME",
  "UNSUPPORTED_VERIFICATION",
] as const;
export type RecordState = (typeof RECORD_STATES)[number];

export interface RecordVerification {
  key: string;
  tenantId: number;
  storeId: number;
  state: RecordState;
  detail: string;
}
