import { createHash } from "node:crypto";
import { chmodSync, readdirSync, readFileSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createGitRunner } from "../../src/git/git-runner.js";
import type { ReplacementPlan } from "../../src/replace/store.js";
import { executeReplacementPlan, type WriterDeps } from "../../src/replace/writer.js";
import { createExecutionAuthorizationStore } from "../../src/review/authorization.js";
import { validateReplacementFully } from "../../src/tools/source-diff.js";
import { connectHarness } from "../helpers/harness.js";
import * as C from "../helpers/replace-cases.js";
import { call, pipeline, prepareDiff, replaceRepo, REPLACE_BASELINE } from "../helpers/replace-fixture.js";
import { isolatedGitHome, makeTempDir, snapshotRepo, type FixtureRepo } from "../helpers/temp-repo.js";

/**
 * PHASE 08 synthetic writer harness. The internal writer has NO production caller; these tests construct it directly
 * with TEST-ONLY injected functions: full revalidation (the real `validateReplacementFully`) and a single-use
 * SOURCE_REPLACEMENT authorization granted by the test itself. Neither is reachable through MCP, configuration or
 * environment. Repositories are temporary synthetic fixtures; the only Git commands are the helpers' read-only ones.
 */

const git = createGitRunner({ env: { ...process.env, HOME: isolatedGitHome() } });
const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});
const sha = (b: Buffer | string): string => createHash("sha256").update(b).digest("hex");
const PD = "app/components/product/ProductDetail.vue";
const CARD = "app/components/promo/PromoCard.vue";
const KEYS: Record<string, [string, string]> = { "Ücretsiz Kargo": ["productDetail.delivery.freeShipping", "Free Shipping"], Keşfet: ["productDetail.actions.discover", "Discover"], "Ürün Ara": ["productDetail.search.placeholder", "Search products"] };
const PD_CHANGED = (REPLACE_BASELINE[PD] as string).replace("    <p>Ürün Açıklaması</p>\n", '    <p>Ürün Açıklaması</p>\n    <p>Ücretsiz Kargo</p>\n    <button>Keşfet</button>\n    <input placeholder="Ürün Ara">\n');

async function setup() {
  const h = await connectHarness({ git, config: {} });
  cleanups.push(h.close);
  const repo = replaceRepo();
  cleanups.push(repo.cleanup);
  repo.write(PD, PD_CHANGED);
  chmodSync(join(repo.root, PD), 0o640);
  repo.write(CARD, C.PROMO_CARD);
  const p = await pipeline(h, repo, (tr, comp, i) => (comp === "ProductDetail" ? (KEYS[tr] as [string, string]) : C.keyFor(tr, comp, i)));
  const d = await prepareDiff(h, p.plan);
  expect(d.sc.replacementPlan.eligibility, d.text).toBe("ELIGIBLE");
  const found = h.context.replacementStore.lookup(d.sc.replacementPlan.replacementPlanId);
  if (!found.ok) throw new Error("plan not found");
  const rp = found.plan;
  const config = h.context.loadedConfig.ok ? h.context.loadedConfig.config : (undefined as never);
  // TEST-ONLY single-use authorization (a READY gate is unreachable in production code).
  const auth = createExecutionAuthorizationStore({ ttlMs: 60_000 });
  const binding = { purpose: "SOURCE_REPLACEMENT" as const, sessionId: "synthetic-writer-test", planFingerprint: rp.payloadPlan.fingerprint, bindingDigest: rp.fingerprint, sourcePatchId: rp.fingerprint, apiContractEvidenceDigest: "synthetic-test-only" };
  auth.grant(binding, { status: "READY" });
  let authorizeCalls = 0;
  const deps = (over: Partial<WriterDeps> = {}): WriterDeps => ({
    root: repo.root,
    commonDir: join(repo.root, ".git"),
    maxFileBytes: config.scope.maxFileBytes,
    revalidate: () => validateReplacementFully(h.context, config, rp),
    authorize: () => {
      authorizeCalls += 1;
      return auth.consume(binding) ? { ok: true } : { ok: false, reason: "no valid single-use SOURCE_REPLACEMENT authorization (absent, consumed or bound to something else)" };
    },
    ...over,
  });
  const expectedPd = PD_CHANGED.replace("    <p>Ücretsiz Kargo</p>\n    <button>Keşfet</button>\n    <input placeholder=\"Ürün Ara\">\n", "    <p>{{ t('productDetail.delivery.freeShipping') }}</p>\n    <button>{{ t('productDetail.actions.discover') }}</button>\n    <input :placeholder=\"t('productDetail.search.placeholder')\">\n");
  return { h, repo, p, rp, config, deps, auth, binding, expectedPd, authorizeCalls: () => authorizeCalls };
}
const read = (repo: FixtureRepo, rel: string): string => readFileSync(join(repo.root, rel), "utf8");
const tmpFiles = (repo: FixtureRepo, rel: string): string[] => readdirSync(dirname(join(repo.root, rel))).filter((n) => n.includes(".lmcp-"));
const withoutTwo = (snap: Record<string, string>): Record<string, string> => Object.fromEntries(Object.entries(snap).filter(([k]) => k !== PD && k !== CARD));

describe("PHASE 08 synthetic internal writer (AC-083…AC-087)", { timeout: 120_000 }, () => {
  it("AC-083 a fully authorized synthetic write changes exactly the planned bytes; permissions, unrelated files, the index, HEAD and refs stay unchanged; the old evidence becomes stale for good", async () => {
    const f = await setup();
    const before = snapshotRepo(f.repo.root);
    const gitHead = readFileSync(join(f.repo.root, ".git", "HEAD"));
    const inode = statSync(join(f.repo.root, PD)).ino;
    const r = await executeReplacementPlan(f.rp, f.deps());
    expect(r).toMatchObject({ status: "COMPLETE", stage: "DONE", retried: false, rollback: "NOT_ATTEMPTED", gitMetadata: { unchanged: true, changed: [] }, unexpectedNewEntries: [] });
    expect(r.files.map((x) => x.outcome)).toEqual(["WRITTEN_VERIFIED", "WRITTEN_VERIFIED"]);
    expect(read(f.repo, PD)).toBe(f.expectedPd);
    expect(read(f.repo, PD)).toContain("<h2>{{ t('productDetail.info.title') }}</h2>");
    expect(sha(readFileSync(join(f.repo.root, CARD)))).toBe(f.rp.files.find((x) => x.path === CARD)?.afterSha256);
    expect(statSync(join(f.repo.root, PD)).mode & 0o777).toBe(0o640);
    expect(statSync(join(f.repo.root, PD)).ino).toBe(inode); // in place (ADR-012): same inode, no temporary files
    const after = snapshotRepo(f.repo.root);
    expect(withoutTwo(after)).toEqual(withoutTwo(before)); // includes .git/index bytes and mtime
    expect(readFileSync(join(f.repo.root, ".git", "HEAD"))).toEqual(gitHead);
    expect(f.repo.git("--no-optional-locks", "diff", "--cached", "--name-only").trim()).toBe("");
    expect(tmpFiles(f.repo, PD)).toEqual([]);
    expect(r.expectedChanges.map((x) => [x.path, x.afterSha256])).toEqual(f.rp.files.map((x) => [x.path, x.afterSha256]));
    // Expected invalidation: the pre-operation snapshots are stale and never valid again.
    const v1 = await call<{ status: string; reasons: Array<{ code: string }> }>(f.h, "localization_validate_source_diff", { replacementPlanId: f.rp.replacementPlanId });
    expect(v1.sc.status).toBe("STALE");
    expect((await call<{ status: string }>(f.h, "localization_validate_git_scope", { scopeId: f.p.scopeId })).sc.status).toBe("STALE");
    expect((await call<{ status: string }>(f.h, "localization_validate_source_diff", { replacementPlanId: f.rp.replacementPlanId })).sc.status).toBe("STALE");
  });

  it("AC-084 no write without revalidation and a valid single-use authorization; replay is rejected; nothing is retried", async () => {
    const f = await setup();
    const before = snapshotRepo(f.repo.root);
    // Missing authorization.
    const none = await executeReplacementPlan(f.rp, f.deps({ authorize: () => ({ ok: false, reason: "no trusted execution authorization" }) }));
    expect(none).toMatchObject({ status: "FAILED_BEFORE_WRITE", stage: "AUTHORIZATION" });
    // A first attempt consumes the authorization, then the first write fails: nothing written, no retry.
    let writes = 0;
    const failing = await executeReplacementPlan(f.rp, f.deps({ fsOverrides: { write: () => (writes += 1, Promise.reject(new Error("synthetic EIO"))) } }));
    expect(failing).toMatchObject({ status: "FAILED_BEFORE_WRITE", stage: "WRITE", retried: false });
    expect(failing.files.map((x) => x.outcome)).toEqual(["WRITE_FAILED", "NOT_ATTEMPTED"]);
    expect(writes).toBe(1);
    expect(snapshotRepo(f.repo.root)).toEqual(before);
    expect(tmpFiles(f.repo, PD)).toEqual([]);
    // Replay of the consumed authorization.
    const replay = await executeReplacementPlan(f.rp, f.deps());
    expect(replay).toMatchObject({ status: "FAILED_BEFORE_WRITE", stage: "AUTHORIZATION" });
    expect(replay.reasons[0]).toMatch(/consumed/);
    // An authorization for API submission can never be consumed as a source write.
    const api = createExecutionAuthorizationStore({ ttlMs: 60_000 });
    api.grant({ ...f.binding, purpose: "API_SUBMISSION" }, { status: "READY" });
    expect(api.consume(f.binding)).toBe(false);
    // Revalidation failure happens BEFORE authorization is consumed.
    f.repo.write(PD, PD_CHANGED.replace("Ücretsiz Kargo", "Ücretsiz Kargo!"));
    const calls = f.authorizeCalls();
    const stale = await executeReplacementPlan(f.rp, f.deps());
    expect(stale).toMatchObject({ status: "FAILED_BEFORE_WRITE", stage: "REVALIDATION" });
    expect(f.authorizeCalls()).toBe(calls);
    // A plan that is not fully eligible is refused outright.
    expect((await executeReplacementPlan({ ...f.rp, eligibility: "PARTIALLY_ELIGIBLE" }, f.deps())).stage).toBe("ELIGIBILITY");
  });

  it("AC-085 partial multi-file failure is reported exactly: the written file stays written (no unsafe rollback), the failed file is untouched", async () => {
    const f = await setup();
    let n = 0;
    const r = await executeReplacementPlan(f.rp, f.deps({ fsOverrides: { write: async (handle, bytes) => {
      if (++n === 2) throw new Error("synthetic disk full");
      await handle.write(bytes, 0, bytes.length, 0);
    } } }));
    expect(r).toMatchObject({ status: "PARTIAL", stage: "WRITE", retried: false, rollback: "NOT_ATTEMPTED", unexpectedNewEntries: [] });
    expect(r.files.map((x) => [x.path, x.outcome])).toEqual([
      [PD, "WRITTEN_VERIFIED"],
      [CARD, "WRITE_FAILED"],
    ]);
    expect(read(f.repo, PD)).toBe(f.expectedPd);
    expect(read(f.repo, CARD)).toBe(C.PROMO_CARD);
    expect(r.reasons[0]).toMatch(/synthetic disk full/);

    // A write that fails half-way leaves content that is neither original nor expected: reported as unknown, never as success.
    const g = await setup();
    const torn = await executeReplacementPlan(g.rp, g.deps({ fsOverrides: { write: async (handle) => {
      await handle.write(Buffer.from("XXXX"), 0, 4, 0);
      throw new Error("synthetic short write");
    } } }));
    expect(torn).toMatchObject({ status: "PARTIAL", stage: "WRITE", retried: false, rollback: "NOT_ATTEMPTED" });
    expect(torn.files[0]).toMatchObject({ outcome: "WRITE_FAILED_CONTENT_UNKNOWN" });
    expect(torn.files[0]?.detail).toMatch(/manual inspection required/);
    expect(read(g.repo, PD).startsWith("XXXX")).toBe(true);
  });

  it("AC-086 external edits and identity changes during the operation are never overwritten", async () => {
    const f = await setup();
    const external = C.PROMO_CARD.replace("Haftanın Fırsatı", "Editörde değişti");
    const r = await executeReplacementPlan(f.rp, f.deps({ hooks: { beforeOpen: (path) => void (path === CARD ? writeFileSync(join(f.repo.root, CARD), external) : undefined) } }));
    expect(r.status).toBe("PARTIAL");
    expect(r.files.map((x) => x.outcome)).toEqual(["WRITTEN_VERIFIED", "NOT_WRITTEN_EXTERNAL_CHANGE"]);
    expect(read(f.repo, CARD)).toBe(external);
    expect(tmpFiles(f.repo, CARD)).toEqual([]);

    // Same bytes, different file (replaced inode) just before the first write.
    const g = await setup();
    const r2 = await executeReplacementPlan(g.rp, g.deps({ hooks: { beforeFileWrite: (path) => {
      if (path !== PD) return;
      const full = join(g.repo.root, PD);
      const bytes = readFileSync(full);
      unlinkSync(full);
      writeFileSync(full, bytes);
    } } }));
    expect(r2).toMatchObject({ status: "FAILED_BEFORE_WRITE", stage: "WRITE" });
    expect(r2.files[0]).toMatchObject({ outcome: "NOT_WRITTEN_EXTERNAL_CHANGE" });
    expect(r2.files[0]?.detail).toMatch(/identity changed/);
    expect(read(g.repo, PD)).toBe(PD_CHANGED);
  });

  it("AC-087 the writer's own guards: symlink escape, wrong repository, unauthorized path, tampered edits and slice mismatches fail before any write", async () => {
    const f = await setup();
    // Test-only stubs isolate the writer's OWN checks from revalidation and single-use authorization.
    const skipRevalidation = { revalidate: () => Promise.resolve([]), authorize: () => ({ ok: true as const }) };
    const before = snapshotRepo(f.repo.root);
    // Wrong repository root.
    const other = makeTempDir("lmcp-other-");
    expect((await executeReplacementPlan(f.rp, f.deps({ ...skipRevalidation, root: other }))).stage).toBe("PREPARATION");
    // Unauthorized path (outside the repository).
    const outside = { ...f.rp, files: [{ ...(f.rp.files[0] as ReplacementPlan["files"][number]), path: "../outside.vue" }] } as ReplacementPlan;
    expect((await executeReplacementPlan(outside, f.deps(skipRevalidation))).stage).toBe("PREPARATION");
    // Tampered replacement text: the resulting hash no longer matches the plan.
    const fp = f.rp.files[0] as ReplacementPlan["files"][number];
    const tampered = { ...f.rp, files: [{ ...fp, edits: fp.edits.map((e, i) => (i === 0 ? { ...e, replacement: "<script>alert(1)</script>" } : e)) }, ...f.rp.files.slice(1)] } as ReplacementPlan;
    const t = await executeReplacementPlan(tampered, f.deps(skipRevalidation));
    expect(t).toMatchObject({ status: "FAILED_BEFORE_WRITE", stage: "PREPARATION" });
    expect(t.reasons[0]).toMatch(/expected hash/);
    // Source slice mismatch.
    const slice = { ...f.rp, files: [{ ...fp, edits: fp.edits.map((e, i) => (i === 0 ? { ...e, original: "Başka" } : e)) }, ...f.rp.files.slice(1)] } as ReplacementPlan;
    expect((await executeReplacementPlan(slice, f.deps(skipRevalidation))).reasons[0]).toMatch(/SOURCE_SLICE_MISMATCH/);
    expect(snapshotRepo(f.repo.root)).toEqual(before);
    // Symlink escape: the planned file is swapped for a symlink to a file outside the repository with identical bytes.
    const target = join(other, "PromoCard.vue");
    writeFileSync(target, C.PROMO_CARD);
    unlinkSync(join(f.repo.root, CARD));
    symlinkSync(target, join(f.repo.root, CARD));
    const s = await executeReplacementPlan(f.rp, f.deps(skipRevalidation));
    expect(s).toMatchObject({ status: "FAILED_BEFORE_WRITE", stage: "PREPARATION" });
    expect(s.reasons[0]).toMatch(/SYMLINK/);
    expect(readFileSync(target, "utf8")).toBe(C.PROMO_CARD);
    expect(read(f.repo, PD)).toBe(PD_CHANGED);
  });
});
