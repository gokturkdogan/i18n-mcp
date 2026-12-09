import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createGitRunner } from "../../src/git/git-runner.js";
import { DEFAULT_LOCALIZATION_ENDPOINT } from "../../src/payload/endpoint.js";
import { connectHarness, structured } from "../helpers/harness.js";
import { isolatedGitHome, makeTempDir, snapshotRepo, type FixtureRepo } from "../helpers/temp-repo.js";
import { applyDraftChangeSet, applyNuxtChangeSet, nuxtDraftRepo, nuxtRepo } from "../helpers/vue-fixture.js";
import { blockedAttempts } from "../setup/network-guard.js";

/** PHASE 06 over MCP: payload plans from server-owned drafts, exact JSON export, destination policy, blocked execution. */

const git = createGitRunner({ env: { ...process.env, HOME: isolatedGitHome() } });
const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});
type H = Awaited<ReturnType<typeof connectHarness>>;
async function harness(homedir?: string): Promise<H> {
  const h = await connectHarness({ git, config: {}, ...(homedir ? { homedir } : {}) });
  cleanups.push(h.close);
  return h;
}
function track(r: FixtureRepo): FixtureRepo {
  cleanups.push(r.cleanup);
  return r;
}
interface Plan {
  planId: string;
  fingerprint: string;
  sha256: string;
  workflowMode: string;
  brands: Array<{ id: string; tenantId: number; storeId: number }>;
  tags: string[];
  counts: { logicalKeys: number; brands: number; records: number; languageValues: number };
  destination: null | { canonical: string | null; syntaxStatus: string | null; allowlisted: boolean; allowlistSource: string | null; transport: string | null; approvedForLiveExecution: boolean; blockers: string[] };
  remoteVerification: { status: string; rows: number };
  reviewRequirements: string[];
  export: { available: boolean; warnings: string[] };
  gate: { status: string; prerequisites: Array<{ id: string; status: string }> };
  lastModifiedId: { value: number; status: string };
}
interface Sc {
  code?: string;
  scope?: { scopeId: string };
  profile?: { profileId: string };
  extraction?: { extractionId: string };
  draft?: { draftId: string; revision: number; status: string };
  candidates?: Array<{ candidateId: string; tr: string; context: { component: string } }>;
  plan?: Plan;
  json?: string | null;
  status?: string;
  reasons?: Array<{ code: string }>;
  exportAvailable?: boolean;
  gate?: { status: string; blockers: string[] } | null;
  missingApiEvidence?: string[];
  validity?: { status: string };
}
async function call(h: H, name: string, args: Record<string, unknown>) {
  const r = await h.client.callTool({ name, arguments: args });
  const content = r.content as Array<{ text: string }>;
  // Schema-level rejections carry no structuredContent (SDK input validation): treat them as plain errors.
  const sc = (r.structuredContent === undefined ? {} : structured(r)) as Sc;
  return { isError: r.isError === true, sc, text: content[0]?.text ?? "", content };
}

/** A LOCALLY_VALIDATED draft on the synthetic drafting fixture (synthetic "agent" proposals). */
async function validatedDraft(h: H, repo: FixtureRepo) {
  const s = await call(h, "localization_scan_git_scope", { workspacePath: repo.root, useRoots: false });
  const d = await call(h, "localization_discover_repository", { scopeId: s.sc.scope?.scopeId });
  const x = await call(h, "localization_extract_static_texts", { scopeId: s.sc.scope?.scopeId, profileId: d.sc.profile?.profileId });
  const p = await call(h, "localization_prepare_translation_draft", { extractionId: x.sc.extraction?.extractionId });
  const id = (tr: string, comp: string) => p.sc.candidates?.find((c) => c.tr === tr && c.context.component === comp)?.candidateId as string;
  const draftId = p.sc.draft?.draftId as string;
  const r = await call(h, "localization_propose_translations", {
    draftId,
    expectedRevision: 1,
    proposals: [
      { candidateId: id("Keşfet", "CampaignBanner"), key: "campaign.cta.discover", en: "Discover" },
      { candidateId: id("Ücretsiz Kargo", "ProductDetail"), key: "productDetail.shipping.freeShipping", en: "Free Shipping" },
      { candidateId: id("Keşfet", "ProductDetail"), key: "productDetail.actions.discover", en: "Discover" },
    ],
  });
  expect(r.sc.draft?.status, r.text).toBe("LOCALLY_VALIDATED");
  return { draftId, revision: r.sc.draft?.revision as number, id };
}
async function setup(homedir?: string) {
  const h = await harness(homedir);
  const repo = track(nuxtDraftRepo());
  applyDraftChangeSet(repo);
  return { h, repo, ...(await validatedDraft(h, repo)) };
}
const prepare = (h: H, args: Record<string, unknown>) => call(h, "localization_prepare_payload_plan", args);

const EXPECTED_JSON = JSON.stringify(
  [
    ["campaign.cta.discover", "Keşfet", "Discover"],
    ["productDetail.shipping.freeShipping", "Ücretsiz Kargo", "Free Shipping"],
    ["productDetail.actions.discover", "Keşfet", "Discover"],
  ].flatMap(([key, tr, en]) =>
    [
      [1, 1],
      [3, 2],
    ].map(([storeId, tenantId]) => ({ key, storeId, tenantId, lastModifiedId: 0, tag: ["atlas", "cop_locales"], values: [{ value: tr, languageCode: "tr" }, { value: en, languageCode: "en" }] })),
  ),
  null,
  2,
);

// Multi-step workflows: every step fully revalidates Git scope, profile and extraction; allow for parallel-suite load.
describe("PHASE 06 payload plans (AC-057…AC-062)", { timeout: 90_000 }, () => {
  it("AC-057 exact bulkupsert JSON for two brands and two tags; independent export; no network, no source change", async () => {
    const f = await setup();
    const before = snapshotRepo(f.repo.root);
    const p = await prepare(f.h, { draftId: f.draftId, draftRevision: f.revision, brandIds: ["beymen", "network"], tags: ["atlas", "cop_locales"] });
    expect(p.isError, p.text).toBe(false);
    expect(p.sc.json).toBe(EXPECTED_JSON);
    expect(p.sc.plan).toMatchObject({ workflowMode: "MANUAL_EXPORT", counts: { logicalKeys: 3, brands: 2, records: 6, languageValues: 12 }, destination: null, remoteVerification: { status: "NOT_CHECKED", rows: 6 }, lastModifiedId: { value: 0, status: "OWNER_CONFIRMED" }, gate: { status: "BLOCKED" } });
    expect(p.text).toMatch(/3 logical key\(s\) × 2 brand\(s\) = 6 records, 12 language values/);
    const ex = await call(f.h, "localization_get_payload_plan", { planId: p.sc.plan?.planId, section: "export" });
    // The first content item is exactly the JSON array — nothing else (no diagnostics, no fences, no footer).
    expect(ex.content[0]?.text).toBe(EXPECTED_JSON);
    expect(Object.keys((JSON.parse(ex.content[0]?.text ?? "[]") as Array<Record<string, unknown>>)[0] ?? {})).toEqual(["key", "storeId", "tenantId", "lastModifiedId", "tag", "values"]);
    expect(ex.content[1]?.text).toMatch(/NOT verified against remote localization records/);
    expect(ex.sc.plan?.export.warnings.join(" ")).toMatch(/the API upserts: submitting this JSON updates existing remote records/);
    expect(snapshotRepo(f.repo.root)).toEqual(before);
    expect(blockedAttempts).toEqual([]);
  });

  it("AC-058 all five brands keep Beymen/Divarese distinct; one brand; deterministic identity; no default brand", async () => {
    const f = await setup();
    const all = await prepare(f.h, { draftId: f.draftId, draftRevision: f.revision, brandIds: ["beymen", "beymen-club", "beymen-beauty", "network", "divarese"] });
    expect(all.sc.plan?.counts).toMatchObject({ records: 15, languageValues: 30 });
    expect(all.sc.plan?.brands.map((b) => `${b.id}:${b.tenantId}/${b.storeId}`)).toEqual(["beymen:1/1", "beymen-club:1/2", "beymen-beauty:1/6", "network:2/3", "divarese:2/1"]);
    const records = JSON.parse(all.sc.json ?? "[]") as Array<{ key: string; tenantId: number; storeId: number; tag: string[] }>;
    expect(records.filter((r) => r.storeId === 1).map((r) => r.tenantId).sort()).toEqual([1, 1, 1, 2, 2, 2]);
    expect(records.every((r) => JSON.stringify(r.tag) === '["atlas"]')).toBe(true); // default tag
    const one = await prepare(f.h, { draftId: f.draftId, draftRevision: f.revision, brandIds: ["divarese"] });
    expect(one.sc.plan?.counts.records).toBe(3);
    const again = await prepare(f.h, { draftId: f.draftId, draftRevision: f.revision, brandIds: ["divarese"] });
    expect([again.sc.plan?.sha256, again.sc.plan?.fingerprint]).toEqual([one.sc.plan?.sha256, one.sc.plan?.fingerprint]);
    expect(again.sc.plan?.planId).not.toBe(one.sc.plan?.planId);
    expect((await prepare(f.h, { draftId: f.draftId, draftRevision: f.revision, brandIds: [] })).isError).toBe(true);
    expect((await prepare(f.h, { draftId: f.draftId, draftRevision: f.revision })).isError).toBe(true);
    expect((await prepare(f.h, { draftId: f.draftId, draftRevision: f.revision, brandIds: ["beymen"], tenantId: 9 })).isError).toBe(true);
    expect((await prepare(f.h, { draftId: f.draftId, draftRevision: f.revision, brandIds: ["store-1"] })).isError).toBe(true);
    expect((await prepare(f.h, { draftId: f.draftId, draftRevision: f.revision, brandIds: ["beymen"], tags: ["at las"] })).sc).toMatchObject({ code: "INVALID_INPUT" });
  });

  it("AC-059 identity: tag, brand, endpoint-only and mode changes change the fingerprint; older plans are SUPERSEDED", async () => {
    const f = await setup();
    const base = { draftId: f.draftId, draftRevision: f.revision, brandIds: ["beymen"], tags: ["atlas"] };
    const a = (await prepare(f.h, base)).sc.plan as Plan;
    const tag = (await prepare(f.h, { ...base, tags: ["atlas", "cop_locales"] })).sc.plan as Plan;
    const brand = (await prepare(f.h, { ...base, brandIds: ["beymen", "network"] })).sc.plan as Plan;
    const direct = (await prepare(f.h, { ...base, workflowMode: "DIRECT_API_SUBMISSION" })).sc.plan as Plan;
    const custom = (await prepare(f.h, { ...base, workflowMode: "DIRECT_API_SUBMISSION", endpoint: "https://l10n.example.invalid/api/bulkupsert" })).sc.plan as Plan;
    expect(new Set([a.fingerprint, tag.fingerprint, brand.fingerprint, direct.fingerprint, custom.fingerprint]).size).toBe(5);
    expect(custom.sha256).toBe(direct.sha256); // endpoint-only change: same body, different execution identity
    expect(direct.sha256).toBe(a.sha256);
    expect(a.sha256).not.toBe(tag.sha256);
    const old = await call(f.h, "localization_validate_payload_plan", { planId: a.planId });
    expect(old.sc).toMatchObject({ status: "SUPERSEDED", exportAvailable: false });
    expect((await call(f.h, "localization_get_payload_plan", { planId: a.planId, section: "export" })).sc).toMatchObject({ json: null, validity: { status: "STALE" } });
    const cur = await call(f.h, "localization_validate_payload_plan", { planId: custom.planId, expectedFingerprint: custom.fingerprint });
    expect(cur.sc).toMatchObject({ status: "VALID", exportAvailable: true, gate: { status: "BLOCKED" } });
    expect((await call(f.h, "localization_validate_payload_plan", { planId: custom.planId, expectedFingerprint: a.fingerprint })).sc.status).toBe("FINGERPRINT_MISMATCH");
  });

  it("AC-060 destination policy: the default is allowlisted with authorized internal HTTP (owner decision) but never approved by itself; custom URLs need the owner file; invalid syntax is reported; without the owner storage policy direct submission stays BLOCKED (P7)", async () => {
    const home = makeTempDir("lmcp-home-");
    const f = await setup(home);
    const base = { draftId: f.draftId, draftRevision: f.revision, brandIds: ["beymen"], workflowMode: "DIRECT_API_SUBMISSION" };
    const def = (await prepare(f.h, base)).sc;
    expect(def.plan?.destination).toMatchObject({ canonical: DEFAULT_LOCALIZATION_ENDPOINT, allowlisted: true, allowlistSource: "COMPILED_IN_OWNER_DEFAULT", transport: "PLAIN_HTTP", approvedForLiveExecution: false });
    const unmet = (p?: Plan) => p?.gate.prerequisites.filter((x) => x.status === "NOT_SATISFIED").map((x) => x.id);
    // Activation: the owner API contract is established (no P5) and the default's HTTP is authorized (no P6); only the
    // owner storage policy for durable records and locks (P7) is missing in this harness.
    expect(unmet(def.plan)).toEqual(["P7"]);
    expect(def.plan?.destination).toMatchObject({ transportAcceptable: true });
    expect(def.missingApiEvidence?.length).toBe(5);
    const custom = (await prepare(f.h, { ...base, endpoint: "https://l10n.example.invalid/api/bulkupsert" })).sc.plan;
    expect(custom?.destination).toMatchObject({ allowlisted: false, transport: "HTTPS" });
    // Owner-controlled destinations file (outside the repository) allowlists the exact URL; still not approved.
    mkdirSync(join(home, ".config", "localization-mcp"), { recursive: true });
    const file = join(home, ".config", "localization-mcp", "authorized-destinations.json");
    writeFileSync(file, JSON.stringify({ version: 1, destinations: [{ url: "https://l10n.example.invalid/api/bulkupsert" }] }));
    chmodSync(file, 0o600);
    const owned = (await prepare(f.h, { ...base, endpoint: "https://l10n.example.invalid/api/bulkupsert" })).sc.plan;
    expect(owned?.destination).toMatchObject({ allowlisted: true, allowlistSource: "OWNER_DESTINATIONS_FILE", approvedForLiveExecution: false });
    expect(unmet(owned)).toEqual(["P7"]);
    // Changing the owner file after planning makes the plan stale (destination identity is re-checked).
    writeFileSync(file, JSON.stringify({ version: 1, destinations: [] }));
    expect((await call(f.h, "localization_validate_payload_plan", { planId: owned?.planId })).sc.reasons?.map((r) => r.code)).toContain("DESTINATION_POLICY_CHANGED");
    for (const bad of ["https://user:pw@l10n.example.invalid/x", "ftp://l10n.example.invalid/x"]) {
      const r = (await prepare(f.h, { ...base, endpoint: bad })).sc.plan;
      expect(r?.destination, bad).toMatchObject({ syntaxStatus: "INVALID", allowlisted: false });
      expect(r?.export.available, bad).toBe(true); // manual export stays independent of the destination
    }
    // MANUAL_EXPORT ignores an entered endpoint entirely.
    const manual = await prepare(f.h, { draftId: f.draftId, draftRevision: f.revision, brandIds: ["beymen"], endpoint: "https://l10n.example.invalid/api/bulkupsert" });
    expect(manual.sc.plan?.destination).toBeNull();
    expect(manual.text).toMatch(/entered endpoint ignored/);
    expect(blockedAttempts).toEqual([]);
  });

  it("AC-061 draft integrity: unknown/stale draft, wrong revision, unresolved conflicts, translation change, source change", async () => {
    const f = await setup();
    expect((await prepare(f.h, { draftId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", draftRevision: 1, brandIds: ["beymen"] })).sc.code).toBe("DRAFT_NOT_FOUND");
    expect((await prepare(f.h, { draftId: f.draftId, draftRevision: f.revision - 1, brandIds: ["beymen"] })).sc.code).toBe("STALE_REVISION");
    const plan = (await prepare(f.h, { draftId: f.draftId, draftRevision: f.revision, brandIds: ["beymen"] })).sc.plan as Plan;
    // A translation change creates a new draft revision: the plan built from the old revision is stale.
    const fix = await call(f.h, "localization_propose_translations", { draftId: f.draftId, expectedRevision: f.revision, proposals: [{ candidateId: f.id("Keşfet", "CampaignBanner"), key: "campaign.cta.discover", en: "Explore" }] });
    expect(fix.sc.draft?.status).toBe("LOCALLY_VALIDATED");
    expect((await call(f.h, "localization_validate_payload_plan", { planId: plan.planId })).sc.reasons?.map((r) => r.code)).toContain("DRAFT_REVISION_CHANGED");
    const changed = (await prepare(f.h, { draftId: f.draftId, draftRevision: f.revision + 1, brandIds: ["beymen"] })).sc.plan as Plan;
    expect(changed.sha256).not.toBe(plan.sha256);
    // An unresolved local conflict: the draft is not LOCALLY_VALIDATED → no plan.
    const bad = await call(f.h, "localization_propose_translations", { draftId: f.draftId, expectedRevision: f.revision + 1, proposals: [{ candidateId: f.id("Keşfet", "CampaignBanner"), key: "campaign.banner.discover", en: "Discover" }] });
    expect(bad.sc.draft?.status).toBe("VALIDATION_FAILED");
    expect((await prepare(f.h, { draftId: f.draftId, draftRevision: f.revision + 2, brandIds: ["beymen"] })).sc.code).toBe("PLAN_NOT_READY");
    // Source evidence change: every plan of the draft becomes stale permanently; the draft too.
    f.repo.write("app/components/product/ProductDetail.vue", "<template><p>changed</p></template>\n");
    const v = await call(f.h, "localization_validate_payload_plan", { planId: changed.planId });
    expect(v.sc.status).toBe("STALE");
    expect((await call(f.h, "localization_validate_payload_plan", { planId: changed.planId })).sc.reasons?.[0]?.code).toBe("PREVIOUSLY_INVALIDATED");
    expect((await call(f.h, "localization_get_payload_plan", { planId: changed.planId, section: "export" })).sc.json).toBeNull();
  });

  it("AC-062 PARTIAL extractions and review requirements stay visible in plans and exports", async () => {
    const h = await harness();
    const repo = track(nuxtRepo());
    applyNuxtChangeSet(repo);
    const s = await call(h, "localization_scan_git_scope", { workspacePath: repo.root, useRoots: false });
    const d = await call(h, "localization_discover_repository", { scopeId: s.sc.scope?.scopeId });
    const x = await call(h, "localization_extract_static_texts", { scopeId: s.sc.scope?.scopeId, profileId: d.sc.profile?.profileId });
    const p = await call(h, "localization_prepare_translation_draft", { extractionId: x.sc.extraction?.extractionId });
    const keys: Record<string, [string, string]> = { "Kampanya Detayları": ["productBadge.campaign.details", "Campaign Details"], "Yeni Sezon": ["productBadge.label.newSeason", "New Season"], "Ücretsiz Kargo": ["productDetail.shipping.freeShipping", "Free Shipping"], "Ürün Ara": ["productDetail.search.placeholder", "Search Products"], "Beden Seç": ["productDetail.size.select", "Select Size"] };
    const r = await call(h, "localization_propose_translations", { draftId: p.sc.draft?.draftId, expectedRevision: 1, proposals: (p.sc.candidates ?? []).map((c) => ({ candidateId: c.candidateId, key: keys[c.tr]?.[0], en: keys[c.tr]?.[1] })) });
    // The PHASE 04.1 fixture keeps an unanalysed legacy HTML file: local coverage is incomplete, so keys stay UNRESOLVED and no plan exists.
    expect(r.sc.draft?.status).toBe("VALIDATION_FAILED");
    expect((await prepare(h, { draftId: p.sc.draft?.draftId, draftRevision: 2, brandIds: ["beymen"] })).sc.code).toBe("PLAN_NOT_READY");
    // Without the unanalysed file the same PARTIAL extraction yields a plan that carries the acknowledgement requirement.
    // Commit ONLY the removal of the legacy page; the Vue change set stays uncommitted in the working tree.
    repo.remove("public/legacy/promo.html");
    repo.git("rm", "-q", "--cached", "public/legacy/promo.html");
    repo.git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-q", "-m", "remove legacy page");
    const s2 = await call(h, "localization_scan_git_scope", { workspacePath: repo.root, useRoots: false });
    const d2 = await call(h, "localization_discover_repository", { scopeId: s2.sc.scope?.scopeId });
    const x2 = await call(h, "localization_extract_static_texts", { scopeId: s2.sc.scope?.scopeId, profileId: d2.sc.profile?.profileId });
    const p2 = await call(h, "localization_prepare_translation_draft", { extractionId: x2.sc.extraction?.extractionId });
    const r2 = await call(h, "localization_propose_translations", { draftId: p2.sc.draft?.draftId, expectedRevision: 1, proposals: (p2.sc.candidates ?? []).map((c) => ({ candidateId: c.candidateId, key: keys[c.tr]?.[0], en: keys[c.tr]?.[1] })) });
    expect(r2.sc.draft?.status, r2.text).toBe("LOCALLY_VALIDATED");
    const plan = (await prepare(h, { draftId: p2.sc.draft?.draftId, draftRevision: 2, brandIds: ["beymen"] })).sc.plan as Plan;
    expect(plan.reviewRequirements).toContain("PARTIAL_EXTRACTION_ACKNOWLEDGEMENT_REQUIRED (in the host review confirmation dialog; it never makes PARTIAL complete)");
    expect(plan.reviewRequirements.some((r) => r.includes("TRANSLATION_SEMANTIC_REVIEW_REQUIRED"))).toBe(true);
    expect(plan.export.warnings.join(" ")).toMatch(/PARTIAL/);
  });
});
