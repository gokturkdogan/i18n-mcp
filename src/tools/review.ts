import { randomUUID } from "node:crypto";
import { basename } from "node:path";
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { z } from "zod";
import { BRANDS, BRAND_IDS } from "../brands/registry.js";
import { STARTUP_BUILD } from "../build-info.js";
import type { Config } from "../config/schema.js";
import { buildDraftEvidence, collectBaselineKeys, DraftBlocked } from "../draft/evidence.js";
import type { DraftRevision } from "../draft/model.js";
import { validateProposals, type Proposal } from "../draft/validate.js";
import { LocalizationMcpError } from "../errors.js";
import { loadParser } from "../intel/profile.js";
import { PROVISIONAL_LAST_MODIFIED_ID } from "../payload/builder.js";
import { DEFAULT_LOCALIZATION_ENDPOINT } from "../payload/endpoint.js";
import type { PayloadPlan } from "../payload/plan-store.js";
import { tagLimits } from "../payload/tags.js";
import { bindingDigest, confirmationMessage, REVIEW_CONFIRMATION_OUTCOMES, reviewCodeOf, runReviewElicitation } from "../review/confirmation.js";
import type { ReviewConfirmation, ReviewSession } from "../review/session-store.js";
import { buildReviewHtml, REVIEW_NOTICE, REVIEW_URI } from "../ui/review-html.js";
import { CURRENT_PHASE, SERVER_VERSION } from "../version.js";
import { elicitFromContext } from "./approval-probe.js";
import { guarded, requireValidConfig, textAndStructured, type ToolContext } from "./context.js";
import { fullDraftValidation, postCheck, revalidateEvidence } from "./drafts.js";
import { validateExtractionFully } from "./extraction.js";
import { withSlot } from "./git-scope.js";
import { createPlanForDraft, validatePlanFully } from "./payload-plan.js";

/**
 * Interactive localization review (PHASE 07, UI_SPECIFICATION §2a, MCP_TOOL_CONTRACTS §0g).
 *
 * localization_open_review    — opens the real MCP Apps review for a server-owned translation draft;
 * localization_update_review  — applies validated changes (edits, narrowing, brands, tags, mode, endpoint);
 * localization_confirm_review — freezes the current plan and asks the HOST for a human confirmation (review only).
 * The view is presentation only; every operation revalidates server-owned state. No API request, no source change.
 */

export const OPEN_REVIEW_TOOL = "localization_open_review";
export const UPDATE_REVIEW_TOOL = "localization_update_review";
export const CONFIRM_REVIEW_TOOL = "localization_confirm_review";

export function reviewSessionMarker(id: string): string {
  return `[localization-mcp review-session ${id}]`;
}

const Id = z.string().min(1).max(64);
const Reason = z.object({ code: z.string(), detail: z.string() });
const EntryOut = z.object({
  candidateId: z.string(),
  path: z.string(),
  line: z.int(),
  column: z.int(),
  component: z.string(),
  purpose: z.string(),
  element: z.string(),
  attribute: z.string().nullable(),
  tr: z.string(),
  key: z.string().nullable(),
  en: z.string().nullable(),
  status: z.enum(["AWAITING_PROPOSAL", "LOCALLY_VALIDATED", "REJECTED", "UNRESOLVED"]),
  reasons: z.array(Reason),
  review: z.array(z.string()),
  trReview: z.array(z.string()),
});
const ExcludedOut = z.object({ candidateId: z.string(), path: z.string(), line: z.int(), tr: z.string() });
const PlanOut = z.object({
  planId: z.string(),
  fingerprint: z.string(),
  sha256: z.string(),
  json: z.string(),
  counts: z.object({ logicalKeys: z.int(), brands: z.int(), records: z.int(), languageValues: z.int(), tags: z.int(), bytes: z.int() }),
  brandIds: z.array(z.string()),
  tags: z.array(z.string()),
  workflowMode: z.enum(["MANUAL_EXPORT", "DIRECT_API_SUBMISSION"]),
  destination: z
    .object({ entered: z.string().nullable(), canonical: z.string().nullable(), syntaxStatus: z.string().nullable(), allowlisted: z.boolean(), allowlistSource: z.string().nullable(), transport: z.string().nullable(), approvedForLiveExecution: z.literal(false), blockers: z.array(z.string()) })
    .nullable(),
  gate: z.object({ status: z.literal("BLOCKED"), blockers: z.array(z.string()) }),
  exportWarnings: z.array(z.string()),
  reviewRequirements: z.array(z.string()),
  remoteVerification: z.literal("NOT_CHECKED"),
  lastModifiedId: z.object({ value: z.int(), status: z.literal("PROVISIONAL_UNVERIFIED") }),
  reviewCode: z.string(),
});
const ConfirmationOut = z.object({
  status: z.enum(["CONFIRMED", "INVALIDATED", "EXPIRED"]),
  planFingerprint: z.string(),
  bindingDigest: z.string(),
  reviewCode: z.string(),
  scope: z.literal("REVIEW_ONLY"),
  channel: z.literal("HOST_ELICITATION"),
  acknowledgements: z.object({ reviewedExactPlan: z.boolean(), translationsReviewed: z.boolean(), partialCoverageAcknowledged: z.boolean().nullable() }),
  confirmedAt: z.string(),
  expiresAt: z.string(),
  invalidatedReason: z.string().nullable(),
});
const StateOut = z.object({
  kind: z.literal("localization-mcp/review"),
  notice: z.string(),
  reviewSessionId: z.string(),
  serverRevision: z.int(),
  appliedRequestRevision: z.int(),
  expiresAt: z.string(),
  build: z.object({ version: z.string(), phase: z.string(), buildId: z.string() }),
  repository: z.object({ name: z.string(), branch: z.string().nullable() }),
  scope: z.object({ eligibleFiles: z.int() }),
  extraction: z.object({ boundaryOccurrences: z.int(), selectedOccurrences: z.int(), coverage: z.string(), partial: z.boolean() }),
  warnings: z.array(z.string()),
  draft: z.object({ draftId: z.string(), revision: z.int(), status: z.string(), counts: z.record(z.string(), z.int()) }),
  entries: z.array(EntryOut),
  entriesTruncated: z.boolean(),
  excluded: z.array(ExcludedOut),
  brands: z.array(z.object({ id: z.string(), displayName: z.string(), tenantId: z.int(), storeId: z.int() })),
  selection: z.object({ brandIds: z.array(z.string()), tags: z.array(z.string()), workflowMode: z.enum(["MANUAL_EXPORT", "DIRECT_API_SUBMISSION"]), endpoint: z.string() }),
  defaults: z.object({ tags: z.array(z.string()), endpoint: z.string(), method: z.literal("POST") }),
  tagLimits: z.object({ maxTags: z.int(), maxTagLength: z.int() }),
  plan: PlanOut.nullable(),
  planIssues: z.array(z.string()),
  confirmation: ConfirmationOut.nullable(),
  confirmationHistory: z.array(ConfirmationOut),
  separation: z.object({
    structuralValidity: z.string(),
    localKeyValidation: z.string(),
    translationSemanticReview: z.string(),
    coverageAcknowledgement: z.string(),
    remoteVerification: z.literal("NOT_CHECKED"),
    reviewConfirmation: z.string(),
    executionAuthorization: z.literal("NOT_GRANTED"),
  }),
  directSubmission: z.object({ enabled: z.literal(false), reasons: z.array(z.string()) }),
  sourceReplacement: z.object({ enabled: z.literal(false), reason: z.string() }),
  apiRequestSent: z.literal(false),
  repositoryModified: z.literal(false),
});
type State = z.infer<typeof StateOut>;

interface Meta {
  repoName: string;
  branch: string | null;
  eligibleFiles: number;
  boundaryInfo: Map<string, { path: string; line: number; tr: string }>;
  planKey: string | null;
}
const metas = new WeakMap<ReviewSession, Meta>();

function requireSession(ctx: ToolContext, id: string): ReviewSession {
  const f = ctx.reviewSessions.lookup(id);
  if (!f.ok) throw new LocalizationMcpError("REVIEW_SESSION_NOT_FOUND", `Review session ${f.reason === "EXPIRED" ? "has expired" : f.reason === "MALFORMED_ID" ? "ID is malformed" : "is unknown"}. Open a new review with ${OPEN_REVIEW_TOOL}.`, { details: { reason: f.reason } });
  return f.session;
}

function currentPlan(ctx: ToolContext, s: ReviewSession): PayloadPlan | null {
  if (!s.planId) return null;
  const f = ctx.planStore.lookup(s.planId);
  if (!f.ok || ctx.planStore.invalidation(s.planId)) return null;
  return f.plan;
}

function confirmationOut(c: ReviewConfirmation): z.infer<typeof ConfirmationOut> {
  return { status: c.status, planFingerprint: c.planFingerprint, bindingDigest: c.bindingDigest, reviewCode: c.reviewCode, scope: c.scope, channel: c.channel, acknowledgements: { ...c.acknowledgements }, confirmedAt: c.confirmedAt, expiresAt: c.expiresAt, invalidatedReason: c.invalidatedReason };
}

function snapshot(ctx: ToolContext, config: Config, s: ReviewSession): State {
  const m = metas.get(s) as Meta;
  const d = ctx.draftStore.lookup(s.draftId);
  if (!d.ok) throw new LocalizationMcpError("REVIEW_STALE", "The review's translation draft is no longer available; open a new review.");
  const draft = d.draft;
  const plan = currentPlan(ctx, s);
  const conf = ctx.reviewSessions.confirmationOf(s);
  const max = config.review.maxEntries;
  const selectedIds = new Set(draft.candidates.map((c) => c.candidateId));
  const digest = plan ? bindingDigest(plan, { sessionId: s.sessionId, serverRevision: s.serverRevision }) : null;
  const warnings = [
    ...(draft.restrictions.partialExtraction ? ["PARTIAL extraction: some changed text could not be processed automatically and is not in this review (explicit acknowledgement required)."] : []),
    ...(draft.keyIndex.coverage !== "COMPLETE_FOR_SUPPORTED_PATTERNS" ? [`Repository key index coverage ${draft.keyIndex.coverage}: local key availability cannot be fully established.`] : []),
    "Remote key uniqueness is NOT_CHECKED (no verified API lookup).",
  ];
  return {
    kind: "localization-mcp/review",
    notice: REVIEW_NOTICE,
    reviewSessionId: s.sessionId,
    serverRevision: s.serverRevision,
    appliedRequestRevision: s.lastRequestRevision,
    expiresAt: new Date(s.expiresAt).toISOString(),
    build: { version: SERVER_VERSION, phase: CURRENT_PHASE, buildId: STARTUP_BUILD.buildId },
    repository: { name: m.repoName, branch: m.branch },
    scope: { eligibleFiles: m.eligibleFiles },
    extraction: { boundaryOccurrences: s.boundary.length, selectedOccurrences: draft.candidates.length, coverage: draft.extraction.coverage, partial: draft.restrictions.partialExtraction },
    warnings,
    draft: { draftId: draft.draftId, revision: draft.revision, status: draft.status, counts: { ...draft.counts } },
    entries: draft.candidates.slice(0, max).map((c, i) => {
      const e = draft.entries[i] as DraftRevision["entries"][number];
      return { candidateId: c.candidateId, path: c.path, line: c.source.range.startLine, column: c.source.range.startColumn, component: c.context.component, purpose: c.context.purpose, element: c.element, attribute: c.attribute, tr: c.tr, key: e.key, en: e.en, status: e.status, reasons: e.reasons.map((r) => ({ code: r.code, detail: r.detail })), review: [...e.review], trReview: [...c.trReview] };
    }),
    entriesTruncated: draft.candidates.length > max,
    excluded: s.boundary.filter((id) => !selectedIds.has(id)).map((id) => ({ candidateId: id, ...(m.boundaryInfo.get(id) ?? { path: "?", line: 0, tr: "?" }) })),
    brands: BRANDS.map((b) => ({ ...b })),
    selection: { brandIds: [...s.selection.brandIds], tags: [...s.selection.tags], workflowMode: s.selection.workflowMode, endpoint: s.selection.endpoint },
    defaults: { tags: [...tagLimits().defaultTags], endpoint: DEFAULT_LOCALIZATION_ENDPOINT, method: "POST" },
    tagLimits: { maxTags: tagLimits().maxTags, maxTagLength: tagLimits().maxTagLength },
    plan: plan
      ? {
          planId: plan.planId,
          fingerprint: plan.fingerprint,
          sha256: plan.sha256,
          json: plan.json,
          counts: { ...plan.counts },
          brandIds: plan.brands.map((b) => b.id),
          tags: [...plan.tags],
          workflowMode: plan.workflowMode,
          destination: plan.destination
            ? { entered: plan.destination.entered, canonical: plan.destination.canonical, syntaxStatus: plan.destination.syntax?.status ?? null, allowlisted: plan.destination.allowlisted, allowlistSource: plan.destination.allowlistSource, transport: plan.destination.transport, approvedForLiveExecution: false, blockers: [...plan.destination.blockers] }
            : null,
          gate: { status: "BLOCKED", blockers: [...plan.gate.blockers] },
          exportWarnings: [...plan.exportInfo.warnings],
          reviewRequirements: [...plan.reviewRequirements],
          remoteVerification: "NOT_CHECKED",
          lastModifiedId: { value: PROVISIONAL_LAST_MODIFIED_ID, status: "PROVISIONAL_UNVERIFIED" },
          reviewCode: reviewCodeOf(digest as string),
        }
      : null,
    planIssues: [...s.planIssues],
    confirmation: conf ? confirmationOut(conf) : null,
    confirmationHistory: s.confirmationHistory.map(confirmationOut),
    separation: {
      structuralValidity: plan ? "VALID (payload builder)" : "NOT_EVALUATED (no current plan)",
      localKeyValidation: draft.status === "LOCALLY_VALIDATED" ? "LOCALLY_VALIDATED (repository-local; provisional)" : `NOT_COMPLETE (${draft.status})`,
      translationSemanticReview: conf ? "CONFIRMED BY THE DEVELOPER IN THE HOST DIALOG (review only)" : "TRANSLATION_SEMANTIC_REVIEW_REQUIRED",
      coverageAcknowledgement: !draft.restrictions.partialExtraction ? "NOT_REQUIRED" : conf?.acknowledgements.partialCoverageAcknowledged ? "ACKNOWLEDGED (does not make PARTIAL complete)" : "REQUIRED",
      remoteVerification: "NOT_CHECKED",
      reviewConfirmation: conf ? `CONFIRMED (review code ${conf.reviewCode}, until ${conf.expiresAt})` : "NOT_CONFIRMED",
      executionAuthorization: "NOT_GRANTED",
    },
    directSubmission: { enabled: false, reasons: ["No live HTTP transport exists (ADR-067, OD-051).", "API contract blockers BLK-001…BLK-006 are unresolved.", "BLK-007: trusted confirmation in Cursor is not verified; a review confirmation never authorizes execution."] },
    sourceReplacement: { enabled: false, reason: "Source replacement is PHASE 08; no patch exists." },
    apiRequestSent: false,
    repositoryModified: false,
  };
}

function textOf(st: State, head: string): string {
  return [
    head,
    `Repository ${st.repository.name} @ ${st.repository.branch ?? "detached HEAD"} · ${st.scope.eligibleFiles} eligible changed file(s) · occurrences ${st.extraction.selectedOccurrences} selected of ${st.extraction.boundaryOccurrences}${st.extraction.partial ? " · PARTIAL extraction" : ""}`,
    `Draft revision ${st.draft.revision}: ${st.draft.status} · brands ${st.selection.brandIds.join(", ") || "none selected"} · tags ${st.selection.tags.join(", ")} · mode ${st.selection.workflowMode}`,
    st.plan ? `Payload: ${st.plan.counts.logicalKeys} key(s) × ${st.plan.counts.brands} brand(s) = ${st.plan.counts.records} records, ${st.plan.counts.languageValues} values · review code ${st.plan.reviewCode} · remote NOT_CHECKED · execution BLOCKED` : `No current payload: ${st.planIssues.join("; ") || "—"}`,
    `Review confirmation: ${st.separation.reviewConfirmation} · execution authorization NOT_GRANTED · no API request, no source change.`,
  ].join("\n");
}

/** New draft from an extraction (full revalidation, HEAD-version key evidence). Caller holds a slot. */
async function draftFromExtraction(ctx: ToolContext, config: Config, extractionId: string): Promise<DraftRevision> {
  const v = await revalidateEvidence(ctx, config, extractionId);
  if (!v.ok) throw new LocalizationMcpError("REVIEW_STALE", "The review's evidence is no longer VALID; open a new review from a fresh extraction.", { details: { reasons: v.reasons.map((r) => r.code) } });
  const scope = ctx.scopeStore.lookup(v.evidence.extraction.scope.scopeId);
  if (!scope.ok) throw new LocalizationMcpError("REVIEW_STALE", `Git scope ${scope.reason}.`);
  try {
    const evidence = await buildDraftEvidence(v.evidence.extraction, v.evidence.profile, v.evidence.internals, config.scope.maxFileBytes);
    const baseline = await collectBaselineKeys(ctx.git, await loadParser(), scope.scope, v.evidence.profile, config.scope.excludedDirectories, { maxFileBytes: config.scope.maxFileBytes, maxIndexedKeys: config.intel.maxIndexedKeys, maxLocationsPerKey: config.intel.maxLocationsPerKey, maxDynamicPatterns: config.intel.maxDynamicPatterns });
    const post = await postCheck(ctx, config, v.evidence);
    if (post.length) throw new LocalizationMcpError("REVIEW_STALE", "The repository changed during the operation.", { details: { reasons: post.map((r) => r.code) } });
    return ctx.draftStore.create({ ...evidence, baselineKeyEvidence: baseline.evidence }, { baselineIndex: baseline.index });
  } catch (error) {
    if (error instanceof DraftBlocked) throw new LocalizationMcpError("REVIEW_STALE", error.message);
    throw error;
  }
}

/** Applies proposals to the CURRENT draft revision with the PHASE 05 validator (synchronous; evidence revalidated by the caller). */
function applyProposals(ctx: ToolContext, current: DraftRevision, proposals: readonly Proposal[]): DraftRevision {
  const p = ctx.profileStore.lookup(current.profile.profileId);
  if (!p.ok) throw new LocalizationMcpError("REVIEW_STALE", "The repository profile is no longer available.");
  const out = validateProposals({
    draftId: current.draftId,
    revision: current.revision + 1,
    candidates: current.candidates,
    previous: current.entries,
    proposals,
    index: p.internals.index,
    rules: p.profile.rules,
    baselineIndex: ctx.draftStore.internals(current.draftId)?.baselineIndex ?? null,
    baselineIncomplete: current.baselineKeyEvidence.status === "INCOMPLETE",
    holderOf: (folded) => ctx.draftStore.holderOf(current, folded),
    reservationCapacity: ctx.draftStore.freeCapacity(),
  });
  const next = ctx.draftStore.commit(current, out);
  if (!next) throw new LocalizationMcpError("STALE_REVISION", "The draft changed concurrently; retry.");
  return next;
}

const sameSet = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && new Set([...a, ...b]).size === a.length;

let cachedHtml: string | undefined;

export function registerReviewTools(ctx: ToolContext): void {
  const ro = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };

  registerAppResource(ctx.server, "Localization MCP review", REVIEW_URI, { description: "Interactive localization review. Makes no network requests.", _meta: { ui: { prefersBorder: true } } }, () => {
    cachedHtml ??= buildReviewHtml();
    return { contents: [{ uri: REVIEW_URI, mimeType: RESOURCE_MIME_TYPE, text: cachedHtml }] };
  });

  registerAppTool(
    ctx.server,
    OPEN_REVIEW_TOOL,
    {
      title: "Open localization review",
      description:
        "Opens the interactive MCP Apps review for a server-owned translation draft (current revision, fully revalidated): entries with read-only Turkish values and editable keys/English, candidate narrowing, five brands with Select All, tags, the exact server-built JSON with copy, the API endpoint (never contacted) and a review confirmation through the host's own dialog. Review only: no API request, no source change, no execution authorization.",
      inputSchema: z.strictObject({ draftId: Id, draftRevision: z.int().min(1).max(1_000_000) }),
      outputSchema: StateOut,
      annotations: { ...ro, idempotentHint: false },
      _meta: { ui: { resourceUri: REVIEW_URI, visibility: ["model", "app"] } },
    },
    (args) =>
      guarded(ctx, OPEN_REVIEW_TOOL, async () => {
        const config = requireValidConfig(ctx);
        const f = ctx.draftStore.lookup(args.draftId);
        if (!f.ok) throw new LocalizationMcpError("DRAFT_NOT_FOUND", `Translation draft ${f.reason}.`);
        const draft = f.draft;
        if (ctx.draftStore.invalidation(draft.draftId)) throw new LocalizationMcpError("DRAFT_STALE", "The draft is stale; prepare a new draft from fresh evidence.");
        if (args.draftRevision !== draft.revision) throw new LocalizationMcpError("STALE_REVISION", `draftRevision ${args.draftRevision} is not the current revision ${draft.revision}.`, { details: { currentRevision: draft.revision } });
        return withSlot(ctx, config, async () => {
          const problems = await fullDraftValidation(ctx, config, draft);
          if (problems.length) {
            ctx.draftStore.invalidate(draft.draftId, problems);
            throw new LocalizationMcpError("DRAFT_STALE", "Full revalidation failed; the draft is invalidated permanently.", { details: { reasons: problems.map((r) => r.code) } });
          }
          const scope = ctx.scopeStore.lookup(draft.scope.scopeId);
          const s = ctx.reviewSessions.create({
            repository: { ...draft.repository },
            boundary: draft.candidates.map((c) => c.candidateId),
            rootExtractionId: draft.extraction.rootExtractionId,
            extractionId: draft.extraction.extractionId,
            draftId: draft.draftId,
            selection: { brandIds: [], tags: [...tagLimits().defaultTags], workflowMode: "MANUAL_EXPORT", endpoint: DEFAULT_LOCALIZATION_ENDPOINT },
            lastProposals: new Map(draft.entries.filter((e) => e.key !== null && e.en !== null).map((e) => [e.candidateId, { key: e.key as string, en: e.en as string }])),
          });
          s.planIssues = ["Select at least one brand."];
          metas.set(s, {
            repoName: basename(draft.repository.root),
            branch: scope.ok ? scope.scope.baseline.branch : null,
            eligibleFiles: scope.ok ? scope.scope.files.length : 0,
            boundaryInfo: new Map(draft.candidates.map((c) => [c.candidateId, { path: c.path, line: c.source.range.startLine, tr: c.tr }])),
            planKey: null,
          });
          const st = snapshot(ctx, config, s);
          const text = [
            textOf(st, `Localization review OPENED (${REVIEW_NOTICE}) — if the host supports MCP Apps, the interactive review from ${REVIEW_URI} should now be visible. No brand is selected by default.`),
            `To confirm the review if the view cannot show the host dialog: call ${CONFIRM_REVIEW_TOOL} with reviewSessionId, planId and expectedFingerprint shown in the view.`,
            reviewSessionMarker(s.sessionId),
          ].join("\n");
          return textAndStructured(text, st);
        });
      }),
  );

  registerAppTool(
    ctx.server,
    UPDATE_REVIEW_TOOL,
    {
      title: "Update localization review (app)",
      description:
        "Used by the review view. Applies validated changes to the server-owned review: key/English edits (PHASE 05 validation), narrowing of the candidate selection inside the original boundary (never expansion), brands, tags, workflow mode and endpoint; rebuilds the exact payload plan when the draft is LOCALLY_VALIDATED. Request revisions must increase; stale requests are rejected. Any change invalidates an earlier review confirmation. Sends nothing anywhere.",
      inputSchema: z.strictObject({
        reviewSessionId: Id,
        requestRevision: z.int().min(1).max(1_000_000_000),
        expectedDraftRevision: z.int().min(1).max(1_000_000).optional(),
        edits: z.array(z.strictObject({ candidateId: z.string().min(1).max(64), key: z.string().min(1).max(512), en: z.string().max(4_000) })).max(1_000).optional(),
        keepCandidateIds: z.array(z.string().min(1).max(64)).min(1).max(5_000).optional(),
        brandIds: z.array(z.enum(BRAND_IDS)).max(BRAND_IDS.length).optional(),
        tags: z.array(z.string().max(256)).max(50).optional(),
        workflowMode: z.enum(["MANUAL_EXPORT", "DIRECT_API_SUBMISSION"]).optional(),
        endpoint: z.string().max(4096).optional(),
      }),
      outputSchema: StateOut,
      annotations: { ...ro, idempotentHint: false },
      _meta: { ui: { resourceUri: REVIEW_URI, visibility: ["app"] } },
    },
    (args) =>
      guarded(ctx, UPDATE_REVIEW_TOOL, async () => {
        const config = requireValidConfig(ctx);
        const s = requireSession(ctx, args.reviewSessionId);
        if (args.requestRevision <= s.lastRequestRevision) throw new LocalizationMcpError("STALE_REVISION", `Request revision ${args.requestRevision} is not newer than ${s.lastRequestRevision}; stale or replayed requests are never applied.`, { details: { lastRequestRevision: s.lastRequestRevision } });
        s.lastRequestRevision = args.requestRevision;
        const m = metas.get(s) as Meta;
        const d0 = ctx.draftStore.lookup(s.draftId);
        if (!d0.ok || ctx.draftStore.invalidation(s.draftId)) throw new LocalizationMcpError("REVIEW_STALE", "The review's translation draft is stale or gone; open a new review from fresh evidence.");
        let draft = d0.draft;
        const ids = new Set(draft.candidates.map((c) => c.candidateId));
        if (args.edits) {
          const unknown = args.edits.map((e) => e.candidateId).filter((id) => !ids.has(id) && !(args.keepCandidateIds ?? []).includes(id));
          const seen = new Set<string>();
          const dup = args.edits.map((e) => e.candidateId).filter((id) => (seen.has(id) ? true : (seen.add(id), false)));
          if (unknown.length || dup.length) throw new LocalizationMcpError("DRAFT_PROPOSAL_REJECTED", "Edits may only reference selected candidates of this review, each once. Nothing was changed.", { details: { unknownCandidateIds: unknown.slice(0, 20), duplicateCandidateIds: dup.slice(0, 20) } });
          if (args.expectedDraftRevision !== undefined && args.expectedDraftRevision !== draft.revision) throw new LocalizationMcpError("STALE_REVISION", `expectedDraftRevision ${args.expectedDraftRevision} is not the current draft revision ${draft.revision}.`, { details: { currentRevision: draft.revision } });
        }
        if (args.keepCandidateIds) {
          const outside = args.keepCandidateIds.filter((id) => !s.boundary.includes(id));
          if (outside.length || new Set(args.keepCandidateIds).size !== args.keepCandidateIds.length) throw new LocalizationMcpError("EXTRACTION_EXPANSION_REJECTED", "The selection can only narrow the review's original eligible occurrences; it can never add or restore anything else.", { details: { outside: outside.slice(0, 20) } });
        }
        if (args.tags && args.tags.length === 0) throw new LocalizationMcpError("INVALID_INPUT", "At least one tag is required (provisional policy).");
        const before = { draftId: draft.draftId, revision: draft.revision, sel: JSON.stringify(s.selection) };
        return withSlot(ctx, config, async () => {
          let revalidated = false;
          // 1. Narrowing (or restoring within the boundary): a new draft from a narrowed extraction of the ROOT extraction.
          if (args.keepCandidateIds && !sameSet(args.keepCandidateIds, [...ids])) {
            const root = ctx.extractionStore.lookup(s.rootExtractionId);
            if (!root.ok) throw new LocalizationMcpError("REVIEW_STALE", "The review's root extraction is no longer available; open a new review.");
            const rv = await validateExtractionFully(ctx, config, root.extraction);
            if (rv.status !== "VALID") throw new LocalizationMcpError("REVIEW_STALE", `The review's root extraction is ${rv.status}; open a new review from a fresh extraction.`, { details: { reasons: rv.reasons.map((r) => r.code) } });
            const keep = new Set(args.keepCandidateIds);
            const ext = keep.size === root.extraction.candidates.length ? root.extraction : ctx.extractionStore.narrow(root.extraction, keep);
            // Release the old draft's reservations through the existing sticky invalidation (no reservation bypass).
            ctx.draftStore.invalidate(draft.draftId, [{ code: "SUPERSEDED_BY_REVIEW_SELECTION", detail: "the review selection changed; a new draft was created from the narrowed extraction" }]);
            let next = await draftFromExtraction(ctx, config, ext.extractionId);
            const carried = next.candidates.map((c) => ({ candidateId: c.candidateId, ...s.lastProposals.get(c.candidateId) })).filter((p): p is Proposal => typeof p.key === "string" && typeof p.en === "string" && !(args.edits ?? []).some((e) => e.candidateId === p.candidateId));
            if (carried.length) next = applyProposals(ctx, next, carried);
            s.extractionId = ext.extractionId;
            s.draftId = next.draftId;
            draft = next;
            revalidated = true;
          }
          // 2. Edits (PHASE 05 validation; Turkish values, paths and offsets are never accepted).
          if (args.edits?.length) {
            const current = new Set(draft.candidates.map((c) => c.candidateId));
            const edits = args.edits.filter((e) => current.has(e.candidateId));
            if (!revalidated) {
              const v = await revalidateEvidence(ctx, config, draft.extraction.extractionId);
              if (!v.ok) {
                ctx.draftStore.invalidate(draft.draftId, v.reasons);
                throw new LocalizationMcpError("REVIEW_STALE", "The review's evidence is no longer VALID; open a new review from a fresh extraction.", { details: { reasons: v.reasons.map((r) => r.code) } });
              }
              revalidated = true;
            }
            if (edits.length) draft = applyProposals(ctx, draft, edits);
            for (const e of args.edits) s.lastProposals.set(e.candidateId, { key: e.key, en: e.en });
          }
          // 3. Selection of brands, tags, mode and endpoint (server-owned).
          if (args.brandIds) s.selection.brandIds = BRAND_IDS.filter((id) => args.brandIds?.includes(id));
          if (args.tags) s.selection.tags = [...args.tags];
          if (args.workflowMode) s.selection.workflowMode = args.workflowMode;
          if (args.endpoint !== undefined) s.selection.endpoint = args.endpoint;
          // 4. Payload plan (authoritative; reused only when nothing execution-relevant changed).
          const key = JSON.stringify({ draft: draft.draftId, rev: draft.revision, b: s.selection.brandIds, t: s.selection.tags, mode: s.selection.workflowMode, ep: s.selection.workflowMode === "DIRECT_API_SUBMISSION" ? s.selection.endpoint : null });
          const existing = currentPlan(ctx, s);
          if (draft.status !== "LOCALLY_VALIDATED") {
            s.planId = null;
            m.planKey = null;
            s.planIssues = [`The draft is ${draft.status}: correct REJECTED/UNRESOLVED or missing keys and translations (no unverified entry enters a payload).`];
          } else if (s.selection.brandIds.length === 0) {
            s.planId = null;
            m.planKey = null;
            s.planIssues = ["Select at least one brand."];
          } else if (!(existing && m.planKey === key)) {
            if (!revalidated) {
              const problems = await fullDraftValidation(ctx, config, draft);
              if (problems.length) {
                ctx.draftStore.invalidate(draft.draftId, problems);
                throw new LocalizationMcpError("REVIEW_STALE", "Full revalidation failed; the review's draft is invalidated permanently. Open a new review from fresh evidence.", { details: { reasons: problems.map((r) => r.code) } });
              }
            }
            const created = createPlanForDraft(ctx, draft, s.selection.brandIds, s.selection.tags, s.selection.workflowMode, s.selection.workflowMode === "DIRECT_API_SUBMISSION" ? s.selection.endpoint : undefined);
            if (created.ok) {
              s.planId = created.plan.planId;
              m.planKey = key;
              s.planIssues = [];
            } else {
              s.planId = null;
              m.planKey = null;
              s.planIssues = created.issues.map((i) => `${i.code}: ${i.detail}`);
            }
          }
          const changed = before.draftId !== draft.draftId || before.revision !== draft.revision || before.sel !== JSON.stringify(s.selection);
          if (changed) {
            s.serverRevision += 1;
            ctx.reviewSessions.invalidateConfirmation(s, "the review changed after confirmation (keys, translations, selection, brands, tags, mode or endpoint)");
          }
          const st = snapshot(ctx, config, s);
          return textAndStructured(textOf(st, `Review updated (request ${args.requestRevision}, server revision ${st.serverRevision}).`), st);
        });
      }),
  );

  registerAppTool(
    ctx.server,
    CONFIRM_REVIEW_TOOL,
    {
      title: "Confirm localization review (host dialog)",
      description:
        "Freezes the review's CURRENT payload plan (fully revalidated) and asks the HOST to show a confirmation dialog with the exact entries, brands, tags, body hash and review code. Only the developer's answer in that host dialog counts; this tool takes no answer as input and never retries. The confirmation is REVIEW-ONLY: it authorizes no API request and no source replacement. Agent-callable as the documented fallback when the view cannot open the dialog.",
      inputSchema: z.strictObject({ reviewSessionId: Id, planId: Id, expectedFingerprint: z.string().min(1).max(128) }),
      outputSchema: z.object({
        outcome: z.enum([...REVIEW_CONFIRMATION_OUTCOMES, "stale", "already_confirmed", "in_progress", "no_current_plan"]),
        confirmed: z.boolean(),
        detail: z.string(),
        reviewCode: z.string().nullable(),
        confirmation: ConfirmationOut.nullable(),
        executionAuthorization: z.literal("NOT_GRANTED"),
        apiRequestSent: z.literal(false),
        repositoryModified: z.literal(false),
        note: z.string(),
      }),
      annotations: { ...ro, idempotentHint: false },
      _meta: { ui: { resourceUri: REVIEW_URI, visibility: ["model", "app"] } },
    },
    (args, handlerCtx) =>
      guarded(ctx, CONFIRM_REVIEW_TOOL, async () => {
        const config = requireValidConfig(ctx);
        const note = "A review confirmation is review-only: no API request, no source replacement, no execution authorization (BLK-001…BLK-007, PHASE 08).";
        const s = requireSession(ctx, args.reviewSessionId);
        const out = (outcome: string, detail: string, extra: { reviewCode?: string | null; confirmation?: ReviewConfirmation | null } = {}) => {
          const structured = { outcome, confirmed: outcome === "accepted", detail, reviewCode: extra.reviewCode ?? null, confirmation: extra.confirmation ? confirmationOut(extra.confirmation) : null, executionAuthorization: "NOT_GRANTED" as const, apiRequestSent: false as const, repositoryModified: false as const, note };
          return textAndStructured(`Review confirmation: ${outcome.toUpperCase()} — ${detail}${extra.reviewCode ? ` (review code ${extra.reviewCode})` : ""}\n${note}`, structured);
        };
        const plan = currentPlan(ctx, s);
        if (!plan) return out("no_current_plan", "The review has no current payload plan (select brands; every entry must be LOCALLY_VALIDATED).");
        if (plan.planId !== args.planId || plan.fingerprint !== args.expectedFingerprint) return out("stale", "The plan is not this review's current plan (superseded, changed or from another session); nothing was confirmed.");
        if (s.pendingConfirmation) return out("in_progress", "A confirmation dialog for this review is already pending.");
        s.pendingConfirmation = true;
        try {
          // 1. Full validation (also for an existing confirmation: it never survives stale evidence) and freeze.
          const before = await withSlot(ctx, config, () => validatePlanFully(ctx, config, plan));
          if (before.length) {
            ctx.planStore.invalidate(plan.planId, before);
            ctx.reviewSessions.invalidateConfirmation(s, `evidence changed: ${before.map((r) => r.code).join(", ")}`);
            return out("stale", `The plan failed full revalidation (${before.map((r) => r.code).join(", ")}); nothing was confirmed.`);
          }
          const existing = ctx.reviewSessions.confirmationOf(s);
          if (existing && existing.planFingerprint === plan.fingerprint && existing.serverRevision === s.serverRevision) return out("already_confirmed", "This exact review is already confirmed and still valid; no new dialog was requested.", { reviewCode: existing.reviewCode, confirmation: existing });
          const frozenRevision = s.serverRevision;
          const digest = bindingDigest(plan, { sessionId: s.sessionId, serverRevision: frozenRevision });
          const code = reviewCodeOf(digest);
          const m = metas.get(s) as Meta;
          // 2. Host-mediated confirmation (the answer comes from the host dialog, never from tool input).
          const r = await runReviewElicitation({
            clientCapabilities: ctx.server.server.getClientCapabilities(),
            elicit: elicitFromContext(handlerCtx),
            timeoutMs: config.diagnostics.elicitationTimeoutMs,
            message: confirmationMessage(plan, code, m.repoName, m.branch),
            partial: plan.extraction.coverage === "PARTIAL",
            signal: handlerCtx.mcpReq.signal,
          });
          ctx.logger.info("review confirmation finished", { sessionId: s.sessionId, outcome: r.outcome });
          if (r.outcome !== "accepted" || !r.acknowledgements) return out(r.outcome, `${r.detail} Nothing was confirmed; no automatic retry.`, { reviewCode: code });
          // 3. Late answer / changed review / stale evidence: an accept applies only to the frozen, still-current review.
          if (s.serverRevision !== frozenRevision || s.planId !== plan.planId || ctx.planStore.invalidation(plan.planId)) return out("stale", "The review changed while the dialog was open; the answer applies to an outdated review and was discarded.", { reviewCode: code });
          const after = await withSlot(ctx, config, () => validatePlanFully(ctx, config, plan));
          if (after.length) {
            ctx.planStore.invalidate(plan.planId, after);
            return out("stale", `The evidence changed while the dialog was open (${after.map((x) => x.code).join(", ")}); nothing was confirmed.`, { reviewCode: code });
          }
          const now = Date.now();
          const confirmation: ReviewConfirmation = {
            reviewId: randomUUID(),
            planId: plan.planId,
            planFingerprint: plan.fingerprint,
            bindingDigest: digest,
            reviewCode: code,
            serverRevision: frozenRevision,
            channel: "HOST_ELICITATION",
            scope: "REVIEW_ONLY",
            acknowledgements: { reviewedExactPlan: true, translationsReviewed: true, partialCoverageAcknowledged: r.acknowledgements.partialCoverageAcknowledged },
            confirmedAt: new Date(now).toISOString(),
            expiresAt: new Date(now + config.review.confirmationTtlMs).toISOString(),
            status: "CONFIRMED",
            invalidatedReason: null,
          };
          ctx.reviewSessions.invalidateConfirmation(s, "superseded by a newer confirmation");
          s.confirmation = confirmation;
          return out("accepted", "The developer confirmed exactly this review in the host dialog.", { reviewCode: code, confirmation });
        } finally {
          s.pendingConfirmation = false;
        }
      }),
  );
}
