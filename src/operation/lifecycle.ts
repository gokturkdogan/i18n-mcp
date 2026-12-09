import type { UpsertResponseAnalysis } from "../api/bulkupsert-response.js";
import type { OperationManifest } from "./manifest.js";
import { RESPONSE_CONFIRMED_STATES, TERMINAL_STATES, type RecordVerification } from "./model.js";
import type { LocalizationOperation, OperationStore } from "./store.js";

/**
 * Lifecycle helpers: apply SERVER-PRODUCED response evidence to an operation's records. Nothing here sends a request or
 * writes a file. The analysis always comes from `analyzeBulkUpsertResponse` against the operation's EXACT payload.
 */

/** Records the per-record result of a bulkupsert response analysis (direct or developer-pasted). */
export function recordResponse(store: OperationStore, op: LocalizationOperation, origin: "DIRECT_RESPONSE" | "MANUAL_RESPONSE", analysis: UpsertResponseAnalysis | null, notes: readonly string[]): void {
  store.record(op.operationId, (o) => {
    const records: RecordVerification[] = analysis && (analysis.outcome === "CONFIRMED" || analysis.outcome === "INCOMPLETE")
      ? analysis.records.map((r) => ({ key: r.key, tenantId: r.tenantId, storeId: r.storeId, state: r.state, detail: r.detail }))
      : o.payload.records.map((r) => ({ key: r.key, tenantId: r.tenantId, storeId: r.storeId, state: "UNKNOWN_OUTCOME", detail: "the response does not establish the outcome" }));
    const outcome = analysis?.outcome === "CONFIRMED" ? "CONFIRMED" : analysis?.outcome === "INCOMPLETE" ? "INCOMPLETE" : "UNKNOWN";
    o.remote = { outcome, origin, records, checkedAt: new Date().toISOString(), notes: [...notes, ...(analysis?.notes ?? [])].slice(0, 20) };
  });
}

export function isTerminal(op: LocalizationOperation): boolean {
  return TERMINAL_STATES.has(op.state);
}

/** Minimal value-free recovery manifest (identities, hashes, relative paths, outcomes — no values, no body, no source). */
export function manifestOf(op: LocalizationOperation, inProgress: OperationManifest["inProgress"]): OperationManifest {
  const outcomes = new Map((op.replacement?.files ?? []).map((f) => [f.path, f.outcome]));
  const c = (s: string[]): number => op.remote.records.filter((r) => s.includes(r.state)).length;
  return {
    v: 2,
    operationId: op.operationId,
    repository: { root: op.identity.repository.root, commonDir: op.identity.repository.commonDir, name: op.identity.repository.name },
    payloadSha256: op.payload.sha256,
    replacementFingerprint: op.identity.replacementPlan?.fingerprint ?? null,
    state: op.state,
    inProgress,
    files: (op.identity.replacementPlan?.files ?? []).map((f) => ({ path: f.path, beforeSha256: f.beforeSha256, afterSha256: f.afterSha256, outcome: outcomes.get(f.path) ?? "PLANNED" })),
    remote: { expected: op.remote.records.length, confirmed: c(["CONFIRMED"]), failed: c(["MISSING_IN_RESPONSE", "DUPLICATE_IN_RESPONSE", "VALUE_MISMATCH", "TAG_MISMATCH", "LANGUAGE_NOT_RETURNED"]), unknown: c(["UNKNOWN_OUTCOME", "AWAITING_RESPONSE"]), outcome: op.remote.outcome },
    createdAt: op.createdAt,
    updatedAt: op.updatedAt,
  };
}

/** Compact status for tools and the review (no repository root path). */
export function operationSummary(op: LocalizationOperation) {
  const c = (s: string[]): number => op.remote.records.filter((r) => s.includes(r.state)).length;
  const files = op.replacement?.files ?? [];
  return {
    operationId: op.operationId,
    state: op.state,
    terminal: TERMINAL_STATES.has(op.state),
    workflowMode: op.identity.workflowMode,
    payloadPlan: { ...op.identity.payloadPlan },
    replacementPlan: op.identity.replacementPlan ? { replacementPlanId: op.identity.replacementPlan.replacementPlanId, fingerprint: op.identity.replacementPlan.fingerprint, files: op.identity.replacementPlan.files.length } : null,
    brands: op.identity.brands.map((b) => b.id),
    tags: [...op.identity.tags],
    remote: {
      outcome: op.remote.outcome,
      origin: op.remote.origin,
      expected: op.remote.records.length,
      confirmed: c(["CONFIRMED"]),
      missingOrMismatched: c(["MISSING_IN_RESPONSE", "DUPLICATE_IN_RESPONSE", "VALUE_MISMATCH", "TAG_MISMATCH", "LANGUAGE_NOT_RETURNED"]),
      unresolved: c(["UNKNOWN_OUTCOME", "AWAITING_RESPONSE", "NOT_SUBMITTED"]),
    },
    replacement: { status: op.replacement?.status ?? (op.identity.replacementPlan ? "NOT_STARTED" : "NOT_PLANNED"), affectedFiles: op.identity.replacementPlan?.files.length ?? 0, written: files.filter((f) => f.outcome === "WRITTEN_VERIFIED").length, failed: files.filter((f) => f.outcome !== "WRITTEN_VERIFIED" && f.outcome !== "NOT_ATTEMPTED").length, notAttempted: files.filter((f) => f.outcome === "NOT_ATTEMPTED").length },
    responseConfirmed: RESPONSE_CONFIRMED_STATES.has(op.state) || (op.remote.outcome === "CONFIRMED" && op.state !== "PREPARED"),
    recoveryRequired: op.state === "RECOVERY_REQUIRED",
    sourceEvidence: op.sourceEvidence,
    blockers: [...op.blockers],
    createdAt: op.createdAt,
    updatedAt: op.updatedAt,
    expiresAt: op.expiresAt,
  };
}
