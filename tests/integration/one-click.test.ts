import { chmodSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { upsertResponse } from "../helpers/bulkupsert-server.js";
import { CARD, oneClickFixture, PD, raw, read, browserClient } from "../helpers/one-click.js";
import { call } from "../helpers/replace-fixture.js";
import * as C from "../helpers/replace-cases.js";
import { snapshotRepo } from "../helpers/temp-repo.js";
import { blockedAttempts } from "../setup/network-guard.js";

/**
 * Unified one-click execution (owner decision): ONE Send Request click in the execution-capable browser review sends
 * the exact reviewed JSON once and — only after a complete verified response — localizes the bound source texts
 * automatically. Real server, real loopback review listener, real Node transport against an isolated loopback test
 * API, synthetic Nuxt repositories. No dialog is ever shown on this path.
 */

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

describe("REQ-ACT-007 one-click Send Request (AC-150)", { timeout: 300_000 }, () => {
  it("AC-150 one click: exact JSON sent once, complete response verified, source localized automatically, Git untouched, final result shown, no dialog, nothing repeatable", async () => {
    const f = await oneClickFixture(cleanups, { withCard: true });
    const before = snapshotRepo(f.repo.root);
    const st = f.selected;
    expect(st.structuredContent.directSubmission, JSON.stringify(st.structuredContent.directSubmission)).toEqual({ enabled: true, reasons: [] });
    expect(st.structuredContent.replacement?.eligibility).toBe("ELIGIBLE");
    expect(st.browser.scope).toBe("EXECUTE");
    expect(st.browser.capability).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const json = st.structuredContent.plan?.json as string;
    expect(f.api.requests).toHaveLength(0);

    const r = await f.browser.execute(st.browser.capability);
    expect(r.status, r.body).toBe(202);
    const done = await f.browser.waitDone();
    const ex = done.structuredContent.execution;
    const n = (JSON.parse(json) as unknown[]).length;
    expect(ex, JSON.stringify(ex)).toMatchObject({ status: "COMPLETED", running: false, api: { outcome: "CONFIRMED", confirmed: n, expected: n }, source: { status: "COMPLETED", files: 2 }, message: "Localization completed." });
    expect(ex?.api?.summary).toBe(`${n}/${n} records successfully upserted.`);
    expect(ex?.source?.summary).toMatch(/^\d+ static text\(s\) localized across 2 file\(s\)\.$/);
    // Exactly one request with exactly the reviewed bytes and the owner headers.
    expect(f.api.requests).toHaveLength(1);
    const req = f.api.requests[0];
    expect(req).toMatchObject({ method: "POST", path: "/localization-api/api/Localization/bulkupsert" });
    expect(req?.headers.accept).toBe("*/*");
    expect(req?.headers["content-type"]).toBe("application/json");
    expect(req?.headers.authorization).toBeUndefined();
    expect(req?.body).toBe(json);
    // The actual response and the per-record checks are shown in the browser (never in MCP output).
    expect(done.browser.rawResponse).toMatchObject({ status: "AVAILABLE", text: upsertResponse(json) });
    expect(done.browser.checks).toHaveLength(n);
    // Source localized automatically, only the bound files changed, Git metadata untouched.
    expect(read(f.repo, PD)).toContain("<p>{{ t('productDetail.delivery.freeShipping') }}</p>");
    expect(read(f.repo, PD)).toContain("<h2>{{ t('productDetail.info.title') }}</h2>\n    <p>Ürün Açıklaması</p>");
    expect(read(f.repo, CARD)).toContain("<span>{{ t('promoCard.badge.label') }}</span>");
    const after = snapshotRepo(f.repo.root);
    expect(Object.keys(after).filter((k) => after[k] !== before[k] && k !== "#status").sort()).toEqual([PD, CARD]);
    // No host dialog on the one-click path.
    expect(f.dialogs).toHaveLength(0);
    // Nothing is repeatable: the capability is gone, the operation is terminal, no second request.
    expect((await f.browser.execute(st.browser.capability)).status).toBe(409);
    const later = await f.browser.state();
    expect(later.browser.capability).toBeNull();
    expect(later.structuredContent.directSubmission.enabled).toBe(false);
    expect(f.api.requests).toHaveLength(1);
    // Durable value-free operation record; JSON retained for the operation.
    const files = readdirSync(join(f.stateRoot, "operations")).filter((n) => n.endsWith(".json"));
    expect(files).toEqual([`${ex?.operationId}.json`]);
    const rec = readFileSync(join(f.stateRoot, "operations", files[0] as string), "utf8");
    expect(rec).not.toContain("Ücretsiz Kargo");
    const payload = await call<{ json: string; historical: boolean }>(f.h, "localization_get_operation_payload", { operationId: ex?.operationId });
    expect(payload.sc.json).toBe(json);
    expect(blockedAttempts).toEqual([]);
  });
});

describe("REQ-SEC-016 Send Request authorization and concurrency (AC-154)", { timeout: 300_000 }, () => {
  it("AC-154 duplicate and concurrent clicks start one execution; replayed, foreign and missing capabilities and VIEW-ONLY links never send; the agent has no sending tool", async () => {
    const f = await oneClickFixture(cleanups);
    const cap = f.selected.browser.capability;
    // The agent-visible tool surface contains no tool that sends or writes.
    const { tools } = await f.h.client.listTools();
    expect(tools.map((t) => t.name).filter((n) => /execute|submit|replace/.test(n))).toEqual([]);
    // A view-only link (as the agent would show it) can never send.
    const view = await call<{ url: string }>(f.h, "localization_open_browser_review", { reviewSessionId: f.open.sc.reviewSessionId, openBrowser: false });
    const viewBoot = new URL(view.sc.url).hash.slice(3);
    const ex = await raw(f.browser.port, { method: "POST", path: "/api/session", body: JSON.stringify({ bootstrap: viewBoot }), headers: { origin: f.browser.origin, "content-type": "application/json" } });
    const viewer = browserClient(f.browser.port, ex.json().sessionToken as string);
    const vs = await viewer.state();
    expect(vs.browser).toMatchObject({ scope: "REVIEW", capability: null });
    expect(vs.structuredContent.directSubmission.enabled).toBe(false);
    expect((await viewer.execute(cap)).status).toBe(403);
    expect(JSON.stringify(view)).not.toContain(f.browser.token);
    // Missing / malformed / wrong capabilities.
    expect((await f.browser.execute(null)).status).toBe(409);
    expect((await f.browser.execute("A".repeat(43))).status).toBe(409);
    expect(f.api.requests).toHaveLength(0);
    // Concurrent clicks with the same capability: exactly one is accepted.
    const fresh = (await f.browser.state()).browser.capability;
    const results = await Promise.all([f.browser.execute(fresh), f.browser.execute(fresh), f.browser.execute(fresh)]);
    expect(results.map((r) => r.status).sort()).toEqual([202, 409, 409]);
    await f.browser.waitDone();
    expect(f.api.requests).toHaveLength(1);
    // The old (pre-refresh) capability was superseded and never sends.
    expect((await f.browser.execute(cap)).status).toBe(409);
    expect(f.api.requests).toHaveLength(1);
  });

  it("AC-154 a capability is bound to the exact plan shown: any change after it was issued (store, tag, endpoint) refuses the click and sends nothing", async () => {
    const f = await oneClickFixture(cleanups);
    const cap = f.selected.browser.capability;
    const changed = await f.browser.update({ tags: ["atlas"] });
    expect(changed.browser.capability).not.toBe(cap);
    const r = await f.browser.execute(cap);
    expect(r.status).toBe(409);
    expect(r.body).toMatch(/already used|expired|changed/);
    expect(f.api.requests).toHaveLength(0);
    // Edits are frozen while an execution runs and allowed again afterwards (the plan is then spent).
    f.api.reply((req) => ({ status: 200, body: upsertResponse(req.body), delayMs: 1_500 }));
    const go = await f.browser.execute(changed.browser.capability);
    expect(go.status).toBe(202);
    const frozen = await f.browser.post("/api/review/update", { requestRevision: 99, tags: ["atlas", "x"] });
    expect(frozen.json()).toMatchObject({ isError: true });
    expect(JSON.stringify(frozen.json())).toContain("EXECUTION_IN_PROGRESS");
    await f.browser.waitDone();
  });
});

describe("REQ-ACT-007 API outcomes never touch the source (AC-151)", { timeout: 400_000 }, () => {
  it("AC-151 HTTP errors, isSuccess false, malformed, missing/unexpected/duplicate records, a missing language, wrong values/tags/store, a timeout and a dropped connection: no source change, one request each, never retried", async () => {
    const f = await oneClickFixture(cleanups);
    const before = snapshotRepo(f.repo.root);
    type R = Parameters<typeof f.api.reply>[0];
    const ok = (body: string) => ({ status: 200, body });
    const cases: Array<{ name: string; reply: R; status: string[] }> = [
      { name: "HTTP 500", reply: () => ({ status: 500, body: "{}" }), status: ["FAILED", "UNKNOWN_REMOTE"] },
      { name: "isSuccess false", reply: (req) => ok(upsertResponse(req.body, { isSuccess: false })), status: ["FAILED", "UNKNOWN_REMOTE"] },
      { name: "malformed", reply: () => ok("not json"), status: ["FAILED", "UNKNOWN_REMOTE"] },
      { name: "missing record", reply: (req) => ok(upsertResponse(req.body, { drop: (r) => r.tenantId === 2 })), status: ["FAILED", "UNKNOWN_REMOTE"] },
      { name: "unexpected record", reply: (req) => ok(upsertResponse(req.body, { extra: [{ key: "unrelated.key.value", storeId: 1, tenantId: 1, lastModifiedId: 0, tag: ["atlas"], values: [{ value: "X", languageCode: "tr" }, { value: "X", languageCode: "en" }] }] })), status: ["FAILED", "UNKNOWN_REMOTE"] },
      { name: "duplicate record", reply: (req) => { const posted = JSON.parse(req.body) as Array<Record<string, unknown>>; return ok(upsertResponse(req.body, { extra: [posted[0] as never] })); }, status: ["FAILED", "UNKNOWN_REMOTE"] },
      { name: "TR only", reply: (req) => ok(upsertResponse(req.body, { languages: ["tr"] })), status: ["FAILED", "UNKNOWN_REMOTE"] },
      { name: "wrong English", reply: (req) => ok(upsertResponse(req.body, { mutate: (r) => ({ ...r, values: r.values.map((v) => (v.languageCode === "en" ? { ...v, value: `${v.value}!` } : v)) }) })), status: ["FAILED", "UNKNOWN_REMOTE"] },
      { name: "wrong tags", reply: (req) => ok(upsertResponse(req.body, { mutate: (r) => ({ ...r, tag: ["other"] }) })), status: ["FAILED", "UNKNOWN_REMOTE"] },
      { name: "wrong store", reply: (req) => ok(upsertResponse(req.body, { mutate: (r) => ({ ...r, storeId: r.storeId + 100 }) })), status: ["FAILED", "UNKNOWN_REMOTE"] },
      { name: "timeout", reply: () => "HANG", status: ["UNKNOWN_REMOTE"] },
      { name: "connection dropped", reply: () => "DESTROY", status: ["UNKNOWN_REMOTE", "FAILED"] },
    ];
    let requests = 0;
    for (const [i, c] of cases.entries()) {
      f.api.reply(c.reply);
      // A new tag gives new payload bytes (each exact payload is sent at most once).
      const st = await f.browser.update({ tags: ["atlas", `case_${i}`] });
      expect(st.structuredContent.directSubmission.enabled, `${c.name}: ${JSON.stringify(st.structuredContent.directSubmission)}`).toBe(true);
      expect((await f.browser.execute(st.browser.capability)).status, c.name).toBe(202);
      const done = await f.browser.waitDone();
      const ex = done.structuredContent.execution;
      requests += 1;
      expect(c.status, `${c.name}: ${JSON.stringify(ex)}`).toContain(ex?.status);
      expect(ex?.source, c.name).toMatchObject({ status: "NOT_CHANGED" });
      expect(ex?.message, c.name).toMatch(/Source files were not changed/);
      expect(snapshotRepo(f.repo.root), c.name).toEqual(before);
      expect(f.api.requests, `${c.name}: exactly one request, never retried`).toHaveLength(requests);
      // The failed payload can never be sent again.
      expect((await f.browser.state()).structuredContent.directSubmission.enabled, c.name).toBe(false);
    }
  });
});

describe("REQ-ACT-007 preflight before anything is sent (AC-152)", { timeout: 400_000 }, () => {
  it("AC-152 an unsupported source context keeps Send Request disabled with an actionable reason; unticking it re-enables a valid plan for the remaining texts", async () => {
    const f = await oneClickFixture(cleanups, { prepare: (repo) => repo.write(CARD, C.PROMO_SHADOW) });
    const st = f.selected.structuredContent;
    expect(st.replacement?.eligibility).not.toBe("ELIGIBLE");
    expect(st.directSubmission.enabled).toBe(false);
    expect(st.directSubmission.reasons.join(" ")).toMatch(/replacement blocked: \d+ text\(s\) cannot be localized automatically/);
    expect(f.selected.browser.capability).toBeNull();
    expect((await f.browser.execute("B".repeat(43))).status).toBe(409);
    expect(f.api.requests).toHaveLength(0);
    const blocked = new Set(st.replacement?.blocked.map((b) => b.candidateId));
    const keep = st.entries.map((e) => e.candidateId).filter((id) => !blocked.has(id));
    const narrowed = await f.browser.update({ keepCandidateIds: keep });
    expect(narrowed.structuredContent.replacement?.eligibility).toBe("ELIGIBLE");
    expect(narrowed.structuredContent.directSubmission).toEqual({ enabled: true, reasons: [] });
  });

  it("AC-152 a non-allowlisted endpoint, disabled durable records, a disabled or atomic writer each keep Send Request disabled and send nothing", async () => {
    const a = await oneClickFixture(cleanups, { endpoint: () => "http://127.0.0.1:9/not-authorized" });
    expect(a.selected.structuredContent.directSubmission.enabled).toBe(false);
    expect(a.selected.structuredContent.directSubmission.reasons.join(" ")).toMatch(/P6 /);
    for (const activation of [{ stateDirectory: "DISABLED" }, { sourceWriter: "DISABLED" }, { sourceWriter: "ATOMIC_SAME_DIRECTORY" }]) {
      const g = await oneClickFixture(cleanups, { activation });
      const reasons = g.selected.structuredContent.directSubmission.reasons.join(" ");
      expect(g.selected.structuredContent.directSubmission.enabled, JSON.stringify(activation)).toBe(false);
      expect(reasons, JSON.stringify(activation)).toMatch(/P7 Durable operation records|source writer/);
      expect(g.selected.browser.capability).toBeNull();
      expect(g.api.requests).toHaveLength(0);
    }
    expect(a.api.requests).toHaveLength(0);
  });

  it("AC-152 a source file changed after the review was shown: the click is refused by full revalidation and nothing is sent", async () => {
    const f = await oneClickFixture(cleanups);
    writeFileSync(join(f.repo.root, PD), `${read(f.repo, PD)}<!-- edited before Send -->\n`);
    expect((await f.browser.execute(f.selected.browser.capability)).status).toBe(202);
    const done = await f.browser.waitDone();
    expect(done.structuredContent.execution).toMatchObject({ status: "FAILED", api: null });
    expect(done.structuredContent.execution?.message).toMatch(/^Not sent: .*Source files were not changed\.$/);
    expect(f.api.requests).toHaveLength(0);
  });
});

describe("REQ-ACT-007 replacement failures after a confirmed response (AC-153)", { timeout: 400_000 }, () => {
  it("AC-153 a developer edit during the API request: the response is kept, the stale replacement is blocked, the edit is preserved and nothing is re-sent", async () => {
    const f = await oneClickFixture(cleanups);
    const edited = `${read(f.repo, PD)}<!-- edited while the request ran -->\n`;
    f.api.reply((req) => ({ status: 200, body: upsertResponse(req.body), before: () => writeFileSync(join(f.repo.root, PD), edited) }));
    expect((await f.browser.execute(f.selected.browser.capability)).status).toBe(202);
    const done = await f.browser.waitDone();
    expect(done.structuredContent.execution, JSON.stringify(done.structuredContent.execution)).toMatchObject({ status: "API_OK_SOURCE_NOT_CHANGED", api: { outcome: "CONFIRMED" }, source: { status: "BLOCKED" } });
    expect(done.structuredContent.execution?.message).toBe("API succeeded; source replacement was blocked. Nothing was re-sent.");
    expect(read(f.repo, PD)).toBe(edited);
    expect(f.api.requests).toHaveLength(1);
    const op = f.h.context.operationStore.lookup(done.structuredContent.execution?.operationId as string);
    expect(op.ok && op.operation).toMatchObject({ state: "DIRECT_RESPONSE_CONFIRMED", sourceEvidence: "STALE", remote: { outcome: "CONFIRMED" } });
  });

  it("AC-153 a writer fault after the response (read-only file) is reported — never as overall success — with the API result kept and no second request", async () => {
    const f = await oneClickFixture(cleanups);
    f.api.reply((req) => ({ status: 200, body: upsertResponse(req.body), before: () => chmodSync(join(f.repo.root, PD), 0o444) }));
    expect((await f.browser.execute(f.selected.browser.capability)).status).toBe(202);
    const done = await f.browser.waitDone();
    chmodSync(join(f.repo.root, PD), 0o644);
    const ex = done.structuredContent.execution;
    expect(ex?.status, JSON.stringify(ex)).not.toBe("COMPLETED");
    expect(["API_OK_SOURCE_NOT_CHANGED", "RECOVERY_REQUIRED"]).toContain(ex?.status);
    expect(ex?.api?.outcome).toBe("CONFIRMED");
    expect(ex?.message).not.toBe("Localization completed.");
    expect(f.api.requests).toHaveLength(1);
  });
});

