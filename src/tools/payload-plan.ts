import { dirname } from "node:path";
import type { CallToolResult } from "@modelcontextprotocol/server";
import { z } from "zod";
import { API_CONTRACT_EVIDENCE, evaluateExecutionGate, missingApiEvidence, type GateDecision } from "../api/contract.js";
import { evaluateDestination, loadDestinationPolicy, type DestinationEvaluation } from "../api/destination.js";
import { notChecked } from "../api/remote.js";
import { BRAND_IDS } from "../brands/registry.js";
import type { Config } from "../config/schema.js";
import { defaultConfigPath } from "../config/load-config.js";
import type { DraftRevision } from "../draft/model.js";
import { LocalizationMcpError } from "../errors.js";
import { buildBulkUpsertPayload, DEFAULT_LAST_MODIFIED_ID, type BuiltPayload } from "../payload/builder.js";
import { DEFAULT_LOCALIZATION_ENDPOINT } from "../payload/endpoint.js";
import { computePlanFingerprint, type WorkflowMode } from "../payload/plan-identity.js";
import type { PayloadPlan, PayloadPlanEvidence, PlanReason } from "../payload/plan-store.js";
import { activationPolicy, guarded, requireValidConfig, textAndStructured, type ToolContext } from "./context.js";
import { fullDraftValidation } from "./drafts.js";
import { withSlot } from "./git-scope.js";

/**
 * Payload plan tools (PHASE 06, API_CONTRACT.md §11, MCP_TOOL_CONTRACTS §0f). Read-only: they build, export and
 * revalidate the exact bulkupsert JSON from a server-owned, LOCALLY_VALIDATED translation draft. There is NO execution
 * tool: nothing is sent anywhere, no source is replaced, no approval exists.
 */

export const PREPARE_PLAN_TOOL = "localization_prepare_payload_plan";
export const GET_PLAN_TOOL = "localization_get_payload_plan";
export const VALIDATE_PLAN_TOOL = "localization_validate_payload_plan";

const NOTICE = "Keys and values come from the server-owned translation draft (repository-derived and agent-proposed data). The plan fingerprint is an identity, never an authorization.";
const EXPORT_NOTE =
  "Manual export: copy the JSON array exactly. It was NOT verified against remote localization records (remote NOT_CHECKED) and is not guaranteed safe to submit; submitting it is the developer's own action outside this MCP. Exporting authorizes no API execution and no source replacement.";

const Id = z.string().min(1).max(64);
const BrandOut = z.object({ id: z.string(), displayName: z.string(), tenantId: z.int(), storeId: z.int() });
const Prereq = z.object({ id: z.string(), title: z.string(), status: z.enum(["SATISFIED", "NOT_SATISFIED"]), detail: z.string() });
const GateOut = z.object({ status: z.enum(["READY", "BLOCKED"]), prerequisites: z.array(Prereq), blockers: z.array(z.string()) });
const DestinationOut = z.object({
  entered: z.string().nullable(),
  canonical: z.string().nullable(),
  syntaxStatus: z.string().nullable(),
  isDefault: z.boolean(),
  allowlisted: z.boolean(),
  allowlistSource: z.string().nullable(),
  transport: z.string().nullable(),
  transportAcceptable: z.boolean(),
  approvedForLiveExecution: z.literal(false),
  policy: z.object({ fileStatus: z.string(), problems: z.array(z.string()), digest: z.string().nullable() }),
  blockers: z.array(z.string()),
  networkActivity: z.literal("none"),
});
const PlanSummaryOut = z.object({
  planId: z.string(),
  fingerprint: z.string(),
  createdAt: z.string(),
  expiresAt: z.string(),
  repository: z.object({ root: z.string() }),
  draft: z.object({ draftId: z.string(), revision: z.int(), fingerprint: z.string(), status: z.string() }),
  extraction: z.object({ extractionId: z.string(), fingerprint: z.string(), coverage: z.string(), consumptionMode: z.string() }),
  scope: z.object({ scopeId: z.string(), fingerprint: z.string() }),
  workflowMode: z.enum(["MANUAL_EXPORT", "DIRECT_API_SUBMISSION"]),
  brands: z.array(BrandOut),
  tags: z.array(z.string()),
  entries: z.array(z.object({ key: z.string(), tr: z.string(), en: z.string() })),
  sha256: z.string(),
  counts: z.object({ logicalKeys: z.int(), brands: z.int(), records: z.int(), languageValues: z.int(), tags: z.int(), bytes: z.int() }),
  lastModifiedId: z.object({ value: z.int(), status: z.literal("OWNER_CONFIRMED") }),
  destination: DestinationOut.nullable(),
  endpointIgnored: z.string().nullable(),
  localValidation: z.object({ status: z.literal("LOCALLY_VALIDATED"), detail: z.string() }),
  remoteVerification: z.object({ status: z.string(), provenance: z.string(), conflicts: z.array(z.string()), note: z.string(), rows: z.int() }),
  reviewRequirements: z.array(z.string()),
  export: z.object({ available: z.boolean(), warnings: z.array(z.string()) }),
  gate: GateOut,
});

function destinationOut(d: DestinationEvaluation | null): z.infer<typeof DestinationOut> | null {
  if (!d) return null;
  return {
    entered: d.entered,
    canonical: d.canonical,
    syntaxStatus: d.syntax?.status ?? null,
    isDefault: d.isDefault,
    allowlisted: d.allowlisted,
    allowlistSource: d.allowlistSource,
    transport: d.transport,
    transportAcceptable: d.transportAcceptable,
    approvedForLiveExecution: false,
    policy: structuredClone(d.policy),
    blockers: [...d.blockers],
    networkActivity: "none",
  };
}

function summarize(p: PayloadPlan, stale: boolean): z.infer<typeof PlanSummaryOut> {
  return {
    planId: p.planId,
    fingerprint: p.fingerprint,
    createdAt: p.createdAt,
    expiresAt: p.expiresAt,
    repository: { root: p.repository.root },
    draft: { ...p.draft },
    extraction: { ...p.extraction },
    scope: { ...p.scope },
    workflowMode: p.workflowMode,
    brands: p.brands.map((b) => ({ ...b })),
    tags: [...p.tags],
    entries: p.entries.map((e) => ({ ...e })),
    sha256: p.sha256,
    counts: { ...p.counts },
    lastModifiedId: { value: DEFAULT_LAST_MODIFIED_ID, status: "OWNER_CONFIRMED" },
    destination: destinationOut(p.destination),
    endpointIgnored: p.endpointIgnored,
    localValidation: { ...p.localValidation },
    remoteVerification: { status: p.remoteVerification.status, provenance: p.remoteVerification.provenance, conflicts: [...p.remoteVerification.conflicts], note: p.remoteVerification.note, rows: p.remoteVerification.results.length },
    reviewRequirements: [...p.reviewRequirements],
    export: { available: !stale, warnings: [...p.exportInfo.warnings] },
    gate: structuredClone(p.gate),
  };
}

export function configDir(ctx: Pick<ToolContext, "env" | "homedir">): string {
  return dirname(defaultConfigPath({ env: ctx.env, platform: process.platform, homedir: ctx.homedir }));
}

function requirePlan(ctx: ToolContext, id: string): PayloadPlan {
  const f = ctx.planStore.lookup(id);
  if (!f.ok) throw new LocalizationMcpError("PLAN_NOT_FOUND", `Payload plan ${f.reason === "EXPIRED" ? "has expired" : f.reason === "MALFORMED_ID" ? "ID is malformed" : "is unknown"}. Prepare a new plan.`, { details: { reason: f.reason } });
  return f.plan;
}

function logicalEntries(d: DraftRevision) {
  return d.entries.map((e, i) => ({ key: e.key as string, tr: (d.candidates[i] as DraftRevision["candidates"][number]).tr, en: e.en as string }));
}

function reviewRequirements(d: DraftRevision): string[] {
  const r = new Set<string>();
  d.entries.forEach((e, i) => {
    for (const x of e.review) r.add(`${e.key ?? e.candidateId}: ${x}`);
    for (const x of (d.candidates[i] as DraftRevision["candidates"][number]).trReview) r.add(`${e.key ?? e.candidateId}: ${x}`);
  });
  if (d.restrictions.partialExtraction) r.add("PARTIAL_EXTRACTION_ACKNOWLEDGEMENT_REQUIRED (in the host review confirmation dialog; it never makes PARTIAL complete)");
  return [...r].sort();
}

function gateFor(mode: WorkflowMode, destination: DestinationEvaluation | null, durableRecords: boolean, current: { planCurrent: boolean; evidenceValid: boolean; bodyVerified: boolean }): GateDecision {
  return evaluateExecutionGate({
    workflowMode: mode,
    planCurrent: current.planCurrent,
    evidenceValid: current.evidenceValid,
    reservationsValid: current.evidenceValid,
    localConflictsResolved: current.evidenceValid,
    contract: API_CONTRACT_EVIDENCE,
    destination: destination ? { authorized: destination.allowlisted, transportAcceptable: destination.transportAcceptable } : null,
    durableRecords,
    bodyVerified: current.bodyVerified,
  });
}

function summaryLines(p: PayloadPlan, validity: string): string[] {
  return [
    `Payload plan ${p.planId} · fingerprint ${p.fingerprint.slice(0, 16)} · ${p.workflowMode} · validity ${validity}`,
    `Draft ${p.draft.draftId} revision ${p.draft.revision} (${p.draft.status}) · extraction ${p.extraction.coverage}${p.extraction.coverage === "PARTIAL" ? " (acknowledgement required)" : ""}`,
    `Brands: ${p.brands.map((b) => `${b.displayName} (tenantId ${b.tenantId}, storeId ${b.storeId})`).join(", ")} · tags ${JSON.stringify(p.tags)}`,
    `Records: ${p.counts.logicalKeys} logical key(s) × ${p.counts.brands} brand(s) = ${p.counts.records} records, ${p.counts.languageValues} language values · ${p.counts.bytes} bytes · body SHA-256 ${p.sha256}`,
    `lastModifiedId ${DEFAULT_LAST_MODIFIED_ID} (owner-confirmed). The API UPSERTS: existing remote records with these keys are updated.`,
    ...(p.destination
      ? [`Destination: ${p.destination.canonical ?? p.destination.entered ?? "(none)"} · allowlisted ${p.destination.allowlisted ? p.destination.allowlistSource : "NO"} · transport ${p.destination.transport ?? "-"}${p.destination.transportAcceptable ? " (authorized)" : " (NOT authorized)"}`]
      : [`Destination: not used (MANUAL_EXPORT)${p.endpointIgnored ? ` — entered endpoint ignored: ${p.endpointIgnored}` : ""}`]),
    p.gate.status === "READY"
      ? "Direct submission: READY to be offered — it still requires a localization operation and the host-confirmed single-use authorization (localization_execute_api_submission)."
      : `Direct submission: BLOCKED — ${p.gate.blockers.length} unmet prerequisite(s).`,
    ...p.gate.blockers.map((b) => `  - ${b}`),
    ...(p.reviewRequirements.length ? [`Review requirements (${p.reviewRequirements.length}): ${p.reviewRequirements.slice(0, 8).join("; ")}${p.reviewRequirements.length > 8 ? " …" : ""}`] : []),
  ];
}

/** Builds the exact payload of a draft through the single builder (deterministic). */
function build(d: DraftRevision, brandIds: readonly string[], tags: readonly string[]): BuiltPayload | { ok: false; issues: Array<{ code: string; detail: string }> } {
  return buildBulkUpsertPayload({ entries: logicalEntries(d), brandIds, tags });
}

/**
 * Builds and stores an immutable payload plan for a draft that the CALLER has fully revalidated (LOCALLY_VALIDATED,
 * current revision). Shared by the plan tool and the review session (PHASE 07). Synchronous; reads only the owner
 * destinations file for DIRECT mode.
 */
export function createPlanForDraft(ctx: ToolContext, start: DraftRevision, brandIds: readonly string[], tags: readonly string[], workflowMode: WorkflowMode, endpoint: string | undefined): { ok: true; plan: PayloadPlan } | { ok: false; issues: Array<{ code: string; detail: string }> } {
  const built = build(start, brandIds, tags);
  if (!built.ok) return { ok: false, issues: built.issues };
  const mode: WorkflowMode = workflowMode;
  const destination = mode === "DIRECT_API_SUBMISSION" ? evaluateDestination(endpoint ?? DEFAULT_LOCALIZATION_ENDPOINT, loadDestinationPolicy(configDir(ctx))) : null;
  const targets = built.brands.map((b) => ({ tenantId: b.tenantId, storeId: b.storeId }));
  const remote = notChecked(built.payload.map((r) => r.key).filter((k, i, a) => a.indexOf(k) === i), targets);
  const warnings = [
    "the API upserts: submitting this JSON updates existing remote records with the same key, tenant and store",
    "translations and key semantics still require human review (PHASE 07)",
    ...(start.restrictions.partialExtraction ? ["the extraction was PARTIAL: this payload is not a complete localization of the change set"] : []),
  ];
  const evidence: PayloadPlanEvidence = {
    repository: { ...start.repository },
    draft: { draftId: start.draftId, revision: start.revision, fingerprint: start.fingerprint, status: start.status },
    extraction: { extractionId: start.extraction.extractionId, fingerprint: start.extraction.fingerprint, coverage: start.extraction.coverage, consumptionMode: start.extraction.consumptionMode },
    scope: { ...start.scope },
    profile: { profileId: start.profile.profileId, fingerprint: start.profile.fingerprint },
    workflowMode: mode,
    brands: built.brands,
    tags: built.tags,
    entries: logicalEntries(start),
    candidateIds: start.candidates.map((c) => c.candidateId),
    json: built.json,
    sha256: built.sha256,
    payload: built.payload,
    counts: built.counts,
    destination,
    endpointIgnored: mode === "MANUAL_EXPORT" && endpoint !== undefined ? endpoint.slice(0, 200) : null,
    localValidation: { status: "LOCALLY_VALIDATED", detail: "every key passed the repository-local checks and holds a same-session reservation; this is not remote uniqueness or approval" },
    remoteVerification: remote,
    reviewRequirements: reviewRequirements(start),
    exportInfo: { available: true, warnings },
    gate: gateFor(mode, destination, activationPolicy(ctx).stateDirectory === "ENABLED", { planCurrent: true, evidenceValid: true, bodyVerified: true }),
  };
  const fingerprint = computePlanFingerprint({ workflowMode: mode, scopeId: start.scope.scopeId, profileId: start.profile.profileId, entries: evidence.entries, brandIds: built.brands.map((b) => b.id), tags: built.tags, payloadSha256: built.sha256, endpoint: destination?.canonical ?? null, sourcePatchId: null });
  return { ok: true, plan: ctx.planStore.create(evidence, fingerprint) };
}

/** FULL plan validation (sticky invalidation, draft revision, full draft revalidation, rebuilt body, destination). Caller holds a slot. Does not invalidate. */
export async function validatePlanFully(ctx: ToolContext, config: Config, p: PayloadPlan): Promise<PlanReason[]> {
  const inv = ctx.planStore.invalidation(p.planId);
  if (inv) return [{ code: "PREVIOUSLY_INVALIDATED", detail: `invalidated at ${inv.at}` }, ...inv.reasons];
  const d = ctx.draftStore.lookup(p.draft.draftId);
  if (!d.ok) return [{ code: "DRAFT_UNAVAILABLE", detail: `translation draft ${d.reason}` }];
  const out: PlanReason[] = [];
  if (d.draft.revision !== p.draft.revision || d.draft.fingerprint !== p.draft.fingerprint) out.push({ code: "DRAFT_REVISION_CHANGED", detail: `draft is at revision ${d.draft.revision}; the plan was built from revision ${p.draft.revision}` });
  const problems = await fullDraftValidation(ctx, config, d.draft);
  if (problems.length) {
    ctx.draftStore.invalidate(d.draft.draftId, problems);
    out.push(...problems.map((x) => ({ code: `DRAFT_${x.code}`, detail: x.detail, ...(x.paths ? { paths: x.paths } : {}) })));
  }
  if (out.length === 0) {
    const rebuilt = build(d.draft, p.brands.map((b) => b.id), p.tags);
    if (!rebuilt.ok || rebuilt.sha256 !== p.sha256 || rebuilt.json !== p.json) out.push({ code: "BODY_MISMATCH", detail: "the rebuilt request body differs from the plan body" });
  }
  if (p.destination) {
    const now = evaluateDestination(p.destination.entered, loadDestinationPolicy(configDir(ctx)));
    if (now.allowlisted !== p.destination.allowlisted || now.policy.digest !== p.destination.policy.digest || now.canonical !== p.destination.canonical) out.push({ code: "DESTINATION_POLICY_CHANGED", detail: "the destination assessment differs from the plan (owner destinations file or endpoint changed)" });
  }
  return out;
}

export function registerPayloadPlanTools(ctx: ToolContext): void {
  const ro = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };

  ctx.server.registerTool(
    PREPARE_PLAN_TOOL,
    {
      title: "Prepare payload plan (read-only)",
      description:
        "Fully revalidates a LOCALLY_VALIDATED server-owned translation draft (current revision) and builds an immutable payload plan: the exact bulkupsert JSON array for the selected brands (no default; tenantId/storeId from the fixed registry) and tags (default [\"atlas\"]), with body SHA-256, plan fingerprint, destination assessment (DIRECT_API_SUBMISSION only) and the execution prerequisites P1–P8 (READY or BLOCKED). Sends nothing, replaces nothing; sending happens only via localization_execute_api_submission after a host-confirmed dialog. Export the JSON with localization_get_payload_plan section export.",
      inputSchema: z.strictObject({
        draftId: Id,
        draftRevision: z.int().min(1).max(1_000_000).describe("The draft's current revision."),
        brandIds: z.array(z.enum(BRAND_IDS)).min(1).max(BRAND_IDS.length).describe("Selected brands (no default). Select-all = all five ids."),
        tags: z.array(z.string().max(256)).min(1).max(50).default(["atlas"]),
        workflowMode: z.enum(["MANUAL_EXPORT", "DIRECT_API_SUBMISSION"]).default("MANUAL_EXPORT"),
        endpoint: z.string().max(4096).optional().describe("DIRECT_API_SUBMISSION destination (default: the owner-provided endpoint). Ignored in MANUAL_EXPORT."),
      }),
      outputSchema: z.object({ plan: PlanSummaryOut, json: z.string(), missingApiEvidence: z.array(z.string()), exportNote: z.string(), repositoryContentNotice: z.string(), authorization: z.literal("none") }),
      annotations: { ...ro, idempotentHint: false },
    },
    (args) =>
      guarded(ctx, PREPARE_PLAN_TOOL, async () => {
        const config = requireValidConfig(ctx);
        const found = ctx.draftStore.lookup(args.draftId);
        if (!found.ok) throw new LocalizationMcpError("DRAFT_NOT_FOUND", `Translation draft ${found.reason}.`, { details: { reason: found.reason } });
        const start = found.draft;
        const inv = ctx.draftStore.invalidation(start.draftId);
        if (inv) throw new LocalizationMcpError("DRAFT_STALE", "The translation draft is stale and never becomes valid again; prepare a new draft from fresh evidence.", { details: { reasons: inv.reasons.map((r) => r.code) } });
        if (args.draftRevision !== start.revision) throw new LocalizationMcpError("STALE_REVISION", `draftRevision ${args.draftRevision} is not the current revision ${start.revision}.`, { details: { currentRevision: start.revision } });
        if (start.status !== "LOCALLY_VALIDATED") {
          throw new LocalizationMcpError("PLAN_NOT_READY", `The draft is ${start.status}: every candidate must be LOCALLY_VALIDATED (no rejected, unresolved or missing proposals) before a payload plan exists.`, { details: { counts: { ...start.counts } } });
        }
        return withSlot(ctx, config, async () => {
          const problems = await fullDraftValidation(ctx, config, start);
          if (problems.length) {
            ctx.draftStore.invalidate(start.draftId, problems);
            throw new LocalizationMcpError("DRAFT_STALE", "Full revalidation failed; the draft is invalidated permanently. Prepare a new draft from fresh evidence.", { details: { reasons: problems.map((r) => r.code) } });
          }
          const d = ctx.draftStore.lookup(args.draftId);
          if (!d.ok || d.draft !== start || ctx.draftStore.invalidation(start.draftId)) throw new LocalizationMcpError("STALE_REVISION", "The draft changed during validation; retry with the current revision.");
          const created = createPlanForDraft(ctx, start, args.brandIds, args.tags, args.workflowMode, args.endpoint);
          if (!created.ok) throw new LocalizationMcpError("INVALID_INPUT", `The payload cannot be built: ${created.issues.map((i) => `${i.code} (${i.detail})`).join("; ")}`, { details: { issues: created.issues } });
          const plan = created.plan;
          ctx.logger.info("payload plan created", { planId: plan.planId, records: plan.counts.records });
          const text = [`Payload plan CREATED: ${plan.planId}`, ...summaryLines(plan, "VALID"), `Export the exact JSON with ${GET_PLAN_TOOL} section "export".`, EXPORT_NOTE, NOTICE].join("\n");
          return textAndStructured(text, { plan: summarize(plan, false), json: plan.json, missingApiEvidence: missingApiEvidence(), exportNote: EXPORT_NOTE, repositoryContentNotice: NOTICE, authorization: "none" });
        });
      }),
  );

  ctx.server.registerTool(
    GET_PLAN_TOOL,
    {
      title: "Get payload plan / export JSON (read-only)",
      description:
        "Returns a server-owned payload plan. section summary: metadata, counts, destination, remote status and execution prerequisites. section export: the FIRST text content is exactly the bulkupsert JSON array (nothing else) for manual copy; diagnostics follow separately. No network access, no execution.",
      inputSchema: z.strictObject({ planId: Id, section: z.enum(["summary", "export"]).default("summary") }),
      outputSchema: z.object({ plan: PlanSummaryOut, validity: z.object({ status: z.enum(["NOT_REVALIDATED_IN_THIS_CALL", "STALE"]), reasons: z.array(z.object({ code: z.string(), detail: z.string() })) }), json: z.string().nullable(), exportNote: z.string() }),
      annotations: { ...ro, idempotentHint: true },
    },
    (args) =>
      guarded(ctx, GET_PLAN_TOOL, () => {
        requireValidConfig(ctx);
        const p = requirePlan(ctx, args.planId);
        const inv = ctx.planStore.invalidation(p.planId);
        const validity = inv ? { status: "STALE" as const, reasons: inv.reasons.map((r) => ({ code: r.code, detail: r.detail })) } : { status: "NOT_REVALIDATED_IN_THIS_CALL" as const, reasons: [] };
        const structured = { plan: summarize(p, !!inv), validity, json: args.section === "export" && !inv ? p.json : null, exportNote: EXPORT_NOTE };
        const lines = summaryLines(p, validity.status);
        if (args.section === "export") {
          if (inv) return Promise.resolve(textAndStructured([`Export unavailable: the plan is STALE (${inv.reasons.map((r) => r.code).join(", ")}). Prepare a new plan.`, ...lines].join("\n"), structured));
          // The JSON array is returned as its own text content (exact export text), diagnostics separately.
          const result: CallToolResult = {
            content: [
              { type: "text", text: p.json },
              { type: "text", text: [...lines, EXPORT_NOTE, `[structuredContent sent separately: ${Object.keys(structured).join(", ")}]`].join("\n") },
            ],
            structuredContent: structured,
          };
          return Promise.resolve(result);
        }
        return Promise.resolve(textAndStructured([...lines, NOTICE].join("\n"), structured));
      }),
  );

  ctx.server.registerTool(
    VALIDATE_PLAN_TOOL,
    {
      title: "Validate payload plan (read-only)",
      description:
        "Fully revalidates a payload plan: the draft (current revision, full extraction/Git scope/profile revalidation, reservations, keys), the rebuilt body hash, the destination policy, and reports every outstanding live-execution prerequisite and the missing API evidence. A stale or superseded plan stays invalid. Sends nothing.",
      inputSchema: z.strictObject({ planId: Id, expectedFingerprint: z.string().min(1).max(128).optional() }),
      outputSchema: z.object({
        planId: z.string(),
        status: z.enum(["VALID", "STALE", "SUPERSEDED", "EXPIRED", "UNKNOWN_PLAN", "FINGERPRINT_MISMATCH"]),
        fingerprint: z.string().nullable(),
        reasons: z.array(z.object({ code: z.string(), detail: z.string(), paths: z.array(z.string()).optional() })),
        exportAvailable: z.boolean(),
        gate: GateOut.nullable(),
        missingApiEvidence: z.array(z.string()),
        remoteVerification: z.string(),
        checkedAt: z.string(),
        note: z.string(),
      }),
      annotations: { ...ro, idempotentHint: true },
    },
    (args) =>
      guarded(ctx, VALIDATE_PLAN_TOOL, async () => {
        const config: Config = requireValidConfig(ctx);
        const checkedAt = new Date().toISOString();
        const note = "VALID means the plan still matches fresh evidence and its exact body; it never authorizes execution (only a host-confirmed execution tool call can send).";
        const missing = missingApiEvidence();
        const f = ctx.planStore.lookup(args.planId);
        if (!f.ok) {
          const status = f.reason === "EXPIRED" ? "EXPIRED" : "UNKNOWN_PLAN";
          return textAndStructured(`Payload plan ${args.planId}: ${status}.`, { planId: args.planId, status, fingerprint: null, reasons: [], exportAvailable: false, gate: null, missingApiEvidence: missing, remoteVerification: "NOT_CHECKED", checkedAt, note });
        }
        const p = f.plan;
        const base = { planId: p.planId, fingerprint: p.fingerprint, missingApiEvidence: missing, remoteVerification: p.remoteVerification.status, checkedAt, note };
        if (args.expectedFingerprint !== undefined && args.expectedFingerprint !== p.fingerprint) {
          return textAndStructured(`Payload plan ${p.planId}: FINGERPRINT_MISMATCH (current ${p.fingerprint}).`, { ...base, status: "FINGERPRINT_MISMATCH", reasons: [{ code: "FINGERPRINT_MISMATCH", detail: `expected ${args.expectedFingerprint}` }], exportAvailable: false, gate: null });
        }
        const reasons = await withSlot(ctx, config, () => validatePlanFully(ctx, config, p));
        if (reasons.length) {
          ctx.planStore.invalidate(p.planId, reasons);
          const superseded = reasons.some((r) => r.code === "SUPERSEDED_BY_NEWER_PLAN");
          const status = superseded ? "SUPERSEDED" : "STALE";
          const text = [`Payload plan ${p.planId}: ${status} (permanent)`, ...reasons.map((r) => `- ${r.code}: ${r.detail}`), "Export unavailable for this plan; prepare a new plan from current evidence.", note].join("\n");
          return textAndStructured(text, { ...base, status, reasons, exportAvailable: false, gate: gateFor(p.workflowMode, p.destination, activationPolicy(ctx).stateDirectory === "ENABLED", { planCurrent: false, evidenceValid: false, bodyVerified: false }) });
        }
        const gate = gateFor(p.workflowMode, p.destination, activationPolicy(ctx).stateDirectory === "ENABLED", { planCurrent: true, evidenceValid: true, bodyVerified: true });
        const text = [
          `Payload plan ${p.planId}: VALID · body SHA-256 ${p.sha256.slice(0, 16)} rebuilt identically · export available`,
          `Live execution: BLOCKED (${gate.blockers.length} unmet prerequisite(s)):`,
          ...gate.blockers.map((b) => `  - ${b}`),
          `Missing API evidence (owner checklist): ${missing.length} item(s) — ${missing.slice(0, 6).join("; ")}${missing.length > 6 ? " …" : ""}`,
          note,
        ].join("\n");
        return textAndStructured(text, { ...base, status: "VALID", reasons: [], exportAvailable: true, gate });
      }),
  );
}
