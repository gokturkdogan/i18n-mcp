import { basename } from "node:path";
import { z } from "zod";
import { LocalizationMcpError } from "../errors.js";
import { OPERATION_STATES, RECORD_STATES } from "../operation/model.js";
import { isTerminal, manifestOf, operationSummary } from "../operation/lifecycle.js";
import type { OperationManifest } from "../operation/manifest.js";
import { inspectRecovery } from "../operation/recovery.js";
import { repositoryExecutionStatus, storedRecord, summarizeRecord, type RepositoryExecutionStatus } from "../operation/interrupted.js";
import type { LocalizationOperation } from "../operation/store.js";
import type { PayloadPlan } from "../payload/plan-store.js";
import type { ReplacementPlan } from "../replace/store.js";
import { guarded, requireValidConfig, textAndStructured, type ToolContext } from "./context.js";
import { withSlot } from "./git-scope.js";
import { validatePlanFully } from "./payload-plan.js";
import { validateReplacementFully } from "./source-diff.js";
import { directSubmissionGate, executionEnv, sourceReplacementBlockers } from "./execution.js";

/**
 * Localization operation tools (MCP_TOOL_CONTRACTS). Read-only for the repository and the API:
 * they prepare an operation record from CURRENT server-owned plans, report its lifecycle and per-record verification,
 * return the exact retained (historical) JSON and inspect recovery from fresh file evidence. No tool accepts a state,
 * a success claim, remote results, an authorization, a path or a command; none sends a request or writes a file.
 */

export const PREPARE_OPERATION_TOOL = "localization_prepare_operation";
export const OPERATION_STATUS_TOOL = "localization_get_operation_status";
export const OPERATION_PAYLOAD_TOOL = "localization_get_operation_payload";
export const INSPECT_RECOVERY_TOOL = "localization_inspect_recovery";

const Id = z.string().min(1).max(64);
const NOTE = "Operation records never authorize anything. Sending and source replacement run only through Send Request in the browser review; recording a pasted response (localization_record_manual_response) needs a host dialog.";

export const OperationSummaryOut = z.object({
  operationId: z.string(),
  state: z.enum(OPERATION_STATES),
  terminal: z.boolean(),
  workflowMode: z.string(),
  payloadPlan: z.object({ planId: z.string(), fingerprint: z.string(), sha256: z.string() }),
  replacementPlan: z.object({ replacementPlanId: z.string(), fingerprint: z.string(), files: z.int() }).nullable(),
  brands: z.array(z.string()),
  tags: z.array(z.string()),
  remote: z.object({ outcome: z.string(), origin: z.string(), expected: z.int(), confirmed: z.int(), missingOrMismatched: z.int(), unresolved: z.int() }),
  responseConfirmed: z.boolean(),
  replacement: z.object({ status: z.string(), affectedFiles: z.int(), written: z.int(), failed: z.int(), notAttempted: z.int() }),
  recoveryRequired: z.boolean(),
  sourceEvidence: z.string(),
  blockers: z.array(z.string()),
  createdAt: z.string(),
  updatedAt: z.string(),
  expiresAt: z.string(),
});
const StoredRecordOut = z.object({
  operationId: z.string(),
  state: z.enum(OPERATION_STATES),
  inProgress: z.enum(["SUBMISSION", "REPLACEMENT"]).nullable(),
  remoteOutcome: z.string(),
  repositoryName: z.string(),
  plannedFiles: z.int(),
  updatedAt: z.string(),
  interpretation: z.string(),
});
const LockOut = z.object({
  status: z.enum(["FREE", "ACTIVE_IN_THIS_SERVER", "ACTIVE_IN_OTHER_PROCESS", "INTERRUPTED", "UNCERTAIN"]),
  operationId: z.string().nullable(),
  ownerPid: z.int().nullable(),
  since: z.string().nullable(),
  lockFile: z.string().nullable().describe("Lock file relative to the owner state directory (~/.config/localization-mcp/). Never deleted automatically."),
  detail: z.string(),
});
function lockOut(s: RepositoryExecutionStatus): z.infer<typeof LockOut> {
  switch (s.status) {
    case "FREE":
      return { status: "FREE", operationId: null, ownerPid: null, since: null, lockFile: null, detail: "no execution lock is held for this repository" };
    case "ACTIVE_IN_THIS_SERVER":
      return { status: s.status, operationId: s.operationId, ownerPid: process.pid, since: s.since, lockFile: null, detail: "a run in this server process holds the repository" };
    case "ACTIVE_IN_OTHER_PROCESS":
      return { status: s.status, operationId: s.operationId, ownerPid: s.pid, since: s.since, lockFile: s.lockFile, detail: "the recorded process still exists (or its PID was reused): treated as active, never as abandoned" };
    case "INTERRUPTED":
      return { status: s.status, operationId: s.operationId, ownerPid: s.pid, since: s.since, lockFile: s.lockFile, detail: "the recorded process no longer exists on this host; that does not prove the API request was not processed" };
    case "UNCERTAIN":
      return { status: s.status, operationId: s.operationId, ownerPid: null, since: null, lockFile: s.lockFile, detail: s.reason };
  }
}

const RecordOut = z.object({ key: z.string(), tenantId: z.int(), storeId: z.int(), state: z.enum(RECORD_STATES), detail: z.string() });
const HistoryOut = z.object({ at: z.string(), from: z.string(), to: z.string(), evidence: z.string(), detail: z.string() });

function requireOperation(ctx: ToolContext, id: string): LocalizationOperation {
  const f = ctx.operationStore.lookup(id);
  if (!f.ok) throw new LocalizationMcpError("OPERATION_NOT_FOUND", `Operation ${f.reason === "EXPIRED" ? "has expired (retention ended)" : f.reason === "MALFORMED_ID" ? "ID is malformed" : "is unknown"}.`);
  return f.operation;
}

function textOf(head: string, s: ReturnType<typeof operationSummary>): string {
  return [
    head,
    `Operation ${s.operationId}: ${s.state} · ${s.workflowMode} · brands ${s.brands.join(", ")} · tags ${s.tags.join(", ")}`,
    `Remote (bulkupsert response${s.remote.origin === "MANUAL_RESPONSE" ? ", developer-pasted" : ""}): ${s.remote.outcome} · ${s.remote.confirmed} of ${s.remote.expected} record(s) confirmed, ${s.remote.missingOrMismatched} missing/mismatched, ${s.remote.unresolved} unresolved`,
    `Source replacement: ${s.replacement.status} · ${s.replacement.affectedFiles} affected file(s), ${s.replacement.written} written, ${s.replacement.failed} failed, ${s.replacement.notAttempted} not attempted${s.recoveryRequired ? " · RECOVERY REQUIRED (inspect with localization_inspect_recovery)" : ""}`,
    ...s.blockers.slice(0, 5).map((b) => `- blocker: ${b}`),
    NOTE,
  ].join("\n");
}

function payloadRecords(plan: PayloadPlan): LocalizationOperation["payload"]["records"] {
  return plan.payload.map((r) => ({ key: r.key, tenantId: r.tenantId, storeId: r.storeId, tr: r.values[0].value, en: r.values[1].value }));
}


/** Records a PREPARED operation for a fully revalidated plan (and its validated source diff identity, if any). */
export function createOperationRecord(ctx: ToolContext, plan: PayloadPlan, replacement: LocalizationOperation["identity"]["replacementPlan"], blockers: readonly string[]): LocalizationOperation {
  const ex = ctx.extractionStore.lookup(plan.extraction.extractionId);
  const p = plan;
  const created = ctx.operationStore.create(
    {
      repository: { ...p.repository, name: basename(p.repository.root) },
      scope: { ...p.scope },
      profile: { ...p.profile },
      extraction: { extractionId: p.extraction.extractionId, fingerprint: ex.ok ? ex.extraction.fingerprint : p.extraction.fingerprint, coverage: p.extraction.coverage },
      draft: { draftId: p.draft.draftId, revision: p.draft.revision, fingerprint: p.draft.fingerprint },
      payloadPlan: { planId: p.planId, fingerprint: p.fingerprint, sha256: p.sha256 },
      workflowMode: p.workflowMode,
      candidateIds: [...p.candidateIds],
      brands: p.brands.map((b) => ({ id: b.id, tenantId: b.tenantId, storeId: b.storeId })),
      tags: [...p.tags],
      destination: p.destination ? { canonical: p.destination.canonical, policyDigest: p.destination.policy.digest, allowlisted: p.destination.allowlisted } : null,
      replacementPlan: replacement,
      reviewRequirements: [...p.reviewRequirements],
    },
    { json: p.json, sha256: p.sha256, records: payloadRecords(p) },
  );
  if (!created.ok) throw new LocalizationMcpError("OPERATION_LIMIT", created.reason);
  const op = created.operation;
  if (blockers.length) ctx.operationStore.record(op.operationId, (o) => void (o.blockers = [...blockers]));
  ctx.manifestStore.save(manifestOf(op, null));
  return op;
}

/** Identity of a validated replacement plan as bound into an operation. */
export function replacementIdentity(rp: ReplacementPlan): NonNullable<LocalizationOperation["identity"]["replacementPlan"]> {
  return { replacementPlanId: rp.replacementPlanId, fingerprint: rp.fingerprint, eligibility: rp.eligibility, files: rp.files.map((x) => ({ path: x.path, beforeSha256: x.beforeSha256, afterSha256: x.afterSha256 })) };
}

export function registerOperationTools(ctx: ToolContext): void {
  const ro = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };

  ctx.server.registerTool(
    PREPARE_OPERATION_TOOL,
    {
      title: "Prepare localization operation (record only)",
      description:
        "Fully revalidates a CURRENT payload plan (and, if given, its CURRENT source diff / replacement plan) and records a server-owned localization operation that binds their exact identities and retains the exact JSON for later inspection. PREPARED only: nothing is sent, nothing is written, nothing is authorized. One active operation per payload plan.",
      inputSchema: z.strictObject({ planId: Id, expectedFingerprint: z.string().min(1).max(128), replacementPlanId: Id.optional(), expectedReplacementFingerprint: z.string().min(1).max(128).optional() }),
      outputSchema: z.object({ operation: OperationSummaryOut, note: z.string() }),
      annotations: { ...ro, idempotentHint: false },
    },
    (args) =>
      guarded(ctx, PREPARE_OPERATION_TOOL, async () => {
        const config = requireValidConfig(ctx);
        const f = ctx.planStore.lookup(args.planId);
        if (!f.ok) throw new LocalizationMcpError("PLAN_NOT_FOUND", `Payload plan ${f.reason}.`);
        if (ctx.planStore.invalidation(args.planId)) throw new LocalizationMcpError("PLAN_NOT_READY", "The payload plan is stale or superseded; prepare a new plan.");
        if (f.plan.fingerprint !== args.expectedFingerprint) throw new LocalizationMcpError("PLAN_NOT_READY", "expectedFingerprint does not match the payload plan.");
        if ((args.replacementPlanId === undefined) !== (args.expectedReplacementFingerprint === undefined)) throw new LocalizationMcpError("INVALID_INPUT", "replacementPlanId and expectedReplacementFingerprint must be given together.");
        const active = ctx.operationStore.activeForPlan(args.planId);
        if (active) throw new LocalizationMcpError("OPERATION_EXISTS", `Operation ${active.operationId} (${active.state}) already exists for this payload plan; it is never replaced silently.`, { details: { operationId: active.operationId } });
        return withSlot(ctx, config, async () => {
          const problems = await validatePlanFully(ctx, config, f.plan);
          if (problems.length) {
            ctx.planStore.invalidate(f.plan.planId, problems);
            throw new LocalizationMcpError("PLAN_NOT_READY", "Full revalidation failed; the payload plan is invalidated permanently.", { details: { reasons: problems.map((r) => r.code) } });
          }
          let replacement: LocalizationOperation["identity"]["replacementPlan"] = null;
          const blockers: string[] = [];
          if (args.replacementPlanId !== undefined) {
            const r = ctx.replacementStore.lookup(args.replacementPlanId);
            if (!r.ok) throw new LocalizationMcpError("REPLACEMENT_PLAN_NOT_FOUND", `Replacement plan ${r.reason}.`);
            if (r.plan.payloadPlan.planId !== f.plan.planId || r.plan.fingerprint !== args.expectedReplacementFingerprint) throw new LocalizationMcpError("PLAN_NOT_READY", "The replacement plan does not belong to this payload plan or its fingerprint differs.");
            const reasons = await validateReplacementFully(ctx, config, r.plan);
            if (reasons.length) {
              ctx.replacementStore.invalidate(r.plan.replacementPlanId, reasons);
              throw new LocalizationMcpError("PLAN_NOT_READY", "The replacement plan failed full revalidation.", { details: { reasons: reasons.map((x) => x.code) } });
            }
            replacement = replacementIdentity(r.plan);
            if (r.plan.eligibility !== "ELIGIBLE") blockers.push(`replacement plan is ${r.plan.eligibility}: blocked occurrences must be narrowed out before any replacement (R2)`);
          }
          const op = createOperationRecord(ctx, f.plan, replacement, blockers);
          const s = operationSummary(op);
          return textAndStructured(textOf("Operation PREPARED (record only; nothing sent or written).", s), { operation: s, note: NOTE });
        });
      }),
  );

  ctx.server.registerTool(
    OPERATION_STATUS_TOOL,
    {
      title: "Get localization operation status (read-only)",
      description:
        "Returns a server-owned operation's lifecycle state, per-record remote verification (every key × tenant/store), source replacement outcomes, history and blockers. Per-record results come only from the bulkupsert response (direct, or developer-pasted and host-confirmed). With refresh: an operation that has not started any mutation is fully revalidated (stale evidence → STALE before export; after export or a response the payload record and API result are kept and only the source evidence is marked stale). Reports whether sending and source replacement can be offered now. Never changes anything outside the record.",
      inputSchema: z.strictObject({ operationId: Id, refresh: z.boolean().default(false) }),
      outputSchema: z.object({ operation: OperationSummaryOut, records: z.array(RecordOut), recordsTruncated: z.boolean(), history: z.array(HistoryOut), replacementFiles: z.array(z.object({ path: z.string(), outcome: z.string(), detail: z.string() })), executionGate: z.object({ apiSubmission: z.object({ status: z.enum(["READY", "BLOCKED"]), blockers: z.array(z.string()) }), sourceReplacement: z.object({ status: z.enum(["READY", "BLOCKED"]), blockers: z.array(z.string()) }) }), remoteNotes: z.array(z.string()), note: z.string() }),
      annotations: { ...ro, idempotentHint: false },
    },
    (args) =>
      guarded(ctx, OPERATION_STATUS_TOOL, async () => {
        const config = requireValidConfig(ctx);
        const op = requireOperation(ctx, args.operationId);
        if (args.refresh && !op.submissionAttempted && !op.replacementAttempted && !isTerminal(op)) {
          await withSlot(ctx, config, async () => {
            const pl = ctx.planStore.lookup(op.identity.payloadPlan.planId);
            const reasons = !pl.ok ? [`payload plan ${pl.reason}`] : (await validatePlanFully(ctx, config, pl.plan)).map((r) => `${r.code}: ${r.detail}`);
            const rp = op.identity.replacementPlan ? ctx.replacementStore.lookup(op.identity.replacementPlan.replacementPlanId) : null;
            if (!reasons.length && rp) reasons.push(...(rp.ok ? (await validateReplacementFully(ctx, config, rp.plan)).map((r) => `${r.code}: ${r.detail}`) : [`replacement plan ${rp.reason}`]));
            if (reasons.length) {
              if (op.state === "PREPARED") ctx.operationStore.transition(op.operationId, "STALE", { kind: "EVIDENCE_STALE", reasons });
              else ctx.operationStore.record(op.operationId, (o) => void ((o.sourceEvidence = "STALE"), (o.blockers = [...new Set([...o.blockers, "local source evidence changed after export: the bound replacement plan can no longer be used"])])));
            }
          });
          ctx.manifestStore.save(manifestOf(op, null));
        }
        const s = operationSummary(op);
        const rp = op.identity.replacementPlan ? ctx.replacementStore.lookup(op.identity.replacementPlan.replacementPlanId) : null;
        const pl = ctx.planStore.lookup(op.identity.payloadPlan.planId);
        const planCurrent = pl.ok && !ctx.planStore.invalidation(op.identity.payloadPlan.planId);
        const apiBlockers = op.state !== "PREPARED" ? [`operation is ${op.state}: a payload is sent at most once, never after export`] : !pl.ok || !planCurrent ? ["the payload plan is no longer current"] : directSubmissionGate(ctx, pl.plan, { planCurrent, evidenceValid: true }).blockers;
        const srcBlockers = sourceReplacementBlockers(ctx, op, rp?.ok && !ctx.replacementStore.invalidation(rp.plan.replacementPlanId) ? rp.plan : null);
        const max = 500;
        return textAndStructured(textOf("Operation status.", s), {
          operation: s,
          records: op.remote.records.slice(0, max).map((r) => ({ ...r })),
          recordsTruncated: op.remote.records.length > max,
          history: op.history.map((h) => ({ ...h })),
          replacementFiles: (op.replacement?.files ?? []).map((f) => ({ ...f })),
          executionGate: { apiSubmission: { status: apiBlockers.length ? ("BLOCKED" as const) : ("READY" as const), blockers: apiBlockers }, sourceReplacement: { status: srcBlockers.length ? ("BLOCKED" as const) : ("READY" as const), blockers: srcBlockers } },
          remoteNotes: [...op.remote.notes],
          note: NOTE,
        });
      }),
  );

  ctx.server.registerTool(
    OPERATION_PAYLOAD_TOOL,
    {
      title: "Get operation payload (exact retained JSON, read-only)",
      description:
        "Returns the EXACT JSON array retained by a localization operation (never regenerated from changed sources; original brands, tags, Turkish and English values and body SHA-256). The first text content is the JSON alone. Historical payloads are labelled; copying authorizes nothing. Returning the JSON of a PREPARED operation records the export (EXPORTED): an exported payload is never submitted again by the MCP.",
      inputSchema: z.strictObject({ operationId: Id }),
      outputSchema: z.object({ operation: OperationSummaryOut, json: z.string(), payloadSha256: z.string(), historical: z.boolean(), historicalReason: z.string().nullable(), records: z.int(), authorization: z.literal("none"), note: z.string() }),
      annotations: { ...ro, idempotentHint: false },
    },
    (args) =>
      guarded(ctx, OPERATION_PAYLOAD_TOOL, () => {
        const op = requireOperation(ctx, args.operationId);
        if (op.state === "PREPARED") {
          ctx.operationStore.transition(op.operationId, "EXPORTED", { kind: "EXPORT_OBSERVED" });
          ctx.manifestStore.save(manifestOf(op, null));
        }
        const inv = ctx.planStore.invalidation(op.identity.payloadPlan.planId);
        const pl = ctx.planStore.lookup(op.identity.payloadPlan.planId);
        const historicalReason = !pl.ok ? `the payload plan is ${pl.reason === "EXPIRED" ? "expired" : "gone"}; this is the retained original` : inv ? `the payload plan is ${inv.reasons.map((r) => r.code).join(", ")}; this is the retained original` : op.state !== "EXPORTED" ? `operation state ${op.state}` : null;
        const s = operationSummary(op);
        const note = `${historicalReason ? "HISTORICAL payload (retained original, not regenerated). " : ""}Exact JSON, SHA-256 ${op.payload.sha256}. Copying it authorizes no request and no source change; the MCP cannot observe whether it was submitted.`;
        const structured = { operation: s, json: op.payload.json, payloadSha256: op.payload.sha256, historical: historicalReason !== null, historicalReason, records: op.payload.records.length, authorization: "none" as const, note };
        return Promise.resolve({ content: [{ type: "text" as const, text: op.payload.json }, { type: "text" as const, text: `${note}\nOperation ${s.operationId}: ${s.state}.\n[structuredContent sent separately: operation, json, payloadSha256, historical, historicalReason, records, authorization, note]` }], structuredContent: structured });
      }),
  );

  ctx.server.registerTool(
    INSPECT_RECOVERY_TOOL,
    {
      title: "Inspect operation recovery (read-only)",
      description:
        "Read-only inspection of every file a localization operation planned to change, from fresh file contents: matches original, matches expected result, matches neither (manual intervention), missing/unreadable or unsafe. Also finds operations of EARLIER server processes in the owner state directory (e.g. the operation named by an interrupted-run message) and reports the repository's execution lock (active, interrupted or uncertain). Uses only the operation's own server-owned paths and hashes. Never writes, never deletes or releases a lock, never resends, never restores, never runs Git; recommendations are manual actions.",
      inputSchema: z.strictObject({ operationId: Id }),
      outputSchema: z.object({
        operation: OperationSummaryOut.nullable().describe("The operation of this server process; null when only a stored record of an earlier process exists."),
        storedRecord: StoredRecordOut.nullable().describe("Durable record from the owner state directory (earlier processes), when the operation is not in this process."),
        repositoryLock: LockOut.nullable(),
        files: z.array(z.object({ path: z.string(), classification: z.enum(["MATCHES_ORIGINAL", "MATCHES_EXPECTED_RESULT", "MATCHES_NEITHER", "MISSING_OR_UNREADABLE", "UNSAFE_OR_AMBIGUOUS"]), observedSha256: z.string().nullable(), beforeSha256: z.string(), afterSha256: z.string(), manualAction: z.string(), executionOutcome: z.string() })),
        summary: z.record(z.string(), z.int()),
        manualInterventionRequired: z.boolean(),
        automaticRecovery: z.literal("NOT_AVAILABLE"),
        notes: z.array(z.string()),
      }),
      annotations: { ...ro, idempotentHint: false },
    },
    (args) =>
      guarded(ctx, INSPECT_RECOVERY_TOOL, async () => {
        const config = requireValidConfig(ctx);
        const env = executionEnv(ctx);
        const found = ctx.operationStore.lookup(args.operationId);
        if (found.ok) {
          const op = found.operation;
          const planned = op.identity.replacementPlan?.files ?? [];
          const r = await inspectRecovery(op.identity.repository.root, planned, config.scope.maxFileBytes);
          const outcomes = new Map((op.replacement?.files ?? []).map((f) => [f.path, f.outcome as string]));
          const files = r.files.map((f) => ({ ...f, executionOutcome: outcomes.get(f.path) ?? (op.replacementAttempted ? "UNKNOWN" : "NOT_STARTED") }));
          const s = operationSummary(op);
          const lock = lockOut(repositoryExecutionStatus(env, op.identity.repository.commonDir));
          const text = [`Recovery inspection (read-only) for operation ${s.operationId}: ${s.state}.`, `Repository lock: ${lock.status} — ${lock.detail}.`, ...files.map((f) => `- ${f.path}: ${f.classification} (execution ${f.executionOutcome}) — ${f.manualAction}`), r.manualInterventionRequired ? "MANUAL INTERVENTION REQUIRED for at least one file." : "No file requires manual intervention.", ...r.notes].join("\n");
          return textAndStructured(text, { operation: s, storedRecord: null, repositoryLock: lock, files, summary: { ...r.summary }, manualInterventionRequired: r.manualInterventionRequired, automaticRecovery: r.automaticRecovery, notes: r.notes });
        }
        // Not in this process: the durable record of an earlier process (owner state directory), read-only.
        const stored = ctx.stateDir && found.reason !== "MALFORMED_ID" ? storedRecord(ctx.manifestStore, args.operationId) : { found: false as const };
        if (!stored.found) requireOperation(ctx, args.operationId);
        if (stored.found && !stored.ok) {
          const notes = [`The stored record of operation ${args.operationId} is unreadable (${stored.reason}); it is never trusted. Inspect the state directory by hand (PRODUCTION_ACTIVATION.md §F).`];
          return textAndStructured(`Recovery inspection (read-only): stored record ${args.operationId} is CORRUPT (${stored.reason}).`, { operation: null, storedRecord: null, repositoryLock: null, files: [], summary: {}, manualInterventionRequired: true, automaticRecovery: "NOT_AVAILABLE" as const, notes });
        }
        const m = (stored as { manifest: OperationManifest }).manifest;
        const r = await inspectRecovery(m.repository.root, m.files, config.scope.maxFileBytes);
        const files = r.files.map((f) => ({ ...f, executionOutcome: m.files.find((x) => x.path === f.path)?.outcome ?? "UNKNOWN" }));
        const record = summarizeRecord(m);
        const lock = lockOut(repositoryExecutionStatus(env, m.repository.commonDir));
        const notes = [
          `Stored record of an earlier server process: ${record.interpretation}.`,
          lock.operationId === m.operationId && lock.status === "INTERRUPTED"
            ? `Its repository lock (${lock.lockFile}) is kept until the owner resolves the operation (PRODUCTION_ACTIVATION.md §F); nothing deletes it automatically.`
            : `Repository lock: ${lock.status}${lock.operationId && lock.operationId !== m.operationId ? ` (held by operation ${lock.operationId})` : ""}.`,
          ...r.notes,
        ];
        const text = [`Recovery inspection (read-only) for stored operation ${m.operationId} (${m.repository.name}): ${m.state}${m.inProgress ? `, ${m.inProgress} in progress` : ""}.`, `Repository lock: ${lock.status} — ${lock.detail}.`, ...files.map((f) => `- ${f.path}: ${f.classification} (record ${f.executionOutcome}) — ${f.manualAction}`), ...notes].join("\n");
        return textAndStructured(text, { operation: null, storedRecord: record, repositoryLock: lock, files, summary: { ...r.summary }, manualInterventionRequired: r.manualInterventionRequired || m.inProgress !== null, automaticRecovery: r.automaticRecovery, notes });
      }),
  );
}
