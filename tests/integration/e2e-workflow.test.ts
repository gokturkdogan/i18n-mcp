import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { App } from "@modelcontextprotocol/ext-apps";
import { AppBridge } from "@modelcontextprotocol/ext-apps/app-bridge";
import { RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { afterEach, describe, expect, it } from "vitest";
import { createGitRunner } from "../../src/git/git-runner.js";
import { createManifestStore } from "../../src/operation/manifest.js";
import type { RemoteReadback } from "../../src/operation/reconcile.js";
import { runDirectSubmissionSynthetic, runSourceReplacementSynthetic, type Harness } from "../../src/operation/synthetic-executor.js";
import { createExecutionAuthorizationStore } from "../../src/review/authorization.js";
import { validateReplacementFully } from "../../src/tools/source-diff.js";
import { validateReviewState } from "../../src/ui/review-logic.js";
import { BRAND_CONTRACT, E2E_ELIGIBLE, E2E_FINAL, E2E_HEAD, E2E_INVENTORY, E2E_PROPOSALS, E2E_REVIEW_EDIT, E2E_ROWS, E2E_WORKING, e2eRepo, expectedPayload } from "../helpers/e2e-fixture.js";
import { connectHarness } from "../helpers/harness.js";
import { call, type DiffResult } from "../helpers/replace-fixture.js";
import { json, scriptedTransport, SYNTHETIC_CONTRACT } from "../helpers/synthetic-api.js";
import { isolatedGitHome, snapshotRepo, type FixtureRepo } from "../helpers/temp-repo.js";
import { blockedAttempts } from "../setup/network-guard.js";

/**
 * PHASE 10 §5–§14 — complete synthetic end-to-end workflow over the MCP protocol, with the official MCP Apps AppBridge
 * playing the host of the real review application and form elicitation playing the host dialog. The repository is the
 * synthetic "Atelier Nuxt" fixture; expected results are hand-written (tests/helpers/e2e-fixture.ts). Remote submission,
 * read-back and the source write run ONLY through the test-only synthetic harness with test-granted single-use
 * authorizations: this is synthetic mutation evidence, never Cursor GUI, Atlas or real API evidence.
 */

const git = createGitRunner({ env: { ...process.env, HOME: isolatedGitHome() } });
const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});
const sha = (b: Buffer | string): string => createHash("sha256").update(b).digest("hex");
const DEST = "https://l10n.example.invalid/api/bulkupsert";
type H = Awaited<ReturnType<typeof connectHarness>>;
type Answer = { action: string; content?: Record<string, unknown> };

interface Entry {
  candidateId: string;
  tr: string;
  key: string | null;
  en: string | null;
  status: string;
  component: string;
}
interface St {
  code?: string;
  reviewSessionId: string;
  serverRevision: number;
  extraction: { boundaryOccurrences: number; selectedOccurrences: number; coverage: string; partial: boolean };
  draft: { draftId: string; revision: number; status: string };
  entries: Entry[];
  selection: { brandIds: string[]; tags: string[]; workflowMode: string; endpoint: string };
  plan: null | { planId: string; fingerprint: string; json: string; counts: { logicalKeys: number; brands: number; records: number; languageValues: number } };
  replacement: null | { replacementPlanId: string; fingerprint: string; eligibility: string; files: Array<{ path: string; binding: string | null }> };
  planIssues: string[];
  confirmation: null | { status: string };
  apiRequestSent: boolean;
  repositoryModified: boolean;
}

/** Git metadata digest: HEAD, index, config, packed-refs and every ref file (bytes). */
function gitMetadata(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  const add = (rel: string): void => {
    const p = join(root, ".git", rel);
    let st;
    try {
      st = lstatSync(p);
    } catch {
      out[rel] = "ABSENT";
      return;
    }
    if (st.isDirectory()) for (const n of readdirSync(p).sort()) add(join(rel, n));
    else out[rel] = sha(readFileSync(p));
  };
  for (const rel of ["HEAD", "index", "config", "packed-refs", "refs"]) add(rel);
  return out;
}

/** Host with form elicitation (answers scripted per dialog) and the MCP Apps extension; the review app runs on AppBridge. */
async function host(answers: Array<(required: string[]) => Answer>) {
  const dialogs: Array<{ message: string; required: string[] }> = [];
  const h = await connectHarness({
    git,
    config: {},
    clientCapabilities: { elicitation: { form: {} }, extensions: { "io.modelcontextprotocol/ui": { mimeTypes: [RESOURCE_MIME_TYPE] } } },
    setup: (client) =>
      client.setRequestHandler("elicitation/create", (req) => {
        const p = req.params as { message: string; requestedSchema: { required: string[] } };
        dialogs.push({ message: p.message, required: p.requestedSchema.required });
        const answer = answers[Math.min(dialogs.length - 1, answers.length - 1)] as (r: string[]) => Answer;
        return Promise.resolve(answer(p.requestedSchema.required)) as never;
      }),
  });
  cleanups.push(h.close);
  const bridge = new AppBridge(h.client, { name: "e2e-host", version: "0.0.0" }, { serverTools: {} });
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
  return { h, dialogs, bridge, app, received };
}
const acceptAll = (required: string[]): Answer => ({ action: "accept", content: Object.fromEntries(required.map((r) => [r, true])) });

async function throughDraft(h: H, repo: FixtureRepo) {
  const s = await call<{ scope: { scopeId: string }; eligibleFiles: Array<{ path: string }> }>(h, "localization_scan_git_scope", { workspacePath: repo.root, useRoots: false });
  expect(s.isError, s.text).toBe(false);
  const d = await call<{ profile: { profileId: string } }>(h, "localization_discover_repository", { scopeId: s.sc.scope.scopeId });
  expect(d.isError, d.text).toBe(false);
  const x = await call<{ extraction: { extractionId: string; coverage: { status: string } } }>(h, "localization_extract_static_texts", { scopeId: s.sc.scope.scopeId, profileId: d.sc.profile.profileId });
  expect(x.isError, x.text).toBe(false);
  const p = await call<{ draft: { draftId: string }; candidates: Array<{ candidateId: string; tr: string; path: string; context: { component: string } }> }>(h, "localization_prepare_translation_draft", { extractionId: x.sc.extraction.extractionId });
  expect(p.isError, p.text).toBe(false);
  return { s, d, x, p };
}

const proposalsFor = (candidates: Array<{ candidateId: string; tr: string; context: { component: string } }>) =>
  candidates.map((c) => {
    const [key, en] = E2E_PROPOSALS[`${c.context.component}|${c.tr}`] ?? ["missing.proposal.key", "missing"];
    return { candidateId: c.candidateId, key, en };
  });

describe("PHASE 10 complete synthetic end-to-end workflow (AC-111…AC-114)", { timeout: 600_000 }, () => {
  it("AC-111 happy path: scope → profile → extraction → draft → Agent proposals → real review app (edit, narrow, brands, tags) → exact JSON → source diff → host confirmation → synthetic direct submission → per-record verification → guarded write → exact final source, Git untouched → historical JSON", async () => {
    let n = 0;
    const answers = [() => ({ action: "decline" }), () => ({ action: "cancel" }), acceptAll];
    const { h, dialogs, bridge, app, received } = await host(answers.map((a) => (r: string[]) => (n++, a(r))));
    const repo = e2eRepo();
    cleanups.push(repo.cleanup);
    const before = snapshotRepo(repo.root);
    const metaBefore = gitMetadata(repo.root);

    // 1–4 Git scope (staged, unstaged, untracked; committed, cancelled-out, ignored and secret paths excluded), profile.
    const { s, d, x, p } = await throughDraft(h, repo);
    expect(s.sc.eligibleFiles.map((f) => f.path).sort()).toEqual(E2E_ELIGIBLE);
    const scope = await call<{ files: Array<{ path: string; provenance: { staged: boolean; unstaged: boolean; untracked: boolean } }>; excluded: Array<{ path: string; reason: string }> }>(h, "localization_get_git_scope", { scopeId: s.sc.scope.scopeId });
    const prov = (path: string) => scope.sc.files.find((f) => f.path === path)?.provenance;
    expect(prov("app/components/checkout/CheckoutSummary.vue")).toMatchObject({ staged: true });
    expect(prov("app/components/product/ProductBadge.vue")).toMatchObject({ untracked: true });
    expect(prov("app/components/product/ProductCard.vue")).toMatchObject({ unstaged: true, staged: false });
    const allScopePaths = [...scope.sc.files.map((f) => f.path), ...scope.sc.excluded.map((e) => e.path)];
    const excludedFor = (path: string) => scope.sc.excluded.find((e) => e.path === path)?.reason;
    expect(excludedFor("app/components/campaign/CampaignBanner.vue")).toBe("NO_NET_CHANGE"); // staged change cancelled out in the working tree (GIT_SCOPE_POLICY index-only)
    expect(excludedFor(".env.local")).toBe("SECRET_OR_CREDENTIAL_FILE");
    expect(allScopePaths.some((q) => q.startsWith("generated/"))).toBe(false); // ignored, untracked: not a changed path
    expect((await call<{ status: string }>(h, "localization_validate_repository_profile", { profileId: d.sc.profile.profileId })).sc.status).toBe("VALID");

    // 5 Extraction: the independently defined inventory, exactly.
    const cands = await call<{ candidates: Array<{ candidateId: string; path: string; classification: string; kind: string; attribute: string | null; display: string }> }>(h, "localization_get_extraction", { extractionId: x.sc.extraction.extractionId, section: "candidates" });
    expect(cands.sc.candidates.map((c) => `${c.path}|${c.classification}|${c.kind}|${c.attribute ?? ""}|${c.display}`)).toEqual(E2E_INVENTORY);
    const excl = await call<{ exclusions: Array<{ path: string; classification: string; reason: string | null; display: string }> }>(h, "localization_get_extraction", { extractionId: x.sc.extraction.extractionId, section: "exclusions" });
    const why = (display: string) => excl.sc.exclusions.filter((e) => e.display === display).map((e) => `${e.classification}:${e.reason ?? ""}`);
    expect(why("Hızlı Teslimat").join(" ")).toMatch(/AMBIGUOUS:REPEATED_IDENTICAL_SIBLINGS/);
    expect(why("Tüm hakları saklıdır").join(" ")).toMatch(/FORMATTING_ONLY|MOVED_UNCHANGED/);
    expect(why("Hakkımızda").join(" ")).toMatch(/MOVED_UNCHANGED|FORMATTING_ONLY/);
    expect(why("Favorilere eklendi").join(" ")).toMatch(/UNSUPPORTED:SCRIPT_STRING_LITERAL_NOT_EXTRACTED/);
    expect(cands.sc.candidates.map((c) => c.display)).not.toContain("Kolay İade"); // committed before invocation
    expect(x.sc.extraction.coverage.status).toBe("PARTIAL"); // the script literal is reported, never silently dropped

    // 6–8 Draft + Agent proposals: a hostile round is rejected/unresolved entry by entry; nothing is force-accepted.
    const draftId = p.sc.draft.draftId;
    const byText = (comp: string, tr: string) => p.sc.candidates.find((c) => c.context.component === comp && c.tr === tr)?.candidateId as string;
    const bad = [
      { candidateId: byText("ProductCard", "Ürün Özellikleri"), key: "productCard.info.title", en: "Title" }, // existing key
      { candidateId: byText("ProductCard", "Yeni Koleksiyon"), key: "infoList.legacy.note", en: "Note" }, // removed from the working tree, known at HEAD
      { candidateId: byText("ProductCard", "Kargo Bedava"), key: "productCard.dup.same", en: "Free Shipping" }, // duplicate …
      { candidateId: byText("CheckoutSummary", "Kargo Bedava"), key: "productCard.dup.same", en: "Free Shipping" }, // … new key
      { candidateId: byText("ProductCard", "Ürün Ara"), key: "productcard.info.title", en: "Search" }, // case collision with an existing key
      { candidateId: byText("ProductCard", "Paylaş"), key: "campaign.banner.summer", en: "Share" }, // dynamic key overlap
      { candidateId: byText("ProductCard", "Favorilere Ekle"), key: "product_card.actions.favorite", en: "Fav" }, // naming rule
      { candidateId: byText("PromoBanner", "Sınırlı Süre"), key: "promoBanner.info.x') + alert(1) + ('", en: "Limited" }, // malformed/executable
      { candidateId: byText("ProductBadge", "Çok Satan"), key: "productBadge.label.bestSeller", en: "Best Seller" }, // valid
    ];
    const hostile = await call<{ draft: { status: string; revision: number }; entries?: Array<{ candidateId: string; status: string }> }>(h, "localization_propose_translations", { draftId, expectedRevision: 1, proposals: bad });
    expect(hostile.sc.draft.status, hostile.text).not.toBe("LOCALLY_VALIDATED");
    const entries = (await call<{ entries: Array<{ candidateId: string; status: string; key: string | null }> }>(h, "localization_get_translation_draft", { draftId, section: "entries" })).sc.entries;
    const statusOf = (id: string) => entries.find((e) => e.candidateId === id)?.status;
    for (const b of bad.slice(0, 8)) expect(statusOf(b.candidateId), `${b.key} must not validate`).not.toBe("LOCALLY_VALIDATED");
    expect(statusOf(byText("ProductBadge", "Çok Satan"))).toBe("LOCALLY_VALIDATED");
    // Caller-supplied Turkish and unknown candidates are refused by the strict schema / inventory.
    expect((await call(h, "localization_propose_translations", { draftId, expectedRevision: hostile.sc.draft.revision, proposals: [{ candidateId: byText("ProductBadge", "Çok Satan"), key: "productBadge.label.x", en: "X", tr: "Değiştirilmiş" }] })).isError).toBe(true);
    const unknown = await call<{ draft: { status: string } }>(h, "localization_propose_translations", { draftId, expectedRevision: hostile.sc.draft.revision, proposals: [{ candidateId: "not-a-candidate", key: "productBadge.label.x", en: "X" }] });
    expect(unknown.isError || unknown.sc.draft.status !== "LOCALLY_VALIDATED").toBe(true);
    const cur = (await call<{ draft: { revision: number } }>(h, "localization_get_translation_draft", { draftId, section: "summary" })).sc.draft.revision;
    const good = await call<{ draft: { status: string; revision: number } }>(h, "localization_propose_translations", { draftId, expectedRevision: cur, proposals: proposalsFor(p.sc.candidates) });
    expect(good.sc.draft.status, good.text).toBe("LOCALLY_VALIDATED");
    // Two identical new Turkish texts keep distinct keys; the Turkish values are the displayed source values.
    const fin = (await call<{ entries: Array<{ candidateId: string; key: string; status: string }> }>(h, "localization_get_translation_draft", { draftId, section: "entries" })).sc.entries;
    expect(new Set(fin.map((e) => e.key)).size).toBe(fin.length);

    // 9 Open the REAL review application on the official AppBridge host (native structured result).
    const opened = await h.client.callTool({ name: "localization_open_review", arguments: { draftId, draftRevision: good.sc.draft.revision } });
    await bridge.sendToolResult(opened);
    await new Promise((r) => setTimeout(r, 20));
    const initial = opened.structuredContent as St;
    const sid = initial.reviewSessionId;
    const native = validateReviewState((received[0] as { structuredContent?: unknown }).structuredContent, sid);
    expect(native.ok).toBe(true);
    expect(initial.selection.brandIds).toEqual([]); // no default brand
    expect(initial.plan).toBeNull();
    let rev = 0;
    const update = async (args: Record<string, unknown>) => {
      const r = await app.callServerTool({ name: "localization_update_review", arguments: { reviewSessionId: sid, requestRevision: ++rev, ...args } });
      expect(r.isError, JSON.stringify(r.content)).not.toBe(true);
      return r.structuredContent as St;
    };
    // 10 Apply an edited key + English (Turkish is not an input). 11–12 Narrow out the blocked component, brands, tags.
    const editId = byText("ProductCard", "Favorilere Ekle");
    let st = await update({ expectedDraftRevision: good.sc.draft.revision, edits: [{ candidateId: editId, key: E2E_REVIEW_EDIT.key, en: E2E_REVIEW_EDIT.en }] });
    expect(st.entries.find((e) => e.candidateId === editId)).toMatchObject({ key: E2E_REVIEW_EDIT.key, en: E2E_REVIEW_EDIT.en, tr: "Favorilere Ekle", status: "LOCALLY_VALIDATED" });
    const legacy = byText("LegacyNotice", "Eski Sürüm");
    // No downstream step can widen the inventory: an id outside the boundary is refused.
    const widen = await app.callServerTool({ name: "localization_update_review", arguments: { reviewSessionId: sid, requestRevision: ++rev, keepCandidateIds: ["outside-the-boundary"] } });
    expect(widen.isError === true || (widen.structuredContent as St).entries.length === st.entries.length).toBe(true);
    const narrowed = await update({ keepCandidateIds: st.entries.map((e) => e.candidateId).filter((id) => id !== legacy) });
    expect(narrowed.extraction).toMatchObject({ boundaryOccurrences: 11, selectedOccurrences: 10 });
    st = await update({ brandIds: ["beymen", "network"], tags: ["atlas", "cop_locales"], workflowMode: "DIRECT_API_SUBMISSION", endpoint: DEST });
    expect(st.plan, st.planIssues.join("; ")).not.toBeNull();
    const plan = st.plan as NonNullable<St["plan"]>;
    // 13 The exact authoritative JSON (independently constructed expectation).
    expect(plan.json).toBe(expectedPayload(E2E_ROWS, [[1, 1], [2, 3]], ["atlas", "cop_locales"]));
    expect(plan.counts).toMatchObject({ logicalKeys: 10, brands: 2, records: 20, languageValues: 40 });

    // 15 The review's own source diff (server-prepared for the current plan): every selected occurrence has an exact edit;
    // the rule-driven binding (OD-053) adds `t` in PromoBanner. Read-only retrieval — preparing another diff would supersede it.
    expect(st.replacement?.eligibility).toBe("ELIGIBLE");
    expect(st.replacement?.files.find((f) => f.path === "app/components/promo/PromoBanner.vue")?.binding).toBe("t (ADDED_COMPOSER)");
    const diff = await call<DiffResult>(h, "localization_get_source_diff", { replacementPlanId: st.replacement?.replacementPlanId });
    expect(diff.sc.replacementPlan.eligibility, JSON.stringify(diff.sc.replacementPlan.blocked)).toBe("ELIGIBLE");
    expect(diff.sc.files.map((f) => f.path).sort()).toEqual(Object.keys(E2E_FINAL).sort());
    const promo = diff.sc.files.find((f) => f.path === "app/components/promo/PromoBanner.vue");
    expect(promo?.binding).toMatchObject({ name: "t", source: "ADDED_COMPOSER" });
    expect(diff.sc.files.find((f) => f.path === "app/components/checkout/CheckoutSummary.vue")?.binding).toMatchObject({ name: "translate", source: "EXISTING_COMPOSER" });
    for (const f of diff.sc.files) for (const e of f.edits) expect(e.kind === "OCCURRENCE" ? e.insideChangedRange : true, `${f.path}:${e.line}`).toBe(true);
    expect(diff.sc.repositoryModified).toBe(false);

    // 16 Review-only host confirmation through the app: decline, cancel, then accept — never an execution authorization.
    const confirm = () => app.callServerTool({ name: "localization_confirm_review", arguments: { reviewSessionId: sid, planId: plan.planId, expectedFingerprint: plan.fingerprint } });
    const first = await confirm();
    expect(first.structuredContent, JSON.stringify(first.structuredContent)).toMatchObject({ outcome: "declined", confirmed: false });
    expect((await confirm()).structuredContent).toMatchObject({ outcome: "cancelled", confirmed: false });
    expect((await confirm()).structuredContent).toMatchObject({ outcome: "accepted", confirmed: true, executionAuthorization: "NOT_GRANTED", apiRequestSent: false, repositoryModified: false });
    expect(dialogs).toHaveLength(3);
    expect(dialogs[2]?.message).toContain(DEST);
    expect(dialogs[2]?.required).toContain("partialCoverageAcknowledged"); // PARTIAL coverage needs an explicit acknowledgement
    expect(snapshotRepo(repo.root)).toEqual(before);

    // 17 A separate DIRECT operation, executed only by the synthetic harness with distinct single-use authorizations.
    const prep = await call<{ operation: { operationId: string; state: string } }>(h, "localization_prepare_operation", { planId: plan.planId, expectedFingerprint: plan.fingerprint, replacementPlanId: diff.sc.replacementPlan.replacementPlanId, expectedReplacementFingerprint: diff.sc.replacementPlan.fingerprint });
    expect(prep.isError, prep.text).toBe(false);
    const opId = prep.sc.operation.operationId;
    const op = () => {
      const f = h.context.operationStore.lookup(opId);
      if (!f.ok) throw new Error("gone");
      return f.operation;
    };
    const harness: Harness = { store: h.context.operationStore, coordinator: h.context.coordinator, manifests: createManifestStore(new Map(), "SIMULATED_DURABLE_TEST") };
    const rpFound = h.context.replacementStore.lookup(diff.sc.replacementPlan.replacementPlanId);
    if (!rpFound.ok) throw new Error("replacement plan gone");
    const auth = createExecutionAuthorizationStore({ ttlMs: 60_000 });
    const apiBinding = { purpose: "API_SUBMISSION" as const, sessionId: opId, planFingerprint: plan.fingerprint, bindingDigest: `${op().payload.sha256}|${DEST}`, sourcePatchId: rpFound.plan.fingerprint, apiContractEvidenceDigest: "synthetic-test-only" };
    const srcBinding = { ...apiBinding, purpose: "SOURCE_REPLACEMENT" as const, bindingDigest: rpFound.plan.fingerprint };
    auth.grant(apiBinding, { status: "READY" });
    auth.grant(srcBinding, { status: "READY" });
    const t = scriptedTransport((req) => ({ kind: "response", status: 200, finalUrl: req.url, body: json({ receipt: "rcpt-e2e-1", results: op().payload.records.map((r) => ({ key: r.key, tenantId: r.tenantId, storeId: r.storeId, result: "CREATED" })) }) }));
    const readback = (): RemoteReadback => ({ provenance: "SYNTHETIC_TEST", createOnly: true, rows: op().payload.records.map((r) => ({ key: r.key, tenantId: r.tenantId, storeId: r.storeId, state: "PRESENT", tr: r.tr, en: r.en, createdByRequestSha256: op().payload.sha256, createdByReceipt: "rcpt-e2e-1", preExisting: false })) });
    const absent = (): RemoteReadback => ({ provenance: "SYNTHETIC_TEST", createOnly: true, rows: op().payload.records.map((r) => ({ key: r.key, tenantId: r.tenantId, storeId: r.storeId, state: "ABSENT", tr: null, en: null, createdByRequestSha256: null, createdByReceipt: null, preExisting: null })) });
    const sub = await runDirectSubmissionSynthetic(harness, opId, { transport: t.transport, contract: SYNTHETIC_CONTRACT, createOnlyEstablished: true, destinationCanonical: DEST, authorize: () => (auth.consume(apiBinding) ? { ok: true } : { ok: false, reason: "no API_SUBMISSION authorization" }), preCheck: () => Promise.resolve(absent()), readBack: () => Promise.resolve(readback()), timeoutMs: 2_000, maxResponseBytes: 65_536 });
    expect(sub.ok).toBe(true);
    // Exact request: approved destination, POST, owner headers, exact immutable body, one attempt.
    expect(t.calls).toHaveLength(1);
    expect(t.calls[0]).toMatchObject({ method: "POST", url: DEST, headers: { accept: "*/*", "Content-Type": "application/json" } });
    expect(Buffer.from(t.calls[0]?.body ?? new Uint8Array()).toString("utf8")).toBe(plan.json);
    // 18 Every required record verified (20 = 10 keys × 2 brands) — synthetic, never production-eligible.
    expect(op()).toMatchObject({ state: "REMOTE_VERIFIED", evidenceClass: "SYNTHETIC_TEST", remote: { outcome: "VERIFIED", productionEligible: false } });
    expect(op().remote.records.filter((r) => r.state === "VALUES_VERIFIED")).toHaveLength(20);
    // 19 Guarded writer inside the harness only.
    const cfg = h.context.loadedConfig.ok ? h.context.loadedConfig.config : (undefined as never);
    const rep = await runSourceReplacementSynthetic(harness, opId, { replacementPlan: rpFound.plan, root: repo.root, commonDir: join(repo.root, ".git"), maxFileBytes: cfg.scope.maxFileBytes, revalidate: () => validateReplacementFully(h.context, cfg, rpFound.plan), authorize: () => (auth.consume(srcBinding) ? { ok: true } : { ok: false, reason: "no SOURCE_REPLACEMENT authorization" }) });
    expect(rep.ok).toBe(true);
    expect(op()).toMatchObject({ state: "COMPLETED", replacement: { status: "COMPLETE", gitMetadataUnchanged: true } });

    // 20 Exact final sources; every other file byte-identical; HEAD, index, refs and config unchanged.
    for (const [path, content] of Object.entries(E2E_FINAL)) expect(readFileSync(join(repo.root, path), "utf8"), path).toBe(content);
    const after = snapshotRepo(repo.root);
    // "#status" is the helper's `git status` listing (it changes with any file content); the index bytes and mtime must not.
    expect(Object.keys(after).filter((k) => after[k] !== before[k] && k !== "#status").sort()).toEqual(Object.keys(E2E_FINAL).sort());
    expect(after[".git/index"]).toBeDefined();
    expect([after[".git/index"], after[".git/index#mtime"]]).toEqual([before[".git/index"], before[".git/index#mtime"]]);
    expect(gitMetadata(repo.root)).toEqual(metaBefore);
    expect(readFileSync(join(repo.root, "app/components/legacy/LegacyNotice.vue"), "utf8")).toBe(E2E_WORKING["app/components/legacy/LegacyNotice.vue"]);
    expect(readFileSync(join(repo.root, "app/components/campaign/CampaignBanner.vue"), "utf8")).toBe(E2E_HEAD["app/components/campaign/CampaignBanner.vue"]);

    // 21 Exact historical JSON (same body hash), labelled historical, authorizing nothing; never executable again.
    const hist = await call<{ json: string; payloadSha256: string; historical: boolean; authorization: string }>(h, "localization_get_operation_payload", { operationId: opId });
    expect(hist.content[0]?.text).toBe(plan.json);
    expect(hist.sc).toMatchObject({ payloadSha256: sha(plan.json), historical: true, authorization: "none" });
    expect(await runSourceReplacementSynthetic(harness, opId, { replacementPlan: rpFound.plan, root: repo.root, commonDir: join(repo.root, ".git"), maxFileBytes: cfg.scope.maxFileBytes, revalidate: () => Promise.resolve([]), authorize: () => ({ ok: true }) })).toMatchObject({ ok: false });
    expect(t.calls).toHaveLength(1);
    expect(n).toBe(3);
    expect(blockedAttempts).toEqual([]);
  });

  it("AC-112 manual export (separate operation instance): exact JSON for every brand contract, no default brand, exported payload never directly submittable, stale source evidence keeps history but blocks replacement", async () => {
    const { h } = await host([acceptAll]);
    const repo = e2eRepo();
    cleanups.push(repo.cleanup);
    const { p } = await throughDraft(h, repo);
    const good = await call<{ draft: { status: string; revision: number } }>(h, "localization_propose_translations", { draftId: p.sc.draft.draftId, expectedRevision: 1, proposals: proposalsFor(p.sc.candidates) });
    expect(good.sc.draft.status, good.text).toBe("LOCALLY_VALIDATED");
    const open = await call<St>(h, "localization_open_review", { draftId: p.sc.draft.draftId, draftRevision: good.sc.draft.revision });
    let rev = 0;
    const update = (args: Record<string, unknown>) => call<St>(h, "localization_update_review", { reviewSessionId: open.sc.reviewSessionId, requestRevision: ++rev, ...args });
    expect(open.sc.selection.brandIds).toEqual([]);
    const rows = p.sc.candidates.map((c) => {
      const [key, en] = E2E_PROPOSALS[`${c.context.component}|${c.tr}`] as [string, string];
      return [key, c.tr, en] as [string, string, string];
    });
    // Individual brands: exact tenant/store pairs (Beymen 1/1 and Divarese 2/1 share storeId 1 under different tenants).
    for (const [id, tenantId, storeId] of BRAND_CONTRACT) {
      const st = await update({ brandIds: [id], tags: ["atlas", "cop_locales"] });
      expect(st.sc.plan?.json, id).toBe(expectedPayload(rows, [[tenantId, storeId]], ["atlas", "cop_locales"]));
    }
    // Select All (registry order), multiple tags; records = keys × brands; language values = records × 2.
    const all = await update({ brandIds: BRAND_CONTRACT.map(([id]) => id), tags: ["atlas", "cop_locales", "checkout"] });
    expect(all.sc.plan?.json).toBe(expectedPayload(rows, BRAND_CONTRACT.map(([, t, s]) => [t, s] as [number, number]), ["atlas", "cop_locales", "checkout"]));
    expect(all.sc.plan?.counts).toMatchObject({ logicalKeys: 11, brands: 5, records: 55, languageValues: 110 });
    // Duplicate selections never duplicate records; unknown brand ids or tenant/store overrides are not accepted.
    const dup = await update({ brandIds: ["network", "network", "beymen"], tags: ["atlas"] });
    expect(dup.isError || dup.sc.plan?.json === expectedPayload(rows, [[1, 1], [2, 3]], ["atlas"])).toBe(true);
    expect((await update({ brandIds: ["acme"] })).isError).toBe(true);
    expect((await call(h, "localization_update_review", { reviewSessionId: open.sc.reviewSessionId, requestRevision: ++rev, brandIds: ["beymen"], tenantId: 9, storeId: 9 })).isError).toBe(true);
    const st = await update({ brandIds: ["beymen", "network"], tags: ["atlas", "cop_locales"], workflowMode: "MANUAL_EXPORT" });
    const plan = st.sc.plan as NonNullable<St["plan"]>;
    const parsed = JSON.parse(plan.json) as Array<Record<string, unknown>>;
    expect(parsed.every((r) => Object.keys(r).join(",") === "key,storeId,tenantId,lastModifiedId,tag,values")).toBe(true);

    // Export works without any API, verification or replacement support.
    const prep = await call<{ operation: { operationId: string } }>(h, "localization_prepare_operation", { planId: plan.planId, expectedFingerprint: plan.fingerprint });
    const exportedId = prep.sc.operation.operationId;
    const exported = await call<{ json: string; payloadSha256: string; operation: { state: string } }>(h, "localization_get_operation_payload", { operationId: exportedId });
    expect(exported.content[0]?.text).toBe(plan.json);
    expect(exported.sc.operation.state).toBe("EXPORTED");
    // Endpoint-only change: new plan identity, identical body; the exported bytes can still never be submitted directly.
    const direct = await update({ workflowMode: "DIRECT_API_SUBMISSION", endpoint: DEST });
    const dPlan = direct.sc.plan as NonNullable<St["plan"]>;
    expect(dPlan.fingerprint).not.toBe(plan.fingerprint);
    expect(dPlan.json).toBe(plan.json);
    const dOp = await call<{ operation: { operationId: string } }>(h, "localization_prepare_operation", { planId: dPlan.planId, expectedFingerprint: dPlan.fingerprint });
    expect(h.context.operationStore.transition(dOp.sc.operation.operationId, "SUBMISSION_IN_PROGRESS", { kind: "API_AUTHORIZATION_CONSUMED" }).ok).toBe(false);

    // Source changes between stages: history kept (same hash), local evidence marked stale, replacement impossible.
    writeFileSync(join(repo.root, "app/components/product/ProductCard.vue"), `${E2E_WORKING["app/components/product/ProductCard.vue"] as string}<!-- later edit -->\n`);
    const refreshed = await call<{ operation: { state: string; sourceEvidence: string } }>(h, "localization_get_operation_status", { operationId: exportedId, refresh: true });
    expect(refreshed.sc.operation).toMatchObject({ state: "AWAITING_REMOTE_VERIFICATION", sourceEvidence: "STALE" });
    const hist = await call<{ json: string; payloadSha256: string; historical: boolean }>(h, "localization_get_operation_payload", { operationId: exportedId });
    expect(hist.sc.json).toBe(plan.json);
    expect(hist.sc.payloadSha256).toBe(exported.sc.payloadSha256);
    expect((await call<DiffResult>(h, "localization_prepare_source_diff", { planId: plan.planId, expectedFingerprint: plan.fingerprint })).isError).toBe(true);
    expect(blockedAttempts).toEqual([]);
  });

  it("AC-113 confirmation binding: a key-only edit and a narrowed selection invalidate it; a replayed old confirmation and an acceptance without the required PARTIAL acknowledgement confirm nothing", async () => {
    const answers: Array<(r: string[]) => Answer> = [(r) => ({ action: "accept", content: Object.fromEntries(r.filter((x) => x !== "partialCoverageAcknowledged").map((x) => [x, true])) }), acceptAll];
    const { h, dialogs } = await host(answers);
    const repo = e2eRepo();
    cleanups.push(repo.cleanup);
    const { p } = await throughDraft(h, repo);
    const good = await call<{ draft: { revision: number; status: string } }>(h, "localization_propose_translations", { draftId: p.sc.draft.draftId, expectedRevision: 1, proposals: proposalsFor(p.sc.candidates) });
    const open = await call<St>(h, "localization_open_review", { draftId: p.sc.draft.draftId, draftRevision: good.sc.draft.revision });
    const sid = open.sc.reviewSessionId;
    let rev = 0;
    const update = (args: Record<string, unknown>) => call<St & { confirmationHistory: Array<{ status: string }> }>(h, "localization_update_review", { reviewSessionId: sid, requestRevision: ++rev, ...args });
    const confirm = (st: St) => call<{ outcome: string; confirmed: boolean }>(h, "localization_confirm_review", { reviewSessionId: sid, planId: st.plan?.planId, expectedFingerprint: st.plan?.fingerprint });
    const st = (await update({ brandIds: ["beymen"], tags: ["atlas"] })).sc;
    // Accepted, but the PARTIAL-coverage acknowledgement was not ticked → nothing confirmed (never implied).
    expect((await confirm(st)).sc).toMatchObject({ confirmed: false });
    expect((await confirm(st)).sc).toMatchObject({ outcome: "accepted", confirmed: true });
    expect(dialogs[0]?.required).toContain("partialCoverageAcknowledged");
    // Key-only edit (English unchanged) → new plan identity → the confirmation is invalidated.
    const c = p.sc.candidates.find((x) => x.tr === "Çok Satan") as { candidateId: string };
    const keyEdit = (await update({ expectedDraftRevision: st.draft.revision, edits: [{ candidateId: c.candidateId, key: "productBadge.label.topSeller", en: "Best Seller" }] })).sc;
    expect(keyEdit.confirmation).toBeNull();
    expect(keyEdit.confirmationHistory.at(-1)?.status).toBe("INVALIDATED");
    // Replaying the old confirmation request (old plan id + fingerprint) confirms nothing.
    expect((await confirm(st)).sc.confirmed).toBe(false);
    expect((await confirm(keyEdit)).sc).toMatchObject({ outcome: "accepted", confirmed: true });
    // Narrowed candidate selection → invalidated again.
    const narrowed = (await update({ keepCandidateIds: keyEdit.entries.map((e) => e.candidateId).filter((id) => id !== c.candidateId) })).sc;
    expect(narrowed.confirmation).toBeNull();
    expect(narrowed.confirmationHistory.at(-1)?.status).toBe("INVALIDATED");
    expect(narrowed.plan?.planId).not.toBe(keyEdit.plan?.planId);
  });
});
