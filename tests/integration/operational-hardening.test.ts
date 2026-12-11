import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { serializeManifest, type OperationManifest } from "../../src/operation/manifest.js";
import { lockName } from "../../src/operation/state-dir.js";
import { upsertResponse } from "../helpers/bulkupsert-server.js";
import { browserClient, oneClickFixture, PD, raw, read } from "../helpers/one-click.js";
import * as C from "../helpers/replace-cases.js";
import { call, pipeline } from "../helpers/replace-fixture.js";
import { snapshotRepo } from "../helpers/temp-repo.js";

/**
 * Operational hardening: interrupted operations of earlier processes are detected READ-ONLY and block
 * Send Request (REQ-REC-017, AC-155); browser launch outcomes are reported precisely without duplicate launches
 * (REQ-UI-020, AC-158). Real server, real loopback review listener, isolated loopback test API, temporary owner state.
 * Nothing here deletes or steals a lock: the only lock removal is the test playing the OWNER's documented manual step.
 */

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

const HEX = (c: string) => c.repeat(64);
/** A PID that certainly does not exist any more (a child process that has exited). */
const deadPid = (): number => {
  const r = spawnSync(process.execPath, ["-e", ""]);
  if (!r.pid) throw new Error("no pid");
  return r.pid;
};

type Fixture = Awaited<ReturnType<typeof oneClickFixture>>;

/** Plants what an interrupted earlier process leaves behind: its durable record and the repository lock it held. */
function plantInterrupted(f: Fixture, o: { pid: number; inProgress: "SUBMISSION" | "REPLACEMENT"; since?: string; operationId?: string; recordText?: string }) {
  const root = realpathSync(f.repo.root);
  const commonDir = realpathSync(join(f.repo.root, ".git"));
  const operationId = o.operationId ?? "6b1f0c2e-4d3a-4b5c-8d7e-9f0a1b2c3d4e";
  const manifest: OperationManifest = {
    v: 2,
    operationId,
    repository: { root, commonDir, name: "lumen-nuxt-shop" },
    payloadSha256: HEX("a"),
    replacementFingerprint: HEX("b"),
    state: o.inProgress === "SUBMISSION" ? "SUBMISSION_IN_PROGRESS" : "REPLACEMENT_IN_PROGRESS",
    inProgress: o.inProgress,
    files: [{ path: PD, beforeSha256: HEX("c"), afterSha256: HEX("d"), outcome: "PLANNED" }],
    remote: { expected: 6, confirmed: o.inProgress === "REPLACEMENT" ? 6 : 0, failed: 0, unknown: o.inProgress === "SUBMISSION" ? 6 : 0, outcome: o.inProgress === "REPLACEMENT" ? "CONFIRMED" : "AWAITING_RESPONSE" },
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-01T10:00:01.000Z",
  };
  const recordPath = join(f.stateRoot, "operations", `${operationId}.json`);
  const lockPath = join(f.stateRoot, "locks", lockName(commonDir));
  mkdirSync(join(f.stateRoot, "locks"), { recursive: true, mode: 0o700 });
  writeFileSync(recordPath, o.recordText ?? serializeManifest(manifest), { mode: 0o600 });
  writeFileSync(lockPath, JSON.stringify({ v: 1, token: "0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d", pid: o.pid, host: hostname(), operationId, purpose: o.inProgress === "SUBMISSION" ? "API_SUBMISSION" : "SOURCE_REPLACEMENT", since: o.since ?? "2026-12-01T10:00:00.000Z" }), { mode: 0o600 });
  return { operationId, recordPath, lockPath, bytes: () => [readFileSync(recordPath, "utf8"), readFileSync(lockPath, "utf8")] };
}

describe("REQ-REC-017 interrupted operations of earlier processes (AC-155)", { timeout: 400_000 }, () => {
  it("AC-155 an interrupted submission (terminated process) is detected after restart: Send Request disabled with a recovery reason, health and recovery inspection report it, nothing is sent, the lock and record stay, no source change", async () => {
    const f = await oneClickFixture(cleanups);
    expect(f.selected.structuredContent.directSubmission.enabled).toBe(true);
    const staleCapability = f.selected.browser.capability;
    const before = snapshotRepo(f.repo.root);
    const planted = plantInterrupted(f, { pid: deadPid(), inProgress: "SUBMISSION" });
    const bytes = planted.bytes();

    const st = await f.browser.state();
    expect(st.structuredContent.directSubmission.enabled).toBe(false);
    expect(st.structuredContent.directSubmission.reasons.join(" ")).toMatch(new RegExp(`an earlier run was interrupted \\(operation ${planted.operationId}, remote outcome unknown\\).*localization_inspect_recovery`));
    expect(st.browser.capability).toBeNull();
    // Even a capability issued before the lock appeared cannot send now.
    const refused = await f.browser.execute(staleCapability);
    expect(refused.status).toBe(409);
    expect(refused.body).toMatch(/Not sent: .*an earlier run was interrupted/);

    const health = await call<{ storedOperations: { inProgressTotal: number; inProgress: Array<{ operationId: string; classification: string; inProgress: string }> } }>(f.h, "localization_health", {});
    expect(health.sc.storedOperations.inProgressTotal).toBe(1);
    expect(health.sc.storedOperations.inProgress[0]).toMatchObject({ operationId: planted.operationId, classification: "INTERRUPTED", inProgress: "SUBMISSION" });
    expect(health.text).toMatch(/Stored operations: 1 /);

    const insp = await call<{ operation: null; storedRecord: { state: string; inProgress: string; remoteOutcome: string; interpretation: string }; repositoryLock: { status: string; operationId: string; ownerPid: number; lockFile: string }; files: Array<{ path: string; classification: string }>; manualInterventionRequired: boolean; automaticRecovery: string }>(f.h, "localization_inspect_recovery", { operationId: planted.operationId });
    expect(insp.isError, insp.text).toBe(false);
    expect(insp.sc.operation).toBeNull();
    expect(insp.sc.storedRecord).toMatchObject({ state: "SUBMISSION_IN_PROGRESS", inProgress: "SUBMISSION", remoteOutcome: "UNKNOWN" });
    expect(insp.sc.storedRecord.interpretation).toMatch(/UNKNOWN/);
    expect(insp.sc.repositoryLock).toMatchObject({ status: "INTERRUPTED", operationId: planted.operationId });
    expect(insp.sc.repositoryLock.lockFile).toBe(join("state", "locks", lockName(realpathSync(join(f.repo.root, ".git")))));
    expect(insp.sc.files).toEqual([expect.objectContaining({ path: PD, classification: "MATCHES_NEITHER" })]);
    expect(insp.sc).toMatchObject({ manualInterventionRequired: true, automaticRecovery: "NOT_AVAILABLE" });
    expect(insp.text).not.toMatch(/Ücretsiz|<template>|"values"/); // hashes and paths only, never contents

    expect(planted.bytes()).toEqual(bytes); // never deleted, rewritten, stolen or released
    expect(f.api.requests).toHaveLength(0);
    expect(snapshotRepo(f.repo.root)).toEqual(before);
  });

  it("AC-155 an interrupted replacement is never resumed automatically; after the OWNER's documented manual lock removal Send Request works again and the old record stays as history", async () => {
    const f = await oneClickFixture(cleanups);
    const before = snapshotRepo(f.repo.root);
    const planted = plantInterrupted(f, { pid: deadPid(), inProgress: "REPLACEMENT" });
    const recordBytes = readFileSync(planted.recordPath, "utf8");
    const st = await f.browser.state();
    expect(st.structuredContent.directSubmission.reasons.join(" ")).toMatch(/an earlier run was interrupted \(operation [0-9a-f-]+, source localization interrupted\)/);
    for (let i = 0; i < 3; i += 1) await f.browser.state(); // polling never resumes anything
    expect(snapshotRepo(f.repo.root)).toEqual(before);
    expect(f.api.requests).toHaveLength(0);
    // The owner, after inspecting, removes ONLY the lock file (docs/OPERATIONS.md §F).
    writeFileSync(planted.lockPath, ""); // (make sure an empty lock is still UNCERTAIN and blocks)
    expect((await f.browser.state()).structuredContent.directSubmission.reasons.join(" ")).toMatch(/execution lock cannot be evaluated safely \(empty lock file/);
    const { rmSync } = await import("node:fs");
    rmSync(planted.lockPath);
    const free = await f.browser.state();
    expect(free.structuredContent.directSubmission).toEqual({ enabled: true, reasons: [] });
    expect((await f.browser.execute(free.browser.capability)).status).toBe(202);
    const done = await f.browser.waitDone();
    expect(done.structuredContent.execution?.status).toBe("COMPLETED");
    expect(f.api.requests).toHaveLength(1);
    const health = await call<{ storedOperations: { inProgress: Array<{ operationId: string; classification: string }> } }>(f.h, "localization_health", {});
    expect(health.sc.storedOperations.inProgress).toEqual([expect.objectContaining({ operationId: planted.operationId, classification: "UNRESOLVED_LOCK_RELEASED" })]);
    expect(readFileSync(planted.recordPath, "utf8")).toBe(recordBytes);
  });

  it("AC-155 a lock whose process is alive is an ACTIVE run, never abandoned, however old; malformed locks and corrupt or foreign records are UNCERTAIN and block conservatively", async () => {
    const f = await oneClickFixture(cleanups);
    const alive = plantInterrupted(f, { pid: process.ppid, inProgress: "SUBMISSION", since: "2001-01-01T00:00:00.000Z" });
    let st = await f.browser.state();
    expect(st.structuredContent.directSubmission.enabled).toBe(false);
    expect(st.structuredContent.directSubmission.reasons.join(" ")).toMatch(new RegExp(`another localization run holds this repository's execution lock \\(operation ${alive.operationId}, process ${process.ppid}, since 2001-01-01`));
    const insp = await call<{ repositoryLock: { status: string } }>(f.h, "localization_inspect_recovery", { operationId: alive.operationId });
    expect(insp.sc.repositoryLock.status).toBe("ACTIVE_IN_OTHER_PROCESS");
    const health = await call<{ storedOperations: { inProgress: Array<{ classification: string }> } }>(f.h, "localization_health", {});
    expect(health.sc.storedOperations.inProgress[0]?.classification).toBe("ACTIVE_IN_OTHER_PROCESS");

    writeFileSync(alive.lockPath, "{not json");
    st = await f.browser.state();
    expect(st.structuredContent.directSubmission.reasons.join(" ")).toMatch(/execution lock cannot be evaluated safely \(malformed lock record\)/);

    // A dead-process lock naming an operation whose record is corrupt: UNCERTAIN, never treated as free or interrupted.
    const corrupt = plantInterrupted(f, { pid: deadPid(), inProgress: "SUBMISSION", operationId: "7c2a1d3e-5f4b-4c6d-9e8f-0a1b2c3d4e5f", recordText: '{"sha256":"0","manifest":"{}"}' });
    st = await f.browser.state();
    expect(st.structuredContent.directSubmission.reasons.join(" ")).toMatch(/execution lock cannot be evaluated safely \(the lock's operation record is unreadable \(CHECKSUM_MISMATCH\)\).*operation 7c2a1d3e/);
    const ci = await call<{ storedRecord: null; manualInterventionRequired: boolean; notes: string[] }>(f.h, "localization_inspect_recovery", { operationId: corrupt.operationId });
    expect(ci.sc).toMatchObject({ storedRecord: null, manualInterventionRequired: true });
    expect(ci.sc.notes.join(" ")).toMatch(/unreadable \(CHECKSUM_MISMATCH\)/);
    const h2 = await call<{ storedOperations: { corrupt: number } }>(f.h, "localization_health", {});
    expect(h2.sc.storedOperations.corrupt).toBe(1);

    // A dead-process lock naming a record of ANOTHER repository (repository isolation): UNCERTAIN.
    const other = JSON.parse((JSON.parse(readFileSync(alive.recordPath, "utf8")) as { manifest: string }).manifest) as OperationManifest;
    const foreignId = "8d3b2e4f-6a5c-4d7e-8f9a-1b2c3d4e5f60";
    writeFileSync(join(f.stateRoot, "operations", `${foreignId}.json`), serializeManifest({ ...other, operationId: foreignId, repository: { root: "/elsewhere", commonDir: "/elsewhere/.git", name: "elsewhere" } }), { mode: 0o600 });
    writeFileSync(alive.lockPath, JSON.stringify({ v: 1, token: "1b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d", pid: deadPid(), host: hostname(), operationId: foreignId, purpose: "API_SUBMISSION", since: "2026-12-01T10:00:00.000Z" }));
    st = await f.browser.state();
    expect(st.structuredContent.directSubmission.reasons.join(" ")).toMatch(/recorded for another repository/);
    expect(f.api.requests).toHaveLength(0);
  });

  it("AC-155 a run in progress in this server blocks another review of the same repository (ACTIVE, not interrupted) and frees it when finished", async () => {
    // The test API holds its answer until the test releases it, and the client waits for it far longer than the
    // test needs (test configuration within the schema bounds), so the first run is provably IN PROGRESS — holding
    // the repository lock — while the second review is exercised. No fixed delay or polling window decides the result.
    const f = await oneClickFixture(cleanups, { config: { api: { timeoutMs: 120_000 } } });
    // A second review of the SAME repository (different keys: the first draft reserves its keys in this process).
    const p2 = await pipeline(f.h, f.repo, (tr, comp, i) => C.keyFor(tr, comp, i));
    const open2 = await call<{ reviewSessionId: string }>(f.h, "localization_open_browser_review", { draftId: p2.draftId, draftRevision: p2.revision });
    expect(open2.isError, open2.text).toBe(false);
    const s2 = f.launcher.sessions[1];
    if (!s2) throw new Error("second session");
    const b2 = browserClient(s2.port, s2.token);
    const ready2 = await b2.update({ brandIds: ["divarese"], tags: ["atlas", "second"], workflowMode: "DIRECT_API_SUBMISSION", endpoint: f.api.url });
    expect(ready2.structuredContent.directSubmission).toEqual({ enabled: true, reasons: [] });
    const capability2 = ready2.browser.capability;
    expect(capability2).not.toBeNull();
    const before = snapshotRepo(f.repo.root);

    let release: () => void = () => undefined;
    const held = new Promise<void>((r) => (release = r));
    cleanups.push(() => release());
    f.api.reply((req) => ({ status: 200, body: upsertResponse(req.body), release: held }));
    expect((await f.browser.execute(f.selected.browser.capability)).status).toBe(202);
    // Barrier: the POST has arrived, so the first run passed its revalidation and holds the repository lock.
    await f.api.received(1, 180_000);

    const commonDir = realpathSync(join(f.repo.root, ".git"));
    const lockPath = join(f.stateRoot, "locks", lockName(commonDir));
    const lock = JSON.parse(readFileSync(lockPath, "utf8")) as { pid: number; operationId: string; purpose: string };
    expect(lock).toMatchObject({ pid: process.pid, purpose: "API_SUBMISSION" });
    const first = await f.browser.state();
    expect(first.structuredContent.execution).toMatchObject({ status: "SENDING", running: true, operationId: lock.operationId });
    const health = await call<{ storedOperations: { inProgress: Array<{ operationId: string; classification: string; inProgress: string }> } }>(f.h, "localization_health", {});
    expect(health.sc.storedOperations.inProgress).toEqual([expect.objectContaining({ operationId: lock.operationId, classification: "ACTIVE_IN_THIS_SERVER", inProgress: "SUBMISSION" })]);

    const during = await b2.state();
    expect(during.structuredContent.directSubmission.enabled).toBe(false);
    expect(during.structuredContent.directSubmission.reasons.join(" ")).toMatch(new RegExp(`another Send Request is running for this repository \\(operation ${lock.operationId}\\)`));
    expect(during.structuredContent.directSubmission.reasons.join(" ")).not.toMatch(/interrupted/);
    expect(during.browser.capability).toBeNull();
    // Even the capability issued to the second review before the run started cannot send while it runs.
    const refused = await b2.execute(capability2);
    expect(refused.status).toBe(409);
    expect(refused.body).toMatch(/Not sent: .*another Send Request is running for this repository/);
    expect(f.api.requests).toHaveLength(1);

    release();
    const done = await f.browser.waitDone();
    expect(done.structuredContent.execution).toMatchObject({ status: "COMPLETED", operationId: lock.operationId, api: { outcome: "CONFIRMED" } });
    // Exactly one POST, of the first review's exact JSON; the second review never sent and never started a run.
    expect(f.api.requests).toHaveLength(1);
    expect(f.api.requests[0]?.body).toBe(f.selected.structuredContent.plan?.json);
    const after = await b2.state();
    expect(after.structuredContent.execution).toBeNull();
    expect(after.structuredContent.directSubmission.reasons.join(" ")).not.toMatch(/another Send Request is running|interrupted/);
    // The lock is released and no record is left in progress; only the first review's file was localized.
    expect(existsSync(lockPath)).toBe(false);
    const h2 = await call<{ storedOperations: { inProgressTotal: number } }>(f.h, "localization_health", {});
    expect(h2.sc.storedOperations.inProgressTotal).toBe(0);
    const now = snapshotRepo(f.repo.root);
    const changed = [...new Set([...Object.keys(before), ...Object.keys(now)])].filter((k) => now[k] !== before[k]);
    expect(changed).toEqual([PD]);
    expect(read(f.repo, PD)).not.toContain("<p>Ücretsiz Kargo</p>");
  });
});

describe("REQ-UI-020 browser launch outcomes (AC-158)", { timeout: 300_000 }, () => {
  type Open = { browserOpen: string; browserConnected: boolean; sendFromBrowser: boolean; launch: { status: string }; url: string | null };
  const launched: string[] = [];
  const mode: { kind: "immediate" | "delayed" | "failed"; exchange?: () => Promise<void> } = { kind: "immediate" };

  it("AC-158 immediate connection, delayed connection (not a failure, no duplicate launch), real launcher failure; the send-capable link never appears in tool output", async () => {
    const f = await oneClickFixture(cleanups);
    // From here on the "operating system" launcher is scripted per case (the fixture's own open connected immediately).
    f.h.context.browserLauncher = async (url) => {
      launched.push(url);
      const u = new URL(url);
      const exchange = async () => {
        await raw(Number(u.port), { method: "POST", path: "/api/session", body: JSON.stringify({ bootstrap: u.hash.slice(3) }), headers: { origin: `http://127.0.0.1:${u.port}`, "content-type": "application/json" } });
      };
      if (mode.kind === "failed") return { status: "FAILED", detail: "the default-browser launcher could not be started (ENOENT)" };
      if (mode.kind === "delayed") mode.exchange = exchange;
      else await exchange();
      return { status: "STARTED", detail: "test launcher" };
    };
    // The fixture's own open used the immediate path.
    expect(f.open).toMatchObject({ isError: false });
    const id = f.open.sc.reviewSessionId;
    const outputs: string[] = [];
    const open = async (args: Record<string, unknown> = {}) => {
      const res = await call<Open>(f.h, "localization_open_browser_review", { reviewSessionId: id, ...args });
      outputs.push(res.text, JSON.stringify(res.sc));
      return res;
    };

    mode.kind = "immediate";
    let r = await open();
    expect(r.sc).toMatchObject({ browserOpen: "CONNECTED", browserConnected: true, sendFromBrowser: true, url: null });

    // Delayed: the launcher succeeded, the browser connects only after the observation window.
    mode.kind = "delayed";
    const n = launched.length;
    r = await open();
    expect(r.sc).toMatchObject({ browserOpen: "LAUNCHED_AWAITING_CONNECTION", browserConnected: false, launch: { status: "STARTED" } });
    expect(r.text).toMatch(/may still be starting/);
    expect(r.text).not.toMatch(/did not open|could not be opened|failed/i);
    expect(r.sc.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/review#b=/);
    expect(launched).toHaveLength(n + 1);
    // Asking again while that launch is pending launches NO second tab.
    r = await open();
    expect(r.sc).toMatchObject({ browserOpen: "LAUNCH_ALREADY_PENDING", launch: { status: "NOT_REQUESTED" } });
    expect(launched).toHaveLength(n + 1);
    // The slow browser connects later and is execution-capable (its link was the launched one).
    await mode.exchange?.();
    // After it connected, an explicit reopen launches a new tab again.
    mode.kind = "immediate";
    r = await open();
    expect(r.sc.browserOpen).toBe("CONNECTED");
    expect(launched).toHaveLength(n + 2);

    // A real launcher failure is reported as such, with the view-only fallback.
    mode.kind = "failed";
    r = await open();
    expect(r.sc).toMatchObject({ browserOpen: "LAUNCH_FAILED", browserConnected: false, launch: { status: "FAILED" } });
    expect(r.text).toMatch(/could not be opened/);
    expect(r.sc.url).toMatch(/#b=/);

    // No send-capable (launched) bootstrap ever appears in tool output.
    for (const url of launched) expect(outputs.join("\n")).not.toContain(new URL(url).hash.slice(3));
    expect(f.api.requests).toHaveLength(0);
  });
});
