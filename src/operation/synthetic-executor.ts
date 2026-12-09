import { prepareRequest, sendBulkUpsert, type ApiOutcome, type ResponseContract, type Transport } from "../api/client.js";
import type { ReplacementPlan } from "../replace/store.js";
import { executeReplacementPlan, type FileOutcome, type WriterDeps } from "../replace/writer.js";
import type { RepositoryCoordinator } from "./coordinator.js";
import { applyReconciliation, manifestOf } from "./lifecycle.js";
import type { ManifestStore } from "./manifest.js";
import { reconcileRecords, type RemoteReadback } from "./reconcile.js";
import type { LocalizationOperation, OperationStore } from "./store.js";

/**
 * SYNTHETIC EXECUTION HARNESS (PHASE 09) — NO PRODUCTION CALLER.
 *
 * Drives the operation lifecycle through a direct submission (PHASE 06 client, injected transport) and a source
 * replacement (PHASE 08 writer) for isolated synthetic test repositories. Every dependency that a production path would
 * need from unresolved blockers — transport, response contract, create-only guarantee, read-back, API_SUBMISSION and
 * SOURCE_REPLACEMENT authorizations — is injected by the test. A static test asserts that no other source module imports
 * this module, so none of it is reachable through MCP tools, configuration or environment variables. Any operation that
 * passes through here is permanently marked SYNTHETIC_TEST and can never satisfy a production prerequisite.
 */

export interface Harness {
  store: OperationStore;
  coordinator: RepositoryCoordinator;
  manifests: ManifestStore;
}

export type Refusal = { ok: false; reason: string };

export interface DirectSubmissionDeps {
  transport: Transport;
  contract: ResponseContract;
  createOnlyEstablished: boolean;
  destinationCanonical: string;
  /** Consumes a single-use API_SUBMISSION authorization bound to this operation (test-provided). */
  authorize(): { ok: true } | { ok: false; reason: string };
  preCheck(): Promise<RemoteReadback>;
  readBack(): Promise<RemoteReadback | null>;
  timeoutMs: number;
  maxResponseBytes: number;
}

function saveOrReason(h: Harness, op: LocalizationOperation, inProgress: "SUBMISSION" | "REPLACEMENT" | null): string | null {
  try {
    h.manifests.save(manifestOf(op, inProgress));
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/**
 * Records the settled state after a transition. A failure here never throws over a completed transition: the in-memory
 * record stays authoritative and is annotated; a durable record left "in progress" is classified INTERRUPTED after a
 * restart, which is the conservative direction (inspection, never a retry).
 */
function finalSave(h: Harness, op: LocalizationOperation): void {
  const failed = saveOrReason(h, op, null);
  if (failed !== null) h.store.record(op.operationId, (o) => void (o.blockers = [...o.blockers, `operation evidence could not be updated after the transition (${failed}); a durable record may still show the operation in progress`].slice(0, 20)));
}

function current(h: Harness, id: string): LocalizationOperation | null {
  const f = h.store.lookup(id);
  return f.ok ? f.operation : null;
}

export async function runDirectSubmissionSynthetic(h: Harness, operationId: string, deps: DirectSubmissionDeps): Promise<{ ok: true; operation: LocalizationOperation; api: ApiOutcome | null } | Refusal> {
  const op = current(h, operationId);
  if (!op) return { ok: false, reason: "unknown operation" };
  if (op.state !== "PREPARED") return { ok: false, reason: `direct submission requires PREPARED (current ${op.state}); the MCP never submits a payload twice (no retry, no submission after export)` };
  if (op.identity.workflowMode !== "DIRECT_API_SUBMISSION" || op.identity.destination?.canonical !== deps.destinationCanonical) return { ok: false, reason: "the operation is not a direct submission to exactly this destination" };
  const repoKey = op.identity.repository.commonDir;
  const lock = h.coordinator.acquire(repoKey, operationId, "API_SUBMISSION");
  if (!lock.ok) return { ok: false, reason: `repository busy: operation ${lock.heldBy.operationId} holds ${lock.heldBy.purpose}` };
  try {
    h.store.markSynthetic(operationId);
    const prior = h.store.payloadUse(op.payload.sha256);
    if (prior.exportedBy.length || prior.submittedBy.length) {
      h.store.transition(operationId, "BLOCKED", { kind: "BLOCKED_REASON", reasons: [`these exact payload bytes were already ${prior.submittedBy.length ? "submitted" : "exported (possibly submitted manually)"} by operation ${[...prior.submittedBy, ...prior.exportedBy][0] ?? ""}: never submitted directly again`] });
      return { ok: true, operation: op, api: null };
    }
    const pre = reconcileRecords(op.payload.records, { payloadSha256: op.payload.sha256, receipt: null }, "BEFORE_SUBMISSION", await deps.preCheck());
    if (pre.outcome === "CONFLICT") {
      h.store.record(operationId, (o) => void (o.remote = { outcome: pre.outcome, provenance: pre.provenance, productionEligible: false, records: pre.records, checkedAt: new Date().toISOString(), notes: pre.notes }));
      h.store.transition(operationId, "REMOTE_CONFLICT", { kind: "PRE_SUBMISSION_CHECK", outcome: "CONFLICT" });
      return { ok: true, operation: op, api: null };
    }
    if (pre.outcome !== "CLEAR") {
      h.store.transition(operationId, "BLOCKED", { kind: "BLOCKED_REASON", reasons: ["remote uniqueness could not be established before submission"] });
      return { ok: true, operation: op, api: null };
    }
    if (!deps.createOnlyEstablished) {
      h.store.transition(operationId, "BLOCKED", { kind: "BLOCKED_REASON", reasons: ["atomic create-only protection is not established (BLK-001)"] });
      return { ok: true, operation: op, api: null };
    }
    const auth = deps.authorize();
    if (!auth.ok) return { ok: false, reason: auth.reason };
    const entered = h.store.transition(operationId, "SUBMISSION_IN_PROGRESS", { kind: "API_AUTHORIZATION_CONSUMED" });
    if (!entered.ok) return { ok: false, reason: entered.reason };
    // Write-ahead evidence: when the in-progress record cannot be saved, nothing is sent (fail closed, never retried).
    const recorded = saveOrReason(h, op, "SUBMISSION");
    if (recorded !== null) {
      h.store.transition(operationId, "BLOCKED", { kind: "SUBMISSION_RESULT", classification: "NOT_SENT", mutationOutcome: "NOT_SENT", conflict: false });
      h.store.record(operationId, (o) => void (o.blockers = [`operation evidence could not be recorded before submission (${recorded}); nothing was sent`]));
      return { ok: true, operation: op, api: null };
    }
    const records = op.payload.records.map((r) => ({ key: r.key, tenantId: r.tenantId, storeId: r.storeId }));
    const api = await sendBulkUpsert(prepareRequest({ json: op.payload.json, sha256: op.payload.sha256, payload: records }, deps.destinationCanonical), deps.transport, { timeoutMs: deps.timeoutMs, maxResponseBytes: deps.maxResponseBytes, contract: deps.contract });
    h.store.record(operationId, (o) => void (o.submission = { classification: api.classification, mutationOutcome: api.mutationOutcome, httpStatus: api.httpStatus, receipt: api.receipt, at: new Date().toISOString(), notes: [...api.notes] }));
    const conflict = api.classification === "REMOTE_KEY_CONFLICT" && api.mutationOutcome === "VERIFIED_NOT_APPLIED";
    const t = h.store.transition(operationId, conflict ? "REMOTE_CONFLICT" : api.mutationOutcome === "UNKNOWN" ? "REMOTE_OUTCOME_UNKNOWN" : api.mutationOutcome === "NOT_SENT" || api.mutationOutcome === "VERIFIED_NOT_APPLIED" ? "BLOCKED" : "AWAITING_REMOTE_VERIFICATION", {
      kind: "SUBMISSION_RESULT",
      classification: api.classification,
      mutationOutcome: api.mutationOutcome,
      conflict,
    });
    if (!t.ok) throw new Error(t.reason);
    // HTTP success is never creation proof: verify every record through the (synthetic) read-back.
    const after = t.operation.state;
    if (after === "AWAITING_REMOTE_VERIFICATION" || after === "REMOTE_OUTCOME_UNKNOWN") applyReconciliation(h.store, op, await deps.readBack());
    finalSave(h, op);
    return { ok: true, operation: op, api };
  } finally {
    h.coordinator.release(repoKey, lock.token);
  }
}

export interface ReplacementDeps {
  replacementPlan: ReplacementPlan;
  root: string;
  commonDir: string;
  maxFileBytes: number;
  revalidate(): Promise<Array<{ code: string; detail: string }>>;
  /** Consumes a single-use SOURCE_REPLACEMENT authorization bound to this operation and patch (test-provided). */
  authorize(): { ok: true } | { ok: false; reason: string };
  writerHooks?: WriterDeps["hooks"];
  fsOverrides?: WriterDeps["fsOverrides"];
}

export async function runSourceReplacementSynthetic(h: Harness, operationId: string, deps: ReplacementDeps): Promise<{ ok: true; operation: LocalizationOperation } | Refusal> {
  const op = current(h, operationId);
  if (!op) return { ok: false, reason: "unknown operation" };
  if ((op.state !== "REMOTE_VERIFIED" && op.state !== "AWAITING_REPLACEMENT_APPROVAL") || op.remote.outcome !== "VERIFIED") return { ok: false, reason: `source replacement requires complete remote verification of every record (current ${op.state})` };
  const rpId = op.identity.replacementPlan;
  if (!rpId || rpId.replacementPlanId !== deps.replacementPlan.replacementPlanId || rpId.fingerprint !== deps.replacementPlan.fingerprint) return { ok: false, reason: "the replacement plan is not the operation's bound replacement plan" };
  const repoKey = op.identity.repository.commonDir;
  const lock = h.coordinator.acquire(repoKey, operationId, "SOURCE_REPLACEMENT");
  if (!lock.ok) return { ok: false, reason: `repository busy: operation ${lock.heldBy.operationId} holds ${lock.heldBy.purpose}` };
  try {
    h.store.markSynthetic(operationId);
    const stale = await deps.revalidate();
    if (stale.length) {
      h.store.transition(operationId, "BLOCKED", { kind: "EVIDENCE_STALE", reasons: stale.map((r) => `${r.code}: ${r.detail}`) });
      return { ok: true, operation: op };
    }
    if (op.state === "REMOTE_VERIFIED") h.store.transition(operationId, "AWAITING_REPLACEMENT_APPROVAL", { kind: "REPLACEMENT_PLAN_CURRENT" });
    const auth = deps.authorize();
    if (!auth.ok) return { ok: false, reason: auth.reason };
    const entered = h.store.transition(operationId, "REPLACEMENT_IN_PROGRESS", { kind: "REPLACEMENT_AUTHORIZATION_CONSUMED" });
    if (!entered.ok) return { ok: false, reason: entered.reason };
    h.store.record(operationId, (o) => void (o.replacement = { status: "PARTIAL", stage: "WRITE", files: deps.replacementPlan.files.map((f) => ({ path: f.path, outcome: "NOT_ATTEMPTED", detail: "not attempted" })), gitMetadataUnchanged: null, at: new Date().toISOString(), reasons: [] }));
    // Write-ahead evidence: when the in-progress record cannot be saved, no file is touched (fail closed, never retried).
    const recorded = saveOrReason(h, op, "REPLACEMENT");
    if (recorded !== null) {
      h.store.record(operationId, (o) => void (o.replacement = { status: "FAILED_BEFORE_WRITE", stage: "WRITE", files: deps.replacementPlan.files.map((f) => ({ path: f.path, outcome: "NOT_ATTEMPTED", detail: "not attempted: operation evidence could not be recorded" })), gitMetadataUnchanged: null, at: new Date().toISOString(), reasons: [`operation evidence could not be recorded before writing (${recorded})`] }));
      h.store.transition(operationId, "BLOCKED", { kind: "WRITER_REPORT", status: "FAILED_BEFORE_WRITE", written: 0 });
      return { ok: true, operation: op };
    }
    let consumed = false;
    const onFile = async (f: FileOutcome): Promise<void> => {
      h.store.record(operationId, (o) => {
        const x = o.replacement?.files.find((y) => y.path === f.path);
        if (x) [x.outcome, x.detail] = [f.outcome, f.detail];
      });
      h.manifests.save(manifestOf(op, "REPLACEMENT"));
      await deps.writerHooks?.afterFileOutcome?.(f);
    };
    let report;
    try {
      report = await executeReplacementPlan(deps.replacementPlan, {
        root: deps.root,
        commonDir: deps.commonDir,
        maxFileBytes: deps.maxFileBytes,
        revalidate: () => deps.revalidate(),
        // The single-use authorization was consumed above; the writer's own authorization step accepts it exactly once.
        authorize: () => (consumed ? { ok: false, reason: "authorization already used" } : ((consumed = true), { ok: true })),
        hooks: { ...deps.writerHooks, afterFileOutcome: onFile },
        ...(deps.fsOverrides ? { fsOverrides: deps.fsOverrides } : {}),
      });
    } catch (error) {
      // An unexpected interruption: never report success, never retry, never roll back.
      h.store.transition(operationId, "RECOVERY_REQUIRED", { kind: "INTERRUPTED", detail: `interrupted during replacement: ${error instanceof Error ? error.message : String(error)}` });
      finalSave(h, op);
      return { ok: true, operation: op };
    }
    h.store.record(operationId, (o) => {
      o.replacement = { status: report.status, stage: report.stage, files: report.files.map((f) => ({ path: f.path, outcome: f.outcome, detail: f.detail })), gitMetadataUnchanged: report.gitMetadata.unchanged, at: new Date().toISOString(), reasons: [...report.reasons] };
      o.sourceEvidence = "NOT_REVALIDATED_AFTER_EXECUTION";
    });
    const written = report.files.filter((f) => f.outcome === "WRITTEN_VERIFIED" || f.outcome === "WRITTEN_UNVERIFIED" || f.outcome === "WRITE_FAILED_CONTENT_UNKNOWN").length;
    const t = h.store.transition(operationId, report.status === "COMPLETE" ? "COMPLETED" : report.status === "PARTIAL" ? "RECOVERY_REQUIRED" : "BLOCKED", { kind: "WRITER_REPORT", status: report.status, written });
    if (!t.ok) throw new Error(t.reason);
    finalSave(h, op);
    return { ok: true, operation: op };
  } finally {
    h.coordinator.release(repoKey, lock.token);
  }
}
