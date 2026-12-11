import type { ServerContext } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { UpsertResponseAnalysis } from "../api/bulkupsert-response.js";
import { API_CONTRACT_EVIDENCE, evaluateExecutionGate } from "../api/contract.js";
import { evaluateDestination, loadDestinationPolicy } from "../api/destination.js";
import { LocalizationMcpError } from "../errors.js";
import { operationSummary } from "../operation/lifecycle.js";
import { repositoryBlocker, repositoryExecutionStatus } from "../operation/interrupted.js";
import { RECORD_STATES, RESPONSE_CONFIRMED_STATES } from "../operation/model.js";
import { recordManualResponse, type Confirmation, type ExecutionEnv } from "../operation/executor.js";
import type { LocalizationOperation } from "../operation/store.js";
import type { PayloadPlan } from "../payload/plan-store.js";
import { evaluateReplacementGate } from "../replace/prerequisites.js";
import type { ReplacementPlan } from "../replace/store.js";
import type { RawResponse } from "./one-click-state.js";
import { runHostConfirmation, type HostConfirmationField } from "../review/confirmation.js";
import { elicitFromContext } from "../diagnostics/elicitation.js";
import { activationPolicy, guarded, requireValidConfig, textAndStructured, type ToolContext } from "./context.js";
import { writerPolicyUsable } from "../replace/prerequisites.js";
import { configDir } from "./payload-plan.js";

/**
 * Execution helpers plus the one remaining host-dialog tool, `localization_record_manual_response`, which only records
 * a pasted response (it never sends and never changes source files). Sending and source localization happen only
 * through the one-click Send Request path (`src/tools/one-click.ts`); no MCP tool sends or writes. There is no
 * generic HTTP, shell, file-write or patch capability anywhere.
 */

export const MANUAL_RESPONSE_TOOL = "localization_record_manual_response";

const Id = z.string().min(1).max(64);
const Hex = z.string().regex(/^[0-9a-f]{64}$/);
export const MAX_MANUAL_RESPONSE_CHARS = 1_000_000;

export function executionEnv(ctx: ToolContext): ExecutionEnv {
  return { store: ctx.operationStore, coordinator: ctx.coordinator, manifests: ctx.manifestStore, stateDir: ctx.stateDir, authorizations: ctx.authorizations };
}

/** Direct-submission gate re-evaluated NOW (owner destinations file, owner policy) for a plan. */
export function directSubmissionGate(ctx: ToolContext, plan: PayloadPlan, evidence: { planCurrent: boolean; evidenceValid: boolean }) {
  const destination = plan.workflowMode === "DIRECT_API_SUBMISSION" ? evaluateDestination(plan.destination?.entered ?? null, loadDestinationPolicy(configDir(ctx))) : null;
  const gate = evaluateExecutionGate({
    workflowMode: plan.workflowMode,
    planCurrent: evidence.planCurrent,
    evidenceValid: evidence.evidenceValid,
    reservationsValid: evidence.evidenceValid,
    localConflictsResolved: evidence.evidenceValid,
    contract: API_CONTRACT_EVIDENCE,
    destination: destination ? { authorized: destination.allowlisted, transportAcceptable: destination.transportAcceptable } : null,
    durableRecords: ctx.stateDir !== null,
    bodyVerified: evidence.evidenceValid,
  });
  const blockers = [...gate.blockers];
  if (destination && destination.canonical !== plan.destination?.canonical) blockers.push("the destination evaluation changed since the plan was built");
  return { status: blockers.length ? ("BLOCKED" as const) : ("READY" as const), blockers, destination };
}

/** Reasons the source replacement of an operation cannot be offered right now (empty = may be offered). */
export function sourceReplacementBlockers(ctx: ToolContext, op: LocalizationOperation | null, rp: ReplacementPlan | null): string[] {
  if (!rp) return ["no current source diff"];
  return evaluateReplacementGate({
    replacementValid: !ctx.replacementStore.invalidation(rp.replacementPlanId),
    eligibility: rp.eligibility,
    operation: op ? { state: op.state, responseOutcome: op.remote.outcome, responseConfirmed: RESPONSE_CONFIRMED_STATES.has(op.state), boundToThisDiff: op.identity.replacementPlan?.replacementPlanId === rp.replacementPlanId && op.identity.replacementPlan.fingerprint === rp.fingerprint, sourceEvidenceStale: op.sourceEvidence === "STALE" } : null,
    writerPolicy: activationPolicy(ctx).sourceWriter,
    durableRecords: ctx.stateDir !== null,
  }).blockers;
}

/**
 * Why one-click Send Request is unavailable for a review right now (empty = available). Checked before anything is
 * sent: the exact plan must be current and DIRECT, the destination authorized, durable records enabled, the writer
 * policy usable, and the localization-only source diff for exactly these occurrences ELIGIBLE (predictable replacement
 * blockers are surfaced here, never discovered after sending). Never authorization by itself.
 */
export function oneClickBlockers(ctx: ToolContext, i: { stale: boolean; plan: PayloadPlan | null; replacement: ReplacementPlan | null; replacementIssues: readonly string[]; currentOperation: LocalizationOperation | null; running: boolean }): string[] {
  if (i.running) return ["the request is already running"];
  if (i.stale) return ["the review is STALE"];
  if (!i.plan) return ["no current payload plan"];
  if (i.plan.workflowMode !== "DIRECT_API_SUBMISSION") return ["Manual Export mode: select Direct API Submission to send"];
  if (i.currentOperation && i.currentOperation.state !== "PREPARED") return [`the operation for this payload is ${i.currentOperation.state}: a payload is sent at most once`];
  const blockers: string[] = [];
  // Read-only: an execution lock held by a running or interrupted run (this or an earlier process) blocks sending.
  const repository = repositoryBlocker(repositoryExecutionStatus(executionEnv(ctx), i.plan.repository.commonDir));
  if (repository) blockers.push(repository);
  blockers.push(...directSubmissionGate(ctx, i.plan, { planCurrent: true, evidenceValid: true }).blockers);
  const writer = writerPolicyUsable(activationPolicy(ctx).sourceWriter);
  if (!writer.ok) blockers.push(`source writer: ${writer.detail}`);
  if (!i.replacement) blockers.push(`source replacement not available: ${i.replacementIssues[0] ?? "no source diff for this payload"}`);
  else if (i.replacement.eligibility !== "ELIGIBLE") {
    const first = i.replacement.blocked[0];
    blockers.push(`replacement blocked: ${i.replacement.blocked.length} text(s) cannot be localized automatically${first ? ` (${first.reason}${first.detail ? `: ${first.detail}` : ""})` : ""}; untick them to send`);
  }
  const used = ctx.operationStore.payloadUse(i.plan.sha256);
  if (used.exportedBy.length || used.submittedBy.length) blockers.push("these exact payload bytes were already exported or submitted; they are never sent again directly");
  return blockers;
}

function requireOperation(ctx: ToolContext, id: string): LocalizationOperation {
  const f = ctx.operationStore.lookup(id);
  if (!f.ok) throw new LocalizationMcpError("OPERATION_NOT_FOUND", `Operation ${f.reason === "EXPIRED" ? "has expired" : f.reason === "MALFORMED_ID" ? "ID is malformed" : "is unknown"}.`);
  return f.operation;
}

async function hostConfirm(ctx: ToolContext, handlerCtx: ServerContext, message: string, fields: HostConfirmationField[]): Promise<Confirmation> {
  const config = requireValidConfig(ctx);
  const r = await runHostConfirmation({ clientCapabilities: ctx.server.server.getClientCapabilities(), elicit: elicitFromContext(handlerCtx), timeoutMs: config.diagnostics.elicitationTimeoutMs, message, fields, signal: handlerCtx.mcpReq.signal });
  ctx.logger.info("execution confirmation finished", { outcome: r.outcome });
  return r.outcome === "accepted" ? { ok: true } : { ok: false, outcome: r.outcome, detail: r.detail };
}

const brandsLine = (op: LocalizationOperation): string => op.identity.brands.map((b) => `${b.id} (tenant ${b.tenantId} / store ${b.storeId})`).join(", ");

const Summary = z.object({ operationId: z.string(), state: z.string(), remote: z.object({ outcome: z.string(), origin: z.string(), expected: z.int(), confirmed: z.int(), missingOrMismatched: z.int(), unresolved: z.int() }), replacement: z.object({ status: z.string(), affectedFiles: z.int(), written: z.int(), failed: z.int(), notAttempted: z.int() }), recoveryRequired: z.boolean(), blockers: z.array(z.string()) });
const RecordOut = z.object({ key: z.string(), tenantId: z.int(), storeId: z.int(), state: z.enum(RECORD_STATES), detail: z.string() });
const summarize = (op: LocalizationOperation) => {
  const s = operationSummary(op);
  return { operationId: s.operationId, state: s.state, remote: { ...s.remote }, replacement: { ...s.replacement }, recoveryRequired: s.recoveryRequired, blockers: s.blockers };
};
const analysisCounts = (a: UpsertResponseAnalysis | null | undefined) => (a ? { ...a.counts } : null);
const Counts = z.object({ expected: z.int(), confirmed: z.int(), missing: z.int(), mismatched: z.int(), languageNotReturned: z.int(), duplicates: z.int(), unexpected: z.int() }).nullable();

/** Display bound for the raw response in a tool result (the receive limit api.maxResponseBytes is unchanged). */
export const RAW_RESPONSE_DISPLAY_BYTES = 256 * 1024;


/** Raw response as text — never cut: a body above the display bound is reported by size only. */
export function rawResponseOf(body: Uint8Array | undefined): RawResponse {
  if (!body) return { status: "NOT_RECEIVED", bytes: null, text: null };
  if (body.byteLength > RAW_RESPONSE_DISPLAY_BYTES) return { status: "TOO_LARGE_TO_DISPLAY", bytes: body.byteLength, text: null };
  try {
    return { status: "AVAILABLE", bytes: body.byteLength, text: new TextDecoder("utf-8", { fatal: true }).decode(body) };
  } catch {
    return { status: "NOT_UTF8", bytes: body.byteLength, text: null };
  }
}

export function registerExecutionTools(ctx: ToolContext): void {

  ctx.server.registerTool(
    MANUAL_RESPONSE_TOOL,
    {
      title: "Record a pasted bulkupsert response for an exported payload (host-confirmed)",
      description:
        "After the developer submitted the EXPORTED JSON with an independently authorized API client, validates the pasted bulkupsert response (bounded text) against the operation's exact immutable payload with the same parser as direct submission, then asks the HOST to show a dialog in which the developer confirms the response's origin and that it belongs to exactly this payload. Sends nothing (no POST, no read-back). The result is owner-provided evidence (MANUAL_RESPONSE_CONFIRMED), never an authenticated server response.",
      inputSchema: z.strictObject({ operationId: Id, expectedPayloadSha256: Hex, responseJson: z.string().min(1).max(MAX_MANUAL_RESPONSE_CHARS) }),
      outputSchema: z.object({ outcome: z.enum(["RECORDED", "REFUSED"]), reason: z.string().nullable(), operation: Summary.nullable(), analysis: z.object({ outcome: z.string(), counts: Counts, notes: z.array(z.string()) }).nullable(), records: z.array(RecordOut), requestSent: z.literal(false) }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      _meta: { ui: { visibility: ["model", "app"] } },
    },
    (args, handlerCtx) =>
      guarded(ctx, MANUAL_RESPONSE_TOOL, async () => {
        requireValidConfig(ctx);
        const op = requireOperation(ctx, args.operationId);
        const refuse = (reason: string, a?: UpsertResponseAnalysis) => textAndStructured(`Manual response REFUSED — ${reason}`, { outcome: "REFUSED", reason, operation: summarize(op), analysis: a ? { outcome: a.outcome, counts: analysisCounts(a), notes: [...a.notes] } : null, records: a ? a.records.slice(0, 500).map((x) => ({ key: x.key, tenantId: x.tenantId, storeId: x.storeId, state: x.state, detail: x.detail })) : [], requestSent: false });
        if (op.payload.sha256 !== args.expectedPayloadSha256) return refuse("expectedPayloadSha256 does not match the operation's exact payload");
        const r = await recordManualResponse(executionEnv(ctx), op.operationId, {
          responseText: args.responseJson,
          confirm: (a) =>
            hostConfirm(
              ctx,
              handlerCtx,
              [
                "Localization MCP — RECORD A PASTED API RESPONSE (nothing is sent).",
                `Operation ${op.operationId} · payload SHA-256 ${op.payload.sha256} · ${op.payload.records.length} records · brands ${brandsLine(op)} · tags ${op.identity.tags.join(", ")}`,
                `The pasted response confirms ${a.counts.confirmed} of ${a.counts.expected} record(s) (${a.counts.missing} missing, ${a.counts.mismatched} mismatched, ${a.counts.languageNotReturned} without every language, ${a.counts.unexpected} unexpected).`,
                "Confirm only if YOU submitted exactly this exported JSON with an authorized API client and pasted that request's own response.",
              ].join("\n"),
              [
                { key: "submittedExactPayload", title: "I submitted exactly this exported JSON (same payload hash)", description: "With an independently authorized API client." },
                { key: "responseBelongsToPayload", title: "The pasted text is the API's response to that request", description: "Not edited, not from another request." },
              ],
            ),
        });
        if (!r.ok) return refuse(r.reason, r.analysis);
        const s = summarize(r.operation);
        return textAndStructured(`Manual response RECORDED (owner-provided evidence): operation ${s.state}; ${s.remote.confirmed} of ${s.remote.expected} record(s) confirmed. Nothing was sent.`, { outcome: "RECORDED", reason: null, operation: s, analysis: { outcome: r.analysis.outcome, counts: analysisCounts(r.analysis), notes: [...r.analysis.notes] }, records: r.operation.remote.records.slice(0, 500).map((x) => ({ ...x })), requestSent: false });
      }),
  );

}
