import { createHash } from "node:crypto";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createGitRunner } from "../../src/git/git-runner.js";
import { classifyStoredManifests, createManifestStore } from "../../src/operation/manifest.js";
import { applyReconciliation } from "../../src/operation/lifecycle.js";
import type { RemoteReadback } from "../../src/operation/reconcile.js";
import { inspectRecovery } from "../../src/operation/recovery.js";
import type { LocalizationOperation } from "../../src/operation/store.js";
import { runDirectSubmissionSynthetic, runSourceReplacementSynthetic, type Harness } from "../../src/operation/synthetic-executor.js";
import { createExecutionAuthorizationStore } from "../../src/review/authorization.js";
import { validateReplacementFully } from "../../src/tools/source-diff.js";
import { connectHarness } from "../helpers/harness.js";
import * as C from "../helpers/replace-cases.js";
import { call, pipeline, prepareDiff, replaceRepo, REPLACE_BASELINE } from "../helpers/replace-fixture.js";
import { json, scriptedTransport, SYNTHETIC_CONTRACT } from "../helpers/synthetic-api.js";
import { isolatedGitHome, snapshotRepo, type FixtureRepo } from "../helpers/temp-repo.js";
import { blockedAttempts } from "../setup/network-guard.js";

/**
 * PHASE 09 synthetic lifecycle harness. Production tools prepare and report operations; the TEST-ONLY synthetic
 * executor drives submission (injected transport + SYNTHETIC contract) and replacement (PHASE 08 writer) with
 * test-granted single-use authorizations and synthetic read-backs. Every such operation is SYNTHETIC_TEST and never
 * production-eligible. Repositories are temporary synthetic fixtures.
 */

const git = createGitRunner({ env: { ...process.env, HOME: isolatedGitHome() } });
const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});
const sha = (b: Buffer | string): string => createHash("sha256").update(b).digest("hex");
const PD = "app/components/product/ProductDetail.vue";
const CARD = "app/components/promo/PromoCard.vue";
const DEST = "https://l10n.example.invalid/api/bulkupsert";
const KEYS: Record<string, [string, string]> = { "Ücretsiz Kargo": ["productDetail.delivery.freeShipping", "Free Shipping"], Keşfet: ["productDetail.actions.discover", "Discover"], "Ürün Ara": ["productDetail.search.placeholder", "Search products"] };
const PD_CHANGED = (REPLACE_BASELINE[PD] as string).replace("    <p>Ürün Açıklaması</p>\n", '    <p>Ürün Açıklaması</p>\n    <p>Ücretsiz Kargo</p>\n    <button>Keşfet</button>\n    <input placeholder="Ürün Ara">\n');

interface OpOut {
  code?: string;
  operation: { operationId: string; state: string; evidenceClass: string; remote: { expected: number; verified: number; failed: number; conflicts: number; unresolved: number; productionEligible: boolean }; replacement: { status: string; written: number; failed: number; notAttempted: number }; recoveryRequired: boolean };
}

async function setup(options: { withCard?: boolean; mode?: "DIRECT_API_SUBMISSION" | "MANUAL_EXPORT" } = {}) {
  const h = await connectHarness({ git, config: {} });
  cleanups.push(h.close);
  const repo = replaceRepo();
  cleanups.push(repo.cleanup);
  repo.write(PD, PD_CHANGED);
  if (options.withCard) repo.write(CARD, C.PROMO_CARD);
  const p = await pipeline(h, repo, (tr, comp, i) => (comp === "ProductDetail" ? (KEYS[tr] as [string, string]) : C.keyFor(tr, comp, i)));
  const mode = options.mode ?? "DIRECT_API_SUBMISSION";
  const plan = (await call<{ plan: { planId: string; fingerprint: string } }>(h, "localization_prepare_payload_plan", { draftId: p.draftId, draftRevision: p.revision, brandIds: ["beymen", "network"], tags: ["atlas"], workflowMode: mode, ...(mode === "DIRECT_API_SUBMISSION" ? { endpoint: DEST } : {}) })).sc.plan;
  const diff = (await prepareDiff(h, plan)).sc.replacementPlan;
  const prepared = await call<OpOut>(h, "localization_prepare_operation", { planId: plan.planId, expectedFingerprint: plan.fingerprint, replacementPlanId: diff.replacementPlanId, expectedReplacementFingerprint: diff.fingerprint });
  expect(prepared.isError, prepared.text).toBe(false);
  const opId = prepared.sc.operation.operationId;
  const op = (): LocalizationOperation => {
    const f = h.context.operationStore.lookup(opId);
    if (!f.ok) throw new Error("operation gone");
    return f.operation;
  };
  const rpFound = h.context.replacementStore.lookup(diff.replacementPlanId);
  if (!rpFound.ok) throw new Error("replacement plan gone");
  const rp = rpFound.plan;
  const config = h.context.loadedConfig.ok ? h.context.loadedConfig.config : (undefined as never);
  const backing = new Map<string, string>();
  const harness: Harness = { store: h.context.operationStore, coordinator: h.context.coordinator, manifests: createManifestStore(backing, "SIMULATED_DURABLE_TEST") };
  // TEST-ONLY single-use authorizations with distinct purposes.
  const auth = createExecutionAuthorizationStore({ ttlMs: 60_000 });
  const apiBinding = { purpose: "API_SUBMISSION" as const, sessionId: opId, planFingerprint: plan.fingerprint, bindingDigest: `${op().payload.sha256}|${DEST}`, sourcePatchId: rp.fingerprint, apiContractEvidenceDigest: "synthetic-test-only" };
  const srcBinding = { ...apiBinding, purpose: "SOURCE_REPLACEMENT" as const, bindingDigest: rp.fingerprint };
  auth.grant(apiBinding, { status: "READY" });
  auth.grant(srcBinding, { status: "READY" });
  const authorizeApi = () => (auth.consume(apiBinding) ? { ok: true as const } : { ok: false as const, reason: "no valid API_SUBMISSION authorization" });
  const authorizeSrc = () => (auth.consume(srcBinding) ? { ok: true as const } : { ok: false as const, reason: "no valid SOURCE_REPLACEMENT authorization" });
  /** Synthetic read-back: every record present, created by THIS body, exact values — with per-record overrides. */
  const readback = (over: (r: RemoteReadback["rows"][number]) => RemoteReadback["rows"][number] | null = (r) => r, createOnly = true): RemoteReadback => ({
    provenance: "SYNTHETIC_TEST",
    createOnly,
    rows: op().payload.records.flatMap((r) => {
      const row = over({ key: r.key, tenantId: r.tenantId, storeId: r.storeId, state: "PRESENT", tr: r.tr, en: r.en, createdByRequestSha256: op().payload.sha256, createdByReceipt: op().submission?.receipt ?? null, preExisting: false });
      return row ? [row] : [];
    }),
  });
  const absent = (): RemoteReadback => ({ provenance: "SYNTHETIC_TEST", createOnly: true, rows: op().payload.records.map((r) => ({ key: r.key, tenantId: r.tenantId, storeId: r.storeId, state: "ABSENT", tr: null, en: null, createdByRequestSha256: null, createdByReceipt: null, preExisting: null })) });
  const created = () => scriptedTransport((req) => ({ kind: "response", status: 200, finalUrl: req.url, body: json({ receipt: `rcpt-${opId}`, results: op().payload.records.map((r) => ({ key: r.key, tenantId: r.tenantId, storeId: r.storeId, result: "CREATED" })) }) }));
  const submit = (transport: ReturnType<typeof scriptedTransport>["transport"], after: () => Promise<RemoteReadback | null>, extra: Partial<Parameters<typeof runDirectSubmissionSynthetic>[2]> = {}) =>
    runDirectSubmissionSynthetic(harness, opId, { transport, contract: SYNTHETIC_CONTRACT, createOnlyEstablished: true, destinationCanonical: DEST, authorize: authorizeApi, preCheck: () => Promise.resolve(absent()), readBack: after, timeoutMs: 2_000, maxResponseBytes: 65_536, ...extra });
  const replace = (extra: Partial<Parameters<typeof runSourceReplacementSynthetic>[2]> = {}) =>
    runSourceReplacementSynthetic(harness, opId, { replacementPlan: rp, root: repo.root, commonDir: join(repo.root, ".git"), maxFileBytes: config.scope.maxFileBytes, revalidate: () => validateReplacementFully(h.context, config, rp), authorize: authorizeSrc, ...extra });
  return { h, repo, p, plan, rp, opId, op, harness, backing, readback, created, submit, replace, authorizeApi, authorizeSrc };
}
const status = (f: { h: Awaited<ReturnType<typeof connectHarness>>; opId: string }) => call<OpOut & { records: Array<{ key: string; tenantId: number; storeId: number; state: string }>; executionGate: { blockers: string[] } }>(f.h, "localization_get_operation_status", { operationId: f.opId });
const read = (repo: FixtureRepo, rel: string): string => readFileSync(join(repo.root, rel), "utf8");

describe("PHASE 09 synthetic localization lifecycle (AC-088…AC-095)", { timeout: 150_000 }, () => {
  it("AC-088 fully successful synthetic operation: one submission, every record verified, source replaced, Git untouched, exact JSON retained — never production-eligible", async () => {
    const f = await setup({ withCard: true });
    const before = snapshotRepo(f.repo.root);
    const t = f.created();
    const s1 = await f.submit(t.transport, () => Promise.resolve(f.readback()));
    expect(s1.ok).toBe(true);
    expect(t.calls).toHaveLength(1);
    expect(Buffer.from(t.calls[0]?.body ?? new Uint8Array()).toString("utf8")).toBe(f.op().payload.json);
    expect(f.op()).toMatchObject({ state: "REMOTE_VERIFIED", evidenceClass: "SYNTHETIC_TEST", remote: { outcome: "VERIFIED", provenance: "SYNTHETIC_TEST", productionEligible: false } });
    const r = await f.replace();
    expect(r.ok).toBe(true);
    expect(f.op()).toMatchObject({ state: "COMPLETED", replacement: { status: "COMPLETE", gitMetadataUnchanged: true } });
    expect(f.op().history.map((x) => x.to)).toEqual(["SUBMISSION_IN_PROGRESS", "AWAITING_REMOTE_VERIFICATION", "REMOTE_VERIFIED", "AWAITING_REPLACEMENT_APPROVAL", "REPLACEMENT_IN_PROGRESS", "COMPLETED"]);
    // Exact source results: new expressions present, existing expressions and unselected text unchanged, unrelated bytes unchanged.
    expect(read(f.repo, PD)).toContain("<p>{{ t('productDetail.delivery.freeShipping') }}</p>");
    expect(read(f.repo, PD)).toContain("<h2>{{ t('productDetail.info.title') }}</h2>\n    <p>Ürün Açıklaması</p>");
    expect(read(f.repo, CARD)).toContain("<span>{{ t('promoCard.badge.label') }}</span>");
    for (const file of f.rp.files) expect(sha(readFileSync(join(f.repo.root, file.path)))).toBe(file.afterSha256);
    const after = snapshotRepo(f.repo.root);
    expect(Object.keys(after).filter((k) => after[k] !== before[k]).sort()).toEqual([PD, CARD]);
    // Status tool: COMPLETED, synthetic, every record verified, production gate still BLOCKED (R3 never satisfied by synthetic evidence).
    const st = await status(f);
    expect(st.sc.operation).toMatchObject({ state: "COMPLETED", evidenceClass: "SYNTHETIC_TEST", remote: { expected: 24, verified: 24, productionEligible: false }, replacement: { status: "COMPLETE", written: 2 } });
    expect(st.sc.executionGate.blockers.join(" ")).toMatch(/R3 .*no remote creation evidence/);
    // The exact JSON is retained after the expected source changes (original scope and extraction are stale now).
    const payload = await call<{ json: string; payloadSha256: string; historical: boolean; authorization: string }>(f.h, "localization_get_operation_payload", { operationId: f.opId });
    expect(payload.content[0]?.text).toBe(f.op().payload.json);
    expect(sha(payload.sc.json)).toBe(f.plan && payload.sc.payloadSha256);
    expect(payload.sc).toMatchObject({ historical: true, authorization: "none" });
    expect(f.op().state).toBe("COMPLETED"); // an export of a historical payload changes nothing
    // A completed operation never authorizes anything again.
    expect((await f.replace()).ok).toBe(false);
    expect((await f.submit(f.created().transport, () => Promise.resolve(null))).ok).toBe(false);
    expect(blockedAttempts).toEqual([]);
  });

  it("AC-089 partial remote success (3 keys × Beymen + Network = 6 records, 4 verified): all six recorded, never complete, no replacement, no retry, no residual request", async () => {
    const f = await setup();
    const t = f.created();
    let n = 0;
    await f.submit(t.transport, () => Promise.resolve(f.readback((r) => (r.tenantId === 2 && ++n <= 2 ? { ...r, state: "ABSENT", tr: null, en: null, createdByRequestSha256: null } : r))));
    expect(f.op()).toMatchObject({ state: "REMOTE_PARTIAL" });
    const st = await status(f);
    expect(st.sc.operation.remote).toMatchObject({ expected: 6, verified: 4, failed: 2 });
    expect(st.sc.records.map((r) => `${r.key}@${r.tenantId}/${r.storeId}:${r.state}`)).toEqual([
      "productDetail.delivery.freeShipping@1/1:VALUES_VERIFIED",
      "productDetail.delivery.freeShipping@2/3:MISSING_AFTER_SUBMISSION",
      "productDetail.actions.discover@1/1:VALUES_VERIFIED",
      "productDetail.actions.discover@2/3:MISSING_AFTER_SUBMISSION",
      "productDetail.search.placeholder@1/1:VALUES_VERIFIED",
      "productDetail.search.placeholder@2/3:VALUES_VERIFIED",
    ]);
    expect(await f.replace()).toMatchObject({ ok: false });
    expect(t.calls).toHaveLength(1);
    expect((await f.submit(f.created().transport, () => Promise.resolve(null))).ok).toBe(false);
    // Exact JSON still available after the partial failure.
    expect((await call(f.h, "localization_get_operation_payload", { operationId: f.opId })).content[0]?.text).toBe(f.op().payload.json);
  });

  it("AC-090 unknown remote outcome: timeout → REMOTE_OUTCOME_UNKNOWN, no retry, original identity kept; only later complete verification resolves it", async () => {
    const f = await setup();
    const t = await import("../helpers/synthetic-api.js").then((m) => m.scriptedTransport(() => "HANG"));
    await f.submit(t.transport, () => Promise.resolve(f.readback((r) => ({ ...r, state: "UNKNOWN" }))), { timeoutMs: 150 });
    expect(f.op()).toMatchObject({ state: "REMOTE_OUTCOME_UNKNOWN", submission: { classification: "TIMEOUT", mutationOutcome: "UNKNOWN" } });
    expect(t.calls).toHaveLength(1);
    expect((await f.submit(f.created().transport, () => Promise.resolve(null))).ok).toBe(false); // never resent
    expect(f.op().submissionAttempted).toBe(true);
    // HTTP-like success without attributable creation stays UNKNOWN (matching values are not proof).
    applyReconciliation(f.h.context.operationStore, f.op(), f.readback((r) => ({ ...r, createdByRequestSha256: null })));
    expect(f.op().state).toBe("REMOTE_OUTCOME_UNKNOWN");
    // PHASE 10 (defect D1): even a complete, exact read-back naming the same BODY HASH does not resolve it — the timed-out
    // attempt has no receipt, and identical bytes may come from another submission. It stays unresolved (manual reconciliation).
    applyReconciliation(f.h.context.operationStore, f.op(), f.readback());
    expect(f.op()).toMatchObject({ state: "REMOTE_OUTCOME_UNKNOWN", evidenceClass: "SYNTHETIC_TEST", remote: { outcome: "UNKNOWN" } });
    expect(f.op().remote.records.every((r) => r.state === "UNKNOWN_OUTCOME" && /no submission receipt/.test(r.detail))).toBe(true);
  });

  it("AC-091 conflicts block without any request; HTTP success without verified creation is never complete; caller claims are not accepted", async () => {
    const f = await setup();
    const t = f.created();
    await f.submit(t.transport, () => Promise.resolve(null), { preCheck: () => Promise.resolve({ ...f.readback(), rows: f.readback().rows.map((r, i) => (i === 0 ? { ...r, state: "PRESENT" as const } : { ...r, state: "ABSENT" as const })) }) });
    expect(f.op()).toMatchObject({ state: "REMOTE_CONFLICT" });
    expect(t.calls).toHaveLength(0);
    expect((await status(f)).sc.operation.remote.conflicts).toBe(1);

    const g = await setup();
    const ok200 = g.created();
    await g.submit(ok200.transport, () => Promise.resolve(g.readback((r) => ({ ...r, createdByRequestSha256: null }))));
    expect(g.op().state).toBe("REMOTE_OUTCOME_UNKNOWN");
    // No tool accepts a state, a success flag or remote results.
    for (const extra of [{ state: "REMOTE_VERIFIED" }, { verified: true }, { remoteResults: [] }, { authorization: "x" }]) {
      expect((await call(g.h, "localization_get_operation_status", { operationId: g.opId, ...extra })).isError).toBe(true);
    }
    expect(g.op().state).toBe("REMOTE_OUTCOME_UNKNOWN");
  });

  it("AC-092 manual export: exact JSON, no duplicate direct submission, unverifiable in production, verifiable only by (synthetic) read-back of the original payload", async () => {
    const f = await setup({ mode: "MANUAL_EXPORT" });
    const exp = await call<{ json: string; historical: boolean; operation: { state: string } }>(f.h, "localization_get_operation_payload", { operationId: f.opId });
    expect(exp.sc).toMatchObject({ historical: false, operation: { state: "EXPORTED" } });
    expect(exp.content[0]?.text).toBe(f.op().payload.json);
    // The developer submits it elsewhere; the MCP never submits it again.
    expect(await f.submit(f.created().transport, () => Promise.resolve(null))).toMatchObject({ ok: false });
    // Production refresh: no read-back contract → UNSUPPORTED; waiting, never verified, replacement impossible.
    const st = await call<OpOut & { records: Array<{ state: string }> }>(f.h, "localization_get_operation_status", { operationId: f.opId, refresh: true });
    expect(st.sc.operation.state).toBe("AWAITING_REMOTE_VERIFICATION");
    expect(new Set(st.sc.records.map((r) => r.state))).toEqual(new Set(["UNSUPPORTED_VERIFICATION"]));
    expect(await f.replace()).toMatchObject({ ok: false });
    // PHASE 10 (defect D1): a (synthetic) read-back naming the same body hash cannot attribute creation to THIS operation —
    // the exported bytes may have been submitted by anyone, any number of times. Never verified, replacement stays impossible.
    applyReconciliation(f.h.context.operationStore, f.op(), f.readback());
    expect(f.op()).toMatchObject({ state: "REMOTE_OUTCOME_UNKNOWN", evidenceClass: "SYNTHETIC_TEST", submissionAttempted: false, remote: { outcome: "UNKNOWN" } });
    expect(f.op().remote.records.filter((r) => r.state === "VALUES_VERIFIED")).toHaveLength(0);
    expect(await f.replace()).toMatchObject({ ok: false });
  });

  it("AC-093 partial and torn source writes → RECOVERY_REQUIRED with exact per-file outcomes; read-only recovery inspection; no rollback, no retry; JSON retained", async () => {
    const f = await setup({ withCard: true });
    await f.submit(f.created().transport, () => Promise.resolve(f.readback()));
    let n = 0;
    const r = await f.replace({ fsOverrides: { write: async (handle, bytes) => {
      if (++n === 2) throw new Error("synthetic disk full");
      await handle.write(bytes, 0, bytes.length, 0);
    } } });
    expect(r.ok).toBe(true);
    expect(f.op()).toMatchObject({ state: "RECOVERY_REQUIRED", replacement: { status: "PARTIAL" } });
    expect(f.op().replacement?.files.map((x) => [x.path, x.outcome])).toEqual([[PD, "WRITTEN_VERIFIED"], [CARD, "WRITE_FAILED"]]);
    const ins = await call<{ files: Array<{ path: string; classification: string; executionOutcome: string }>; manualInterventionRequired: boolean; automaticRecovery: string }>(f.h, "localization_inspect_recovery", { operationId: f.opId });
    expect(ins.sc.files.map((x) => [x.path, x.classification, x.executionOutcome])).toEqual([[PD, "MATCHES_EXPECTED_RESULT", "WRITTEN_VERIFIED"], [CARD, "MATCHES_ORIGINAL", "WRITE_FAILED"]]);
    expect(ins.sc).toMatchObject({ manualInterventionRequired: false, automaticRecovery: "NOT_AVAILABLE" });
    expect(read(f.repo, CARD)).toBe(C.PROMO_CARD);
    expect((await f.replace()).ok).toBe(false); // never retried
    expect((await call(f.h, "localization_get_operation_payload", { operationId: f.opId })).content[0]?.text).toBe(f.op().payload.json);

    const g = await setup({ withCard: true });
    await g.submit(g.created().transport, () => Promise.resolve(g.readback()));
    await g.replace({ fsOverrides: { write: async (handle) => {
      await handle.write(Buffer.from("XXXX"), 0, 4, 0);
      throw new Error("synthetic short write");
    } } });
    expect(g.op().state).toBe("RECOVERY_REQUIRED");
    const torn = await call<{ files: Array<{ classification: string; manualAction: string }>; manualInterventionRequired: boolean }>(g.h, "localization_inspect_recovery", { operationId: g.opId });
    expect(torn.sc.files[0]).toMatchObject({ classification: "MATCHES_NEITHER" });
    expect(torn.sc.files[0]?.manualAction).toMatch(/MANUAL INTERVENTION REQUIRED/);
    expect(torn.sc.manualInterventionRequired).toBe(true);
    expect(read(g.repo, PD).startsWith("XXXX")).toBe(true); // nothing restored or rewritten
  });

  it("AC-094 interrupted operations are recognized from the manifest; corrupt manifests are reported, never trusted", async () => {
    const f = await setup({ withCard: true });
    await f.submit(f.created().transport, () => Promise.resolve(f.readback()));
    let diskAtCrash = new Map<string, string>();
    const r = await f.replace({ writerHooks: { beforeFileWrite: (path) => {
      if (path !== CARD) return;
      diskAtCrash = new Map(f.backing); // what a durable store would hold if the process died here
      throw new Error("simulated process crash");
    } } });
    expect(r.ok).toBe(true);
    expect(f.op().state).toBe("RECOVERY_REQUIRED");
    // Simulated restart: a fresh store over the records that existed at the crash.
    diskAtCrash.set("corrupt", '{"sha256":"00","manifest":"{}"}');
    diskAtCrash.set("tampered", diskAtCrash.get(f.opId)?.replace("REPLACEMENT_IN_PROGRESS", "COMPLETED") ?? "");
    const classified = classifyStoredManifests(createManifestStore(diskAtCrash, "SIMULATED_DURABLE_TEST"));
    const own = classified.find((c) => c.key === f.opId);
    expect(own).toMatchObject({ status: "INTERRUPTED", recoveryState: "RECOVERY_REQUIRED" });
    if (own?.status !== "INTERRUPTED") throw new Error("not interrupted");
    expect(own.manifest.files.map((x) => [x.path, x.outcome])).toEqual([[PD, "WRITTEN_VERIFIED"], [CARD, "NOT_ATTEMPTED"]]);
    expect(JSON.stringify(own.manifest)).not.toContain("Ücretsiz Kargo"); // no localization values in the manifest
    expect(classified.find((c) => c.key === "corrupt")).toMatchObject({ status: "CORRUPT", reason: "CHECKSUM_MISMATCH" });
    expect(classified.find((c) => c.key === "tampered")).toMatchObject({ status: "CORRUPT", reason: "CHECKSUM_MISMATCH" });
    const ins = await inspectRecovery(own.manifest.repository.root, own.manifest.files, 1_000_000);
    expect(ins.files.map((x) => x.classification)).toEqual(["MATCHES_EXPECTED_RESULT", "MATCHES_ORIGINAL"]);
  });

  it("AC-095 repository coordination and authorization separation: busy repository refused, different repository independent, no stealing, lock released; external edits still detected; purposes never interchangeable", async () => {
    const f = await setup();
    await f.submit(f.created().transport, () => Promise.resolve(f.readback()));
    const key = f.op().identity.repository.commonDir;
    const other = f.h.context.coordinator.acquire(key, "00000000-0000-4000-8000-000000000000", "SOURCE_REPLACEMENT");
    expect(other.ok).toBe(true);
    expect(await f.replace()).toMatchObject({ ok: false, reason: expect.stringMatching(/repository busy/) as unknown });
    expect(f.h.context.coordinator.release(key, "wrong-token")).toBe(false);
    expect(f.h.context.coordinator.acquire("/another/repository/.git", "x", "API_SUBMISSION").ok).toBe(true);
    if (other.ok) expect(f.h.context.coordinator.release(key, other.token)).toBe(true);
    expect(f.op().state).toBe("REMOTE_VERIFIED");
    // An API_SUBMISSION authorization can never be used for a source write.
    expect(await f.replace({ authorize: f.authorizeApi })).toMatchObject({ ok: false });
    expect(f.op()).toMatchObject({ state: "AWAITING_REPLACEMENT_APPROVAL", replacementAttempted: false });
    expect(f.h.context.coordinator.holder(key)).toBeNull();
    // The MCP lock does not stop an external editor: the write boundary still detects it and never overwrites it.
    const ext = await f.replace({ writerHooks: { beforeOpen: () => void writeFileSync(join(f.repo.root, PD), PD_CHANGED.replace("Keşfet", "Editör")) } });
    expect(ext.ok).toBe(true);
    expect(f.op()).toMatchObject({ state: "BLOCKED" });
    expect(f.op().replacement?.files[0]?.outcome).toBe("NOT_WRITTEN_EXTERNAL_CHANGE");
    expect(read(f.repo, PD)).toContain("Editör");
    expect(f.h.context.coordinator.holder(key)).toBeNull();
  });
});

describe("PHASE 10 execution integrity (AC-105…AC-108)", { timeout: 400_000 }, () => {
  const failingManifests = (when: (m: Parameters<Harness["manifests"]["save"]>[0]) => boolean): Harness["manifests"] => ({
    durability: "SIMULATED_DURABLE_TEST",
    save(m) {
      if (when(m)) throw new Error("synthetic state-directory write failure");
    },
    loadAll: () => [],
  });
  const directDeps = (f: Awaited<ReturnType<typeof setup>>, transport: ReturnType<typeof scriptedTransport>["transport"]) => ({ transport, contract: SYNTHETIC_CONTRACT, createOnlyEstablished: true, destinationCanonical: DEST, authorize: () => ({ ok: true as const }), preCheck: () => Promise.resolve(f.readback((r) => ({ ...r, state: "ABSENT" }))), readBack: () => Promise.resolve(null), timeoutMs: 2_000, maxResponseBytes: 65_536 });
  const newOperation = async (f: Awaited<ReturnType<typeof setup>>, mode: "DIRECT_API_SUBMISSION" | "MANUAL_EXPORT") => {
    const plan = (await call<{ plan: { planId: string; fingerprint: string; sha256: string } }>(f.h, "localization_prepare_payload_plan", { draftId: f.p.draftId, draftRevision: f.p.revision, brandIds: ["beymen", "network"], tags: ["atlas"], workflowMode: mode, ...(mode === "DIRECT_API_SUBMISSION" ? { endpoint: DEST } : {}) })).sc.plan;
    const op = await call<OpOut>(f.h, "localization_prepare_operation", { planId: plan.planId, expectedFingerprint: plan.fingerprint });
    expect(op.isError, op.text).toBe(false);
    return { plan, operationId: op.sc.operation.operationId };
  };

  it("AC-105 an exported or submitted payload can never be submitted directly again — not through a new operation, a superseding plan or a direct state transition", async () => {
    const f = await setup({ mode: "MANUAL_EXPORT" });
    await call(f.h, "localization_get_operation_payload", { operationId: f.opId });
    expect(f.op().state).toBe("EXPORTED");
    // Same draft, brands and tags → identical body bytes in a NEW direct-submission plan (superseding the exported one).
    const b = await newOperation(f, "DIRECT_API_SUBMISSION");
    expect(b.plan.sha256).toBe(f.op().payload.sha256);
    expect(f.h.context.operationStore.transition(b.operationId, "SUBMISSION_IN_PROGRESS", { kind: "API_AUTHORIZATION_CONSUMED" })).toMatchObject({ ok: false, reason: expect.stringMatching(/already exported .*submitted manually/) as unknown });
    const t = scriptedTransport(() => ({ kind: "response", status: 200, finalUrl: DEST, body: json({}) }));
    const r = await runDirectSubmissionSynthetic(f.harness, b.operationId, directDeps(f, t.transport));
    expect(r.ok).toBe(true);
    expect(t.calls).toHaveLength(0);
    expect(f.h.context.operationStore.lookup(b.operationId)).toMatchObject({ ok: true, operation: { state: "BLOCKED", submissionAttempted: false, blockers: [expect.stringMatching(/exported/)] } });
    // The exported operation keeps its exact historical JSON, still never submittable.
    expect((await call(f.h, "localization_get_operation_payload", { operationId: f.opId })).content[0]?.text).toBe(f.op().payload.json);

    const g = await setup();
    await g.submit(g.created().transport, () => Promise.resolve(g.readback()));
    expect(g.op().state).toBe("REMOTE_VERIFIED");
    const c = await newOperation(g, "DIRECT_API_SUBMISSION");
    const t2 = scriptedTransport(() => ({ kind: "response", status: 200, finalUrl: DEST, body: json({}) }));
    await runDirectSubmissionSynthetic(g.harness, c.operationId, directDeps(g, t2.transport));
    expect(t2.calls).toHaveLength(0);
    expect(g.h.context.operationStore.lookup(c.operationId)).toMatchObject({ ok: true, operation: { state: "BLOCKED", blockers: [expect.stringMatching(/submitted/)] } });
    expect(g.h.context.operationStore.payloadUse(g.op().payload.sha256)).toEqual({ exportedBy: [], submittedBy: [g.opId] });
  });

  it("AC-106 replayed or unrelated creation evidence (same body bytes, foreign receipt) never verifies an operation or enables replacement", async () => {
    const f = await setup();
    const before = snapshotRepo(f.repo.root);
    await f.submit(f.created().transport, () => Promise.resolve(f.readback((r) => ({ ...r, createdByReceipt: "rcpt-replayed-from-elsewhere" }))));
    expect(f.op().submission?.receipt).toBe(`rcpt-${f.opId}`);
    expect(f.op()).toMatchObject({ state: "REMOTE_OUTCOME_UNKNOWN", remote: { outcome: "UNKNOWN" } });
    expect(f.op().remote.records.every((r) => r.state === "UNKNOWN_OUTCOME" && /DIFFERENT submission/.test(r.detail))).toBe(true);
    expect(await f.replace()).toMatchObject({ ok: false });
    expect(snapshotRepo(f.repo.root)).toEqual(before);
  });

  it("AC-107 write-ahead evidence: when the in-progress record cannot be saved nothing is sent or written; a failure between files stops before the next file", async () => {
    const f = await setup();
    f.harness.manifests = failingManifests((m) => m.inProgress !== null);
    const t = f.created();
    expect(await f.submit(t.transport, () => Promise.resolve(f.readback()))).toMatchObject({ ok: true });
    expect(t.calls).toHaveLength(0);
    expect(f.op()).toMatchObject({ state: "BLOCKED", submissionAttempted: true, submission: null, blockers: [expect.stringMatching(/could not be recorded before submission/)] });
    expect(await f.submit(f.created().transport, () => Promise.resolve(null))).toMatchObject({ ok: false });

    const g = await setup({ withCard: true });
    await g.submit(g.created().transport, () => Promise.resolve(g.readback()));
    const before = snapshotRepo(g.repo.root);
    g.harness.manifests = failingManifests((m) => m.inProgress !== null);
    expect(await g.replace()).toMatchObject({ ok: true });
    expect(g.op()).toMatchObject({ state: "BLOCKED", replacementAttempted: true, replacement: { status: "FAILED_BEFORE_WRITE" } });
    expect(snapshotRepo(g.repo.root)).toEqual(before);
    expect(await g.replace()).toMatchObject({ ok: false });

    const h = await setup({ withCard: true });
    await h.submit(h.created().transport, () => Promise.resolve(h.readback()));
    h.harness.manifests = failingManifests((m) => m.files.some((x) => x.outcome === "WRITTEN_VERIFIED"));
    await h.replace();
    expect(h.op().state).toBe("RECOVERY_REQUIRED");
    const ins = await call<{ files: Array<{ path: string; classification: string }> }>(h.h, "localization_inspect_recovery", { operationId: h.opId });
    expect(ins.sc.files.map((x) => [x.path, x.classification])).toEqual([[PD, "MATCHES_EXPECTED_RESULT"], [CARD, "MATCHES_ORIGINAL"]]);
    expect(read(h.repo, CARD)).toBe(C.PROMO_CARD);
  });

  it("AC-108 writer fault matrix: validation, open, truncation, sync and post-write verification failures are never success, never retried, never repaired", async () => {
    type Case = { name: string; extra: (f: Awaited<ReturnType<typeof setup>>) => Partial<Parameters<typeof runSourceReplacementSynthetic>[2]>; state: string; outcome: string | null; inspection: string };
    const cases: Case[] = [
      { name: "pre-write validation", extra: () => ({ revalidate: () => Promise.resolve([{ code: "SCOPE_STALE", detail: "synthetic change between stages" }]) }), state: "BLOCKED", outcome: null, inspection: "MATCHES_ORIGINAL" },
      { name: "file open", extra: (f) => ({ writerHooks: { beforeOpen: () => chmodSync(join(f.repo.root, PD), 0o444) } }), state: "BLOCKED", outcome: "WRITE_FAILED", inspection: "MATCHES_ORIGINAL" },
      { name: "truncation", extra: () => ({ fsOverrides: { truncate: () => Promise.reject(new Error("synthetic EIO on truncate")) } }), state: "RECOVERY_REQUIRED", outcome: "WRITTEN_UNVERIFIED", inspection: "MATCHES_EXPECTED_RESULT" },
      { name: "sync", extra: () => ({ fsOverrides: { sync: () => Promise.reject(new Error("synthetic EIO on fsync")) } }), state: "RECOVERY_REQUIRED", outcome: "WRITTEN_UNVERIFIED", inspection: "MATCHES_EXPECTED_RESULT" },
      { name: "post-write verification", extra: (f) => ({ writerHooks: { beforeReadBack: () => writeFileSync(join(f.repo.root, PD), `${readFileSync(join(f.repo.root, PD), "utf8")}<!-- concurrent editor -->\n`) } }), state: "RECOVERY_REQUIRED", outcome: "WRITTEN_UNVERIFIED", inspection: "MATCHES_NEITHER" },
    ];
    for (const c of cases) {
      const f = await setup();
      await f.submit(f.created().transport, () => Promise.resolve(f.readback()));
      const r = await f.replace(c.extra(f));
      chmodSync(join(f.repo.root, PD), 0o644);
      expect(r.ok, c.name).toBe(true);
      expect(f.op().state, c.name).toBe(c.state);
      expect(f.op().replacement?.files[0]?.outcome ?? null, c.name).toBe(c.outcome);
      const ins = await call<{ files: Array<{ classification: string }> }>(f.h, "localization_inspect_recovery", { operationId: f.opId });
      expect(ins.sc.files[0]?.classification, c.name).toBe(c.inspection);
      expect((await f.replace()).ok, `${c.name}: never restarted`).toBe(false);
      expect(f.op().history.filter((x) => x.to === "REPLACEMENT_IN_PROGRESS").length, c.name).toBeLessThanOrEqual(1);
    }
  });
});
