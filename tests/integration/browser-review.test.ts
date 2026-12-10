import { request } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { createGitRunner } from "../../src/git/git-runner.js";
import { replaceSource, recordManualResponse, type ExecutionEnv } from "../../src/operation/executor.js";
import { evaluateExecutionHost } from "../../src/operation/execution-host.js";
import { activatedHarness, startTestApiServer } from "../helpers/bulkupsert-server.js";
import { connectHarness, structured, type HarnessOptions } from "../helpers/harness.js";
import { isolatedGitHome, type FixtureRepo } from "../helpers/temp-repo.js";
import { applyDraftChangeSet, nuxtDraftRepo } from "../helpers/vue-fixture.js";

/**
 * Local Browser Review over the REAL loopback listener (raw HTTP, exact headers) on synthetic repositories.
 * The browser is simulated by HTTP requests here; real-browser rendering is covered by the manual/Chrome checks.
 */

const git = createGitRunner({ env: { ...process.env, HOME: isolatedGitHome() } });
const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});
type H = Awaited<ReturnType<typeof connectHarness>>;

async function call<T = Record<string, unknown>>(h: H, name: string, args: Record<string, unknown>) {
  const r = await h.client.callTool({ name, arguments: args });
  const content = r.content as Array<{ text: string }>;
  return { isError: r.isError === true, sc: (r.structuredContent === undefined ? {} : structured(r)) as T, text: content.map((c) => c.text).join("\n") };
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
  return { draftId: p.sc.draft.draftId, revision: r.sc.draft.revision };
}

interface Raw {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
  json: () => Record<string, unknown>;
}
function raw(port: number, o: { method?: string; path: string; headers?: Record<string, string>; body?: string }): Promise<Raw> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, method: o.method ?? "GET", path: o.path, headers: { host: `127.0.0.1:${port}`, ...o.headers } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => {
        const body = Buffer.concat(chunks).toString("utf8");
        resolve({ status: res.statusCode ?? 0, headers: res.headers, body, json: () => JSON.parse(body) as Record<string, unknown> });
      });
    });
    req.on("error", reject);
    req.setTimeout(30_000, () => req.destroy(new Error(`no answer from the review listener: ${o.method ?? "GET"} ${o.path}`)));
    if (o.body !== undefined) req.write(o.body);
    req.end();
  });
}

async function browserReview(extra: Partial<HarnessOptions> = {}) {
  const h = await connectHarness({ git, config: {}, ...extra });
  cleanups.push(h.close);
  const repo = nuxtDraftRepo();
  cleanups.push(repo.cleanup);
  applyDraftChangeSet(repo);
  const d = await validatedDraft(h, repo);
  const open = await call<{ url: string; listener: { address: string; port: number }; reviewSessionId: string; browserConnected: boolean; launch: { status: string }; accessScope: string; execution: string; entries: number }>(h, "localization_open_browser_review", { draftId: d.draftId, draftRevision: d.revision, openBrowser: false });
  expect(open.isError, open.text).toBe(false);
  const port = open.sc.listener.port;
  const origin = `http://127.0.0.1:${port}`;
  const bootstrap = /#b=([A-Za-z0-9_-]{43})$/.exec(open.sc.url)?.[1] as string;
  const json = (path: string, body: unknown, token?: string, headers: Record<string, string> = {}) =>
    raw(port, { method: "POST", path, body: JSON.stringify(body), headers: { origin, "content-type": "application/json", ...(token ? { "x-lmcp-session": token } : {}), ...headers } });
  const exchange = async () => {
    const r = await json("/api/session", { bootstrap });
    expect(r.status, r.body).toBe(200);
    return r.json().sessionToken as string;
  };
  const state = (token: string) => raw(port, { path: "/api/review", headers: { "x-lmcp-session": token, "sec-fetch-site": "same-origin" } });
  return { h, repo, d, open, port, origin, bootstrap, json, exchange, state };
}

const ALL = ["beymen", "beymen-club", "beymen-beauty", "network", "divarese"];

describe("REQ-UI-018 Local Browser Review over the real loopback listener (AC-144)", { timeout: 120_000 }, () => {
  it("AC-144 lazily starts a 127.0.0.1 listener on an OS-assigned port, serves the shared page and the server-owned review (no store preselected, sending unavailable)", async () => {
    const f = await browserReview();
    expect(f.open.sc).toMatchObject({ listener: { address: "127.0.0.1" }, browserConnected: false, launch: { status: "NOT_REQUESTED" }, accessScope: "REVIEW_EDIT_EXPORT_ONLY", execution: "NOT_AVAILABLE_IN_BROWSER_REVIEW", entries: 3 });
    expect(f.port).toBeGreaterThan(0);
    const page = await raw(f.port, { path: "/review", headers: { "sec-fetch-site": "none" } });
    expect(page.status).toBe(200);
    expect(page.headers["content-type"]).toBe("text/html; charset=utf-8");
    expect(page.headers["cache-control"]).toBe("no-store");
    expect(page.headers["referrer-policy"]).toBe("no-referrer");
    expect(page.headers["x-frame-options"]).toBe("DENY");
    const nonce = /script-src 'nonce-([^']+)'/.exec(String(page.headers["content-security-policy"]))?.[1] as string;
    expect(page.body).toContain(`<script type="module" nonce="${nonce}">`);
    expect(page.body).toContain('id="close-review"');
    expect(page.body).not.toContain(f.bootstrap);
    const token = await f.exchange();
    const st = await f.state(token);
    expect(st.status).toBe(200);
    const sc = st.json().structuredContent as { reviewSessionId: string; entries: Array<{ tr: string }>; selection: { brandIds: string[]; tags: string[] }; plan: unknown; directSubmission: { enabled: boolean }; sourceReplacement: { enabled: boolean }; manualResponse: { enabled: boolean } };
    expect(sc.reviewSessionId).toBe(f.open.sc.reviewSessionId);
    expect(sc.entries.map((e) => e.tr).sort()).toEqual(["Keşfet", "Keşfet", "Ücretsiz Kargo"]);
    expect(sc.selection).toEqual(expect.objectContaining({ brandIds: [], tags: ["atlas"] }));
    expect(sc.plan).toBeNull();
    expect(sc).toMatchObject({ directSubmission: { enabled: false }, sourceReplacement: { enabled: false }, manualResponse: { enabled: false } });
    expect(JSON.stringify(sc)).not.toContain(f.repo.root);
  });

  it("AC-144 store/tag selection and edits use the server services: exact JSON equals the authoritative plan export; invalid edits invalidate the payload, corrected edits restore it", async () => {
    const f = await browserReview();
    const token = await f.exchange();
    let rev = 0;
    const update = async (args: Record<string, unknown>) => {
      const r = await f.json("/api/review/update", { requestRevision: ++rev, ...args }, token);
      expect(r.status, r.body).toBe(200);
      return r.json() as { isError?: boolean; structuredContent: { plan: { planId: string; json: string } | null; planIssues: string[]; entries: Array<{ candidateId: string; tr: string; key: string; en: string; status: string }>; draft: { revision: number } } };
    };
    const selected = await update({ brandIds: ALL, tags: ["atlas", "cop_locales"] });
    const plan = selected.structuredContent.plan;
    expect(plan).not.toBeNull();
    const exported = await call<{ json: string }>(f.h, "localization_get_payload_plan", { planId: plan?.planId, section: "export" });
    expect(plan?.json).toBe(exported.sc.json);
    expect(JSON.parse(plan?.json ?? "[]")).toHaveLength(15);
    const entry = selected.structuredContent.entries.find((e) => e.tr === "Ücretsiz Kargo") as { candidateId: string; key: string; en: string };
    // An existing repository key is rejected: no payload while an edit is invalid.
    const invalid = await update({ expectedDraftRevision: selected.structuredContent.draft.revision, edits: [{ candidateId: entry.candidateId, key: "campaign.cta.discover", en: "Free Shipping" }] });
    expect(invalid.structuredContent.plan).toBeNull();
    const fixed = await update({ expectedDraftRevision: invalid.structuredContent.draft.revision, edits: [{ candidateId: entry.candidateId, key: "productDetail.shipping.freeDelivery", en: "<img src=x onerror=alert(1)>" }] });
    expect(fixed.structuredContent.plan).not.toBeNull();
    // Repository-derived and edited text travels as JSON data only (rendered with textContent by the view).
    expect(fixed.structuredContent.plan?.json).toContain("<img src=x onerror=alert(1)>");
    const endpoint = await update({ workflowMode: "DIRECT_API_SUBMISSION", endpoint: "http://127.0.0.1:9/elsewhere" });
    expect((endpoint as unknown as { structuredContent: { directSubmission: { enabled: boolean } } }).structuredContent.directSubmission.enabled).toBe(false);
    // Stale or replayed request revisions are never applied.
    const replay = await f.json("/api/review/update", { requestRevision: 1, brandIds: [] }, token);
    expect(replay.json()).toMatchObject({ isError: true });
  });

  it("AC-146 Close Review revokes the session; the idle listener stops; reopening issues a fresh single-use link for the same review", async () => {
    const f = await browserReview({ config: { review: { browser: { idleTtlMs: 60_000 } } } });
    const token = await f.exchange();
    expect((await f.json("/api/review/close", {}, token)).status).toBe(200);
    expect((await f.state(token)).status).toBe(401);
    const runtime = f.h.context.browserReview;
    for (let i = 0; i < 50 && runtime.server; i += 1) await new Promise((r) => setTimeout(r, 100));
    expect(runtime.server).toBeNull();
    const again = await call<{ url: string; listener: { port: number }; reviewSessionId: string }>(f.h, "localization_open_browser_review", { reviewSessionId: f.open.sc.reviewSessionId, openBrowser: false });
    expect(again.isError, again.text).toBe(false);
    expect(again.sc.reviewSessionId).toBe(f.open.sc.reviewSessionId);
    expect(again.sc.url).not.toBe(f.open.sc.url);
  });
});

describe("REQ-SEC-013 / REQ-SEC-014 browser review security over the real listener (AC-145)", { timeout: 120_000 }, () => {
  it("AC-145 refuses foreign Host/Origin, missing Origin, non-JSON, missing/invalid/replayed credentials, oversized bodies, files, generic and mutation endpoints; no CORS", async () => {
    const f = await browserReview();
    const token = await f.exchange();
    // Replayed bootstrap.
    expect((await f.json("/api/session", { bootstrap: f.bootstrap })).status).toBe(401);
    // DNS rebinding / Host manipulation.
    expect((await raw(f.port, { path: "/api/review", headers: { host: "attacker.example", "x-lmcp-session": token } })).status).toBe(421);
    expect((await raw(f.port, { path: "/review", headers: { host: `localhost:${f.port}` } })).status).toBe(421);
    // Cross-origin, missing Origin, wrong content type, cross-site read.
    expect((await f.json("/api/review/update", { requestRevision: 1 }, token, { origin: "https://attacker.example" })).status).toBe(403);
    expect((await raw(f.port, { method: "POST", path: "/api/review/update", body: "{}", headers: { "content-type": "application/json", "x-lmcp-session": token } })).status).toBe(403);
    expect((await raw(f.port, { method: "POST", path: "/api/review/update", body: "{}", headers: { origin: f.origin, "content-type": "text/plain", "x-lmcp-session": token } })).status).toBe(415);
    expect((await raw(f.port, { path: "/api/review", headers: { "x-lmcp-session": token, "sec-fetch-site": "cross-site" } })).status).toBe(403);
    // Credentials.
    expect((await f.state("A".repeat(43))).status).toBe(401);
    expect((await raw(f.port, { path: "/api/review" })).status).toBe(401);
    // Unknown update fields (e.g. another review's id or an approval flag) are rejected; nothing changes.
    const foreign = await f.json("/api/review/update", { requestRevision: 5, reviewSessionId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", brandIds: ALL }, token);
    expect(foreign.json()).toMatchObject({ isError: true });
    expect(await f.json("/api/review/update", { requestRevision: 6, approved: true }, token).then((r) => r.json())).toMatchObject({ isError: true });
    expect((((await f.state(token)).json().structuredContent as { selection: { brandIds: string[] } }).selection.brandIds)).toEqual([]);
    // Oversized body.
    expect((await f.json("/api/review/update", { requestRevision: 7, tags: ["x".repeat(300_000)] }, token)).status).toBe(413);
    // No files, no generic tool endpoint, no mutation endpoints, no CORS preflight.
    for (const path of ["/", "/../../etc/passwd", "/dist/index.js", "/api/call", "/api/tools/call", "/api/review/execute", "/api/execute_api_submission", "/api/review?x=1"]) {
      expect((await raw(f.port, { path, headers: { "x-lmcp-session": token } })).status, path).toBe(404);
    }
    const preflight = await raw(f.port, { method: "OPTIONS", path: "/api/review/update", headers: { origin: "https://attacker.example", "access-control-request-method": "POST" } });
    expect(preflight.status).toBe(405);
    expect(Object.keys(preflight.headers).some((k) => k.startsWith("access-control"))).toBe(false);
    // Session material never reaches MCP tool output or logs.
    const logs = f.h.logLines.join("\n");
    expect(logs).not.toContain(token);
    expect(logs).not.toContain(f.bootstrap);
    expect(JSON.stringify(f.open)).not.toContain(token);
  });

  it("AC-145 an expired bootstrap cannot be exchanged", async () => {
    const f = await browserReview({ config: { review: { browser: { bootstrapTtlMs: 5_000 } } } });
    await new Promise((r) => setTimeout(r, 5_200));
    expect((await f.json("/api/session", { bootstrap: f.bootstrap })).status).toBe(401);
  });

  it("AC-145 a browser session cannot reach another review session (cross-session isolation)", async () => {
    const a = await browserReview();
    const tokenA = await a.exchange();
    const second = await call<{ reviewSessionId: string }>(a.h, "localization_open_review", { draftId: a.d.draftId, draftRevision: a.d.revision });
    expect(second.isError, second.text).toBe(false);
    const stA = (await a.state(tokenA)).json().structuredContent as { reviewSessionId: string };
    expect(stA.reviewSessionId).toBe(a.open.sc.reviewSessionId);
    expect(stA.reviewSessionId).not.toBe(second.sc.reviewSessionId);
  });

  it("AC-143 opening the browser review needs eligible entries and exactly one review reference; the native review never starts the listener", async () => {
    const h = await connectHarness({ git, config: {} });
    cleanups.push(h.close);
    expect((await call(h, "localization_open_browser_review", { openBrowser: false })).sc).toMatchObject({ code: "INVALID_INPUT" });
    expect((await call(h, "localization_open_browser_review", { reviewSessionId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", draftId: "x", draftRevision: 1 })).sc).toMatchObject({ code: "INVALID_INPUT" });
    expect((await call(h, "localization_open_browser_review", { workspacePath: "/tmp" })).isError).toBe(true);
    const repo = nuxtDraftRepo();
    cleanups.push(repo.cleanup);
    applyDraftChangeSet(repo);
    const d = await validatedDraft(h, repo);
    await h.client.getPrompt({ name: "localization" });
    const native = await call(h, "localization_open_review", { draftId: d.draftId, draftRevision: d.revision });
    expect(native.isError, native.text).toBe(false);
    expect(native.text).toContain("localization_open_browser_review");
    expect(h.context.browserReview.server).toBeNull();
  });

  it("AC-148 a launched browser counts as connected only after its own bootstrap exchange; launch failure returns the review-only link", async () => {
    const launches: string[] = [];
    const f = await browserReview({
      browserLauncher: async (url) => {
        launches.push(url);
        const port = Number(new URL(url).port);
        const bootstrap = new URL(url).hash.slice(3);
        // Simulates the browser opening the link.
        await raw(port, { method: "POST", path: "/api/session", body: JSON.stringify({ bootstrap }), headers: { origin: `http://127.0.0.1:${port}`, "content-type": "application/json" } });
        return { status: "STARTED", detail: "test launcher" };
      },
    });
    // The fixture's first call used openBrowser:false; a reopen with the launcher connects.
    const again = await call<{ browserConnected: boolean; url: string | null; launch: { status: string } }>(f.h, "localization_open_browser_review", { reviewSessionId: f.open.sc.reviewSessionId });
    expect(launches).toHaveLength(1);
    expect(again.sc).toMatchObject({ browserConnected: true, url: null, launch: { status: "STARTED" } });
    const failing = await browserReview({ browserLauncher: () => Promise.resolve({ status: "FAILED", detail: "no launcher" }) });
    const r = await call<{ browserConnected: boolean; url: string | null }>(failing.h, "localization_open_browser_review", { reviewSessionId: failing.open.sc.reviewSessionId });
    expect(r.sc.browserConnected).toBe(false);
    expect(r.sc.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/review#b=[A-Za-z0-9_-]{43}$/);
  });
});

describe("REQ-ACT-007 execution host gate at the authoritative execution boundary (AC-147)", { timeout: 120_000 }, () => {
  it("AC-147 a Claude Code-like client (form elicitation, no MCP Apps) cannot send even when the owner policy is enabled and lists it; no dialog, no request", async () => {
    const api = await startTestApiServer();
    cleanups.push(() => api.close());
    const { h, dialogs } = await activatedHarness(api, { clientName: "claude-code", clientCapabilities: { elicitation: { form: {}, url: {} }, roots: { listChanged: true } }, activation: { executionHosts: ["claude-code"] }, extra: { git } });
    cleanups.push(h.close);
    const repo = nuxtDraftRepo();
    cleanups.push(repo.cleanup);
    applyDraftChangeSet(repo);
    const d = await validatedDraft(h, repo);
    const plan = await call<{ plan: { planId: string; fingerprint: string } }>(h, "localization_prepare_payload_plan", { draftId: d.draftId, draftRevision: d.revision, brandIds: ["beymen"], workflowMode: "DIRECT_API_SUBMISSION", endpoint: api.url });
    expect(plan.isError, plan.text).toBe(false);
    const op = await call<{ operation: { operationId: string; payloadPlan: { sha256: string } } }>(h, "localization_prepare_operation", { planId: plan.sc.plan.planId, expectedFingerprint: plan.sc.plan.fingerprint });
    expect(op.isError, op.text).toBe(false);
    const sent = await call<{ outcome: string; reason: string }>(h, "localization_execute_api_submission", { operationId: op.sc.operation.operationId, expectedPayloadSha256: op.sc.operation.payloadPlan.sha256 });
    expect(sent.sc.outcome).toBe("REFUSED");
    expect(sent.sc.reason).toMatch(/execution host not approved: .*MCP Apps/);
    expect(dialogs).toHaveLength(0);
    expect(api.requests).toHaveLength(0);
    const health = await call<{ mutations: { localizationApi: string }; activation: { executionHost: { approved: boolean } } }>(h, "localization_health", {});
    expect(health.sc).toMatchObject({ mutations: { localizationApi: "disabled" }, activation: { executionHost: { approved: false } } });
  });

  it("AC-147 the executor refuses a pasted response and a source replacement for an unapproved host before touching anything", async () => {
    const host = evaluateExecutionHost({ clientName: "claude-code", capabilities: { elicitation: { form: {} } }, approvedHosts: ["claude-code"] });
    const op = { operationId: "op-1", state: "DIRECT_RESPONSE_CONFIRMED", remote: { outcome: "CONFIRMED" } };
    let touched = false;
    const env = {
      host,
      store: { lookup: () => ({ ok: true, operation: op }), record: () => { touched = true; } },
      coordinator: { acquire: () => { touched = true; } },
      manifests: { save: () => { touched = true; } },
      stateDir: null,
      authorizations: { grant: () => { touched = true; }, consume: () => { touched = true; } },
    } as unknown as ExecutionEnv;
    const replaced = await replaceSource(env, "op-1", {} as Parameters<typeof replaceSource>[2]);
    expect(replaced.ok).toBe(false);
    expect(JSON.stringify(replaced)).toMatch(/execution host not approved/);
    const manual = await recordManualResponse(env, "op-1", {} as Parameters<typeof recordManualResponse>[2]);
    expect(manual.ok).toBe(false);
    expect(JSON.stringify(manual)).toMatch(/execution host not approved/);
    expect(touched).toBe(false);
  });
});
