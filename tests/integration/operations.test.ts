import { readdirSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { createGitRunner } from "../../src/git/git-runner.js";
import { connectHarness } from "../helpers/harness.js";
import { call, pipeline, prepareDiff, replaceRepo, REPLACE_BASELINE } from "../helpers/replace-fixture.js";
import { isolatedGitHome, makeTempDir, snapshotRepo, type FixtureRepo } from "../helpers/temp-repo.js";
import { blockedAttempts } from "../setup/network-guard.js";

/**
 * PHASE 09 operation tools over MCP (production surface): records only — nothing is sent, written or authorized.
 */

const git = createGitRunner({ env: { ...process.env, HOME: isolatedGitHome() } });
const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});
type H = Awaited<ReturnType<typeof connectHarness>>;
const PD = "app/components/product/ProductDetail.vue";
const KEYS: Record<string, [string, string]> = { "Ücretsiz Kargo": ["productDetail.delivery.freeShipping", "Free Shipping"], Keşfet: ["productDetail.actions.discover", "Discover"], "Ürün Ara": ["productDetail.search.placeholder", "Search products"] };
const CHANGED = (REPLACE_BASELINE[PD] as string).replace("    <p>Ürün Açıklaması</p>\n", '    <p>Ürün Açıklaması</p>\n    <p>Ücretsiz Kargo</p>\n    <button>Keşfet</button>\n    <input placeholder="Ürün Ara">\n');
interface Op {
  code?: string;
  details?: { operationId?: string };
  operation: { operationId: string; state: string; brands: string[]; tags: string[]; replacementPlan: { files: number } | null; remote: { expected: number; outcome: string; productionEligible: boolean }; replacement: { status: string; affectedFiles: number }; sourceEvidence: string; blockers: string[] };
}

async function setup(homedir?: string) {
  const h = await connectHarness({ git, config: {}, ...(homedir ? { homedir } : {}) });
  cleanups.push(h.close);
  const repo = replaceRepo();
  cleanups.push(repo.cleanup);
  repo.write(PD, CHANGED);
  const p = await pipeline(h, repo, (tr) => KEYS[tr] as [string, string]);
  const diff = (await prepareDiff(h, p.plan)).sc.replacementPlan;
  const prepare = (args: Record<string, unknown> = {}) => call<Op>(h, "localization_prepare_operation", { planId: p.plan.planId, expectedFingerprint: p.plan.fingerprint, replacementPlanId: diff.replacementPlanId, expectedReplacementFingerprint: diff.fingerprint, ...args });
  return { h, repo, p, diff, prepare };
}
const status = (h: H, operationId: string, refresh = false) => call<Op & { records: Array<{ state: string }>; history: Array<{ to: string; evidence: string }> }>(h, "localization_get_operation_status", { operationId, refresh });
const payloadOf = (h: H, operationId: string) => call<Op & { json: string; payloadSha256: string; historical: boolean; historicalReason: string | null; authorization: string }>(h, "localization_get_operation_payload", { operationId });

describe("PHASE 09 operation tools (AC-096…AC-101)", { timeout: 150_000 }, () => {
  it("AC-096 an operation is prepared only from a CURRENT payload plan and its own current source diff, once per plan; identity is server-owned", async () => {
    const f = await setup();
    const before = snapshotRepo(f.repo.root);
    const op = await f.prepare();
    expect(op.isError, op.text).toBe(false);
    expect(op.sc.operation).toMatchObject({ state: "PREPARED", brands: ["beymen", "network"], tags: ["atlas"], replacementPlan: { files: 1 }, remote: { expected: 6, outcome: "NOT_SUBMITTED", origin: "NONE", confirmed: 0 }, replacement: { status: "NOT_STARTED", affectedFiles: 1 } });
    expect((await f.prepare()).sc).toMatchObject({ code: "OPERATION_EXISTS", details: { operationId: op.sc.operation.operationId } });
    expect((await call(f.h, "localization_prepare_operation", { planId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", expectedFingerprint: "x" })).sc).toMatchObject({ code: "PLAN_NOT_FOUND" });
    expect((await f.prepare({ expectedFingerprint: "wrong" })).sc).toMatchObject({ code: "PLAN_NOT_READY" });
    // A source diff of another payload plan cannot be bound; a superseded payload plan cannot be prepared.
    const plan2 = (await call<{ plan: { planId: string; fingerprint: string } }>(f.h, "localization_prepare_payload_plan", { draftId: f.p.draftId, draftRevision: f.p.revision, brandIds: ["beymen"] })).sc.plan;
    expect((await call(f.h, "localization_prepare_operation", { planId: plan2.planId, expectedFingerprint: plan2.fingerprint, replacementPlanId: f.diff.replacementPlanId, expectedReplacementFingerprint: f.diff.fingerprint })).sc).toMatchObject({ code: "PLAN_NOT_READY" });
    expect((await f.prepare()).sc).toMatchObject({ code: "PLAN_NOT_READY" });
    // Caller-provided state, identity or authorization are not part of the contract.
    for (const extra of [{ state: "REMOTE_VERIFIED" }, { operationId: op.sc.operation.operationId }, { authorized: true }, { json: "[]" }]) expect((await call(f.h, "localization_prepare_operation", { planId: plan2.planId, expectedFingerprint: plan2.fingerprint, ...extra })).isError).toBe(true);
    expect(snapshotRepo(f.repo.root)).toEqual(before);
    expect(blockedAttempts).toEqual([]);
  });

  it("AC-097 before export stale evidence makes the operation STALE; after export the payload record survives and only its source evidence is marked stale", async () => {
    const f = await setup();
    const a = (await f.prepare()).sc.operation.operationId;
    f.repo.write(PD, CHANGED.replace("Ücretsiz Kargo", "Ücretsiz Kargo!"));
    const s = await status(f.h, a, true);
    expect(s.sc.operation).toMatchObject({ state: "STALE" });
    expect(s.sc.history.at(-1)).toMatchObject({ to: "STALE", evidence: "EVIDENCE_STALE" });
    expect((await payloadOf(f.h, a)).sc).toMatchObject({ historical: true, operation: { state: "STALE" } }); // still inspectable, never exported anew

    const g = await setup();
    const b = (await g.prepare()).sc.operation.operationId;
    expect((await payloadOf(g.h, b)).sc.operation.state).toBe("EXPORTED");
    g.repo.write(PD, CHANGED.replace("Keşfet", "Keşfet!"));
    const t = await status(g.h, b, true);
    // Activation: an exported operation waits in EXPORTED for a pasted bulkupsert response (no read-back exists).
    expect(t.sc.operation).toMatchObject({ state: "EXPORTED", sourceEvidence: "STALE" });
    expect(t.sc.operation.blockers.join(" ")).toMatch(/source evidence changed after export/);
    expect(new Set(t.sc.records.map((r) => r.state))).toEqual(new Set(["NOT_SUBMITTED"]));
  });

  it("AC-098 exact JSON retained as a labelled historical payload after supersession; original brands and tags kept; bounded retention; nothing persisted", async () => {
    const home = makeTempDir("lmcp-op-home-");
    const f = await setup(home);
    const a = (await f.prepare()).sc.operation.operationId;
    const first = await payloadOf(f.h, a);
    expect(first.content[0]?.text).toBe(f.p.json);
    expect(first.sc).toMatchObject({ historical: false, authorization: "none" });
    // A newer payload plan (different tags) supersedes the old one; the retained payload is unchanged and labelled historical.
    await call(f.h, "localization_prepare_payload_plan", { draftId: f.p.draftId, draftRevision: f.p.revision, brandIds: ["beymen", "network"], tags: ["atlas", "cop_locales"] });
    const again = await payloadOf(f.h, a);
    expect(again.content[0]?.text).toBe(f.p.json);
    expect(again.sc.payloadSha256).toBe(f.p.plan.sha256);
    expect(again.sc).toMatchObject({ historical: true, operation: { brands: ["beymen", "network"], tags: ["atlas"] } });
    expect(again.sc.historicalReason).toMatch(/SUPERSEDED/);
    expect(again.content[1]?.text).toMatch(/HISTORICAL payload .*authorizes no request and no source change/);
    // Nothing was written to the user's home / config directory or the repository.
    const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`]));
    expect(walk(home)).toEqual([]);
    // Bounded retention: expired operations are gone (expiry reported, no regeneration).
    const short = await connectHarness({ git, config: { operations: { maxOperations: 1, ttlMs: 60_000 } } });
    cleanups.push(short.close);
    expect(short.context.operationStore.lookup(a)).toMatchObject({ ok: false, reason: "UNKNOWN_OPERATION" }); // per server process, in memory only
  });

  it("AC-099 read-only recovery inspection uses only the operation's own paths and hashes", async () => {
    const f = await setup();
    const a = (await f.prepare()).sc.operation.operationId;
    const ok = await call<{ files: Array<{ path: string; classification: string; executionOutcome: string }>; manualInterventionRequired: boolean; automaticRecovery: string }>(f.h, "localization_inspect_recovery", { operationId: a });
    expect(ok.sc.files).toEqual([expect.objectContaining({ path: PD, classification: "MATCHES_ORIGINAL", executionOutcome: "NOT_STARTED" })]);
    expect(ok.sc).toMatchObject({ manualInterventionRequired: false, automaticRecovery: "NOT_AVAILABLE" });
    f.repo.write(PD, "edited externally\n");
    const changed = await call<{ files: Array<{ classification: string }>; manualInterventionRequired: boolean }>(f.h, "localization_inspect_recovery", { operationId: a });
    expect(changed.sc).toMatchObject({ manualInterventionRequired: true, files: [{ classification: "MATCHES_NEITHER" }] });
    expect((await call(f.h, "localization_inspect_recovery", { operationId: a, path: "/etc/passwd" })).isError).toBe(true);
    expect((await call(f.h, "localization_inspect_recovery", { operationId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee" })).sc).toMatchObject({ code: "OPERATION_NOT_FOUND" });
  });

  it("AC-100 operations of different repositories are independent", async () => {
    const h = await connectHarness({ git, config: {} });
    cleanups.push(h.close);
    const repos: FixtureRepo[] = [replaceRepo({}, "shop-a"), replaceRepo({}, "shop-b")];
    const ids: string[] = [];
    for (const repo of repos) {
      cleanups.push(repo.cleanup);
      repo.write(PD, CHANGED);
      const p = await pipeline(h, repo, (tr) => KEYS[tr] as [string, string]);
      ids.push((await call<Op>(h, "localization_prepare_operation", { planId: p.plan.planId, expectedFingerprint: p.plan.fingerprint })).sc.operation.operationId);
    }
    (repos[0] as FixtureRepo).write(PD, "changed in A only\n");
    expect((await status(h, ids[0] as string, true)).sc.operation.state).toBe("STALE");
    expect((await status(h, ids[1] as string, true)).sc.operation.state).toBe("PREPARED");
    const opA = h.context.operationStore.lookup(ids[0] as string);
    const opB = h.context.operationStore.lookup(ids[1] as string);
    if (!opA.ok || !opB.ok) throw new Error("x");
    expect(opA.operation.identity.repository.commonDir).not.toBe(opB.operation.identity.repository.commonDir);
  });

  it("AC-101 the review shows the newest operation of its own plans; JSON export stays independent; production controls stay disabled", async () => {
    const h = await connectHarness({ git, config: {} });
    cleanups.push(h.close);
    const repo = replaceRepo();
    cleanups.push(repo.cleanup);
    repo.write(PD, CHANGED);
    const p = await pipeline(h, repo, (tr) => KEYS[tr] as [string, string]);
    type Rs = { reviewSessionId: string; plan: { planId: string; fingerprint: string; json: string } | null; operation: null | { operationId: string; state: string; currentPlan: boolean; remote: { expected: number; verified: number }; replacement: { status: string } }; operationCount: number; directSubmission: { enabled: boolean }; sourceReplacement: { enabled: boolean } };
    const open = await call<Rs>(h, "localization_open_review", { draftId: p.draftId, draftRevision: p.revision });
    let rev = 0;
    const update = (args: Record<string, unknown>) => call<Rs>(h, "localization_update_review", { reviewSessionId: open.sc.reviewSessionId, requestRevision: ++rev, ...args });
    const a = (await update({ brandIds: ["beymen"] })).sc;
    expect(a).toMatchObject({ operation: null, operationCount: 0 });
    const op = await call<Op>(h, "localization_prepare_operation", { planId: a.plan?.planId, expectedFingerprint: a.plan?.fingerprint });
    const b = (await update({})).sc;
    expect(b.operation).toMatchObject({ operationId: op.sc.operation.operationId, state: "PREPARED", currentPlan: true, remote: { expected: 3, confirmed: 0, outcome: "NOT_SUBMITTED" }, replacement: { status: "NOT_PLANNED" } });
    const c = (await update({ tags: ["atlas", "x1"] })).sc;
    expect(c.operation).toMatchObject({ operationId: op.sc.operation.operationId, currentPlan: false });
    expect(c.plan?.json).toContain('"x1"');
    expect(c).toMatchObject({ directSubmission: { enabled: false }, sourceReplacement: { enabled: false } });
  });
});
