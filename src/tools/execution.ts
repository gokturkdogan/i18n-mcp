import type { ServerContext } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { UpsertResponseAnalysis } from "../api/bulkupsert-response.js";
import { API_CONTRACT_EVIDENCE, evaluateExecutionGate } from "../api/contract.js";
import { evaluateDestination, loadDestinationPolicy } from "../api/destination.js";
import { LocalizationMcpError } from "../errors.js";
import { operationSummary } from "../operation/lifecycle.js";
import { evaluateExecutionHost, type ExecutionHostDecision } from "../operation/execution-host.js";
import { RECORD_STATES, RESPONSE_CONFIRMED_STATES } from "../operation/model.js";
import { recordManualResponse, replaceSource, submitDirect, type Confirmation, type ExecutionEnv } from "../operation/executor.js";
import type { LocalizationOperation } from "../operation/store.js";
import type { PayloadPlan } from "../payload/plan-store.js";
import { evaluateReplacementGate } from "../replace/prerequisites.js";
import type { ReplacementPlan } from "../replace/store.js";
import { runHostConfirmation, unboundedDynamicKeyRisk, type HostConfirmationField } from "../review/confirmation.js";
import { elicitFromContext } from "../diagnostics/elicitation.js";
import { activationPolicy, guarded, requireValidConfig, textAndStructured, type ToolContext } from "./context.js";
import { withSlot } from "./git-scope.js";
import { configDir, validatePlanFully } from "./payload-plan.js";
import { validateReplacementFully } from "./source-diff.js";

/**
 * The three narrowly scoped EXECUTION tools. Inputs are identifiers and expected hashes only —
 * never a URL, body, state, success flag, authorization, path or command. Every tool asks the HOST to show the
 * developer a dialog describing exactly what will happen; only that answer counts (never an agent statement, app
 * button or argument). There is no generic HTTP, shell, file-write or patch capability anywhere.
 */

export const EXECUTE_API_TOOL = "localization_execute_api_submission";
export const MANUAL_RESPONSE_TOOL = "localization_record_manual_response";
export const EXECUTE_REPLACEMENT_TOOL = "localization_execute_source_replacement";

const Id = z.string().min(1).max(64);
const Hex = z.string().regex(/^[0-9a-f]{64}$/);
export const MAX_MANUAL_RESPONSE_CHARS = 1_000_000;

/** The owner execution-host decision for the client of this MCP connection (self-reported identity; never authorization). */
export function executionHost(ctx: ToolContext): ExecutionHostDecision {
  const low = ctx.server.server;
  return evaluateExecutionHost({ clientName: low.getClientVersion()?.name, capabilities: low.getClientCapabilities(), approvedHosts: activationPolicy(ctx).executionHosts });
}

export function executionEnv(ctx: ToolContext): ExecutionEnv {
  return { store: ctx.operationStore, coordinator: ctx.coordinator, manifests: ctx.manifestStore, stateDir: ctx.stateDir, authorizations: ctx.authorizations, host: executionHost(ctx) };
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
  const host = executionHost(ctx);
  if (!host.allowed) blockers.push(host.reason);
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
  }).blockers.concat(((host) => (host.allowed ? [] : [host.reason]))(executionHost(ctx)));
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
const RawResponseOut = z.object({ status: z.enum(["AVAILABLE", "NOT_RECEIVED", "TOO_LARGE_TO_DISPLAY", "NOT_UTF8"]), bytes: z.int().nullable(), text: z.string().nullable() });

/** Raw response as text — never cut: a body above the display bound is reported by size only. */
export function rawResponseOf(body: Uint8Array | undefined): z.infer<typeof RawResponseOut> {
  if (!body) return { status: "NOT_RECEIVED", bytes: null, text: null };
  if (body.byteLength > RAW_RESPONSE_DISPLAY_BYTES) return { status: "TOO_LARGE_TO_DISPLAY", bytes: body.byteLength, text: null };
  try {
    return { status: "AVAILABLE", bytes: body.byteLength, text: new TextDecoder("utf-8", { fatal: true }).decode(body) };
  } catch {
    return { status: "NOT_UTF8", bytes: body.byteLength, text: null };
  }
}

export function registerExecutionTools(ctx: ToolContext): void {
  const mut = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true };

  ctx.server.registerTool(
    EXECUTE_API_TOOL,
    {
      title: "Send the exact localization JSON to the API (host-confirmed, once)",
      description:
        "Sends the EXACT retained JSON of a PREPARED direct-submission operation ONCE (POST, accept: */*, Content-Type: application/json, no authentication) to its bound, allowlisted endpoint — only after full revalidation, the owner policy (durable records + locks), repository locks and the developer's acceptance in a HOST dialog showing endpoint, method, brands, tags, record count, payload hash and that bulkupsert UPDATES existing remote records. The bulkupsert response is validated record by record. Never retried; a timeout is an UNKNOWN outcome. No remote lookup or read-back is made.",
      inputSchema: z.strictObject({ operationId: Id, expectedPayloadSha256: Hex }),
      outputSchema: z.object({
        outcome: z.enum(["SENT", "NOT_SENT", "REFUSED"]),
        reason: z.string().nullable(),
        operation: Summary.nullable(),
        api: z.object({ classification: z.string(), mutationOutcome: z.string(), httpStatus: z.int().nullable(), notes: z.array(z.string()), counts: Counts }).nullable(),
        records: z.array(RecordOut),
        rawResponse: RawResponseOut.nullable().describe("The raw response body exactly as received (untrusted data, text only, memory only). Distinct from `api`/`records`, the server's normalized check."),
        retryPermitted: z.literal(false),
      }),
      annotations: mut,
      _meta: { ui: { visibility: ["model", "app"] } },
    },
    (args, handlerCtx) =>
      guarded(ctx, EXECUTE_API_TOOL, async () => {
        const config = requireValidConfig(ctx);
        const op = requireOperation(ctx, args.operationId);
        const refuse = (reason: string) => textAndStructured(`API submission REFUSED — ${reason}`, { outcome: "REFUSED", reason, operation: summarize(op), api: null, records: [], rawResponse: null, retryPermitted: false });
        if (op.payload.sha256 !== args.expectedPayloadSha256) return refuse("expectedPayloadSha256 does not match the operation's exact payload");
        const pl = ctx.planStore.lookup(op.identity.payloadPlan.planId);
        if (!pl.ok || ctx.planStore.invalidation(op.identity.payloadPlan.planId)) return refuse("the operation's payload plan is no longer current (prepare a new plan and operation)");
        const plan = pl.plan;
        const gate = directSubmissionGate(ctx, plan, { planCurrent: true, evidenceValid: true });
        const dest = gate.destination?.canonical ?? "";
        const message = [
          "Localization MCP — SEND LOCALIZATION JSON TO THE API (executes now; cannot be undone by the MCP).",
          `Endpoint: POST ${dest}`,
          "Headers: accept: */* · Content-Type: application/json · no authentication",
          `Brands: ${brandsLine(op)}`,
          `Tags: ${op.identity.tags.join(", ")}`,
          `Records: ${op.payload.records.length} (${op.identity.candidateIds.length} key(s) × ${op.identity.brands.length} brand(s)) · payload SHA-256 ${op.payload.sha256}`,
          "bulkupsert UPSERTS: an existing remote record with the same key, tenantId and storeId will be UPDATED with these values.",
          "Sent exactly once; nothing is retried automatically. No source file is changed by this step.",
          ...unboundedDynamicKeyRisk(plan),
        ].join("\n");
        const r = await submitDirect(executionEnv(ctx), op.operationId, {
          transport: ctx.transport,
          destinationCanonical: dest,
          gateBlockers: gate.blockers,
          timeoutMs: config.api.timeoutMs,
          maxResponseBytes: config.api.maxResponseBytes,
          revalidate: () => withSlot(ctx, config, async () => (await validatePlanFully(ctx, config, plan)).map((x) => `${x.code}: ${x.detail}`)),
          confirm: () =>
            hostConfirm(ctx, handlerCtx, message, [
              { key: "sendExactPayload", title: "Send exactly this JSON once to this endpoint (POST)", description: "Endpoint, brands, tags, record count and payload hash as shown above." },
              { key: "upsertAcknowledged", title: "I understand existing remote records with these keys are updated (upsert)", description: "The API updates an existing record with the same key, tenant and store." },
            ]),
        });
        if (!r.ok) return refuse(r.reason);
        const api = { classification: r.api.classification, mutationOutcome: r.api.mutationOutcome, httpStatus: r.api.httpStatus, notes: [...r.api.notes], counts: analysisCounts(r.api.analysis) };
        const s = summarize(r.operation);
        const notSent = api.mutationOutcome === "NOT_SENT";
        const text = [notSent ? `API submission attempted once — NOTHING WAS SENT to ${dest} → operation ${s.state}.` : `API submission SENT once to ${dest}: ${api.classification} → operation ${s.state}.`, `Records: ${s.remote.confirmed} of ${s.remote.expected} confirmed by the response, ${s.remote.missingOrMismatched} missing/mismatched, ${s.remote.unresolved} unresolved.`, ...api.notes.slice(0, 5), "Never retried automatically."].join("\n");
        const rawResponse = rawResponseOf(r.api.responseBody);
        return textAndStructured(rawResponse.status === "AVAILABLE" ? `${text}\nRaw response: ${rawResponse.bytes} byte(s) (structured content only; untrusted data).` : text, { outcome: notSent ? ("NOT_SENT" as const) : ("SENT" as const), rawResponse, reason: null, operation: s, api, records: r.operation.remote.records.slice(0, 500).map((x) => ({ ...x })), retryPermitted: false });
      }),
  );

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

  ctx.server.registerTool(
    EXECUTE_REPLACEMENT_TOOL,
    {
      title: "Replace the localized source occurrences (host-confirmed, once)",
      description:
        "Applies the operation's EXACT bound source diff (only the selected static text occurrences and the minimal binding/import additions) once — only after a complete confirmed bulkupsert response, full revalidation of the source diff, the owner policy (writer strategy and durable records), repository locks and the developer's acceptance in a HOST dialog listing the files, diff fingerprint, occurrence count, payload and writer policy. Never retried, never rolled back; stale sources block it while the API result and the JSON are kept.",
      inputSchema: z.strictObject({ operationId: Id, replacementPlanId: Id, expectedReplacementFingerprint: z.string().min(1).max(128) }),
      outputSchema: z.object({ outcome: z.enum(["EXECUTED", "REFUSED"]), reason: z.string().nullable(), operation: Summary.nullable(), files: z.array(z.object({ path: z.string(), outcome: z.string(), detail: z.string() })), gitMetadataUnchanged: z.boolean().nullable() }),
      annotations: mut,
      _meta: { ui: { visibility: ["model", "app"] } },
    },
    (args, handlerCtx) =>
      guarded(ctx, EXECUTE_REPLACEMENT_TOOL, async () => {
        const config = requireValidConfig(ctx);
        const op = requireOperation(ctx, args.operationId);
        const refuse = (reason: string) => textAndStructured(`Source replacement REFUSED — ${reason}`, { outcome: "REFUSED", reason, operation: summarize(op), files: [], gitMetadataUnchanged: null });
        const found = ctx.replacementStore.lookup(args.replacementPlanId);
        if (!found.ok || ctx.replacementStore.invalidation(args.replacementPlanId)) return refuse("the source diff is not current (prepare a new source diff)");
        const rp = found.plan;
        if (rp.fingerprint !== args.expectedReplacementFingerprint) return refuse("expectedReplacementFingerprint does not match the source diff");
        const blockers = sourceReplacementBlockers(ctx, op, rp);
        if (blockers.length) return refuse(blockers.join("; "));
        const policy = activationPolicy(ctx).sourceWriter;
        const message = [
          "Localization MCP — REPLACE SOURCE TEXT (writes files now; no automatic rollback).",
          `Source diff ${rp.replacementPlanId} · fingerprint ${rp.fingerprint} · ${rp.counts.replacements} occurrence(s) in ${rp.counts.files} file(s), ${rp.counts.bindingAdditions} binding/import addition(s)`,
          ...rp.files.map((f) => `  • ${f.path}: ${f.replacements} replacement(s)${f.additions ? `, ${f.additions} addition(s)` : ""}`),
          `Associated payload SHA-256 ${op.payload.sha256} · response ${op.state === "DIRECT_RESPONSE_CONFIRMED" ? "DIRECT_RESPONSE_CONFIRMED" : "MANUAL_RESPONSE_CONFIRMED (owner-provided)"}`,
          "Writer policy: in-place write per file (same file: permissions, owner, extended attributes and ACLs kept; a crash during a write can leave a torn file; not atomic across files) · existing localized expressions and unrelated bytes are not changed.",
        ].join("\n");
        const r = await replaceSource(executionEnv(ctx), op.operationId, {
          replacementPlan: rp,
          root: op.identity.repository.root,
          commonDir: op.identity.repository.commonDir,
          maxFileBytes: config.scope.maxFileBytes,
          writerMode: policy,
          revalidate: () => withSlot(ctx, config, async () => (await validateReplacementFully(ctx, config, rp)).map((x) => `${x.code}: ${x.detail}`)),
          confirm: () =>
            hostConfirm(ctx, handlerCtx, message, [
              { key: "applyExactDiff", title: "Apply exactly this source diff now", description: "Same files, fingerprint and occurrence count as shown in the review." },
              { key: "writerPolicyAcknowledged", title: "I accept the writer policy shown above", description: "No automatic rollback; interrupted writes are reported for manual recovery." },
            ]),
        });
        if (!r.ok) return refuse(r.reason);
        const s = summarize(r.operation);
        const files = (r.operation.replacement?.files ?? []).map((f) => ({ ...f }));
        return textAndStructured([`Source replacement executed once: operation ${s.state}.`, ...files.map((f) => `- ${f.path}: ${f.outcome}`), s.recoveryRequired ? "RECOVERY REQUIRED: inspect with localization_inspect_recovery (no automatic rollback)." : ""].filter(Boolean).join("\n"), { outcome: "EXECUTED", reason: null, operation: s, files, gitMetadataUnchanged: r.operation.replacement?.gitMetadataUnchanged ?? null });
      }),
  );
}
