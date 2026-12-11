import { ATOMIC_WRITER_METADATA_REFUSAL } from "../replace/prerequisites.js";
import { analyzeBulkUpsertResponse, type ExpectedUpsertRecord, type UpsertResponseAnalysis } from "../api/bulkupsert-response.js";
import { prepareRequest, sendBulkUpsert, type ApiOutcome, type Transport } from "../api/client.js";
import type { ReplacementPlan } from "../replace/store.js";
import { executeReplacementPlan, type FileOutcome, type WriterDeps } from "../replace/writer.js";
import type { createExecutionAuthorizationStore } from "../review/authorization.js";
import { sha256 } from "../scope/source-text.js";
import type { RepositoryCoordinator } from "./coordinator.js";
import { manifestOf, recordResponse } from "./lifecycle.js";
import type { ManifestStore } from "./manifest.js";
import { RESPONSE_CONFIRMED_STATES } from "./model.js";
import { acquireStateLock, releaseStateLock, type StateDirectory } from "./state-dir.js";
import type { LocalizationOperation, OperationStore } from "./store.js";

/**
 * PRODUCTION EXECUTOR. The only importer of the writer and the only caller of `sendBulkUpsert`
 * (static tests). Its send/replace functions are reached only from `src/tools/one-click.ts`, after the browser adapter
 * consumed the single-use, plan-bound execution capability of an EXECUTE session (one Send Request click). Every
 * mutation path requires, in this order: current evidence (full revalidation), the owner's policy (durable records /
 * writer strategy, from the owner config), repository locks (in-process + cross-process in the private state
 * directory), a single-use authorization of the right purpose (API_SUBMISSION ≠ SOURCE_REPLACEMENT), a write-ahead
 * operation record, then exactly one attempt. Nothing is retried, rolled back or recovered with Git.
 */

export interface ExecutionEnv {
  store: OperationStore;
  coordinator: RepositoryCoordinator;
  manifests: ManifestStore;
  /** Owner-enabled private state directory; null = durable records/locks unavailable → execution refused. */
  stateDir: StateDirectory | null;
  authorizations: ReturnType<typeof createExecutionAuthorizationStore>;
}

export type Confirmation = { ok: true } | { ok: false; outcome: string; detail: string };
export type Refusal = { ok: false; reason: string; outcome?: string };

function lookup(env: ExecutionEnv, id: string): LocalizationOperation | null {
  const f = env.store.lookup(id);
  return f.ok ? f.operation : null;
}

function saveOrReason(env: ExecutionEnv, op: LocalizationOperation, inProgress: "SUBMISSION" | "REPLACEMENT" | null): string | null {
  try {
    env.manifests.save(manifestOf(op, inProgress));
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/** A failed save after a transition is reported on the operation, never thrown over it. */
function finalSave(env: ExecutionEnv, op: LocalizationOperation): void {
  const failed = saveOrReason(env, op, null);
  if (failed !== null) env.store.record(op.operationId, (o) => void (o.blockers = [...o.blockers, `operation record could not be updated after the transition (${failed}); a durable record may still show the operation in progress`].slice(0, 20)));
}

/** In-process + cross-process repository lock. Never stolen, never expired; released only by its owner. */
function lock(env: ExecutionEnv, op: LocalizationOperation, purpose: "API_SUBMISSION" | "SOURCE_REPLACEMENT"): { ok: true; release: () => void } | Refusal {
  if (!env.stateDir) return { ok: false, reason: "durable operation records and cross-process locks are not enabled (owner policy activation.stateDirectory)" };
  const key = op.identity.repository.commonDir;
  const local = env.coordinator.acquire(key, op.operationId, purpose);
  if (!local.ok) return { ok: false, reason: `repository busy in this server: operation ${local.heldBy.operationId} holds ${local.heldBy.purpose}` };
  const shared = acquireStateLock(env.stateDir, key, op.operationId, purpose);
  if (!shared.ok) {
    env.coordinator.release(key, local.token);
    const i = shared.inspection;
    return { ok: false, reason: `repository lock not acquired (${i.status}${"reason" in i ? `: ${i.reason}` : "holder" in i ? `: operation ${i.holder.operationId}, process ${i.ownerProcess}` : ""}); locks are never stolen — inspect and remove a stale lock manually` };
  }
  const dir = env.stateDir;
  return {
    ok: true,
    release: () => {
      releaseStateLock(dir, key, shared.token);
      env.coordinator.release(key, local.token);
    },
  };
}

export function expectedRecords(op: LocalizationOperation): ExpectedUpsertRecord[] {
  return op.payload.records.map((r) => ({ key: r.key, tenantId: r.tenantId, storeId: r.storeId, tr: r.tr, en: r.en, tags: [...op.identity.tags] }));
}

export interface DirectSubmissionArgs {
  transport: Transport;
  /** The plan's current authorized canonical destination (re-evaluated by the tool right now). */
  destinationCanonical: string;
  /** Gate blockers re-evaluated right now (destination allowlisted + transport authorized, contract, policy). */
  gateBlockers: readonly string[];
  timeoutMs: number;
  maxResponseBytes: number;
  revalidate(): Promise<string[]>;
  confirm(): Promise<Confirmation>;
}

export async function submitDirect(env: ExecutionEnv, operationId: string, a: DirectSubmissionArgs): Promise<{ ok: true; operation: LocalizationOperation; api: ApiOutcome } | Refusal> {
  const op = lookup(env, operationId);
  if (!op) return { ok: false, reason: "unknown or expired operation" };
  if (op.state !== "PREPARED") return { ok: false, reason: `direct submission requires a PREPARED operation (current ${op.state}); the MCP never submits a payload twice and never after export` };
  if (op.identity.workflowMode !== "DIRECT_API_SUBMISSION" || !op.identity.destination?.canonical) return { ok: false, reason: "the operation was not prepared from a DIRECT_API_SUBMISSION plan with a destination" };
  if (op.identity.destination.canonical !== a.destinationCanonical) return { ok: false, reason: "the destination differs from the operation's bound destination (changing the URL requires a new plan, operation and confirmation)" };
  if (a.gateBlockers.length) return { ok: false, reason: `direct submission is not available: ${a.gateBlockers.join("; ")}` };
  const prior = env.store.payloadUse(op.payload.sha256);
  if (prior.exportedBy.length || prior.submittedBy.length) {
    env.store.transition(operationId, "BLOCKED", { kind: "BLOCKED_REASON", reasons: [`these exact payload bytes were already ${prior.submittedBy.length ? "submitted" : "exported (possibly submitted manually)"} by operation ${[...prior.submittedBy, ...prior.exportedBy][0] ?? ""}: never submitted directly again`] });
    finalSave(env, op);
    return { ok: false, reason: "accidental repeated submission refused: these exact bytes were already exported or submitted" };
  }
  const held = lock(env, op, "API_SUBMISSION");
  if (!held.ok) {
    // Refused before any transport attempt: the operation is terminally BLOCKED (never sent), also in its durable record.
    env.store.transition(operationId, "BLOCKED", { kind: "BLOCKED_REASON", reasons: [`not sent: ${held.reason}`] });
    finalSave(env, op);
    return held;
  }
  try {
    const stale = await a.revalidate();
    if (stale.length) {
      env.store.transition(operationId, "STALE", { kind: "EVIDENCE_STALE", reasons: stale });
      finalSave(env, op);
      return { ok: false, reason: `evidence changed: ${stale.join("; ")}` };
    }
    const c = await a.confirm();
    if (!c.ok) return { ok: false, reason: `not confirmed in the host dialog (${c.outcome}): ${c.detail} — nothing was sent`, outcome: c.outcome };
    const binding = { purpose: "API_SUBMISSION" as const, sessionId: operationId, planFingerprint: op.identity.payloadPlan.fingerprint, bindingDigest: sha256(`${op.payload.sha256}|${a.destinationCanonical}`), sourcePatchId: op.identity.replacementPlan?.fingerprint ?? "NO_SOURCE_PATCH", apiContractEvidenceDigest: "OWNER_CONTRACT_2026_12_09" };
    env.authorizations.grant(binding, { status: "READY" });
    if (!env.authorizations.consume(binding)) return { ok: false, reason: "the single-use API_SUBMISSION authorization could not be consumed" };
    const entered = env.store.transition(operationId, "SUBMISSION_IN_PROGRESS", { kind: "API_AUTHORIZATION_CONSUMED" });
    if (!entered.ok) return { ok: false, reason: entered.reason };
    const recorded = saveOrReason(env, op, "SUBMISSION");
    if (recorded !== null) {
      env.store.transition(operationId, "BLOCKED", { kind: "SUBMISSION_RESULT", classification: "NOT_SENT", mutationOutcome: "NOT_SENT" });
      env.store.record(operationId, (o) => void (o.blockers = [`the operation record could not be saved before sending (${recorded}); nothing was sent`]));
      return { ok: false, reason: "write-ahead operation record failed; nothing was sent" };
    }
    const api = await sendBulkUpsert(prepareRequest({ json: op.payload.json, sha256: op.payload.sha256, expected: expectedRecords(op) }, a.destinationCanonical), a.transport, { timeoutMs: a.timeoutMs, maxResponseBytes: a.maxResponseBytes });
    env.store.record(operationId, (o) => void (o.submission = { classification: api.classification, mutationOutcome: api.mutationOutcome, httpStatus: api.httpStatus, destination: a.destinationCanonical, at: new Date().toISOString(), notes: [...api.notes] }));
    if (api.mutationOutcome === "NOT_SENT") env.store.record(operationId, (o) => void (o.remote = { ...o.remote, outcome: "NOT_SUBMITTED", origin: "NONE", notes: [...api.notes] }));
    else recordResponse(env.store, op, "DIRECT_RESPONSE", api.analysis, api.notes);
    const t = env.store.transition(operationId, api.mutationOutcome === "CONFIRMED" ? "DIRECT_RESPONSE_CONFIRMED" : api.mutationOutcome === "PARTIAL" ? "REMOTE_PARTIAL" : api.mutationOutcome === "UNKNOWN" ? "REMOTE_OUTCOME_UNKNOWN" : "BLOCKED", { kind: "SUBMISSION_RESULT", classification: api.classification, mutationOutcome: api.mutationOutcome });
    if (!t.ok) throw new Error(t.reason);
    finalSave(env, op);
    return { ok: true, operation: op, api };
  } finally {
    held.release();
  }
}

export interface ManualResponseArgs {
  responseText: string;
  confirm(analysis: UpsertResponseAnalysis): Promise<Confirmation>;
}

export async function recordManualResponse(env: ExecutionEnv, operationId: string, a: ManualResponseArgs): Promise<{ ok: true; operation: LocalizationOperation; analysis: UpsertResponseAnalysis } | (Refusal & { analysis?: UpsertResponseAnalysis })> {
  const op = lookup(env, operationId);
  if (!op) return { ok: false, reason: "unknown or expired operation" };
  if (op.state === "PREPARED") return { ok: false, reason: "export the operation's exact JSON first (localization_get_operation_payload); a response can only belong to an exported payload" };
  if (op.state !== "EXPORTED" && op.state !== "REMOTE_OUTCOME_UNKNOWN" && op.state !== "REMOTE_PARTIAL") return { ok: false, reason: `a pasted response is not accepted in state ${op.state}` };
  const analysis = analyzeBulkUpsertResponse(a.responseText, expectedRecords(op));
  if (analysis.outcome !== "CONFIRMED" && analysis.outcome !== "INCOMPLETE") return { ok: false, reason: `the response is not a bulkupsert success response for this payload: ${analysis.notes.join("; ")}`, analysis };
  // A response that matches none of the operation's key/tenantId/storeId tuples belongs to another payload. A response
  // that matches them but lacks a language (e.g. TR-only) is recorded as a coverage limitation (REMOTE_PARTIAL).
  if (analysis.counts.missing === analysis.counts.expected) return { ok: false, reason: "the response contains none of this operation's records (no matching key, tenantId and storeId: wrong payload or wrong response)", analysis };
  const c = await a.confirm(analysis);
  if (!c.ok) return { ok: false, reason: `the response origin was not confirmed in the host dialog (${c.outcome}): ${c.detail} — nothing was recorded`, outcome: c.outcome, analysis };
  const current = lookup(env, operationId);
  if (!current || current.state !== op.state) return { ok: false, reason: "the operation changed while the dialog was open; nothing was recorded", analysis };
  recordResponse(env.store, op, "MANUAL_RESPONSE", analysis, ["developer-pasted response, origin confirmed in the host dialog (owner-provided evidence, not an independently authenticated server response)"]);
  if (!(analysis.outcome === "INCOMPLETE" && op.state === "REMOTE_PARTIAL")) {
    const t = env.store.transition(operationId, analysis.outcome === "CONFIRMED" ? "MANUAL_RESPONSE_CONFIRMED" : "REMOTE_PARTIAL", { kind: "MANUAL_RESPONSE", outcome: analysis.outcome });
    if (!t.ok) return { ok: false, reason: t.reason, analysis };
  }
  finalSave(env, op);
  return { ok: true, operation: op, analysis };
}

export interface ReplacementArgs {
  replacementPlan: ReplacementPlan;
  root: string;
  commonDir: string;
  maxFileBytes: number;
  writerMode: "DISABLED" | "IN_PLACE" | "ATOMIC_SAME_DIRECTORY";
  revalidate(): Promise<string[]>;
  confirm(): Promise<Confirmation>;
  /** Test-only fault injection (never set by production tools). */
  writerHooks?: WriterDeps["hooks"];
  fsOverrides?: WriterDeps["fsOverrides"];
}

export async function replaceSource(env: ExecutionEnv, operationId: string, a: ReplacementArgs): Promise<{ ok: true; operation: LocalizationOperation } | Refusal> {
  const op = lookup(env, operationId);
  if (!op) return { ok: false, reason: "unknown or expired operation" };
  if (!RESPONSE_CONFIRMED_STATES.has(op.state) || op.remote.outcome !== "CONFIRMED") return { ok: false, reason: `source replacement requires a complete confirmed bulkupsert response for every record (current ${op.state}); partial or unknown outcomes block it` };
  if (op.state !== "DIRECT_RESPONSE_CONFIRMED" || op.remote.origin !== "DIRECT_RESPONSE") return { ok: false, reason: "source localization follows only a direct response from the one-click Send Request; a pasted (manual) response never changes source files" };
  const bound = op.identity.replacementPlan;
  if (!bound || bound.replacementPlanId !== a.replacementPlan.replacementPlanId || bound.fingerprint !== a.replacementPlan.fingerprint) return { ok: false, reason: "the source diff is not the operation's bound source diff (prepare the operation with its current source diff)" };
  if (a.replacementPlan.eligibility !== "ELIGIBLE") return { ok: false, reason: `the source diff is ${a.replacementPlan.eligibility}: every selected occurrence needs an exact edit` };
  if (a.writerMode === "DISABLED") return { ok: false, reason: "production source writes are DISABLED by the owner policy (activation.sourceWriter)" };
  if (a.writerMode === "ATOMIC_SAME_DIRECTORY") return { ok: false, reason: ATOMIC_WRITER_METADATA_REFUSAL };
  const held = lock(env, op, "SOURCE_REPLACEMENT");
  if (!held.ok) return held;
  try {
    const stale = await a.revalidate();
    if (stale.length) {
      env.store.record(operationId, (o) => void ((o.sourceEvidence = "STALE"), (o.blockers = [...new Set([...o.blockers, "source evidence changed after the API response: the replacement is blocked; the API result and the original JSON are kept (never re-sent)"])].slice(0, 20))));
      return { ok: false, reason: `stale source evidence: ${stale.join("; ")} — the API result is kept, nothing is re-sent, the replacement is blocked` };
    }
    const c = await a.confirm();
    if (!c.ok) return { ok: false, reason: `not confirmed in the host dialog (${c.outcome}): ${c.detail} — no file was touched`, outcome: c.outcome };
    const binding = { purpose: "SOURCE_REPLACEMENT" as const, sessionId: operationId, planFingerprint: op.identity.payloadPlan.fingerprint, bindingDigest: a.replacementPlan.fingerprint, sourcePatchId: a.replacementPlan.fingerprint, apiContractEvidenceDigest: op.payload.sha256 };
    env.authorizations.grant(binding, { status: "READY" });
    if (!env.authorizations.consume(binding)) return { ok: false, reason: "the single-use SOURCE_REPLACEMENT authorization could not be consumed" };
    const entered = env.store.transition(operationId, "REPLACEMENT_IN_PROGRESS", { kind: "REPLACEMENT_AUTHORIZATION_CONSUMED" });
    if (!entered.ok) return { ok: false, reason: entered.reason };
    env.store.record(operationId, (o) => void (o.replacement = { status: "PARTIAL", stage: "WRITE", files: a.replacementPlan.files.map((f) => ({ path: f.path, outcome: "NOT_ATTEMPTED", detail: "not attempted" })), gitMetadataUnchanged: null, at: new Date().toISOString(), reasons: [] }));
    const recorded = saveOrReason(env, op, "REPLACEMENT");
    if (recorded !== null) {
      env.store.record(operationId, (o) => void (o.replacement = { status: "FAILED_BEFORE_WRITE", stage: "WRITE", files: a.replacementPlan.files.map((f) => ({ path: f.path, outcome: "NOT_ATTEMPTED", detail: "not attempted: the operation record could not be saved" })), gitMetadataUnchanged: null, at: new Date().toISOString(), reasons: [`operation record could not be saved before writing (${recorded})`] }));
      env.store.transition(operationId, "BLOCKED", { kind: "WRITER_REPORT", status: "FAILED_BEFORE_WRITE", written: 0 });
      return { ok: false, reason: "write-ahead operation record failed; no file was touched" };
    }
    let used = false;
    const onFile = async (f: FileOutcome): Promise<void> => {
      env.store.record(operationId, (o) => {
        const x = o.replacement?.files.find((y) => y.path === f.path);
        if (x) [x.outcome, x.detail] = [f.outcome, f.detail];
      });
      env.manifests.save(manifestOf(op, "REPLACEMENT"));
      await a.writerHooks?.afterFileOutcome?.(f);
    };
    let report;
    try {
      report = await executeReplacementPlan(a.replacementPlan, {
        root: a.root,
        commonDir: a.commonDir,
        maxFileBytes: a.maxFileBytes,
        mode: a.writerMode,
        revalidate: async () => (await a.revalidate()).map((detail) => ({ code: "STALE", detail })),
        // The single-use authorization was consumed above; the writer's own step accepts it exactly once.
        authorize: () => (used ? { ok: false, reason: "authorization already used" } : ((used = true), { ok: true })),
        hooks: { ...a.writerHooks, afterFileOutcome: onFile },
        ...(a.fsOverrides ? { fsOverrides: a.fsOverrides } : {}),
      });
    } catch (error) {
      env.store.transition(operationId, "RECOVERY_REQUIRED", { kind: "INTERRUPTED", detail: `interrupted during replacement: ${error instanceof Error ? error.message : String(error)}` });
      finalSave(env, op);
      return { ok: true, operation: op };
    }
    env.store.record(operationId, (o) => {
      o.replacement = { status: report.status, stage: report.stage, files: report.files.map((f) => ({ path: f.path, outcome: f.outcome, detail: f.detail })), gitMetadataUnchanged: report.gitMetadata.unchanged, at: new Date().toISOString(), reasons: [...report.reasons] };
      o.sourceEvidence = "NOT_REVALIDATED_AFTER_EXECUTION";
    });
    const written = report.files.filter((f) => f.outcome === "WRITTEN_VERIFIED" || f.outcome === "WRITTEN_UNVERIFIED" || f.outcome === "WRITE_FAILED_CONTENT_UNKNOWN").length;
    const t = env.store.transition(operationId, report.status === "COMPLETE" ? "COMPLETED" : report.status === "PARTIAL" ? "RECOVERY_REQUIRED" : "BLOCKED", { kind: "WRITER_REPORT", status: report.status, written });
    if (!t.ok) throw new Error(t.reason);
    finalSave(env, op);
    return { ok: true, operation: op };
  } finally {
    held.release();
  }
}
