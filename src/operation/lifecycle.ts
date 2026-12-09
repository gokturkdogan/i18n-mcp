import type { OperationManifest } from "./manifest.js";
import { TERMINAL_STATES } from "./model.js";
import { reconcileRecords, type RemoteReadback } from "./reconcile.js";
import type { LocalizationOperation, OperationStore, TransitionResult } from "./store.js";

/**
 * Production-safe lifecycle helpers (PHASE 09). They apply SERVER-PRODUCED evidence to an operation; nothing here
 * sends a request or writes a file. Production code passes `null` as the read-back (no verified read-back contract,
 * BLK-002); synthetic read-backs come only from tests and mark the operation SYNTHETIC_TEST permanently.
 */

/** Applies a post-submission (or manual-submission) reconciliation to an operation and moves it accordingly. */
export function applyReconciliation(store: OperationStore, op: LocalizationOperation, readback: RemoteReadback | null): { result: ReturnType<typeof reconcileRecords>; transition: TransitionResult | null } {
  const result = reconcileRecords(op.payload.records, { payloadSha256: op.payload.sha256, receipt: op.submission?.receipt ?? null }, "AFTER_SUBMISSION", readback);
  if (readback?.provenance === "SYNTHETIC_TEST") store.markSynthetic(op.operationId);
  store.record(op.operationId, (o) => {
    o.remote = { outcome: result.outcome, provenance: result.provenance, productionEligible: result.productionEligible && o.evidenceClass === "PRODUCTION", records: result.records, checkedAt: new Date().toISOString(), notes: result.notes };
  });
  const target = result.outcome === "VERIFIED" ? "REMOTE_VERIFIED" : result.outcome === "PARTIAL" ? "REMOTE_PARTIAL" : result.outcome === "CONFLICT" ? "REMOTE_CONFLICT" : result.outcome === "UNKNOWN" ? "REMOTE_OUTCOME_UNKNOWN" : op.state === "EXPORTED" ? "AWAITING_REMOTE_VERIFICATION" : null;
  if (!target || target === op.state) return { result, transition: null };
  return { result, transition: store.transition(op.operationId, target, { kind: "RECONCILIATION", outcome: result.outcome }) };
}

export function isTerminal(op: LocalizationOperation): boolean {
  return TERMINAL_STATES.has(op.state);
}

/** Minimal recovery manifest of an operation (identities, hashes, relative paths, outcomes — no values, no body). */
export function manifestOf(op: LocalizationOperation, inProgress: OperationManifest["inProgress"]): OperationManifest {
  const outcomes = new Map((op.replacement?.files ?? []).map((f) => [f.path, f.outcome]));
  const c = (s: string[]): number => op.remote.records.filter((r) => s.includes(r.state)).length;
  return {
    v: 1,
    operationId: op.operationId,
    repository: { root: op.identity.repository.root, commonDir: op.identity.repository.commonDir, name: op.identity.repository.name },
    payloadSha256: op.payload.sha256,
    replacementFingerprint: op.identity.replacementPlan?.fingerprint ?? null,
    state: op.state,
    inProgress,
    files: (op.identity.replacementPlan?.files ?? []).map((f) => ({ path: f.path, beforeSha256: f.beforeSha256, afterSha256: f.afterSha256, outcome: outcomes.get(f.path) ?? "PLANNED" })),
    remote: { expected: op.remote.records.length, verified: c(["VALUES_VERIFIED"]), failed: c(["MISSING_AFTER_SUBMISSION", "VALUE_MISMATCH"]), conflicts: c(["EXISTING_KEY_CONFLICT"]), unknown: c(["UNKNOWN_OUTCOME", "NOT_CHECKED", "CREATION_CONFIRMED"]), outcome: op.remote.outcome },
    createdAt: op.createdAt,
    updatedAt: op.updatedAt,
  };
}

/** Compact status for tools and the review (no repository root path). */
export function operationSummary(op: LocalizationOperation) {
  const c = (s: string[]): number => op.remote.records.filter((r) => s.includes(r.state)).length;
  const files = op.replacement?.files ?? [];
  const recoveryRequired = op.state === "RECOVERY_REQUIRED";
  return {
    operationId: op.operationId,
    state: op.state,
    terminal: TERMINAL_STATES.has(op.state),
    evidenceClass: op.evidenceClass,
    workflowMode: op.identity.workflowMode,
    payloadPlan: { ...op.identity.payloadPlan },
    replacementPlan: op.identity.replacementPlan ? { replacementPlanId: op.identity.replacementPlan.replacementPlanId, fingerprint: op.identity.replacementPlan.fingerprint, files: op.identity.replacementPlan.files.length } : null,
    brands: op.identity.brands.map((b) => b.id),
    tags: [...op.identity.tags],
    remote: {
      outcome: op.remote.outcome,
      provenance: op.remote.provenance,
      productionEligible: op.remote.productionEligible,
      expected: op.remote.records.length,
      verified: c(["VALUES_VERIFIED"]),
      failed: c(["MISSING_AFTER_SUBMISSION", "VALUE_MISMATCH"]),
      conflicts: c(["EXISTING_KEY_CONFLICT"]),
      unresolved: c(["UNKNOWN_OUTCOME", "NOT_CHECKED", "CREATION_CONFIRMED", "UNSUPPORTED_VERIFICATION"]),
    },
    replacement: { status: op.replacement?.status ?? (op.identity.replacementPlan ? "NOT_STARTED" : "NOT_PLANNED"), affectedFiles: op.identity.replacementPlan?.files.length ?? 0, written: files.filter((f) => f.outcome === "WRITTEN_VERIFIED").length, failed: files.filter((f) => f.outcome !== "WRITTEN_VERIFIED" && f.outcome !== "NOT_ATTEMPTED").length, notAttempted: files.filter((f) => f.outcome === "NOT_ATTEMPTED").length },
    recoveryRequired,
    sourceEvidence: op.sourceEvidence,
    blockers: [...op.blockers],
    createdAt: op.createdAt,
    updatedAt: op.updatedAt,
    expiresAt: op.expiresAt,
  };
}
