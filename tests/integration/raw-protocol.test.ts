import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PROJECT_ROOT } from "../helpers/harness.js";
import { TOOL_INFO } from "../../src/tools/tool-info.js";
import { createTempRepo, fixtureRepo, makeTempDir, type TempRepo } from "../helpers/temp-repo.js";
import { lumenRepo } from "../helpers/intel-fixture.js";
import { applyDraftChangeSet, applyNuxtChangeSet, nuxtDraftRepo, nuxtRepo } from "../helpers/vue-fixture.js";

/**
 * FIX-002 / FIX-003: inspect the ACTUAL JSON-RPC bytes the compiled server
 * writes to stdout (not TypeScript objects before serialization).
 */

const ENTRY = resolve(PROJECT_ROOT, "dist/index.js");

type Json = Record<string, unknown>;

function startServer() {
  const home = makeTempDir("lmcp-raw-home-");
  const child = spawn(process.execPath, [ENTRY], {
    env: { PATH: process.env.PATH ?? "", HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: resolve(home, ".config"), APPDATA: resolve(home, "AppData") },
    cwd: home,
    stdio: ["pipe", "pipe", "pipe"],
  });
  const waiters = new Map<number, (m: Json) => void>();
  const rawLines: string[] = [];
  let buffer = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    buffer += chunk;
    let i: number;
    while ((i = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, i);
      buffer = buffer.slice(i + 1);
      rawLines.push(line);
      const msg = JSON.parse(line) as Json;
      if (typeof msg.id === "number") waiters.get(msg.id)?.(msg);
    }
  });
  let nextId = 1;
  const request = (method: string, params: Json = {}): Promise<Json> => {
    const id = nextId++;
    const p = new Promise<Json>((r) => waiters.set(id, r));
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    return p;
  };
  return { child, request, rawLines };
}

let server: ReturnType<typeof startServer>;
let repo: TempRepo;
let tools: Json[];

beforeAll(async () => {
  repo = createTempRepo();
  server = startServer();
  await server.request("initialize", {
    protocolVersion: "2025-11-25",
    capabilities: { extensions: { "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] } } },
    clientInfo: { name: "raw", version: "0" },
  });
  server.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
  tools = ((await server.request("tools/list")).result as { tools: Json[] }).tools;
});

afterAll(() => {
  server.child.stdin.end();
  repo.cleanup();
});

describe("raw tools/list serialization (FIX-002)", () => {
  it("emits spec-conformant MCP Apps metadata for app-only tools", () => {
    const meta = (name: string) => tools.find((t) => t.name === name)?._meta as Json | undefined;
    for (const name of ["localization_probe_app_action", "localization_probe_app_state"]) {
      expect(meta(name)).toEqual({
        ui: { resourceUri: "ui://localization-mcp/compatibility-probe", visibility: ["app"] },
        // Deprecated flat key added by the official registerAppTool helper for older hosts.
        "ui/resourceUri": "ui://localization-mcp/compatibility-probe",
      });
    }
    expect((meta("localization_probe_app")?.ui as Json).visibility).toEqual(["model", "app"]);
    for (const name of ["localization_health", "localization_get_capabilities", "localization_probe_workspace", "localization_probe_approval"]) {
      expect(meta(name)?.ui).toBeUndefined();
    }
  });

  it("declares an outputSchema for every tool (FIX-003)", () => {
    expect(tools).toHaveLength(TOOL_INFO.length);
    for (const tool of tools) expect(tool.outputSchema, String(tool.name)).toMatchObject({ type: "object" });
  });
});

// Multi-step workflows over one compiled server process: allow for parallel-suite load (assertions unchanged).
describe("raw tools/call results carry structuredContent plus concise text (FIX-003)", { timeout: 90_000 }, () => {
  async function call(name: string, args: Json = {}) {
    const msg = await server.request("tools/call", { name, arguments: args });
    expect(msg.error, JSON.stringify(msg.error)).toBeUndefined();
    return msg.result as { content: Array<{ type: string; text: string }>; structuredContent?: Json; isError?: boolean };
  }

  it.each([
    ["localization_health", {}],
    ["localization_get_capabilities", {}],
    ["localization_probe_approval", {}],
    ["localization_probe_app", {}],
  ])("%s", async (name, args) => {
    const r = await call(name, args);
    expect(r.isError ?? false).toBe(false);
    expect(typeof r.structuredContent).toBe("object");
    expect(r.content[0]?.type).toBe("text");
    const text = r.content.map((c) => c.text).join("\n");
    expect(text).toMatch(/\[structuredContent sent separately: [a-zA-Z, ]+\]$/);
    // The text is a summary, not a JSON duplicate of the structured payload.
    expect(() => JSON.parse(text) as unknown).toThrow();
  });

  it("workspace probe on a synthetic repository", async () => {
    const r = await call("localization_probe_workspace", { workspacePath: repo.root, useRoots: false });
    expect(r.structuredContent).toMatchObject({ resolution: { status: "resolved", repositoryRoot: repo.root }, authorization: "none" });
  });

  it("app state and action over raw protocol, with the session marker in the text", async () => {
    const open = await call("localization_probe_app");
    const id = open.structuredContent?.probeSessionId as string;
    expect(open.content[0]?.text).toContain(`[localization-mcp probe-session ${id}]`);
    const state = await call("localization_probe_app_state", { probeSessionId: id });
    expect(state.structuredContent).toMatchObject({ probeSessionId: id, kind: "localization-mcp/app-probe" });
    const action = await call("localization_probe_app_action", { probeSessionId: id, selectedBrandIds: ["beymen", "divarese"] });
    expect(action.structuredContent).toMatchObject({ probeSessionId: id, counts: { records: 2, languageValues: 4 }, apiRequestSent: false });
  });

  it("PHASE 02: Git scope scan, get and validate through the compiled server", async () => {
    const scanned = await call("localization_scan_git_scope", { workspacePath: repo.root, useRoots: false });
    const scope = (scanned.structuredContent as { snapshotStatus: string; scope: { scopeId: string; counts: { eligibleFiles: number } } });
    expect(scope.snapshotStatus).toBe("CREATED");
    expect(scope.scope.counts.eligibleFiles).toBe(1);
    const got = await call("localization_get_git_scope", { scopeId: scope.scope.scopeId });
    expect((got.structuredContent as { files: Array<{ path: string; classification: string }> }).files).toMatchObject([{ path: "src/components/Button.tsx", classification: "modified" }]);
    const valid = await call("localization_validate_git_scope", { scopeId: scope.scope.scopeId });
    expect(valid.structuredContent).toMatchObject({ status: "VALID" });
  });

  it("PHASE 03: repository discovery, profile section, key check and validation through the compiled server (AC-026, AC-029)", async () => {
    const lumen = lumenRepo();
    try {
      const scanned = await call("localization_scan_git_scope", { workspacePath: lumen.root, useRoots: false });
      const scopeId = (scanned.structuredContent as { scope: { scopeId: string } }).scope.scopeId;
      const discovered = await call("localization_discover_repository", { scopeId });
      const profile = (discovered.structuredContent as { profileStatus: string; profile: { profileId: string; coverage: { status: string }; keyIndex: { keys: number } } });
      expect(profile.profileStatus).toBe("CREATED");
      expect(profile.profile.coverage.status).toBe("COMPLETE_FOR_SUPPORTED_PATTERNS");
      expect(profile.profile.keyIndex.keys).toBe(6);
      expect(discovered.content[0]?.text).toMatch(/\[structuredContent sent separately: [a-zA-Z, ]+\]$/);
      const section = await call("localization_get_repository_profile", { profileId: profile.profile.profileId, section: "keyIndex", limit: 2 });
      expect(section.structuredContent).toMatchObject({ page: { returned: 2, total: 6, truncated: true } });
      const checked = await call("localization_check_existing_keys", { profileId: profile.profile.profileId, keys: [{ key: "nav.home" }, { key: "promo.headline", sourcePath: "src/promo/PromoBanner.tsx" }] });
      expect((checked.structuredContent as { results: Array<{ status: string; remoteApi: string }> }).results.map((r) => [r.status, r.remoteApi])).toEqual([
        ["CONFLICT", "NOT_CHECKED"],
        ["NOT_FOUND_IN_REPOSITORY_INDEX", "NOT_CHECKED"],
      ]);
      expect((await call("localization_validate_repository_profile", { profileId: profile.profile.profileId })).structuredContent).toMatchObject({ status: "VALID" });
    } finally {
      lumen.cleanup();
    }
  });

  it("PHASE 03.1: synthetic payload export demo through the compiled server (exact JSON array, endpoint never contacted)", async () => {
    const opened = await call("localization_open_payload_demo", { selectedBrandIds: ["beymen", "network"], tags: ["atlas", "cop_locales"] });
    const sc = opened.structuredContent as { demoSessionId: string; preview: { json: string; counts: { records: number } } };
    expect(sc.preview.counts.records).toBe(4);
    expect((JSON.parse(sc.preview.json) as unknown[])[1]).toEqual({ key: "diagnosticDiscoverKey", storeId: 3, tenantId: 2, lastModifiedId: 0, tag: ["atlas", "cop_locales"], values: [{ value: "Keşfet", languageCode: "tr" }, { value: "Discover", languageCode: "en" }] });
    expect(opened.content[0]?.text).toContain(sc.preview.json);
    const updated = await call("localization_payload_demo_update", {
      demoSessionId: sc.demoSessionId,
      revision: 1,
      selectedBrandIds: ["divarese"],
      selectedEntryKeys: ["diagnosticFreeShippingKey"],
      tags: ["atlas"],
      endpoint: "http://test.internal.api.beymen.com/localization-api/api/Localization/bulkupsert",
      workflowMode: "DIRECT_API_SUBMISSION",
    });
    expect(updated.structuredContent).toMatchObject({ preview: { ready: true, counts: { records: 1 } }, endpoint: { locallyAllowlisted: true, approvedForLiveExecution: false, networkActivity: "none" }, directSubmission: { enabled: false }, apiRequestSent: false });
  });

  it("PHASE 04: scan, discovery and static text extraction through the compiled server", async () => {
    const page = fixtureRepo({ "page.html": "<main>\n  <h2>Ürün Detayları</h2>\n</main>\n" });
    try {
      page.write("page.html", "<main>\n  <h2>Ürün Detayları</h2>\n  <button>Keşfet</button>\n</main>\n");
      const scanned = await call("localization_scan_git_scope", { workspacePath: page.root, useRoots: false });
      const scopeId = (scanned.structuredContent as { scope: { scopeId: string } }).scope.scopeId;
      const profileId = ((await call("localization_discover_repository", { scopeId })).structuredContent as { profile: { profileId: string } }).profile.profileId;
      const extracted = await call("localization_extract_static_texts", { scopeId, profileId });
      const sc = extracted.structuredContent as { extractionStatus: string; extraction: { extractionId: string }; candidatePreview: Array<{ display: string; classification: string; range: { startLine: number } }> };
      expect(sc.extractionStatus).toBe("CREATED");
      expect(sc.candidatePreview.map((c) => [c.display, c.classification, c.range.startLine])).toEqual([["Keşfet", "ADDED", 3]]);
      expect((await call("localization_validate_extraction", { extractionId: sc.extraction.extractionId })).structuredContent).toMatchObject({ status: "VALID" });
    } finally {
      page.cleanup();
    }
  });

  it("PHASE 04.1: Vue/Nuxt extraction, Nuxt facts and vue-i18n key checks through the compiled server (AC-044, AC-045)", async () => {
    const repo = nuxtRepo();
    try {
      applyNuxtChangeSet(repo);
      const scanned = await call("localization_scan_git_scope", { workspacePath: repo.root, useRoots: false });
      const scopeId = (scanned.structuredContent as { scope: { scopeId: string } }).scope.scopeId;
      const discovered = await call("localization_discover_repository", { scopeId });
      const profileId = (discovered.structuredContent as { profile: { profileId: string } }).profile.profileId;
      expect(discovered.content.map((c) => c.text).join("\n")).toMatch(/useI18n auto-import recognized/);
      const extracted = await call("localization_extract_static_texts", { scopeId, profileId });
      const sc = extracted.structuredContent as { extractionStatus: string; extraction: { extractionId: string; outcome: { status: string } }; candidatePreview: Array<{ display: string; adapter: string }> };
      expect(sc.extractionStatus).toBe("CREATED");
      expect(sc.extraction.outcome.status).toBe("PROCESSED_PARTIAL");
      expect(sc.candidatePreview.map((c) => `${c.adapter} ${c.display}`)).toEqual(["vue-sfc@1 Yeni Sezon", "vue-sfc@1 Ücretsiz Kargo", "vue-sfc@1 Ürün Ara", "vue-sfc@1 Beden Seç"]);
      const checked = await call("localization_check_existing_keys", { profileId, keys: [{ key: "productDetail.info.title" }, { key: "productDetail.info.freeShipping" }] });
      const results = (checked.structuredContent as { results: Array<{ status: string; availability: string }> }).results;
      expect(results.map((r) => `${r.status}/${r.availability}`)).toEqual(["CONFLICT/NOT_ESTABLISHED", "UNCERTAIN/NOT_ESTABLISHED"]);
      expect((await call("localization_validate_extraction", { extractionId: sc.extraction.extractionId })).structuredContent).toMatchObject({ status: "VALID" });
    } finally {
      repo.cleanup();
    }
  });

  it("PHASE 05: translation draft, Agent proposals (synthetic) and draft validation through the compiled server (AC-051)", async () => {
    const repo = nuxtDraftRepo();
    try {
      applyDraftChangeSet(repo);
      const scopeId = ((await call("localization_scan_git_scope", { workspacePath: repo.root, useRoots: false })).structuredContent as { scope: { scopeId: string } }).scope.scopeId;
      const profileId = ((await call("localization_discover_repository", { scopeId })).structuredContent as { profile: { profileId: string } }).profile.profileId;
      const extractionId = ((await call("localization_extract_static_texts", { scopeId, profileId })).structuredContent as { extraction: { extractionId: string } }).extraction.extractionId;
      const prepared = (await call("localization_prepare_translation_draft", { extractionId })).structuredContent as { draft: { draftId: string; revision: number }; candidates: Array<{ candidateId: string; tr: string; context: { component: string } }> };
      const id = (tr: string, component: string) => prepared.candidates.find((c) => c.tr === tr && c.context.component === component)?.candidateId as string;
      const proposed = await call("localization_propose_translations", {
        draftId: prepared.draft.draftId,
        expectedRevision: prepared.draft.revision,
        proposals: [
          { candidateId: id("Keşfet", "CampaignBanner"), key: "campaign.cta.discover", en: "Discover" },
          { candidateId: id("Keşfet", "ProductDetail"), key: "productDetail.actions.discover", en: "Discover" },
          { candidateId: id("Ücretsiz Kargo", "ProductDetail"), key: "productDetail.shipping.freeShipping", en: "Free Shipping" },
        ],
      });
      expect((proposed.structuredContent as { draft: { status: string } }).draft.status).toBe("LOCALLY_VALIDATED");
      expect((await call("localization_validate_translation_draft", { draftId: prepared.draft.draftId })).structuredContent).toMatchObject({ status: "VALID", payloadCompatibility: { status: "COMPATIBLE", recordsForAllBrands: 15 }, remoteVerification: "NOT_CHECKED" });
    } finally {
      repo.cleanup();
    }
  });

  it("PHASE 06: payload plan and exact JSON export through the compiled server (AC-057)", async () => {
    const repo = nuxtDraftRepo();
    try {
      applyDraftChangeSet(repo);
      const scopeId = ((await call("localization_scan_git_scope", { workspacePath: repo.root, useRoots: false })).structuredContent as { scope: { scopeId: string } }).scope.scopeId;
      const profileId = ((await call("localization_discover_repository", { scopeId })).structuredContent as { profile: { profileId: string } }).profile.profileId;
      const extractionId = ((await call("localization_extract_static_texts", { scopeId, profileId })).structuredContent as { extraction: { extractionId: string } }).extraction.extractionId;
      const prepared = (await call("localization_prepare_translation_draft", { extractionId })).structuredContent as { draft: { draftId: string }; candidates: Array<{ candidateId: string; tr: string; context: { component: string } }> };
      const id = (tr: string, component: string) => prepared.candidates.find((c) => c.tr === tr && c.context.component === component)?.candidateId as string;
      await call("localization_propose_translations", {
        draftId: prepared.draft.draftId,
        expectedRevision: 1,
        proposals: [
          { candidateId: id("Keşfet", "CampaignBanner"), key: "campaign.cta.discover", en: "Discover" },
          { candidateId: id("Keşfet", "ProductDetail"), key: "productDetail.actions.discover", en: "Discover" },
          { candidateId: id("Ücretsiz Kargo", "ProductDetail"), key: "productDetail.shipping.freeShipping", en: "Free Shipping" },
        ],
      });
      const plan = (await call("localization_prepare_payload_plan", { draftId: prepared.draft.draftId, draftRevision: 2, brandIds: ["beymen", "network"], tags: ["atlas", "cop_locales"] })).structuredContent as { plan: { planId: string; counts: { records: number }; gate: { status: string } } };
      expect(plan.plan).toMatchObject({ counts: { records: 6 }, gate: { status: "BLOCKED" } });
      const exported = await call("localization_get_payload_plan", { planId: plan.plan.planId, section: "export" });
      const records = JSON.parse(exported.content[0]?.text ?? "") as Array<{ key: string; tenantId: number; storeId: number }>;
      expect(records.map((r) => `${r.key}@${r.tenantId}/${r.storeId}`)).toEqual(["campaign.cta.discover@1/1", "campaign.cta.discover@2/3", "productDetail.shipping.freeShipping@1/1", "productDetail.shipping.freeShipping@2/3", "productDetail.actions.discover@1/1", "productDetail.actions.discover@2/3"]);
      expect((await call("localization_validate_payload_plan", { planId: plan.plan.planId })).structuredContent).toMatchObject({ status: "VALID", exportAvailable: true, gate: { status: "BLOCKED" } });
    } finally {
      repo.cleanup();
    }
  });

  it("PHASE 07: interactive review open/update/confirm through the compiled server; no elicitation capability → unsupported (AC-064, AC-068)", async () => {
    const repo = nuxtDraftRepo();
    try {
      applyDraftChangeSet(repo);
      const scopeId = ((await call("localization_scan_git_scope", { workspacePath: repo.root, useRoots: false })).structuredContent as { scope: { scopeId: string } }).scope.scopeId;
      const profileId = ((await call("localization_discover_repository", { scopeId })).structuredContent as { profile: { profileId: string } }).profile.profileId;
      const extractionId = ((await call("localization_extract_static_texts", { scopeId, profileId })).structuredContent as { extraction: { extractionId: string } }).extraction.extractionId;
      const prepared = (await call("localization_prepare_translation_draft", { extractionId })).structuredContent as { draft: { draftId: string }; candidates: Array<{ candidateId: string; tr: string; context: { component: string } }> };
      const id = (tr: string, component: string) => prepared.candidates.find((c) => c.tr === tr && c.context.component === component)?.candidateId as string;
      await call("localization_propose_translations", {
        draftId: prepared.draft.draftId,
        expectedRevision: 1,
        proposals: [
          { candidateId: id("Keşfet", "CampaignBanner"), key: "campaign.cta.discover", en: "Discover" },
          { candidateId: id("Keşfet", "ProductDetail"), key: "productDetail.actions.discover", en: "Discover" },
          { candidateId: id("Ücretsiz Kargo", "ProductDetail"), key: "productDetail.shipping.freeShipping", en: "Free Shipping" },
        ],
      });
      const open = await call("localization_open_review", { draftId: prepared.draft.draftId, draftRevision: 2 });
      const sid = (open.structuredContent as { reviewSessionId: string }).reviewSessionId;
      expect(open.content.map((c) => c.text).join("\n")).toContain(`[localization-mcp review-session ${sid}]`);
      expect(open.structuredContent).toMatchObject({ selection: { brandIds: [], tags: ["atlas"] }, plan: null });
      const updated = (await call("localization_update_review", { reviewSessionId: sid, requestRevision: 1, brandIds: ["beymen"] })).structuredContent as { plan: { planId: string; fingerprint: string; json: string; counts: { records: number } } };
      expect(updated.plan.counts.records).toBe(3);
      expect((JSON.parse(updated.plan.json) as unknown[]).length).toBe(3);
      const before = server.rawLines.length;
      const confirmed = await call("localization_confirm_review", { reviewSessionId: sid, planId: updated.plan.planId, expectedFingerprint: updated.plan.fingerprint });
      expect(confirmed.structuredContent).toMatchObject({ outcome: "unsupported", confirmed: false, executionAuthorization: "NOT_GRANTED", apiRequestSent: false });
      // No elicitation request was written to stdout for a client without the capability.
      expect(server.rawLines.slice(before).some((l) => l.includes("elicitation/create"))).toBe(false);
    } finally {
      repo.cleanup();
    }
  });

  it("PHASE 08: exact source diff preview through the compiled server; production replacement DISABLED; nothing written (AC-076)", async () => {
    const repo = nuxtDraftRepo();
    try {
      applyDraftChangeSet(repo);
      const files = ["app/components/product/ProductDetail.vue", "app/components/campaign/CampaignBanner.vue"];
      const before = files.map((f) => readFileSync(resolve(repo.root, f), "utf8"));
      const scopeId = ((await call("localization_scan_git_scope", { workspacePath: repo.root, useRoots: false })).structuredContent as { scope: { scopeId: string } }).scope.scopeId;
      const profileId = ((await call("localization_discover_repository", { scopeId })).structuredContent as { profile: { profileId: string } }).profile.profileId;
      const extractionId = ((await call("localization_extract_static_texts", { scopeId, profileId })).structuredContent as { extraction: { extractionId: string } }).extraction.extractionId;
      const prepared = (await call("localization_prepare_translation_draft", { extractionId })).structuredContent as { draft: { draftId: string }; candidates: Array<{ candidateId: string; tr: string; context: { component: string } }> };
      const id = (tr: string, component: string) => prepared.candidates.find((c) => c.tr === tr && c.context.component === component)?.candidateId as string;
      await call("localization_propose_translations", {
        draftId: prepared.draft.draftId,
        expectedRevision: 1,
        proposals: [
          { candidateId: id("Keşfet", "CampaignBanner"), key: "campaign.cta.discover", en: "Discover" },
          { candidateId: id("Keşfet", "ProductDetail"), key: "productDetail.actions.discover", en: "Discover" },
          { candidateId: id("Ücretsiz Kargo", "ProductDetail"), key: "productDetail.shipping.freeShipping", en: "Free Shipping" },
        ],
      });
      const plan = (await call("localization_prepare_payload_plan", { draftId: prepared.draft.draftId, draftRevision: 2, brandIds: ["beymen"] })).structuredContent as { plan: { planId: string; fingerprint: string } };
      const diff = await call("localization_prepare_source_diff", { planId: plan.plan.planId, expectedFingerprint: plan.plan.fingerprint });
      expect(diff.structuredContent).toMatchObject({ replacementPlan: { eligibility: "ELIGIBLE", counts: { replacements: 3, files: 2, bindingAdditions: 0 } }, execution: { status: "BLOCKED", gate: { status: "BLOCKED" } }, repositoryModified: false }); // activation: blocked until a confirmed API response and the owner policy
      const out = diff.structuredContent as { replacementPlan: { replacementPlanId: string; fingerprint: string }; files: Array<{ diff: string }> };
      expect(out.files.map((f) => f.diff).join("")).toContain("+    <button class=\"cta\">{{ t('campaign.cta.discover') }}</button>");
      expect((await call("localization_validate_source_diff", { replacementPlanId: out.replacementPlan.replacementPlanId, expectedFingerprint: out.replacementPlan.fingerprint })).structuredContent).toMatchObject({ status: "VALID", execution: { status: "BLOCKED" } });
      expect(files.map((f) => readFileSync(resolve(repo.root, f), "utf8"))).toEqual(before);
    } finally {
      repo.cleanup();
    }
  });

  it("PHASE 09: operation record, exact retained JSON, status and read-only recovery inspection through the compiled server (AC-096, AC-098)", async () => {
    const repo = nuxtDraftRepo();
    try {
      applyDraftChangeSet(repo);
      const before = ["app/components/product/ProductDetail.vue", "app/components/campaign/CampaignBanner.vue"].map((f) => readFileSync(resolve(repo.root, f), "utf8"));
      const scopeId = ((await call("localization_scan_git_scope", { workspacePath: repo.root, useRoots: false })).structuredContent as { scope: { scopeId: string } }).scope.scopeId;
      const profileId = ((await call("localization_discover_repository", { scopeId })).structuredContent as { profile: { profileId: string } }).profile.profileId;
      const extractionId = ((await call("localization_extract_static_texts", { scopeId, profileId })).structuredContent as { extraction: { extractionId: string } }).extraction.extractionId;
      const prepared = (await call("localization_prepare_translation_draft", { extractionId })).structuredContent as { draft: { draftId: string }; candidates: Array<{ candidateId: string; tr: string; context: { component: string } }> };
      const id = (tr: string, component: string) => prepared.candidates.find((c) => c.tr === tr && c.context.component === component)?.candidateId as string;
      await call("localization_propose_translations", {
        draftId: prepared.draft.draftId,
        expectedRevision: 1,
        proposals: [
          { candidateId: id("Keşfet", "CampaignBanner"), key: "campaign.cta.discover", en: "Discover" },
          { candidateId: id("Keşfet", "ProductDetail"), key: "productDetail.actions.discover", en: "Discover" },
          { candidateId: id("Ücretsiz Kargo", "ProductDetail"), key: "productDetail.shipping.freeShipping", en: "Free Shipping" },
        ],
      });
      const plan = (await call("localization_prepare_payload_plan", { draftId: prepared.draft.draftId, draftRevision: 2, brandIds: ["beymen", "network"] })).structuredContent as { plan: { planId: string; fingerprint: string }; json: string };
      const diff = (await call("localization_prepare_source_diff", { planId: plan.plan.planId, expectedFingerprint: plan.plan.fingerprint })).structuredContent as { replacementPlan: { replacementPlanId: string; fingerprint: string } };
      const op = (await call("localization_prepare_operation", { planId: plan.plan.planId, expectedFingerprint: plan.plan.fingerprint, replacementPlanId: diff.replacementPlan.replacementPlanId, expectedReplacementFingerprint: diff.replacementPlan.fingerprint })).structuredContent as { operation: { operationId: string; state: string } };
      expect(op.operation.state).toBe("PREPARED");
      const payload = await call("localization_get_operation_payload", { operationId: op.operation.operationId });
      expect(payload.content[0]?.text).toBe(plan.json);
      expect(payload.structuredContent).toMatchObject({ authorization: "none", operation: { state: "EXPORTED" } });
      expect((await call("localization_get_operation_status", { operationId: op.operation.operationId, refresh: true })).structuredContent).toMatchObject({ operation: { state: "EXPORTED", remote: { outcome: "NOT_SUBMITTED", expected: 6, confirmed: 0 } }, executionGate: { apiSubmission: { status: "BLOCKED" }, sourceReplacement: { status: "BLOCKED" } } });
      expect((await call("localization_inspect_recovery", { operationId: op.operation.operationId })).structuredContent).toMatchObject({ manualInterventionRequired: false, automaticRecovery: "NOT_AVAILABLE", summary: { MATCHES_ORIGINAL: 2 } });
      expect(["app/components/product/ProductDetail.vue", "app/components/campaign/CampaignBanner.vue"].map((f) => readFileSync(resolve(repo.root, f), "utf8"))).toEqual(before);
    } finally {
      repo.cleanup();
    }
  });

  it("errors are structured too", async () => {
    const r = await call("localization_probe_app_state", { probeSessionId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee" });
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toMatchObject({ code: "PROBE_SESSION_NOT_FOUND", retryable: false });
  });

  it("stdout contained only JSON-RPC 2.0 messages", () => {
    for (const line of server.rawLines) expect((JSON.parse(line) as Json).jsonrpc).toBe("2.0");
  });
});
