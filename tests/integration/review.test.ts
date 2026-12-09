import { App } from "@modelcontextprotocol/ext-apps";
import { AppBridge } from "@modelcontextprotocol/ext-apps/app-bridge";
import { RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { afterEach, describe, expect, it } from "vitest";
import { createGitRunner } from "../../src/git/git-runner.js";
import { DEFAULT_LOCALIZATION_ENDPOINT } from "../../src/payload/endpoint.js";
import { extractReviewSessionId, validateReviewState } from "../../src/ui/review-logic.js";
import { connectHarness, structured, type HarnessOptions } from "../helpers/harness.js";
import { isolatedGitHome, snapshotRepo, type FixtureRepo } from "../helpers/temp-repo.js";
import { applyDraftChangeSet, applyNuxtChangeSet, nuxtDraftRepo, nuxtRepo } from "../helpers/vue-fixture.js";
import { blockedAttempts } from "../setup/network-guard.js";

/**
 * PHASE 07 over MCP: the interactive review consumes the authoritative draft, applies validated changes,
 * shows the exact server JSON and records a REVIEW-ONLY confirmation through host elicitation.
 * The test client models a host; it proves protocol behavior, not Cursor GUI behavior.
 */

const git = createGitRunner({ env: { ...process.env, HOME: isolatedGitHome() } });
const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});
type H = Awaited<ReturnType<typeof connectHarness>>;
type Answer = { action: string; content?: Record<string, unknown> };
interface Dialog {
  message: string;
  required: string[];
}
/** Test host with form elicitation; `answer` plays the developer in the host's own dialog. */
async function harness(answer?: (d: Dialog, h: H) => Promise<Answer>, extra: Partial<HarnessOptions> = {}) {
  const dialogs: Dialog[] = [];
  const ref: { h?: H } = {};
  const h = await connectHarness({
    git,
    config: {},
    ...(answer ? { clientCapabilities: { elicitation: { form: {} } } } : {}),
    ...(answer
      ? {
          setup: (client) =>
            client.setRequestHandler("elicitation/create", (req) => {
              const p = req.params as { message: string; requestedSchema: { required: string[] } };
              const d = { message: p.message, required: p.requestedSchema.required };
              dialogs.push(d);
              return answer(d, ref.h as H) as never;
            }),
        }
      : {}),
    ...extra,
  });
  ref.h = h;
  cleanups.push(h.close);
  return { h, dialogs };
}
function track(r: FixtureRepo): FixtureRepo {
  cleanups.push(r.cleanup);
  return r;
}
interface Entry {
  candidateId: string;
  tr: string;
  key: string | null;
  en: string | null;
  status: string;
  reasons: Array<{ code: string }>;
  component: string;
}
interface St {
  code?: string;
  reviewSessionId: string;
  serverRevision: number;
  appliedRequestRevision: number;
  repository: { name: string; branch: string | null };
  scope: { eligibleFiles: number };
  extraction: { boundaryOccurrences: number; selectedOccurrences: number; coverage: string; partial: boolean };
  draft: { draftId: string; revision: number; status: string };
  entries: Entry[];
  excluded: Array<{ candidateId: string }>;
  selection: { brandIds: string[]; tags: string[]; workflowMode: string; endpoint: string };
  plan: null | { planId: string; fingerprint: string; json: string; counts: { logicalKeys: number; brands: number; records: number; languageValues: number }; destination: null | { canonical: string | null; allowlisted: boolean; approvedForLiveExecution: boolean; blockers: string[] }; gate: { status: string }; reviewCode: string; remoteVerification: string };
  planIssues: string[];
  confirmation: null | { status: string; reviewCode: string; scope: string; channel: string; acknowledgements: { partialCoverageAcknowledged: boolean | null } };
  confirmationHistory: Array<{ status: string; invalidatedReason: string | null }>;
  separation: Record<string, string>;
  directSubmission: { enabled: boolean };
  sourceReplacement: { enabled: boolean };
  apiRequestSent: boolean;
  repositoryModified: boolean;
}
interface Conf {
  code?: string;
  outcome: string;
  confirmed: boolean;
  reviewCode: string | null;
  executionAuthorization: string;
  apiRequestSent: boolean;
  repositoryModified: boolean;
}
async function call<T = St>(h: H, name: string, args: Record<string, unknown>) {
  const r = await h.client.callTool({ name, arguments: args });
  const content = r.content as Array<{ text: string }>;
  const sc = (r.structuredContent === undefined ? {} : structured(r)) as T;
  return { isError: r.isError === true, sc, text: content.map((c) => c.text).join("\n") };
}
async function validatedDraft(h: H, repo: FixtureRepo) {
  const s = await call<Record<string, { scopeId: string }>>(h, "localization_scan_git_scope", { workspacePath: repo.root, useRoots: false });
  const d = await call<Record<string, { profileId: string }>>(h, "localization_discover_repository", { scopeId: s.sc.scope?.scopeId });
  const x = await call<Record<string, { extractionId: string }>>(h, "localization_extract_static_texts", { scopeId: s.sc.scope?.scopeId, profileId: d.sc.profile?.profileId });
  const p = await call<{ draft: { draftId: string }; candidates: Array<{ candidateId: string; tr: string; context: { component: string } }> }>(h, "localization_prepare_translation_draft", { extractionId: x.sc.extraction?.extractionId });
  const id = (tr: string, comp: string) => p.sc.candidates.find((c) => c.tr === tr && c.context.component === comp)?.candidateId as string;
  const r = await call<{ draft: { revision: number; status: string } }>(h, "localization_propose_translations", {
    draftId: p.sc.draft.draftId,
    expectedRevision: 1,
    proposals: [
      { candidateId: id("Keşfet", "CampaignBanner"), key: "campaign.cta.discover", en: "Discover" },
      { candidateId: id("Ücretsiz Kargo", "ProductDetail"), key: "productDetail.shipping.freeShipping", en: "Free Shipping" },
      { candidateId: id("Keşfet", "ProductDetail"), key: "productDetail.actions.discover", en: "Discover" },
    ],
  });
  expect(r.sc.draft.status, r.text).toBe("LOCALLY_VALIDATED");
  return { draftId: p.sc.draft.draftId, revision: r.sc.draft.revision, id };
}
async function setup(answer?: (d: Dialog, h: H) => Promise<Answer>, extra: Partial<HarnessOptions> = {}) {
  const { h, dialogs } = await harness(answer, extra);
  const repo = track(nuxtDraftRepo());
  applyDraftChangeSet(repo);
  const d = await validatedDraft(h, repo);
  const open = await call(h, "localization_open_review", { draftId: d.draftId, draftRevision: d.revision });
  expect(open.isError, open.text).toBe(false);
  let rev = 0;
  const update = (args: Record<string, unknown>) => call(h, "localization_update_review", { reviewSessionId: open.sc.reviewSessionId, requestRevision: ++rev, ...args });
  const confirm = (st: St) => call<Conf>(h, "localization_confirm_review", { reviewSessionId: st.reviewSessionId, planId: st.plan?.planId, expectedFingerprint: st.plan?.fingerprint });
  return { h, dialogs, repo, d, open, update, confirm };
}
const PARTIAL_KEYS: Record<string, [string, string]> = { "Kampanya Detayları": ["productBadge.campaign.details", "Campaign Details"], "Yeni Sezon": ["productBadge.label.newSeason", "New Season"], "Ücretsiz Kargo": ["productDetail.shipping.freeShipping", "Free Shipping"], "Ürün Ara": ["productDetail.search.placeholder", "Search Products"], "Beden Seç": ["productDetail.size.select", "Select Size"] };
const ACCEPT: Answer = { action: "accept", content: { reviewedExactPlan: true, translationsReviewed: true } };
const accept = () => Promise.resolve(ACCEPT);

const expectedJson = (brands: Array<[number, number]>, tags: string[], rows = [["campaign.cta.discover", "Keşfet", "Discover"], ["productDetail.shipping.freeShipping", "Ücretsiz Kargo", "Free Shipping"], ["productDetail.actions.discover", "Keşfet", "Discover"]]) =>
  JSON.stringify(
    rows.flatMap(([key, tr, en]) => brands.map(([storeId, tenantId]) => ({ key, storeId, tenantId, lastModifiedId: 0, tag: tags, values: [{ value: tr, languageCode: "tr" }, { value: en, languageCode: "en" }] }))),
    null,
    2,
  );

// Multi-step workflows: every step fully revalidates Git scope, profile and extraction; allow for parallel-suite load.
describe("PHASE 07 interactive review (AC-064…AC-071)", { timeout: 90_000 }, () => {
  it("AC-064 opens from the current validated draft: read-only Turkish, no brand by default, default tag and endpoint, no absolute paths; fails closed on stale/unknown input", async () => {
    const f = await setup();
    const st = f.open.sc;
    expect(st).toMatchObject({ repository: { name: "lumen-nuxt-shop", branch: "main" }, scope: { eligibleFiles: 2 }, extraction: { boundaryOccurrences: 3, selectedOccurrences: 3, coverage: "COMPLETE", partial: false }, draft: { status: "LOCALLY_VALIDATED" }, selection: { brandIds: [], tags: ["atlas"], workflowMode: "MANUAL_EXPORT", endpoint: DEFAULT_LOCALIZATION_ENDPOINT }, plan: null, planIssues: ["Select at least one brand."], confirmation: null, directSubmission: { enabled: false }, sourceReplacement: { enabled: false }, apiRequestSent: false, repositoryModified: false });
    expect(st.entries.map((e) => e.tr).sort()).toEqual(["Keşfet", "Keşfet", "Ücretsiz Kargo"]);
    expect(st.separation).toMatchObject({ reviewConfirmation: "NOT_CONFIRMED", remoteVerification: "NOT_SUBMITTED (no remote lookup is required: upsert)", executionAuthorization: "NOT_GRANTED", translationSemanticReview: "TRANSLATION_SEMANTIC_REVIEW_REQUIRED" });
    expect(JSON.stringify(st)).not.toContain(f.repo.root);
    expect(validateReviewState(st, st.reviewSessionId).ok).toBe(true);
    expect(validateReviewState(st, "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee")).toEqual({ ok: false, reason: "foreign review session" });
    expect(extractReviewSessionId(f.open.text)).toBe(st.reviewSessionId);
    // Stale or unknown inputs; caller-supplied Turkish/approval fields are not part of the contract.
    expect((await call(f.h, "localization_open_review", { draftId: f.d.draftId, draftRevision: f.d.revision - 1 })).sc).toMatchObject({ code: "STALE_REVISION" });
    expect((await call(f.h, "localization_open_review", { draftId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", draftRevision: 1 })).sc).toMatchObject({ code: "DRAFT_NOT_FOUND" });
    expect((await call(f.h, "localization_open_review", { draftId: f.d.draftId, draftRevision: f.d.revision, approved: true })).isError).toBe(true);
    expect((await f.update({ edits: [{ candidateId: st.entries[0]?.candidateId, key: "a.b.c", en: "X", tr: "Değiştirildi" }] })).isError).toBe(true);
    expect((await f.update({ payload: "[]" })).isError).toBe(true);
    for (const id of ["aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", "latest"]) expect((await call(f.h, "localization_update_review", { reviewSessionId: id, requestRevision: 99 })).isError).toBe(true);
    expect((await call(f.h, "localization_update_review", { reviewSessionId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", requestRevision: 99 })).sc).toMatchObject({ code: "REVIEW_SESSION_NOT_FOUND" });
  });

  it("AC-065 brands, tags and endpoint produce the exact server JSON; endpoint-only change alters identity, not the body; stale request revisions are rejected", async () => {
    const f = await setup();
    const before = snapshotRepo(f.repo.root);
    const a = (await f.update({ brandIds: ["network", "beymen"], tags: ["atlas", "cop_locales"] })).sc;
    expect(a.selection.brandIds).toEqual(["beymen", "network"]);
    expect(a.plan?.json).toBe(expectedJson([[1, 1], [3, 2]], ["atlas", "cop_locales"]));
    expect(a.plan).toMatchObject({ counts: { logicalKeys: 3, brands: 2, records: 6, languageValues: 12 }, destination: null, gate: { status: "BLOCKED" }, remoteVerification: "NOT_CHECKED" });
    expect(a.plan?.reviewCode).toMatch(/^[0-9A-F]{4}-[0-9A-F]{4}$/);
    // Manual Export: the endpoint is not part of the plan.
    const m = (await f.update({ endpoint: "https://l10n.example.invalid/api/bulkupsert" })).sc;
    expect(m.plan?.planId).toBe(a.plan?.planId);
    // Direct API Submission (visibly blocked): endpoint is part of the identity, never of the body.
    const d1 = (await f.update({ workflowMode: "DIRECT_API_SUBMISSION" })).sc;
    const d2 = (await f.update({ endpoint: "https://l10n2.example.invalid/api/bulkupsert" })).sc;
    expect(d1.plan?.fingerprint).not.toBe(d2.plan?.fingerprint);
    expect(d1.plan?.json).toBe(d2.plan?.json);
    expect(d2.plan?.destination).toMatchObject({ canonical: "https://l10n2.example.invalid/api/bulkupsert", allowlisted: false, approvedForLiveExecution: false });
    expect(d2.plan?.gate.status).toBe("BLOCKED");
    expect(d2.directSubmission.enabled).toBe(false);
    const reset = (await f.update({ endpoint: DEFAULT_LOCALIZATION_ENDPOINT, workflowMode: "MANUAL_EXPORT" })).sc;
    expect(reset.plan?.destination).toBeNull();
    // Out-of-order and replayed requests are never applied.
    const stale = await call(f.h, "localization_update_review", { reviewSessionId: reset.reviewSessionId, requestRevision: 2, brandIds: ["divarese"] });
    expect(stale.sc).toMatchObject({ code: "STALE_REVISION" });
    expect((await f.update({ tags: [] })).sc).toMatchObject({ code: "INVALID_INPUT" });
    expect((await f.update({ tags: ["bad tag"] })).sc.plan).toBeNull();
    const none = (await f.update({ brandIds: [], tags: ["atlas"] })).sc;
    expect(none).toMatchObject({ plan: null, planIssues: ["Select at least one brand."] });
    // Identical to the PHASE 06 single-builder output for the same draft and selection; that plan supersedes the
    // review's plan (one current plan per draft), so the review rebuilds its own plan on the next update.
    const full = (await f.update({ brandIds: ["beymen", "network"], tags: ["atlas", "cop_locales"] })).sc;
    const p6 = await call<{ json: string }>(f.h, "localization_prepare_payload_plan", { draftId: full.draft.draftId, draftRevision: full.draft.revision, brandIds: ["beymen", "network"], tags: ["atlas", "cop_locales"] });
    expect(p6.sc.json).toBe(full.plan?.json);
    const rebuilt = (await f.update({})).sc;
    expect(rebuilt.plan?.planId).not.toBe(full.plan?.planId);
    expect(rebuilt.plan?.json).toBe(full.plan?.json);
    expect(snapshotRepo(f.repo.root)).toEqual(before);
    expect(blockedAttempts).toEqual([]);
  });

  it("AC-066 edits use PHASE 05 validation (existing/duplicate keys rejected, Turkish protected); narrowing stays inside the boundary and carries proposals", async () => {
    const f = await setup();
    const st = (await f.update({ brandIds: ["beymen"] })).sc;
    const banner = st.entries.find((e) => e.component === "CampaignBanner") as Entry;
    const detail = st.entries.find((e) => e.component === "ProductDetail" && e.tr === "Keşfet") as Entry;
    const ex = (await f.update({ expectedDraftRevision: st.draft.revision, edits: [{ candidateId: banner.candidateId, key: "productDetail.info.title", en: "Discover" }] })).sc;
    expect(ex.entries.find((e) => e.candidateId === banner.candidateId)).toMatchObject({ status: "REJECTED", tr: "Keşfet" });
    expect(ex.entries.find((e) => e.candidateId === banner.candidateId)?.reasons.map((r) => r.code)).toContain("EXISTING_KEY_CONFLICT");
    expect(ex.plan).toBeNull();
    expect(ex.planIssues[0]).toMatch(/VALIDATION_FAILED/);
    const dup = (await f.update({ expectedDraftRevision: ex.draft.revision, edits: [{ candidateId: banner.candidateId, key: "productDetail.actions.discover", en: "Discover" }] })).sc;
    expect(dup.entries.find((e) => e.candidateId === banner.candidateId)?.reasons.map((r) => r.code)).toContain("DUPLICATE_NEW_KEY");
    const dyn = (await f.update({ expectedDraftRevision: dup.draft.revision, edits: [{ candidateId: banner.candidateId, key: "campaign.banner.discover", en: "Discover" }] })).sc;
    expect(dyn.entries.find((e) => e.candidateId === banner.candidateId)).toMatchObject({ status: "UNRESOLVED" });
    expect((await f.update({ expectedDraftRevision: 1, edits: [{ candidateId: banner.candidateId, key: "campaign.cta.go", en: "Go" }] })).sc).toMatchObject({ code: "STALE_REVISION" });
    expect((await f.update({ edits: [{ candidateId: "invented", key: "a.b.c", en: "X" }] })).sc).toMatchObject({ code: "DRAFT_PROPOSAL_REJECTED" });
    const fixed = (await f.update({ expectedDraftRevision: dyn.draft.revision, edits: [{ candidateId: banner.candidateId, key: "campaign.cta.explore", en: "Explore" }] })).sc;
    expect(fixed.draft.status).toBe("LOCALLY_VALIDATED");
    expect(fixed.plan?.json).toContain('"campaign.cta.explore"');
    // Narrowing: deselect one occurrence; a new draft from the narrowed root extraction; proposals carried.
    const narrowed = (await f.update({ keepCandidateIds: fixed.entries.filter((e) => e.candidateId !== detail.candidateId).map((e) => e.candidateId) })).sc;
    expect(narrowed.extraction).toMatchObject({ boundaryOccurrences: 3, selectedOccurrences: 2 });
    expect(narrowed.excluded.map((e) => e.candidateId)).toEqual([detail.candidateId]);
    expect(narrowed.draft.draftId).not.toBe(fixed.draft.draftId);
    expect(narrowed.draft.status).toBe("LOCALLY_VALIDATED");
    expect(narrowed.plan?.counts.logicalKeys).toBe(2);
    expect(narrowed.plan?.json).not.toContain("productDetail.actions.discover");
    expect((await call<{ status: string }>(f.h, "localization_validate_translation_draft", { draftId: fixed.draft.draftId })).sc.status).not.toBe("VALID");
    // Expansion beyond the boundary is rejected; restoring a boundary occurrence is allowed and keeps its proposal.
    expect((await f.update({ keepCandidateIds: [...narrowed.entries.map((e) => e.candidateId), "c-invented"] })).sc).toMatchObject({ code: "EXTRACTION_EXPANSION_REJECTED" });
    const restored = (await f.update({ keepCandidateIds: fixed.entries.map((e) => e.candidateId) })).sc;
    expect(restored.extraction.selectedOccurrences).toBe(3);
    expect(restored.entries.find((e) => e.candidateId === detail.candidateId)).toMatchObject({ key: "productDetail.actions.discover", en: "Discover", status: "LOCALLY_VALIDATED" });
    expect(restored.plan?.counts.logicalKeys).toBe(3);
  });

  it("AC-067 host confirmation binds the exact review; repeated requests do not re-prompt; any change invalidates; review-only", async () => {
    const f = await setup(accept);
    const before = snapshotRepo(f.repo.root);
    const st = (await f.update({ brandIds: ["beymen", "beymen-club"] })).sc;
    const c = await f.confirm(st);
    expect(c.sc).toMatchObject({ outcome: "accepted", confirmed: true, reviewCode: st.plan?.reviewCode, executionAuthorization: "NOT_GRANTED", apiRequestSent: false, repositoryModified: false });
    expect(f.dialogs).toHaveLength(1);
    expect(f.dialogs[0]?.message).toContain(`Review code: ${st.plan?.reviewCode}`);
    expect(f.dialogs[0]?.message).toMatch(/campaign\.cta\.discover: "Keşfet" → "Discover"/);
    expect(f.dialogs[0]?.message).toMatch(/Beymen \(1\/1\), Beymen Club \(1\/2\)/);
    expect(f.dialogs[0]?.required).toEqual(["reviewedExactPlan", "translationsReviewed"]);
    const view = (await f.update({})).sc;
    expect(view.confirmation).toMatchObject({ status: "CONFIRMED", scope: "REVIEW_ONLY", channel: "HOST_ELICITATION", reviewCode: st.plan?.reviewCode });
    expect(view.separation).toMatchObject({ executionAuthorization: "NOT_GRANTED", remoteVerification: "NOT_SUBMITTED (no remote lookup is required: upsert)" });
    expect((await f.confirm(view)).sc.outcome).toBe("already_confirmed");
    expect(f.dialogs).toHaveLength(1);
    // Tag change → invalidated; old plan identity is stale; reconfirmation requires a new dialog.
    const t = (await f.update({ tags: ["atlas", "cop_locales"] })).sc;
    expect(t.confirmation).toBeNull();
    expect(t.confirmationHistory.at(-1)).toMatchObject({ status: "INVALIDATED" });
    expect((await f.confirm(st)).sc.outcome).toBe("stale");
    expect((await f.confirm(t)).sc.outcome).toBe("accepted");
    // A changed draft (English edit through PHASE 05 validation) invalidates; so do brand changes and endpoint-only changes (Direct API mode).
    const tc = (await f.update({})).sc;
    expect(tc.confirmation?.status).toBe("CONFIRMED");
    const banner = tc.entries.find((e) => e.component === "CampaignBanner") as Entry;
    const edited = (await f.update({ expectedDraftRevision: tc.draft.revision, edits: [{ candidateId: banner.candidateId, key: "campaign.cta.discover", en: "Explore" }] })).sc;
    expect(edited.confirmation).toBeNull();
    expect(edited.confirmationHistory.at(-1)?.status).toBe("INVALIDATED");
    expect((await f.confirm(tc)).sc.outcome).toBe("stale");
    expect((await f.confirm(edited)).sc.outcome).toBe("accepted");
    expect((await f.update({ brandIds: ["beymen"] })).sc.confirmation).toBeNull();
    const dm = (await f.update({ workflowMode: "DIRECT_API_SUBMISSION", endpoint: "https://l10n.example.invalid/x" })).sc;
    expect((await f.confirm(dm)).sc.outcome).toBe("accepted");
    expect(f.dialogs.at(-1)?.message).toMatch(/NOT sent by this dialog: sending needs its own confirmation/);
    const ep = (await f.update({ endpoint: "https://l10n.example.invalid/y" })).sc;
    expect(ep.confirmation).toBeNull();
    expect(ep.plan?.destination?.approvedForLiveExecution).toBe(false);
    // A confirmation never enables execution or replacement.
    expect(ep.directSubmission.enabled).toBe(false);
    expect(ep.sourceReplacement.enabled).toBe(false);
    expect(snapshotRepo(f.repo.root)).toEqual(before);
    expect(blockedAttempts).toEqual([]);
  });

  it("AC-068 declined, cancelled, unticked, unsupported and timed-out dialogs confirm nothing and are never retried", async () => {
    const answers: Answer[] = [{ action: "decline" }, { action: "cancel" }, { action: "accept", content: { reviewedExactPlan: true, translationsReviewed: false } }];
    const f = await setup(() => Promise.resolve(answers.shift() as Answer));
    const st = (await f.update({ brandIds: ["divarese"] })).sc;
    for (const expected of ["declined", "cancelled", "accepted_unconfirmed"]) {
      const r = await f.confirm(st);
      expect(r.sc).toMatchObject({ outcome: expected, confirmed: false, executionAuthorization: "NOT_GRANTED" });
    }
    expect(f.dialogs).toHaveLength(3);
    expect((await f.update({})).sc.confirmation).toBeNull();
    // No elicitation capability: unsupported without a dialog (the agent-visible fallback reports it).
    const u = await setup();
    const us = (await u.update({ brandIds: ["network"] })).sc;
    expect((await u.confirm(us)).sc).toMatchObject({ outcome: "unsupported", confirmed: false });
    // Caller-supplied answers are not part of the contract; app-origin metadata is not a confirmation either.
    for (const extra of [{ confirmed: true }, { outcome: "accepted" }, { acknowledgements: { reviewedExactPlan: true } }]) {
      expect((await call(u.h, "localization_confirm_review", { reviewSessionId: us.reviewSessionId, planId: us.plan?.planId, expectedFingerprint: us.plan?.fingerprint, ...extra })).isError).toBe(true);
    }
    const appMeta = await u.h.client.callTool({ name: "localization_confirm_review", arguments: { reviewSessionId: us.reviewSessionId, planId: us.plan?.planId, expectedFingerprint: us.plan?.fingerprint }, _meta: { "io.modelcontextprotocol/ui": { origin: "app", confirmed: true } } });
    expect(appMeta.structuredContent).toMatchObject({ outcome: "unsupported", confirmed: false });
    expect((await u.update({})).sc.confirmation).toBeNull();
    // Host never answers: bounded wait, then timed_out.
    const t = await setup(() => new Promise<Answer>(() => undefined), { config: { diagnostics: { elicitationTimeoutMs: 300 } } });
    const ts = (await t.update({ brandIds: ["network"] })).sc;
    expect((await t.confirm(ts)).sc).toMatchObject({ outcome: "timed_out", confirmed: false });
  });

  it("AC-069 late, cross-session and stale-evidence confirmations are discarded", async () => {
    let during: ((h: H) => Promise<void>) | null = null;
    const f = await setup(async (_d, h) => {
      if (during) await during(h);
      return ACCEPT;
    });
    const st = (await f.update({ brandIds: ["beymen"] })).sc;
    // Late: the review changes while the dialog is open.
    during = async () => {
      during = null;
      await f.update({ tags: ["atlas", "late"] });
    };
    expect((await f.confirm(st)).sc.outcome).toBe("stale");
    const now = (await f.update({})).sc;
    expect(now.confirmation).toBeNull();
    // Cross-session: a second review of a new draft on the same repository cannot confirm with this plan.
    const other = await setup(accept);
    const os = (await other.update({ brandIds: ["beymen"] })).sc;
    expect((await call<Conf>(other.h, "localization_confirm_review", { reviewSessionId: os.reviewSessionId, planId: os.plan?.planId, expectedFingerprint: now.plan?.fingerprint })).sc.outcome).toBe("stale");
    expect((await call<Conf>(f.h, "localization_confirm_review", { reviewSessionId: now.reviewSessionId, planId: os.plan?.planId, expectedFingerprint: os.plan?.fingerprint })).sc.outcome).toBe("stale");
    // Stale evidence: the working tree changes after the plan was built.
    f.repo.write("app/components/product/ProductDetail.vue", "<template><p>Değişti</p></template>\n");
    const s = await f.confirm(now);
    expect(s.sc.outcome).toBe("stale");
    expect(f.dialogs).toHaveLength(1); // only the late dialog was ever shown
  });

  it("AC-070 PARTIAL coverage requires an explicit acknowledgement that never upgrades coverage", async () => {
    const { h, dialogs } = await harness(() => Promise.resolve({ action: "accept", content: { reviewedExactPlan: true, translationsReviewed: true, partialCoverageAcknowledged: true } }));
    const repo = track(nuxtRepo());
    applyNuxtChangeSet(repo);
    // Without the unanalysed legacy page the key index is complete while the extraction stays PARTIAL (PHASE 06 AC-062).
    repo.remove("public/legacy/promo.html");
    repo.git("rm", "-q", "--cached", "public/legacy/promo.html");
    repo.git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-q", "-m", "remove legacy page");
    const s = await call<Record<string, { scopeId: string }>>(h, "localization_scan_git_scope", { workspacePath: repo.root, useRoots: false });
    const d = await call<Record<string, { profileId: string }>>(h, "localization_discover_repository", { scopeId: s.sc.scope?.scopeId });
    const x = await call<Record<string, { extractionId: string }>>(h, "localization_extract_static_texts", { scopeId: s.sc.scope?.scopeId, profileId: d.sc.profile?.profileId });
    const p = await call<{ draft: { draftId: string }; candidates: Array<{ candidateId: string; tr: string }> }>(h, "localization_prepare_translation_draft", { extractionId: x.sc.extraction?.extractionId });
    const r = await call<{ draft: { revision: number; status: string } }>(h, "localization_propose_translations", { draftId: p.sc.draft.draftId, expectedRevision: 1, proposals: p.sc.candidates.map((c) => ({ candidateId: c.candidateId, key: PARTIAL_KEYS[c.tr]?.[0], en: PARTIAL_KEYS[c.tr]?.[1] })) });
    expect(r.sc.draft.status, r.text).toBe("LOCALLY_VALIDATED");
    const open = await call(h, "localization_open_review", { draftId: p.sc.draft.draftId, draftRevision: r.sc.draft.revision });
    expect(open.sc.extraction).toMatchObject({ coverage: "PARTIAL", partial: true });
    expect(open.sc.separation.coverageAcknowledgement).toBe("REQUIRED");
    const st = (await call(h, "localization_update_review", { reviewSessionId: open.sc.reviewSessionId, requestRevision: 1, brandIds: ["beymen"] })).sc;
    const c = await call<Conf>(h, "localization_confirm_review", { reviewSessionId: st.reviewSessionId, planId: st.plan?.planId, expectedFingerprint: st.plan?.fingerprint });
    expect(c.sc.outcome).toBe("accepted");
    expect(dialogs[0]?.required).toContain("partialCoverageAcknowledged");
    expect(dialogs[0]?.message).toMatch(/Coverage: PARTIAL/);
    const after = (await call(h, "localization_update_review", { reviewSessionId: st.reviewSessionId, requestRevision: 2 })).sc;
    expect(after.confirmation?.acknowledgements.partialCoverageAcknowledged).toBe(true);
    expect(after.extraction.coverage).toBe("PARTIAL");
    expect(after.separation.coverageAcknowledgement).toBe("ACKNOWLEDGED (does not make PARTIAL complete)");
  });

  it("AC-071 official AppBridge host: native structured result reaches the view; the view updates and confirms through app-originated calls", async () => {
    const { h } = await harness(accept, { clientCapabilities: { elicitation: { form: {} }, extensions: { "io.modelcontextprotocol/ui": { mimeTypes: [RESOURCE_MIME_TYPE] } } } });
    const repo = track(nuxtDraftRepo());
    applyDraftChangeSet(repo);
    const d = await validatedDraft(h, repo);
    const bridge = new AppBridge(h.client, { name: "test-host", version: "0.0.0" }, { serverTools: {} });
    const app = new App({ name: "review-view", version: "0.0.0" }, {}, { autoResize: false });
    const received: unknown[] = [];
    app.ontoolresult = (params) => received.push(params);
    const initialized = new Promise<void>((resolve) => (bridge.oninitialized = () => resolve()));
    const [hostSide, viewSide] = InMemoryTransport.createLinkedPair();
    await bridge.connect(hostSide);
    await app.connect(viewSide);
    await initialized;
    cleanups.push(async () => {
      await app.close();
      await bridge.close();
    });
    const result = await h.client.callTool({ name: "localization_open_review", arguments: { draftId: d.draftId, draftRevision: d.revision } });
    await bridge.sendToolResult(result);
    await new Promise((r) => setTimeout(r, 20));
    const sid = (structured(result) as unknown as St).reviewSessionId;
    const native = validateReviewState((received[0] as { structuredContent?: unknown }).structuredContent, sid);
    expect(native.ok && native.state.reviewSessionId).toBe(sid);
    const up = await app.callServerTool({ name: "localization_update_review", arguments: { reviewSessionId: sid, requestRevision: 1, brandIds: ["beymen"] } });
    expect(validateReviewState(up.structuredContent, sid).ok).toBe(true);
    const st = up.structuredContent as St;
    expect(st.plan?.json).toBe(expectedJson([[1, 1]], ["atlas"]));
    const conf = await app.callServerTool({ name: "localization_confirm_review", arguments: { reviewSessionId: sid, planId: st.plan?.planId, expectedFingerprint: st.plan?.fingerprint } });
    expect(conf.structuredContent).toMatchObject({ outcome: "accepted", executionAuthorization: "NOT_GRANTED" });
  });
});
