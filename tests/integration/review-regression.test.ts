import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { afterEach, describe, expect, it } from "vitest";
import { createGitRunner } from "../../src/git/git-runner.js";
import { connectHarness, structured, type HarnessOptions } from "../helpers/harness.js";
import { isolatedGitHome, snapshotRepo, type FixtureRepo } from "../helpers/temp-repo.js";
import { applyDraftChangeSet, nuxtDraftRepo } from "../helpers/vue-fixture.js";
import { blockedAttempts } from "../setup/network-guard.js";

/**
 * PHASE 08 §5 — completes the PHASE 07 security coverage: abort/disconnect during the host dialog, late host answers,
 * invalidation of an already-recorded confirmation by changed source evidence, the content of the host dialog, and the
 * review inventory boundary for an extraction that was narrowed before the review was opened. Test host only — not
 * Cursor GUI evidence.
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
  properties: Record<string, { type: string; default?: unknown }>;
}
const ACCEPT: Answer = { action: "accept", content: { reviewedExactPlan: true, translationsReviewed: true } };

async function harness(answer: (d: Dialog) => Promise<Answer>, extra: Partial<HarnessOptions> = {}) {
  const dialogs: Dialog[] = [];
  const h = await connectHarness({
    git,
    config: {},
    clientCapabilities: { elicitation: { form: {} } },
    setup: (client) =>
      client.setRequestHandler("elicitation/create", (req) => {
        const p = req.params as { message: string; requestedSchema: { required: string[]; properties: Dialog["properties"] } };
        const d = { message: p.message, required: p.requestedSchema.required, properties: p.requestedSchema.properties };
        dialogs.push(d);
        return answer(d) as never;
      }),
    ...extra,
  });
  cleanups.push(h.close);
  return { h, dialogs };
}
function track(r: FixtureRepo): FixtureRepo {
  cleanups.push(r.cleanup);
  return r;
}
interface St {
  code?: string;
  reviewSessionId: string;
  serverRevision: number;
  entries: Array<{ candidateId: string; tr: string; component: string }>;
  excluded: Array<{ candidateId: string }>;
  extraction: { boundaryOccurrences: number; selectedOccurrences: number };
  plan: null | { planId: string; fingerprint: string; reviewCode: string };
  replacement: null | { fingerprint: string; eligibility: string; counts: { replacements: number }; files: Array<{ path: string; diff: string }>; execution: { status: string; blockers: string[] } };
  confirmation: null | { status: string; replacementFingerprint: string | null };
  confirmationHistory: Array<{ status: string; invalidatedReason: string | null }>;
  stale: null | { reasons: string[] };
  separation: Record<string, string>;
}
async function call<T = St>(h: H, name: string, args: Record<string, unknown>, signal?: AbortSignal) {
  const r = await h.client.callTool({ name, arguments: args }, signal ? { signal } : undefined);
  const sc = (r.structuredContent === undefined ? {} : structured(r)) as T;
  return { isError: r.isError === true, sc, text: (r.content as Array<{ text: string }>).map((c) => c.text).join("\n") };
}
async function openReview(h: H, repo: FixtureRepo, options: { exclude?: (tr: string, component: string) => boolean } = {}) {
  const s = await call<Record<string, { scopeId: string }>>(h, "localization_scan_git_scope", { workspacePath: repo.root, useRoots: false });
  const d = await call<Record<string, { profileId: string }>>(h, "localization_discover_repository", { scopeId: s.sc.scope?.scopeId });
  const x = await call<Record<string, { extractionId: string }>>(h, "localization_extract_static_texts", { scopeId: s.sc.scope?.scopeId, profileId: d.sc.profile?.profileId });
  let extractionId = x.sc.extraction?.extractionId as string;
  let preExcluded: string[] = [];
  if (options.exclude) {
    const all = (await call<{ candidates: Array<{ candidateId: string; display: string; ancestry: string }> }>(h, "localization_get_extraction", { extractionId, section: "candidates" })).sc.candidates;
    const p0 = await call<{ candidates: Array<{ candidateId: string; tr: string; context: { component: string } }> }>(h, "localization_prepare_translation_draft", { extractionId });
    preExcluded = p0.sc.candidates.filter((c) => (options.exclude as NonNullable<typeof options.exclude>)(c.tr, c.context.component)).map((c) => c.candidateId);
    const n = await call<{ extraction: { extractionId: string } }>(h, "localization_narrow_extraction", { extractionId, keepCandidateIds: all.map((c) => c.candidateId).filter((id) => !preExcluded.includes(id)) });
    extractionId = n.sc.extraction.extractionId;
  }
  const p = await call<{ draft: { draftId: string }; candidates: Array<{ candidateId: string; tr: string; context: { component: string } }> }>(h, "localization_prepare_translation_draft", { extractionId });
  const keyFor = (tr: string, comp: string): [string, string] => (comp === "CampaignBanner" ? ["campaign.cta.discover", "Discover"] : tr === "Keşfet" ? ["productDetail.actions.discover", "Discover"] : ["productDetail.shipping.freeShipping", "Free Shipping"]);
  const r = await call<{ draft: { revision: number; status: string } }>(h, "localization_propose_translations", { draftId: p.sc.draft.draftId, expectedRevision: 1, proposals: p.sc.candidates.map((c) => ({ candidateId: c.candidateId, key: keyFor(c.tr, c.context.component)[0], en: keyFor(c.tr, c.context.component)[1] })) });
  expect(r.sc.draft.status, r.text).toBe("LOCALLY_VALIDATED");
  const open = await call(h, "localization_open_review", { draftId: p.sc.draft.draftId, draftRevision: r.sc.draft.revision });
  expect(open.isError, open.text).toBe(false);
  let rev = 0;
  const update = (args: Record<string, unknown>) => call(h, "localization_update_review", { reviewSessionId: open.sc.reviewSessionId, requestRevision: ++rev, ...args });
  const confirm = (st: St, signal?: AbortSignal) => call<{ outcome: string; confirmed: boolean; executionAuthorization: string }>(h, "localization_confirm_review", { reviewSessionId: st.reviewSessionId, planId: st.plan?.planId, expectedFingerprint: st.plan?.fingerprint }, signal);
  return { open: open.sc, update, confirm, preExcluded };
}
async function setup(answer: (d: Dialog) => Promise<Answer>, extra: Partial<HarnessOptions> = {}) {
  const { h, dialogs } = await harness(answer, extra);
  const repo = track(nuxtDraftRepo());
  applyDraftChangeSet(repo);
  return { h, dialogs, repo, ...(await openReview(h, repo)) };
}
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));

describe("PHASE 07 security regression (PHASE 08 §5)", { timeout: 90_000 }, () => {
  it("AC-072 abort during the host dialog confirms nothing; the late host answer is discarded; the review is not left pending", async () => {
    let release: ((a: Answer) => void) | null = null;
    let first = true;
    const f = await setup(() => {
      if (!first) return Promise.resolve(ACCEPT);
      first = false;
      return new Promise<Answer>((r) => (release = r));
    });
    const st = (await f.update({ brandIds: ["beymen"] })).sc;
    const ctl = new AbortController();
    const pending = f.confirm(st, ctl.signal).then(
      () => "resolved",
      (e: unknown) => `rejected: ${String(e)}`,
    );
    while (f.dialogs.length === 0) await tick(10);
    ctl.abort();
    expect(await pending).toMatch(/^rejected/);
    await tick();
    // The host answers late (after the request was cancelled): nothing may be recorded.
    (release as unknown as (a: Answer) => void)(ACCEPT);
    await tick(100);
    const after = (await f.update({})).sc;
    expect(after.confirmation).toBeNull();
    expect(after.separation.reviewConfirmation).toBe("NOT_CONFIRMED");
    // Not stuck in a pending state: a new, explicit request shows a new dialog and can confirm.
    const again = await f.confirm(after);
    expect(again.sc.outcome).toBe("accepted");
    expect(f.dialogs).toHaveLength(2);
  });

  it("AC-072 host disconnect during the dialog: the server records nothing for the abandoned review", async () => {
    let started: (() => void) | null = null;
    const dialogOpen = new Promise<void>((r) => (started = r));
    const f = await setup(() => {
      (started as unknown as () => void)();
      return new Promise<Answer>(() => undefined);
    });
    const st = (await f.update({ brandIds: ["beymen"] })).sc;
    const pending = f.confirm(st).then(
      () => "resolved",
      () => "rejected",
    );
    await dialogOpen;
    await f.h.client.close();
    expect(await pending).toBe("rejected");
    await tick(50);
    // Reconnect a fresh client (no elicitation capability) to the SAME server process and inspect the abandoned review.
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await f.h.server.connect(serverSide);
    const c2 = new Client({ name: "reconnected-host", version: "0.0.0" }, { capabilities: {} });
    await c2.connect(clientSide);
    cleanups.push(() => c2.close());
    await c2.listTools();
    const look = await c2.callTool({ name: "localization_update_review", arguments: { reviewSessionId: st.reviewSessionId, requestRevision: 50 } });
    const after = structured(look) as unknown as St;
    expect(after.confirmation).toBeNull();
    expect(after.separation.reviewConfirmation).toBe("NOT_CONFIRMED");
    // Not left "in_progress": a new request is evaluated normally (this host cannot show dialogs → unsupported).
    const again = await c2.callTool({ name: "localization_confirm_review", arguments: { reviewSessionId: st.reviewSessionId, planId: after.plan?.planId, expectedFingerprint: after.plan?.fingerprint } });
    expect(structured(again)).toMatchObject({ outcome: "unsupported", confirmed: false });
    expect(f.dialogs).toHaveLength(1);
  });

  it("AC-073 an already-recorded confirmation is invalidated when source evidence changes; the review turns STALE permanently", async () => {
    const f = await setup(() => Promise.resolve(ACCEPT));
    const st = (await f.update({ brandIds: ["beymen", "network"] })).sc;
    expect((await f.confirm(st)).sc.outcome).toBe("accepted");
    const confirmed = (await f.update({})).sc;
    expect(confirmed.confirmation?.status).toBe("CONFIRMED");
    expect(confirmed.confirmation?.replacementFingerprint).toBe(confirmed.replacement?.fingerprint);
    // An external edit of a reviewed source file (the developer keeps working).
    f.repo.write("app/components/product/ProductDetail.vue", "<template><p>Tamamen değişti</p></template>\n");
    const stale = await f.update({});
    expect(stale.isError).toBe(false);
    expect(stale.sc.stale?.reasons.join(" ")).toMatch(/STALE|stale|changed/i);
    expect(stale.sc).toMatchObject({ plan: null, replacement: null, confirmation: null });
    expect(stale.sc.confirmationHistory.at(-1)).toMatchObject({ status: "INVALIDATED" });
    expect(stale.sc.confirmationHistory.at(-1)?.invalidatedReason).toMatch(/evidence changed/);
    expect((await f.confirm(confirmed)).sc.outcome).toBe("stale");
    // Restoring the file does not revive the review (sticky).
    applyDraftChangeSet(f.repo);
    const still = (await f.update({ brandIds: ["beymen"] })).sc;
    expect(still.stale).not.toBeNull();
    expect(still.plan).toBeNull();
    expect(f.dialogs).toHaveLength(1);
  });

  it("AC-074 the host dialog identifies the exact operation; mode and exact endpoint are shown; acknowledgements are never implied", async () => {
    const f = await setup(() => Promise.resolve(ACCEPT));
    const st = (await f.update({ brandIds: ["beymen", "divarese"], tags: ["atlas", "cop_locales"], workflowMode: "DIRECT_API_SUBMISSION", endpoint: "https://l10n.example.invalid/api/bulkupsert" })).sc;
    const c = await f.confirm(st);
    expect(c.sc).toMatchObject({ outcome: "accepted", executionAuthorization: "NOT_GRANTED" });
    const msg = f.dialogs[0]?.message ?? "";
    expect(msg).toContain("REVIEW CONFIRMATION (review only: no API request, no source change)");
    expect(msg).toContain(`Review code: ${st.plan?.reviewCode}`);
    expect(msg).toContain("Repository: lumen-nuxt-shop @ main");
    expect(msg).toMatch(/Brands: Beymen \(1\/1\), Divarese \(2\/1\)/);
    expect(msg).toMatch(/Tags: atlas, cop_locales · Records: 6 · Body SHA-256: [0-9a-f]{16}…/);
    expect(msg).toContain("Mode: DIRECT_API_SUBMISSION · Endpoint: https://l10n.example.invalid/api/bulkupsert (NOT sent by this dialog: sending needs its own confirmation)");
    expect(msg).toMatch(/Source diff \(preview; replacing needs its own confirmation\): 3 replacement\(s\) in 2 file\(s\)/);
    expect(msg).toContain("The API upserts (existing remote records with these keys would be updated)");
    expect(msg).toContain("it sends nothing and changes no file");
    // Every required acknowledgement starts unticked (never implied by default).
    for (const k of f.dialogs[0]?.required ?? []) expect(f.dialogs[0]?.properties[k]).toMatchObject({ type: "boolean", default: false });
    // Review-only: a review confirmation never enables a source write — the diff stays BLOCKED without a confirmed API
    // response (R3); the host-confirmed authorization is only obtained by the execution tool itself.
    const after = (await f.update({})).sc;
    expect(after.replacement?.execution.status).toBe("BLOCKED");
    expect(after.replacement?.execution.blockers.join(" ")).toMatch(/R3 Complete confirmed bulkupsert response/);
    expect(after.separation.executionAuthorization).toBe("NOT_GRANTED");
    expect(blockedAttempts).toEqual([]);
  });

  it("AC-075 an extraction narrowed BEFORE the review bounds the review: pre-excluded occurrences can never be restored; in-review reselection is revalidated", async () => {
    const { h } = await harness(() => Promise.resolve(ACCEPT));
    const repo = track(nuxtDraftRepo());
    applyDraftChangeSet(repo);
    const before = snapshotRepo(repo.root);
    const r = await openReview(h, repo, { exclude: (tr, comp) => tr === "Keşfet" && comp === "ProductDetail" });
    expect(r.preExcluded).toHaveLength(1);
    expect(r.open.extraction).toMatchObject({ boundaryOccurrences: 2, selectedOccurrences: 2 });
    const ids = r.open.entries.map((e) => e.candidateId);
    expect((await r.update({ keepCandidateIds: [...ids, r.preExcluded[0]] })).sc).toMatchObject({ code: "EXTRACTION_EXPANSION_REJECTED" });
    expect((await r.update({ keepCandidateIds: [r.preExcluded[0]] })).sc).toMatchObject({ code: "EXTRACTION_EXPANSION_REJECTED" });
    // Remove and reselect inside the original review inventory: a new, fully revalidated draft each time.
    const narrowed = (await r.update({ keepCandidateIds: [ids[0]] })).sc;
    expect(narrowed.extraction.selectedOccurrences).toBe(1);
    expect(narrowed.excluded.map((e) => e.candidateId)).toEqual([ids[1]]);
    const restored = (await r.update({ keepCandidateIds: ids, brandIds: ["beymen"] })).sc;
    expect(restored.extraction).toMatchObject({ boundaryOccurrences: 2, selectedOccurrences: 2 });
    expect(restored.entries.map((e) => e.candidateId)).not.toContain(r.preExcluded[0]);
    expect(restored.replacement?.counts.replacements).toBe(2);
    // Reselection revalidates: after a source change it fails closed (STALE), it never restores stale evidence.
    repo.write("app/components/campaign/CampaignBanner.vue", "<template><p>x</p></template>\n");
    const stale = (await r.update({ keepCandidateIds: [ids[0]] })).sc;
    expect(stale.stale).not.toBeNull();
    applyDraftChangeSet(repo);
    expect(snapshotRepo(repo.root)).toEqual(before);
  });
});
