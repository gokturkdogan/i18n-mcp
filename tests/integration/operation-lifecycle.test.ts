import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createGitRunner } from "../../src/git/git-runner.js";
import { replaceSource } from "../../src/operation/executor.js";
import { executeReplacementPlan } from "../../src/replace/writer.js";
import { classifyStoredManifests, type ManifestStore } from "../../src/operation/manifest.js";
import { acquireStateLock, createDurableManifestStore, releaseStateLock } from "../../src/operation/state-dir.js";
import type { LocalizationOperation } from "../../src/operation/store.js";
import { executionEnv } from "../../src/tools/execution.js";
import { validateReplacementFully } from "../../src/tools/source-diff.js";
import { activatedHarness, startTestApiServer, upsertResponse, type DialogAnswer } from "../helpers/bulkupsert-server.js";
import * as C from "../helpers/replace-cases.js";
import { call, pipeline, prepareDiff, replaceRepo, REPLACE_BASELINE } from "../helpers/replace-fixture.js";
import { isolatedGitHome, makeTempDir, snapshotRepo, type FixtureRepo } from "../helpers/temp-repo.js";
import { blockedAttempts } from "../setup/network-guard.js";

/**
 * Activation milestone — the REAL execution path through the MCP tools: real Node.js transport (TEST-ONLY loopback
 * permission) against an isolated loopback server speaking the owner-supplied bulkupsert contract, host dialogs answered
 * by the test host, owner policy and destinations file in a temporary config directory, durable records and locks in a
 * temporary state directory, synthetic Nuxt repositories. Nothing here contacts a real host (network guard).
 * Supersedes the operations/security hardening synthetic-harness lifecycle tests (their scenarios are kept below on the real path).
 */

const git = createGitRunner({ env: { ...process.env, HOME: isolatedGitHome() } });
const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});
const PD = "app/components/product/ProductDetail.vue";
const CARD = "app/components/promo/PromoCard.vue";
const KEYS: Record<string, [string, string]> = { "Ücretsiz Kargo": ["productDetail.delivery.freeShipping", "Free Shipping"], Keşfet: ["productDetail.actions.discover", "Discover"], "Ürün Ara": ["productDetail.search.placeholder", "Search products"] };
const PD_CHANGED = (REPLACE_BASELINE[PD] as string).replace("    <p>Ürün Açıklaması</p>\n", '    <p>Ürün Açıklaması</p>\n    <p>Ücretsiz Kargo</p>\n    <button>Keşfet</button>\n    <input placeholder="Ürün Ara">\n');
const read = (repo: FixtureRepo, rel: string): string => readFileSync(join(repo.root, rel), "utf8");

interface Sent {
  outcome: string;
  reason: string | null;
  operation: { state: string; remote: { outcome: string; confirmed: number; expected: number; missingOrMismatched: number } } | null;
  api: { classification: string; mutationOutcome: string; httpStatus: number | null; counts: { confirmed: number } | null } | null;
  records: Array<{ key: string; tenantId: number; storeId: number; state: string }>;
  rawResponse?: { status: string; bytes: number | null; text: string | null } | null;
}

async function setup(o: { withCard?: boolean; mode?: "DIRECT_API_SUBMISSION" | "MANUAL_EXPORT"; answers?: DialogAnswer[]; activation?: Record<string, string>; endpoint?: (url: string) => string } = {}) {
  const api = await startTestApiServer();
  cleanups.push(api.close);
  const { h, dialogs, stateRoot } = await activatedHarness(api, { ...(o.answers ? { answers: o.answers } : {}), ...(o.activation ? { activation: o.activation } : {}), extra: { git } });
  cleanups.push(h.close);
  const repo = replaceRepo();
  cleanups.push(repo.cleanup);
  repo.write(PD, PD_CHANGED);
  if (o.withCard) repo.write(CARD, C.PROMO_CARD);
  const p = await pipeline(h, repo, (tr, comp, i) => (comp === "ProductDetail" ? (KEYS[tr] as [string, string]) : C.keyFor(tr, comp, i)));
  const mode = o.mode ?? "DIRECT_API_SUBMISSION";
  const planRes = await call<{ plan: { planId: string; fingerprint: string; sha256: string } }>(h, "localization_prepare_payload_plan", { draftId: p.draftId, draftRevision: p.revision, brandIds: ["beymen", "network"], tags: ["atlas", "cop_locales"], workflowMode: mode, ...(mode === "DIRECT_API_SUBMISSION" ? { endpoint: o.endpoint ? o.endpoint(api.url) : api.url } : {}) });
  expect(planRes.isError, planRes.text).toBe(false);
  const plan = planRes.sc.plan;
  const diff = (await prepareDiff(h, plan)).sc.replacementPlan;
  const prepared = await call<{ operation: { operationId: string } }>(h, "localization_prepare_operation", { planId: plan.planId, expectedFingerprint: plan.fingerprint, replacementPlanId: diff.replacementPlanId, expectedReplacementFingerprint: diff.fingerprint });
  expect(prepared.isError, prepared.text).toBe(false);
  const opId = prepared.sc.operation.operationId;
  const op = (): LocalizationOperation => {
    const f = h.context.operationStore.lookup(opId);
    if (!f.ok) throw new Error("operation gone");
    return f.operation;
  };
  const send = () => call<Sent>(h, "localization_execute_api_submission", { operationId: opId, expectedPayloadSha256: op().payload.sha256 });
  const replace = () => call<{ outcome: string; reason: string | null; files: Array<{ path: string; outcome: string }>; gitMetadataUnchanged: boolean | null }>(h, "localization_execute_source_replacement", { operationId: opId, replacementPlanId: diff.replacementPlanId, expectedReplacementFingerprint: diff.fingerprint });
  const paste = (text: string) => call<{ outcome: string; reason: string | null; analysis: { outcome: string; counts: { confirmed: number; expected: number } | null } | null }>(h, "localization_record_manual_response", { operationId: opId, expectedPayloadSha256: op().payload.sha256, responseJson: text });
  const rpFound = h.context.replacementStore.lookup(diff.replacementPlanId);
  if (!rpFound.ok) throw new Error("replacement plan gone");
  return { api, h, dialogs, stateRoot, repo, p, plan, diff, rp: rpFound.plan, opId, op, send, replace, paste };
}

describe("Activation: direct API submission through the real transport (AC-121…AC-125)", { timeout: 300_000 }, () => {
  it("AC-121 approved POST → exact request once (method, owner headers, exact body; no lookup, no read-back) → response confirms every record → separately approved replacement → exact source, Git untouched, JSON retained, nothing repeatable", async () => {
    const f = await setup({ withCard: true });
    const before = snapshotRepo(f.repo.root);
    expect(f.api.requests).toHaveLength(0);
    const s = await f.send();
    expect(s.sc.outcome, s.text).toBe("SENT");
    // Exactly one request ever reaches the API: the POST itself (no existence check before, no read-back after).
    expect(f.api.requests).toHaveLength(1);
    const req = f.api.requests[0];
    expect(req?.method).toBe("POST");
    expect(req?.path).toBe("/localization-api/api/Localization/bulkupsert");
    expect(req?.headers.accept).toBe("*/*");
    expect(req?.headers["content-type"]).toBe("application/json");
    expect(req?.headers.authorization).toBeUndefined();
    expect(req?.body).toBe(f.op().payload.json);
    expect((JSON.parse(req?.body ?? "[]") as Array<{ lastModifiedId: number; tag: string[] }>).every((r) => r.lastModifiedId === 0 && r.tag.join(",") === "atlas,cop_locales")).toBe(true);
    // The host dialog identified endpoint, method, brands, tags, record count, payload hash and the upsert effect.
    const d = f.dialogs[0]?.message ?? "";
    for (const part of [`POST ${f.api.url}`, "beymen", "network", "atlas, cop_locales", `payload SHA-256 ${f.op().payload.sha256}`, "UPSERTS"]) expect(d).toContain(part);
    expect(f.op()).toMatchObject({ state: "DIRECT_RESPONSE_CONFIRMED", remote: { outcome: "CONFIRMED", origin: "DIRECT_RESPONSE" } });
    expect(f.op().remote.records.every((r) => r.state === "CONFIRMED")).toBe(true);
    // The raw response is returned as received (text, structured content only), apart from the normalized check.
    expect(s.sc.rawResponse).toMatchObject({ status: "AVAILABLE", text: upsertResponse(f.op().payload.json) });
    expect(s.sc.rawResponse?.bytes).toBe(Buffer.byteLength(upsertResponse(f.op().payload.json)));
    expect(s.content.map((c) => c.text).join("\n")).not.toContain('"upsertedDataList"');
    expect(snapshotRepo(f.repo.root)).toEqual(before); // sending never touches the repository
    const r = await f.replace();
    expect(r.sc.outcome, r.text).toBe("EXECUTED");
    expect(f.dialogs[1]?.message).toContain(`fingerprint ${f.diff.fingerprint}`);
    expect(f.dialogs[1]?.message).toContain("in-place write per file");
    expect(f.op()).toMatchObject({ state: "COMPLETED", replacement: { status: "COMPLETE", gitMetadataUnchanged: true } });
    expect(read(f.repo, PD)).toContain("<p>{{ t('productDetail.delivery.freeShipping') }}</p>");
    expect(read(f.repo, PD)).toContain("<h2>{{ t('productDetail.info.title') }}</h2>\n    <p>Ürün Açıklaması</p>");
    expect(read(f.repo, CARD)).toContain("<span>{{ t('promoCard.badge.label') }}</span>");
    const after = snapshotRepo(f.repo.root);
    expect(Object.keys(after).filter((k) => after[k] !== before[k] && k !== "#status").sort()).toEqual([PD, CARD]);
    expect(f.api.requests).toHaveLength(1);
    const payload = await call<{ json: string; historical: boolean; authorization: string }>(f.h, "localization_get_operation_payload", { operationId: f.opId });
    expect(payload.content[0]?.text).toBe(f.op().payload.json);
    expect(payload.sc).toMatchObject({ historical: true, authorization: "none" });
    expect((await f.send()).sc.outcome).toBe("REFUSED");
    expect((await f.replace()).sc.outcome).toBe("REFUSED");
    expect(f.api.requests).toHaveLength(1);
    // Durable value-free operation record in the owner-enabled state directory.
    const files = readdirSync(join(f.stateRoot, "operations")).filter((n) => n.endsWith(".json"));
    expect(files).toEqual([`${f.opId}.json`]);
    const rec = readFileSync(join(f.stateRoot, "operations", files[0] as string), "utf8");
    expect(rec).not.toContain("Ücretsiz Kargo");
    expect(rec).not.toContain("Free Shipping");
    expect(blockedAttempts).toEqual([]);
  });

  it("AC-122 response validation on the wire: reordered records and reordered tags confirm; missing records are PARTIAL and block replacement; no retry", async () => {
    const f = await setup();
    f.api.reply((req) => ({ status: 200, body: upsertResponse(req.body, { reverse: true }) }));
    expect((await f.send()).sc.operation?.state).toBe("DIRECT_RESPONSE_CONFIRMED");
    const g = await setup();
    g.api.reply((req) => ({ status: 200, body: upsertResponse(req.body, { drop: (r) => r.tenantId === 2 }) }));
    const s = await g.send();
    expect(s.sc).toMatchObject({ outcome: "SENT", api: { classification: "INCOMPLETE_RESPONSE", mutationOutcome: "PARTIAL" }, operation: { state: "REMOTE_PARTIAL", remote: { confirmed: 3, expected: 6 } } });
    expect(s.sc.records.filter((x) => x.state === "MISSING_IN_RESPONSE").map((x) => `${x.tenantId}/${x.storeId}`)).toEqual(["2/3", "2/3", "2/3"]);
    expect((await g.replace()).sc.reason).toMatch(/R3 Complete confirmed bulkupsert response/);
    expect((await g.send()).sc.outcome).toBe("REFUSED");
    expect(g.api.requests).toHaveLength(1);
  });

  it("AC-123 timeout and redirect are UNKNOWN outcomes, never retried; a developer-pasted complete response after an independent resubmission resolves the timeout", async () => {
    const f = await setup();
    f.api.reply(() => "HANG");
    const s = await f.send();
    expect(s.sc).toMatchObject({ outcome: "SENT", api: { classification: "TIMEOUT", mutationOutcome: "UNKNOWN" }, operation: { state: "REMOTE_OUTCOME_UNKNOWN" } });
    expect((await f.send()).sc.outcome).toBe("REFUSED");
    expect(f.api.requests).toHaveLength(1);
    const pasted = await f.paste(upsertResponse(f.op().payload.json));
    expect(pasted.sc.outcome, pasted.text).toBe("RECORDED");
    expect(f.op()).toMatchObject({ state: "MANUAL_RESPONSE_CONFIRMED", remote: { origin: "MANUAL_RESPONSE", outcome: "CONFIRMED" } });
    expect(f.api.requests).toHaveLength(1); // the paste sent nothing
    const g = await setup();
    g.api.reply(() => ({ status: 302, body: "", headers: { location: "http://127.0.0.1:1/elsewhere" } }));
    expect((await g.send()).sc).toMatchObject({ api: { classification: "REDIRECT_REJECTED", mutationOutcome: "UNKNOWN" }, operation: { state: "REMOTE_OUTCOME_UNKNOWN" } });
    expect(g.api.requests).toHaveLength(1);
  });

  it("AC-124 trusted approval: decline, cancel and an unticked box send nothing; the operation stays PREPARED; a later acceptance sends exactly once", async () => {
    const f = await setup({ answers: ["decline", "cancel", "untick", "accept"] });
    for (const outcome of ["declined", "cancelled", "accepted_unconfirmed"]) {
      const s = await f.send();
      expect(s.sc.outcome).toBe("REFUSED");
      expect(s.sc.reason).toContain(`(${outcome})`);
      expect(f.op().state).toBe("PREPARED");
    }
    expect(f.api.requests).toHaveLength(0);
    expect((await f.send()).sc.outcome).toBe("SENT");
    expect(f.api.requests).toHaveLength(1);
    expect(f.dialogs).toHaveLength(4);
  });

  it("AC-125 destination and owner policy: a non-allowlisted endpoint, an edited endpoint (superseded plan), disabled durable records and a disabled writer all refuse without any request", async () => {
    const f = await setup({ endpoint: () => "http://127.0.0.1:9/not-authorized" });
    const s = await f.send();
    expect(s.sc.reason).toMatch(/P6 .*allowlisted false/);
    expect(f.dialogs).toHaveLength(0);
    expect(f.api.requests).toHaveLength(0);
    const g = await setup();
    // Endpoint edit → a NEW plan supersedes the operation's plan: the old operation can never send.
    const edited = await call(g.h, "localization_prepare_payload_plan", { draftId: g.p.draftId, draftRevision: g.p.revision, brandIds: ["beymen", "network"], tags: ["atlas", "cop_locales"], workflowMode: "DIRECT_API_SUBMISSION", endpoint: `${g.api.url}?v=2` });
    expect(edited.isError, edited.text).toBe(false);
    expect((await g.send()).sc.reason).toMatch(/no longer current/);
    expect(g.api.requests).toHaveLength(0);
    const h = await setup({ activation: { stateDirectory: "DISABLED" } });
    expect((await h.send()).sc.reason).toMatch(/P7 Durable operation records/);
    expect(h.api.requests).toHaveLength(0);
    const w = await setup({ activation: { sourceWriter: "DISABLED" } });
    expect((await w.send()).sc.outcome).toBe("SENT");
    expect((await w.replace()).sc.reason).toMatch(/R4 Owner source-writer policy/);
    expect(read(w.repo, PD)).toBe(PD_CHANGED);
  });
});

describe("Activation: connectivity failure before sending (AC-131)", { timeout: 300_000 }, () => {
  it("AC-131 an unreachable destination (VPN down / connection refused) after host acceptance is reported as NOT_SENT — never as sent — with the VPN hint, the operation BLOCKED and no retry", async () => {
    const f = await setup();
    await f.api.close();
    const s = await f.send();
    expect(s.sc).toMatchObject({ outcome: "NOT_SENT", api: { classification: "NOT_SENT", mutationOutcome: "NOT_SENT", httpStatus: null }, operation: { state: "BLOCKED" } });
    expect(s.text).toMatch(/NOTHING WAS SENT/);
    expect(s.text).not.toMatch(/SENT once/);
    expect(s.text).toMatch(/VPN/);
    expect(f.dialogs).toHaveLength(1);
    expect((await f.send()).sc.outcome).toBe("REFUSED");
    expect(f.dialogs).toHaveLength(1);
  });
});

describe("Activation: manual export, stale sources, locks, write-ahead records (AC-126…AC-128)", { timeout: 300_000 }, () => {
  it("AC-126 manual export: exact JSON, wrong or failed responses rejected, a matching pasted response is host-confirmed (MANUAL_RESPONSE_CONFIRMED) without any request; replacement follows; nothing is sent", async () => {
    const f = await setup({ mode: "MANUAL_EXPORT" });
    expect((await f.paste(upsertResponse(f.op().payload.json))).sc.reason).toMatch(/export the operation's exact JSON first/);
    const exported = await call<{ json: string }>(f.h, "localization_get_operation_payload", { operationId: f.opId });
    expect(exported.content[0]?.text).toBe(f.op().payload.json);
    expect(f.op().state).toBe("EXPORTED");
    const foreign = JSON.stringify((JSON.parse(f.op().payload.json) as Array<{ key: string }>).map((r) => ({ ...r, key: `other.${r.key}` })));
    expect((await f.paste(upsertResponse(foreign))).sc.reason).toMatch(/contains none of this operation's records/);
    expect((await f.paste(upsertResponse(f.op().payload.json, { isSuccess: false }))).sc.reason).toMatch(/not a bulkupsert success response/);
    expect((await f.paste("not json")).sc.outcome).toBe("REFUSED");
    expect(f.dialogs).toHaveLength(0); // nothing reached the confirmation stage
    const ok = await f.paste(upsertResponse(f.op().payload.json));
    expect(ok.sc).toMatchObject({ outcome: "RECORDED", analysis: { outcome: "CONFIRMED" } });
    expect(f.dialogs[0]?.message).toContain("nothing is sent");
    expect(f.op()).toMatchObject({ state: "MANUAL_RESPONSE_CONFIRMED", remote: { origin: "MANUAL_RESPONSE" } });
    expect(f.api.requests).toHaveLength(0);
    expect((await f.replace()).sc.outcome).toBe("EXECUTED");
    expect(f.op().state).toBe("COMPLETED");
    expect((await call(f.h, "localization_get_operation_payload", { operationId: f.opId })).content[0]?.text).toBe(f.op().payload.json);
    expect(f.api.requests).toHaveLength(0);
  });

  it("AC-126 a pasted TR-only response (the owner example's shape) is recorded as a coverage limitation — REMOTE_PARTIAL, LANGUAGE_NOT_RETURNED, replacement blocked — and a later complete pasted response confirms it; nothing is sent", async () => {
    const f = await setup({ mode: "MANUAL_EXPORT" });
    await call(f.h, "localization_get_operation_payload", { operationId: f.opId });
    const trOnly = await f.paste(upsertResponse(f.op().payload.json, { languages: ["tr"] }));
    expect(trOnly.sc).toMatchObject({ outcome: "RECORDED", analysis: { outcome: "INCOMPLETE" } });
    expect(f.op()).toMatchObject({ state: "REMOTE_PARTIAL", remote: { outcome: "INCOMPLETE", origin: "MANUAL_RESPONSE" } });
    expect(new Set(f.op().remote.records.map((r) => r.state))).toEqual(new Set(["LANGUAGE_NOT_RETURNED"]));
    expect((await f.replace()).sc.outcome).toBe("REFUSED");
    expect(f.op().state).toBe("REMOTE_PARTIAL");
    const full = await f.paste(upsertResponse(f.op().payload.json, { reverse: true }));
    expect(full.sc).toMatchObject({ outcome: "RECORDED", analysis: { outcome: "CONFIRMED" } });
    expect(f.op().state).toBe("MANUAL_RESPONSE_CONFIRMED");
    expect(f.dialogs).toHaveLength(2);
    expect(f.api.requests).toHaveLength(0);
  });

  it("AC-127 a source change after a confirmed response blocks the stale replacement but keeps the API result and the JSON; nothing is re-sent", async () => {
    const f = await setup();
    await f.send();
    writeFileSync(join(f.repo.root, PD), `${PD_CHANGED}<!-- later edit -->\n`);
    const r = await f.replace();
    expect(r.sc.reason).toMatch(/stale source evidence/);
    expect(f.op()).toMatchObject({ state: "DIRECT_RESPONSE_CONFIRMED", sourceEvidence: "STALE", remote: { outcome: "CONFIRMED" } });
    expect(read(f.repo, PD)).toBe(`${PD_CHANGED}<!-- later edit -->\n`);
    expect((await call(f.h, "localization_get_operation_payload", { operationId: f.opId })).content[0]?.text).toBe(f.op().payload.json);
    expect(f.api.requests).toHaveLength(1);
  });

  it("AC-128 a cross-process lock held elsewhere refuses execution (never stolen); a failed write-ahead record sends nothing", async () => {
    const f = await setup();
    const dir = f.h.context.stateDir;
    if (!dir) throw new Error("state dir not open");
    const other = acquireStateLock(dir, f.op().identity.repository.commonDir, "another-process-operation", "SOURCE_REPLACEMENT");
    if (!other.ok) throw new Error("lock");
    expect((await f.send()).sc.reason).toMatch(/repository lock not acquired \(HELD/);
    expect(f.api.requests).toHaveLength(0);
    releaseStateLock(dir, f.op().identity.repository.commonDir, other.token);
    expect((await f.send()).sc.outcome).toBe("SENT");
    const g = await setup();
    const failing: ManifestStore = {
      durability: "DURABLE_STATE_DIRECTORY_TEST",
      save: (m) => {
        if (m.inProgress) throw new Error("synthetic disk full");
      },
      loadAll: () => [],
    };
    g.h.context.manifestStore = failing;
    expect((await g.send()).sc.reason).toMatch(/write-ahead operation record failed/);
    expect(g.op().state).toBe("BLOCKED");
    expect(g.api.requests).toHaveLength(0);
  });
});

describe("Activation: production writer (AC-129…AC-130)", { timeout: 400_000 }, () => {
  const confirmed = async (o: Parameters<typeof setup>[0] = {}) => {
    const f = await setup(o);
    expect((await f.send()).sc.operation?.state).toBe("DIRECT_RESPONSE_CONFIRMED");
    const cfg = f.h.context.loadedConfig.ok ? f.h.context.loadedConfig.config : (undefined as never);
    const run = (extra: Partial<Parameters<typeof replaceSource>[2]> = {}) =>
      replaceSource(executionEnv(f.h.context), f.opId, { replacementPlan: f.rp, root: f.repo.root, commonDir: join(f.repo.root, ".git"), maxFileBytes: cfg.scope.maxFileBytes, writerMode: "IN_PLACE", revalidate: async () => (await validateReplacementFully(f.h.context, cfg, f.rp)).map((x) => x.code), confirm: () => Promise.resolve({ ok: true as const }), ...extra });
    return { ...f, run };
  };

  it("AC-129 writer fault matrix (production executor): open, truncation, sync, post-write verification and partial byte faults are never success, never retried, never repaired; a crash between files is RECOVERY_REQUIRED with the next file untouched and an INTERRUPTED durable record", async () => {
    type Extra = Partial<Parameters<typeof replaceSource>[2]>;
    const cases: Array<{ name: string; extra: (f: Awaited<ReturnType<typeof confirmed>>) => Extra; state: string; outcome: string; inspection: string }> = [
      { name: "file open", extra: (f) => ({ writerHooks: { beforeOpen: () => chmodSync(join(f.repo.root, PD), 0o444) } }), state: "BLOCKED", outcome: "WRITE_FAILED", inspection: "MATCHES_ORIGINAL" },
      { name: "truncation", extra: () => ({ fsOverrides: { truncate: () => Promise.reject(new Error("synthetic EIO on truncate")) } }), state: "RECOVERY_REQUIRED", outcome: "WRITTEN_UNVERIFIED", inspection: "MATCHES_EXPECTED_RESULT" },
      { name: "sync", extra: () => ({ fsOverrides: { sync: () => Promise.reject(new Error("synthetic EIO on fsync")) } }), state: "RECOVERY_REQUIRED", outcome: "WRITTEN_UNVERIFIED", inspection: "MATCHES_EXPECTED_RESULT" },
      { name: "post-write verification", extra: (f) => ({ writerHooks: { beforeReadBack: () => writeFileSync(join(f.repo.root, PD), `${readFileSync(join(f.repo.root, PD), "utf8")}<!-- concurrent editor -->\n`) } }), state: "RECOVERY_REQUIRED", outcome: "WRITTEN_UNVERIFIED", inspection: "MATCHES_NEITHER" },
      {
        name: "partial byte write",
        extra: () => ({
          fsOverrides: {
            write: async (handle) => {
              await handle.write(Buffer.from("XXXX"), 0, 4, 0);
              throw new Error("synthetic short write");
            },
          },
        }),
        state: "RECOVERY_REQUIRED",
        outcome: "WRITE_FAILED_CONTENT_UNKNOWN",
        inspection: "MATCHES_NEITHER",
      },
    ];
    for (const c of cases) {
      const f = await confirmed();
      const r = await f.run(c.extra(f));
      chmodSync(join(f.repo.root, PD), 0o644);
      expect(r.ok, c.name).toBe(true);
      expect(f.op().state, c.name).toBe(c.state);
      expect(f.op().replacement?.files[0]?.outcome, c.name).toBe(c.outcome);
      const ins = await call<{ files: Array<{ classification: string }> }>(f.h, "localization_inspect_recovery", { operationId: f.opId });
      expect(ins.sc.files[0]?.classification, c.name).toBe(c.inspection);
      expect((await f.run()).ok, `${c.name}: never restarted`).toBe(false);
      expect(f.api.requests, `${c.name}: never re-sent`).toHaveLength(1);
    }
    const g = await confirmed({ withCard: true });
    const crashCopy = makeTempDir("lmcp-crash-");
    await g.run({
      writerHooks: {
        afterFileOutcome: (o) => {
          if (o.path !== PD) return;
          cpSync(join(g.stateRoot, "operations"), crashCopy, { recursive: true }); // what the disk held at the crash
          throw new Error("simulated process crash between files");
        },
      },
    });
    expect(g.op().state).toBe("RECOVERY_REQUIRED");
    expect(read(g.repo, CARD)).toBe(C.PROMO_CARD);
    const store = createDurableManifestStore({ root: crashCopy, operations: crashCopy, locks: crashCopy });
    expect(classifyStoredManifests(store).find((x) => x.key === g.opId)).toMatchObject({ status: "INTERRUPTED", recoveryState: "RECOVERY_REQUIRED" });
  });

  it("AC-130 ATOMIC_SAME_DIRECTORY is refused before any modification (it would silently discard extended attributes, ACLs and file flags this server cannot inspect): R4 blocked, no dialog, no temporary file, file and inode unchanged, response kept, health reports the refusal", async () => {
    const f = await setup({ withCard: true, activation: { sourceWriter: "ATOMIC_SAME_DIRECTORY" } });
    expect((await f.send()).sc.outcome).toBe("SENT");
    const before = snapshotRepo(f.repo.root);
    const ino = statSync(join(f.repo.root, PD)).ino;
    const r = await f.replace();
    expect(r.sc.outcome).toBe("REFUSED");
    expect(r.sc.reason).toMatch(/R4 .*ATOMIC_SAME_DIRECTORY is refused before any modification.*extended attributes, ACLs and file flags/);
    expect(f.dialogs).toHaveLength(1); // only the POST dialog; no replacement dialog, no authorization issued
    expect(f.op()).toMatchObject({ state: "DIRECT_RESPONSE_CONFIRMED", remote: { outcome: "CONFIRMED" } });
    expect(f.op().replacement).toBeNull();
    expect(snapshotRepo(f.repo.root)).toEqual(before);
    expect(statSync(join(f.repo.root, PD)).ino).toBe(ino);
    for (const d of ["app/components/product", "app/components/promo"]) expect(readdirSync(join(f.repo.root, d)).filter((n) => n.includes(".lmcp-"))).toEqual([]);
    const h = await call<{ mutations: { sourceReplacement: string } }>(f.h, "localization_health", {});
    expect(h.sc.mutations.sourceReplacement).toBe("disabled");
    expect(h.text).toMatch(/source replacement REFUSED \(ATOMIC_SAME_DIRECTORY cannot preserve file metadata; use IN_PLACE\)/);
    // Defense in depth: the executor and the writer refuse the atomic mode on their own, before revalidation or authorization.
    let revalidated = false;
    const direct = await replaceSource(executionEnv(f.h.context), f.opId, { replacementPlan: f.rp, root: f.repo.root, commonDir: join(f.repo.root, ".git"), maxFileBytes: 1_000_000, writerMode: "ATOMIC_SAME_DIRECTORY", revalidate: () => { revalidated = true; return Promise.resolve([]); }, confirm: () => Promise.reject(new Error("no dialog expected")) });
    expect(direct).toMatchObject({ ok: false, reason: expect.stringMatching(/refused before any modification/) as unknown });
    expect(revalidated).toBe(false);
    const w = await executeReplacementPlan(f.rp, { root: f.repo.root, commonDir: join(f.repo.root, ".git"), maxFileBytes: 1_000_000, mode: "ATOMIC_SAME_DIRECTORY", revalidate: () => { revalidated = true; return Promise.resolve([]); }, authorize: () => { throw new Error("authorization must not be consumed"); } });
    expect(w).toMatchObject({ status: "FAILED_BEFORE_WRITE", stage: "ELIGIBILITY" });
    expect(w.files.every((x) => x.outcome === "NOT_ATTEMPTED")).toBe(true);
    expect(revalidated).toBe(false);
    expect(snapshotRepo(f.repo.root)).toEqual(before);
  });

  it.skipIf(process.platform !== "darwin")("AC-130 IN_PLACE keeps the same file and therefore its metadata: permissions, owner, group, an extended attribute and an ACL entry are unchanged after the replacement (macOS)", async () => {
    const f = await setup({ withCard: true, activation: { sourceWriter: "IN_PLACE" } });
    const abs = join(f.repo.root, PD);
    chmodSync(abs, 0o640);
    execFileSync("xattr", ["-w", "com.localization-mcp.test", "kept", abs]);
    execFileSync("chmod", ["+a", "everyone allow readattr", abs]);
    const acl = (): string => execFileSync("ls", ["-le", abs], { encoding: "utf8" }).split("\n").slice(1).join("\n");
    const aclBefore = acl();
    expect(aclBefore).toMatch(/everyone allow readattr/);
    const st0 = statSync(abs);
    expect((await f.send()).sc.outcome).toBe("SENT");
    const r = await f.replace();
    expect(r.sc.outcome, r.text).toBe("EXECUTED");
    expect(read(f.repo, PD)).toContain("{{ t('productDetail.delivery.freeShipping') }}");
    const st1 = statSync(abs);
    expect({ ino: st1.ino, mode: st1.mode & 0o7777, uid: st1.uid, gid: st1.gid }).toEqual({ ino: st0.ino, mode: 0o640, uid: st0.uid, gid: st0.gid });
    expect(execFileSync("xattr", ["-p", "com.localization-mcp.test", abs], { encoding: "utf8" }).trim()).toBe("kept");
    expect(acl()).toBe(aclBefore);
  });
});
