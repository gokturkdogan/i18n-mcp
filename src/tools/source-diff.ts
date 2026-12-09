import { bindingRulePolicy } from "../replace/binding-rules.js";
import { z } from "zod";
import type { Config } from "../config/schema.js";
import { LocalizationMcpError } from "../errors.js";
import { loadParser } from "../intel/profile.js";
import { nuxtContextFor } from "../intel/nuxt.js";
import type { PayloadPlan } from "../payload/plan-store.js";
import { planFile, type BlockedCandidate, type FilePlan } from "../replace/planner.js";
import { evaluateReplacementGate, type ReplacementGateDecision } from "../replace/prerequisites.js";
import { computeReplacementFingerprint, type ReplacementFile, type ReplacementPlan, type ReplacementPlanEvidence, type ReplacementReason } from "../replace/store.js";
import { safeReadRepoFile } from "../scope/path-policy.js";
import { sha256 } from "../scope/source-text.js";
import { activationPolicy, guarded, requireValidConfig, textAndStructured, type ToolContext } from "./context.js";
import { withSlot } from "./git-scope.js";
import { validatePlanFully } from "./payload-plan.js";

/**
 * Source diff (replacement plan) tools — PHASE 08, REPLACEMENT_POLICY, MCP_TOOL_CONTRACTS §0h.
 *
 * Read-only: they derive the exact localization-only source change from a CURRENT, fully revalidated payload plan and
 * report it as an immutable, fingerprinted replacement plan with a unified diff. Inputs are authoritative identifiers
 * only — never paths, ranges, snippets, patches, Turkish values, remote results or authorization. Production source
 * replacement is DISABLED: no tool writes a file. (Tool names avoid "replace"/"apply"/"write" by the static tool-name
 * guard; the concept is the replacement plan.)
 */

export const PREPARE_DIFF_TOOL = "localization_prepare_source_diff";
export const GET_DIFF_TOOL = "localization_get_source_diff";
export const VALIDATE_DIFF_TOOL = "localization_validate_source_diff";

const Id = z.string().min(1).max(64);
const EXECUTION_NOTE = "These tools never write. Only localization_execute_source_replacement writes, after a complete confirmed bulkupsert response, the owner writer policy and the developer's acceptance in a host dialog. A review confirmation, a copied JSON, an agent statement or an HTTP 2xx alone never authorizes a source write (REPLACEMENT_POLICY §9).";

/** Builds the replacement plan evidence from a payload plan whose evidence was FULLY revalidated by the caller (slot held). */
export async function buildReplacementEvidence(ctx: ToolContext, config: Config, plan: PayloadPlan): Promise<{ ok: true; evidence: ReplacementPlanEvidence } | { ok: false; reasons: ReplacementReason[] }> {
  const ex = ctx.extractionStore.lookup(plan.extraction.extractionId);
  if (!ex.ok) return { ok: false, reasons: [{ code: "EXTRACTION_UNAVAILABLE", detail: `extraction ${ex.reason}` }] };
  const scope = ctx.scopeStore.lookup(ex.extraction.scope.scopeId);
  if (!scope.ok) return { ok: false, reasons: [{ code: "SCOPE_UNAVAILABLE", detail: `Git scope ${scope.reason}` }] };
  const profile = ctx.profileStore.lookup(ex.extraction.profile.profileId);
  if (!profile.ok) return { ok: false, reasons: [{ code: "PROFILE_UNAVAILABLE", detail: `repository profile ${profile.reason}` }] };
  const byId = new Map(ex.extraction.candidates.map((c) => [c.candidateId, c]));
  const items = plan.candidateIds.map((id, i) => ({ candidate: byId.get(id), key: (plan.entries[i] as PayloadPlan["entries"][number]).key, id }));
  const unknown = items.filter((x) => !x.candidate).map((x) => x.id);
  if (unknown.length) return { ok: false, reasons: [{ code: "CANDIDATE_NOT_IN_EXTRACTION", detail: `${unknown.length} payload candidate(s) are not in the extraction inventory` }] };
  const ts = await loadParser();
  const paths = [...new Set(items.map((x) => (x.candidate as NonNullable<typeof x.candidate>).path))].sort();
  const files: ReplacementFile[] = [];
  const blocked: BlockedCandidate[] = [];
  const fileErrors: ReplacementPlanEvidence["fileErrors"] = [];
  for (const path of paths) {
    const scopeFile = scope.scope.files.find((f) => f.path === path);
    const own = items.filter((x) => x.candidate?.path === path).map((x) => ({ candidate: x.candidate as NonNullable<typeof x.candidate>, key: x.key }));
    const blockAll = (code: string, detail: string): void => {
      fileErrors.push({ path, code, detail });
      for (const o of own) blocked.push({ candidateId: o.candidate.candidateId, path, line: o.candidate.range.startLine, column: o.candidate.range.startColumn, reason: code, detail, requiredEdit: null });
    };
    if (!scopeFile) {
      blockAll("FILE_NOT_ELIGIBLE", "the file is not an eligible file of the Git scope");
      continue;
    }
    const read = await safeReadRepoFile(ex.extraction.repository.root, path, config.scope.maxFileBytes);
    if (!read.ok) {
      blockAll(`FILE_${read.reason}`, read.detail);
      continue;
    }
    const mechanisms = new Set(own.flatMap((o) => o.candidate.localizationEvidence.mechanisms));
    const fp: FilePlan | { error: string; detail: string } = planFile(
      { path, bytes: read.bytes, scopeFile, items: own },
      { ts, nuxtAutoImport: nuxtContextFor(profile.profile.frameworks.nuxt, path)?.autoImports.useI18n ?? false, vueI18nEvidenced: mechanisms.has("vue-i18n") || mechanisms.has("nuxt-i18n"), bindingRules: bindingRulePolicy(profile.profile.rules, path) },
    );
    if ("error" in fp) {
      blockAll(fp.error, fp.detail);
      continue;
    }
    blocked.push(...fp.blocked);
    if (fp.edits.length === 0) continue;
    const replacements = fp.edits.filter((e) => e.kind === "OCCURRENCE").length;
    files.push({ path, bom: fp.bom, eol: fp.eol, finalNewline: fp.finalNewline, beforeSha256: fp.beforeSha256, afterSha256: fp.afterSha256, binding: fp.binding, edits: fp.edits, replacements, additions: fp.edits.length - replacements, diff: fp.diff });
  }
  const replaceable = files.flatMap((f) => f.edits.filter((e) => e.kind === "OCCURRENCE").map((e) => e.candidateId as string));
  const order = new Map(plan.candidateIds.map((id, i) => [id, i]));
  replaceable.sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
  blocked.sort((a, b) => (order.get(a.candidateId) ?? 0) - (order.get(b.candidateId) ?? 0));
  const diff = files.map((f) => f.diff).join("");
  const eligibility: ReplacementPlanEvidence["eligibility"] = replaceable.length === 0 ? "NOT_ELIGIBLE" : blocked.length === 0 ? "ELIGIBLE" : "PARTIALLY_ELIGIBLE";
  return {
    ok: true,
    evidence: {
      repository: { ...plan.repository },
      payloadPlan: { planId: plan.planId, fingerprint: plan.fingerprint, sha256: plan.sha256, workflowMode: plan.workflowMode, brandIds: plan.brands.map((b) => b.id), tags: [...plan.tags] },
      draft: { draftId: plan.draft.draftId, revision: plan.draft.revision },
      extraction: { extractionId: plan.extraction.extractionId, fingerprint: plan.extraction.fingerprint, coverage: plan.extraction.coverage },
      scope: { ...plan.scope },
      profile: { ...plan.profile },
      candidateIds: [...plan.candidateIds],
      replaceableCandidateIds: replaceable,
      keys: plan.candidateIds.map((id, i) => ({ candidateId: id, key: (plan.entries[i] as PayloadPlan["entries"][number]).key })),
      files,
      blocked,
      fileErrors,
      counts: { selected: plan.candidateIds.length, files: files.length, replacements: replaceable.length, bindingAdditions: files.reduce((n, f) => n + f.additions, 0), blocked: blocked.length },
      eligibility,
      coverageRestrictions: plan.extraction.coverage === "PARTIAL" ? ["PARTIAL extraction: changed text outside this plan is not localized; the source diff never makes coverage complete."] : [],
      diff,
      diffSha256: sha256(diff),
    },
  };
}

/** Full revalidation of a replacement plan: payload plan current and fully valid, and the source change recomputes identically. Caller holds a slot. */
export async function validateReplacementFully(ctx: ToolContext, config: Config, rp: ReplacementPlan): Promise<ReplacementReason[]> {
  const inv = ctx.replacementStore.invalidation(rp.replacementPlanId);
  if (inv) return [{ code: "PREVIOUSLY_INVALIDATED", detail: `invalidated at ${inv.at}` }, ...inv.reasons];
  const pl = ctx.planStore.lookup(rp.payloadPlan.planId);
  if (!pl.ok) return [{ code: "PAYLOAD_PLAN_UNAVAILABLE", detail: `payload plan ${pl.reason}` }];
  const pinv = ctx.planStore.invalidation(rp.payloadPlan.planId);
  if (pinv) return [{ code: "PAYLOAD_PLAN_STALE", detail: pinv.reasons.map((r) => r.code).join(", ") }];
  if (pl.plan.fingerprint !== rp.payloadPlan.fingerprint) return [{ code: "PAYLOAD_PLAN_CHANGED", detail: "payload plan identity differs" }];
  const problems = await validatePlanFully(ctx, config, pl.plan);
  if (problems.length) {
    ctx.planStore.invalidate(pl.plan.planId, problems);
    return problems.map((p) => ({ code: `PAYLOAD_${p.code}`, detail: p.detail }));
  }
  const rebuilt = await buildReplacementEvidence(ctx, config, pl.plan);
  if (!rebuilt.ok) return rebuilt.reasons;
  if (computeReplacementFingerprint(rebuilt.evidence) !== rp.fingerprint) return [{ code: "SOURCE_EVIDENCE_CHANGED", detail: "the recomputed source change differs from the plan (source, binding or scope evidence changed)" }];
  return [];
}

export function replacementGate(ctx: ToolContext, rp: ReplacementPlan, valid: boolean): ReplacementGateDecision {
  const op = ctx.operationStore.byPayloadPlan(new Set([rp.payloadPlan.planId])).filter((o) => o.identity.replacementPlan?.replacementPlanId === rp.replacementPlanId).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))[0] ?? null;
  return evaluateReplacementGate({
    replacementValid: valid,
    eligibility: rp.eligibility,
    operation: op ? { state: op.state, responseOutcome: op.remote.outcome, responseConfirmed: op.state === "DIRECT_RESPONSE_CONFIRMED" || op.state === "MANUAL_RESPONSE_CONFIRMED", boundToThisDiff: op.identity.replacementPlan?.fingerprint === rp.fingerprint, sourceEvidenceStale: op.sourceEvidence === "STALE" } : null,
    writerPolicy: activationPolicy(ctx).sourceWriter,
    durableRecords: ctx.stateDir !== null,
  });
}

const EditOut = z.object({ kind: z.enum(["OCCURRENCE", "IMPORT_ADDITION", "BINDING_ADDITION"]), candidateId: z.string().nullable(), key: z.string().nullable(), context: z.string().nullable(), line: z.int(), column: z.int(), original: z.string(), replacement: z.string(), insideChangedRange: z.boolean() });
const FileOut = z.object({ path: z.string(), bom: z.boolean(), eol: z.string(), finalNewline: z.boolean(), beforeSha256: z.string(), afterSha256: z.string(), binding: z.object({ name: z.string(), source: z.string(), detail: z.string() }).nullable(), replacements: z.int(), additions: z.int(), edits: z.array(EditOut), diff: z.string(), diffTruncated: z.boolean() });
const BlockedOut = z.object({ candidateId: z.string(), path: z.string(), line: z.int(), column: z.int(), reason: z.string(), detail: z.string(), requiredEdit: z.string().nullable() });
const GateOut = z.object({ status: z.enum(["READY", "BLOCKED"]), prerequisites: z.array(z.object({ id: z.string(), title: z.string(), status: z.enum(["SATISFIED", "NOT_SATISFIED", "AT_EXECUTION"]), detail: z.string() })), blockers: z.array(z.string()) });
export const ReplacementSummaryOut = z.object({
  replacementPlanId: z.string(),
  fingerprint: z.string(),
  createdAt: z.string(),
  expiresAt: z.string(),
  payloadPlan: z.object({ planId: z.string(), fingerprint: z.string(), sha256: z.string(), workflowMode: z.string(), brandIds: z.array(z.string()), tags: z.array(z.string()) }),
  draft: z.object({ draftId: z.string(), revision: z.int() }),
  extraction: z.object({ extractionId: z.string(), coverage: z.string() }),
  counts: z.object({ selected: z.int(), files: z.int(), replacements: z.int(), bindingAdditions: z.int(), blocked: z.int() }),
  eligibility: z.enum(["ELIGIBLE", "PARTIALLY_ELIGIBLE", "NOT_ELIGIBLE"]),
  coverageRestrictions: z.array(z.string()),
  blocked: z.array(BlockedOut),
  fileErrors: z.array(z.object({ path: z.string(), code: z.string(), detail: z.string() })),
  diffSha256: z.string(),
});
const ExecutionOut = z.object({ status: z.enum(["READY", "BLOCKED"]), gate: GateOut, note: z.string() });

export function summaryOf(rp: ReplacementPlan): z.infer<typeof ReplacementSummaryOut> {
  return {
    replacementPlanId: rp.replacementPlanId,
    fingerprint: rp.fingerprint,
    createdAt: rp.createdAt,
    expiresAt: rp.expiresAt,
    payloadPlan: { ...rp.payloadPlan, brandIds: [...rp.payloadPlan.brandIds], tags: [...rp.payloadPlan.tags] },
    draft: { ...rp.draft },
    extraction: { extractionId: rp.extraction.extractionId, coverage: rp.extraction.coverage },
    counts: { ...rp.counts },
    eligibility: rp.eligibility,
    coverageRestrictions: [...rp.coverageRestrictions],
    blocked: rp.blocked.map((b) => ({ ...b })),
    fileErrors: rp.fileErrors.map((f) => ({ ...f })),
    diffSha256: rp.diffSha256,
  };
}

export function filesOf(rp: ReplacementPlan, maxChars: number, only?: number): Array<z.infer<typeof FileOut>> {
  let budget = maxChars;
  return rp.files
    .map((f, i) => ({ f, i }))
    .filter(({ i }) => only === undefined || i === only)
    .map(({ f }) => {
      const diff = f.diff.length <= budget ? f.diff : f.diff.slice(0, Math.max(0, budget));
      const truncated = diff.length < f.diff.length;
      budget = Math.max(0, budget - diff.length);
      return { path: f.path, bom: f.bom, eol: f.eol, finalNewline: f.finalNewline, beforeSha256: f.beforeSha256, afterSha256: f.afterSha256, binding: f.binding ? { ...f.binding } : null, replacements: f.replacements, additions: f.additions, edits: f.edits.map((e) => ({ kind: e.kind, candidateId: e.candidateId, key: e.key, context: e.context, line: e.line, column: e.column, original: e.original, replacement: e.replacement, insideChangedRange: e.insideChangedRange })), diff, diffTruncated: truncated };
    });
}

function textSummary(head: string, rp: ReplacementPlan, gate: ReplacementGateDecision): string {
  return [
    head,
    `Replacement plan ${rp.replacementPlanId} · fingerprint ${rp.fingerprint.slice(0, 16)} · ${rp.eligibility}`,
    `${rp.counts.replacements} of ${rp.counts.selected} selected occurrence(s) in ${rp.counts.files} file(s) · ${rp.counts.bindingAdditions} binding/import addition(s) · ${rp.counts.blocked} blocked`,
    ...rp.files.map((f) => `- ${f.path}: ${f.replacements} replacement(s)${f.additions ? `, ${f.additions} addition(s) (GIT_SCOPE_POLICY §8.4)` : ""} · binding ${f.binding ? `${f.binding.name} (${f.binding.source})` : "-"}`),
    ...rp.blocked.slice(0, 20).map((b) => `- BLOCKED ${b.path}:${b.line}:${b.column} ${b.reason} — ${b.detail}${b.requiredEdit ? ` (required edit: ${b.requiredEdit})` : ""}`),
    ...rp.coverageRestrictions,
    gate.status === "READY" ? "Execution: READY to be offered (host-confirmed at execution)." : `Execution: BLOCKED — ${gate.blockers.length} unmet prerequisite(s): ${gate.prerequisites.filter((p) => p.status === "NOT_SATISFIED").map((p) => p.id).join(", ")}`,
    EXECUTION_NOTE,
  ].join("\n");
}

export function registerSourceDiffTools(ctx: ToolContext): void {
  const ro = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };

  ctx.server.registerTool(
    PREPARE_DIFF_TOOL,
    {
      title: "Prepare source diff (read-only replacement plan)",
      description:
        "Fully revalidates a CURRENT payload plan (and its draft, extraction, profile and Git scope) and derives the exact localization-only source change as an immutable, fingerprinted replacement plan: one exact edit per eligible occurrence (Vue text, static user-facing attributes, bound string literals), minimal binding additions where the policy allows them, blocked occurrences with reasons, and the unified diff. Writes nothing.",
      inputSchema: z.strictObject({ planId: Id.describe("A current payload plan."), expectedFingerprint: z.string().min(1).max(128).describe("The payload plan fingerprint you reviewed.") }),
      outputSchema: z.object({ replacementPlan: ReplacementSummaryOut, files: z.array(FileOut), execution: ExecutionOut, repositoryModified: z.literal(false) }),
      annotations: { ...ro, idempotentHint: false },
    },
    (args) =>
      guarded(ctx, PREPARE_DIFF_TOOL, async () => {
        const config = requireValidConfig(ctx);
        const f = ctx.planStore.lookup(args.planId);
        if (!f.ok) throw new LocalizationMcpError("PLAN_NOT_FOUND", `Payload plan ${f.reason}.`);
        const inv = ctx.planStore.invalidation(args.planId);
        if (inv) throw new LocalizationMcpError("PLAN_NOT_READY", `The payload plan is stale (${inv.reasons.map((r) => r.code).join(", ")}); prepare a new payload plan.`, { details: { reasons: inv.reasons.map((r) => r.code) } });
        if (f.plan.fingerprint !== args.expectedFingerprint) throw new LocalizationMcpError("PLAN_NOT_READY", "expectedFingerprint does not match the payload plan.");
        return withSlot(ctx, config, async () => {
          const problems = await validatePlanFully(ctx, config, f.plan);
          if (problems.length) {
            ctx.planStore.invalidate(f.plan.planId, problems);
            throw new LocalizationMcpError("PLAN_NOT_READY", "Full revalidation failed; the payload plan is invalidated permanently.", { details: { reasons: problems.map((r) => r.code) } });
          }
          const built = await buildReplacementEvidence(ctx, config, f.plan);
          if (!built.ok) throw new LocalizationMcpError("PLAN_NOT_READY", `The source change cannot be derived: ${built.reasons.map((r) => r.code).join(", ")}.`, { details: { reasons: built.reasons.map((r) => r.code) } });
          const rp = ctx.replacementStore.create(built.evidence);
          const gate = replacementGate(ctx, rp, true);
          return textAndStructured(textSummary("Source diff PREPARED (preview only).", rp, gate), { replacementPlan: summaryOf(rp), files: filesOf(rp, config.replacement.maxDiffChars), execution: { status: gate.status, gate, note: EXECUTION_NOTE }, repositoryModified: false as const });
        });
      }),
  );

  ctx.server.registerTool(
    GET_DIFF_TOOL,
    {
      title: "Get source diff (read-only)",
      description: "Returns a replacement plan with its exact edits and unified diff (all files, or one file by index). Quick status only; use localization_validate_source_diff for full revalidation.",
      inputSchema: z.strictObject({ replacementPlanId: Id, fileIndex: z.int().min(0).max(10_000).optional() }),
      outputSchema: z.object({ replacementPlan: ReplacementSummaryOut, status: z.enum(["CURRENT", "INVALIDATED"]), invalidationReasons: z.array(z.string()), files: z.array(FileOut), execution: ExecutionOut, repositoryModified: z.literal(false) }),
      annotations: { ...ro, idempotentHint: true },
    },
    (args) =>
      guarded(ctx, GET_DIFF_TOOL, () => {
        const config = requireValidConfig(ctx);
        const f = ctx.replacementStore.lookup(args.replacementPlanId);
        if (!f.ok) throw new LocalizationMcpError("REPLACEMENT_PLAN_NOT_FOUND", `Replacement plan ${f.reason}.`);
        const rp = f.plan;
        if (args.fileIndex !== undefined && args.fileIndex >= rp.files.length) throw new LocalizationMcpError("INVALID_INPUT", `fileIndex must be < ${rp.files.length}.`);
        const inv = ctx.replacementStore.invalidation(rp.replacementPlanId);
        const gate = replacementGate(ctx, rp, !inv);
        return Promise.resolve(textAndStructured(textSummary(`Source diff ${inv ? "INVALIDATED" : "(not revalidated in this call)"}.`, rp, gate), { replacementPlan: summaryOf(rp), status: inv ? ("INVALIDATED" as const) : ("CURRENT" as const), invalidationReasons: inv ? inv.reasons.map((r) => `${r.code}: ${r.detail}`) : [], files: filesOf(rp, config.replacement.maxDiffChars, args.fileIndex), execution: { status: gate.status, gate, note: EXECUTION_NOTE }, repositoryModified: false as const }));
      }),
  );

  ctx.server.registerTool(
    VALIDATE_DIFF_TOOL,
    {
      title: "Validate source diff (read-only)",
      description: "Fully revalidates a replacement plan: the payload plan must be current and fully valid and the exact source change must recompute identically. Stale plans stay stale permanently. Reports the execution prerequisites (READY or BLOCKED; execution itself is host-confirmed).",
      inputSchema: z.strictObject({ replacementPlanId: Id, expectedFingerprint: z.string().min(1).max(128).optional() }),
      outputSchema: z.object({ status: z.enum(["VALID", "STALE", "SUPERSEDED", "EXPIRED", "UNKNOWN_PLAN", "FINGERPRINT_MISMATCH"]), fingerprint: z.string().nullable(), reasons: z.array(z.object({ code: z.string(), detail: z.string() })), execution: ExecutionOut.nullable(), checkedAt: z.string() }),
      annotations: { ...ro, idempotentHint: false },
    },
    (args) =>
      guarded(ctx, VALIDATE_DIFF_TOOL, async () => {
        const config = requireValidConfig(ctx);
        const checkedAt = new Date().toISOString();
        const f = ctx.replacementStore.lookup(args.replacementPlanId);
        if (!f.ok) {
          const status = f.reason === "EXPIRED" ? ("EXPIRED" as const) : ("UNKNOWN_PLAN" as const);
          return textAndStructured(`Source diff ${status}.`, { status, fingerprint: null, reasons: [], execution: null, checkedAt });
        }
        const rp = f.plan;
        if (args.expectedFingerprint !== undefined && args.expectedFingerprint !== rp.fingerprint) return textAndStructured("Source diff FINGERPRINT_MISMATCH.", { status: "FINGERPRINT_MISMATCH" as const, fingerprint: rp.fingerprint, reasons: [], execution: null, checkedAt });
        const reasons = await withSlot(ctx, config, () => validateReplacementFully(ctx, config, rp));
        if (reasons.length) ctx.replacementStore.invalidate(rp.replacementPlanId, reasons);
        const gate = replacementGate(ctx, rp, reasons.length === 0);
        const superseded = reasons.some((r) => r.code === "SUPERSEDED_BY_NEWER_PLAN");
        const status = reasons.length === 0 ? ("VALID" as const) : superseded ? ("SUPERSEDED" as const) : ("STALE" as const);
        return textAndStructured([`Source diff ${status}${status === "VALID" ? "" : " (permanent)"}.`, ...reasons.slice(0, 10).map((r) => `- ${r.code}: ${r.detail}`), `Execution: ${gate.status} (${gate.blockers.length} unmet prerequisite(s)).`, EXECUTION_NOTE].join("\n"), { status, fingerprint: rp.fingerprint, reasons: reasons.map((r) => ({ ...r })), execution: { status: gate.status, gate, note: EXECUTION_NOTE }, checkedAt });
      }),
  );
}
