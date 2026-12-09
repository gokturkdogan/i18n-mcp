import { spawn } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { classifyStoredManifests, type OperationManifest } from "../../src/operation/manifest.js";
import { acquireStateLock, createDurableManifestStore, defaultStateDirectory, inspectStateLock, lockName, openStateDirectory, releaseStateLock, type StateDirectory } from "../../src/operation/state-dir.js";
import { PROJECT_ROOT } from "../helpers/harness.js";
import { makeTempDir } from "../helpers/temp-repo.js";

/**
 * PHASE 10 §15 (OD-016 synthetic foundation, BLK-009): owner-local state directory with durable value-free manifests and
 * an owner-local cross-process repository lock. Every directory here is an isolated temporary directory; the production
 * server never imports this module (static + compiled reachability tests). Concurrency is tested with real independent
 * Node.js processes using the compiled module.
 */

const DIST_MODULE = resolve(PROJECT_ROOT, "dist/operation/state-dir.js");
const OP = "0b0a6d2e-6a5b-4c1e-9d3f-2a1b3c4d5e6f";
const OP2 = "1c1b7e3f-7b6c-4d2f-8e4a-3b2c4d5e6f70";
const HEX = (c: string): string => c.repeat(64);

function manifest(over: Partial<OperationManifest> = {}): OperationManifest {
  return {
    v: 1,
    operationId: OP,
    repository: { root: "/synthetic/repo", commonDir: "/synthetic/repo/.git", name: "repo" },
    payloadSha256: HEX("a"),
    replacementFingerprint: HEX("b"),
    state: "REPLACEMENT_IN_PROGRESS",
    inProgress: "REPLACEMENT",
    files: [{ path: "app/components/A.vue", beforeSha256: HEX("c"), afterSha256: HEX("d"), outcome: "WRITTEN_VERIFIED" }, { path: "app/components/B.vue", beforeSha256: HEX("e"), afterSha256: HEX("f"), outcome: "PLANNED" }],
    remote: { expected: 4, verified: 4, failed: 0, conflicts: 0, unknown: 0, outcome: "VERIFIED" },
    createdAt: "2026-12-09T08:00:00.000Z",
    updatedAt: "2026-12-09T08:00:01.000Z",
    ...over,
  };
}

function stateDir(): StateDirectory {
  const r = openStateDirectory(join(makeTempDir("lmcp-state-"), "state"));
  if (!r.ok) throw new Error(r.reason);
  return r.dir;
}

function runChild(script: string, args: string[]): { done: Promise<{ code: number | null; out: string }>; kill: () => void; pid: number } {
  const child = spawn(process.execPath, ["--input-type=module", "-e", script, "--", ...args], { stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  child.stdout.setEncoding("utf8").on("data", (c: string) => (out += c));
  child.stderr.setEncoding("utf8").on("data", (c: string) => (out += c));
  return { done: new Promise((res) => child.on("exit", (code) => res({ code, out }))), kill: () => child.kill("SIGKILL"), pid: child.pid ?? -1 };
}

const ACQUIRE_SCRIPT = `
const [mod, root, key, op, go, hold] = process.argv.slice(1);
const { openStateDirectory, acquireStateLock } = await import(mod);
const { existsSync } = await import("node:fs");
const d = openStateDirectory(root);
if (!d.ok) { console.log(JSON.stringify({ error: d.reason })); process.exit(2); }
while (go && !existsSync(go)) await new Promise((r) => setTimeout(r, 2));
const r = acquireStateLock(d.dir, key, op, "SOURCE_REPLACEMENT");
console.log(JSON.stringify(r.ok ? { ok: true } : { ok: false, status: r.inspection.status }));
if (hold) await new Promise((r) => setTimeout(r, Number(hold)));
`;

describe("PHASE 10 §15 OD-016 state-directory location and safety (synthetic only)", () => {
  it("AC-102 default location follows the config-file convention (~/.config/localization-mcp/state, XDG_CONFIG_HOME, %APPDATA%)", () => {
    expect(defaultStateDirectory({ platform: "darwin", env: {}, homedir: "/Users/dev" })).toBe("/Users/dev/.config/localization-mcp/state");
    expect(defaultStateDirectory({ platform: "linux", env: { XDG_CONFIG_HOME: "/x/cfg" }, homedir: "/home/dev" })).toBe("/x/cfg/localization-mcp/state");
    expect(defaultStateDirectory({ platform: "linux", env: { XDG_CONFIG_HOME: "relative" }, homedir: "/home/dev" })).toBe("/home/dev/.config/localization-mcp/state");
  });

  it("AC-102 directories are created 0700; symlinked, foreign-permission and in-repository state directories are refused", () => {
    const d = stateDir();
    for (const p of [d.root, d.operations, d.locks]) expect(statSync(p).mode & 0o777).toBe(0o700);
    const parent = makeTempDir("lmcp-state-bad-");
    mkdirSync(join(parent, "real"), { mode: 0o700 });
    symlinkSync(join(parent, "real"), join(parent, "link"));
    expect(openStateDirectory(join(parent, "link"))).toMatchObject({ ok: false, reason: expect.stringMatching(/symbolic link/) as unknown });
    mkdirSync(join(parent, "open"), { mode: 0o700 });
    chmodSync(join(parent, "open"), 0o770);
    expect(openStateDirectory(join(parent, "open"))).toMatchObject({ ok: false, reason: expect.stringMatching(/0700 required/) as unknown });
    expect(openStateDirectory(join(parent, "repo", "state"), { forbiddenRoots: [join(parent, "repo")] })).toMatchObject({ ok: false, reason: expect.stringMatching(/inside a target repository/) as unknown });
    expect(existsSync(join(parent, "repo"))).toBe(false);
    expect(openStateDirectory("relative/state")).toMatchObject({ ok: false });
  });
});

describe("PHASE 10 §15 durable value-free manifests (BLK-009 foundation, synthetic only)", () => {
  it("AC-103 save → restart → load: owner-only files, strict codec, interrupted operations recognized, never an authorization", () => {
    const d = stateDir();
    createDurableManifestStore(d).save(manifest());
    const files = readdirSync(d.operations);
    expect(files).toEqual([`${OP}.json`]);
    expect(statSync(join(d.operations, files[0] as string)).mode & 0o777).toBe(0o600);
    // A NEW store instance (simulated restart) classifies the in-progress replacement as interrupted.
    const after = classifyStoredManifests(createDurableManifestStore(d));
    expect(after).toEqual([{ key: OP, status: "INTERRUPTED", recoveryState: "RECOVERY_REQUIRED", manifest: manifest() }]);
    // Hashes and relative paths only: original source bytes cannot be reconstructed from metadata.
    const text = readFileSync(join(d.operations, `${OP}.json`), "utf8");
    expect(text).not.toMatch(/<template>|Ücretsiz|"values"|"json"/);
  });

  it("AC-103 interrupted writes keep the previous record (temp file reported, never trusted); torn, tampered and symlinked records are CORRUPT", () => {
    const d = stateDir();
    const store = createDurableManifestStore(d);
    store.save(manifest({ state: "AWAITING_REPLACEMENT_APPROVAL", inProgress: null }));
    const crashing = createDurableManifestStore(d, { afterTempWrite: () => {
      throw new Error("synthetic crash before rename");
    } });
    expect(() => crashing.save(manifest())).toThrow(/synthetic crash/);
    expect(classifyStoredManifests(store)).toMatchObject([{ status: "SETTLED", manifest: { state: "AWAITING_REPLACEMENT_APPROVAL" } }]);
    expect(store.leftovers()).toHaveLength(1);
    // Torn final file (e.g. a crash on a filesystem without atomic rename): detected, never trusted.
    const full = readFileSync(join(d.operations, `${OP}.json`), "utf8");
    writeFileSync(join(d.operations, `${OP}.json`), full.slice(0, full.length - 20));
    expect(classifyStoredManifests(store)).toEqual([{ key: OP, status: "CORRUPT", reason: "MALFORMED" }]);
    // Same-user modification with a recomputed envelope is NOT detected by design: only accidental corruption is.
    writeFileSync(join(d.operations, `${OP}.json`), full.replace(HEX("a"), HEX("9")));
    expect(classifyStoredManifests(store)).toEqual([{ key: OP, status: "CORRUPT", reason: "CHECKSUM_MISMATCH" }]);
    // A manifest stored under another operation's name is rejected.
    writeFileSync(join(d.operations, `${OP2}.json`), full);
    writeFileSync(join(d.operations, `${OP}.json`), full);
    expect(classifyStoredManifests(store).find((x) => x.key === OP2)).toEqual({ key: OP2, status: "CORRUPT", reason: "SCHEMA_INVALID" });
    // A symlinked record is never followed.
    const outside = join(makeTempDir("lmcp-outside-"), "m.json");
    writeFileSync(outside, full);
    const link = join(d.operations, "2d2c8f40-8c7d-4e3a-9f5b-4c3d5e6f7081.json");
    symlinkSync(outside, link);
    expect(classifyStoredManifests(store).find((x) => x.key === "2d2c8f40-8c7d-4e3a-9f5b-4c3d5e6f7081")).toMatchObject({ status: "CORRUPT" });
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
  });

  it("AC-103 a state directory inside the operation's repository is never written; retention removes only old COMPLETED/CANCELLED records", () => {
    const d = stateDir();
    const store = createDurableManifestStore(d);
    expect(() => store.save(manifest({ repository: { root: d.root, commonDir: join(d.root, ".git"), name: "x" } }))).toThrow(/inside the operation's repository/);
    expect(readdirSync(d.operations)).toEqual([]);
    const old = "2026-01-01T00:00:00.000Z";
    const ids = ["3e3d9051-9d8e-4f4b-8a6c-5d4e6f708192", "4f4e0162-ae9f-4a5c-9b7d-6e5f708192a3", "50500273-bfa0-4b6d-8c8e-7f60819203b4", "61610384-c0b1-4c7e-9d9f-80719203a4c5", "72720495-d1c2-4d8f-8eaf-918203a4b5d6"];
    store.save(manifest({ operationId: ids[0] as string, state: "COMPLETED", inProgress: null, updatedAt: old }));
    store.save(manifest({ operationId: ids[1] as string, state: "CANCELLED", inProgress: null, updatedAt: old }));
    store.save(manifest({ operationId: ids[2] as string, state: "RECOVERY_REQUIRED", inProgress: null, updatedAt: old }));
    store.save(manifest({ operationId: ids[3] as string, state: "REMOTE_OUTCOME_UNKNOWN", inProgress: null, updatedAt: old }));
    store.save(manifest({ operationId: ids[4] as string, state: "COMPLETED", inProgress: null, updatedAt: "2026-12-09T00:00:00.000Z" }));
    expect(store.pruneSettled(new Date("2026-06-01T00:00:00.000Z")).sort()).toEqual([ids[0], ids[1]].sort());
    expect(readdirSync(d.operations).sort()).toEqual([ids[2], ids[3], ids[4]].map((i) => `${i}.json`).sort());
  });
});

describe("PHASE 10 §15 owner-local cross-process repository lock (BLK-009 foundation)", { timeout: 60_000 }, () => {
  it("AC-104 independent processes: exactly one acquires; the others see it HELD; nobody steals", async () => {
    const d = stateDir();
    const go = join(d.root, "..", "go");
    const children = Array.from({ length: 8 }, (_, i) => runChild(ACQUIRE_SCRIPT, [DIST_MODULE, d.root, "repo-key", `op-${i}`, go, "400"]));
    await new Promise((r) => setTimeout(r, 400));
    writeFileSync(go, "");
    const results = await Promise.all(children.map((c) => c.done));
    const parsed = results.map((r) => JSON.parse(r.out.trim().split("\n").pop() ?? "{}") as { ok?: boolean; status?: string });
    expect(parsed.filter((p) => p.ok === true)).toHaveLength(1);
    expect(parsed.filter((p) => p.ok === false).map((p) => p.status)).toEqual(Array(7).fill("HELD"));
    // The winner exited without releasing: the lock stays (no expiry, no automatic removal) and is reported NOT_RUNNING.
    const i = inspectStateLock(d, "repo-key");
    expect(i).toMatchObject({ status: "HELD", ownerProcess: "NOT_RUNNING" });
    expect(acquireStateLock(d, "repo-key", "op-late", "API_SUBMISSION")).toMatchObject({ ok: false, inspection: { status: "HELD" } });
    expect(existsSync(join(d.locks, lockName("repo-key")))).toBe(true);
  });

  it("AC-104 release only by the owner token; terminated holders, PID reuse, interrupted acquisition and symlink attacks are never resolved automatically", async () => {
    const d = stateDir();
    const a = acquireStateLock(d, "k1", "op-a", "SOURCE_REPLACEMENT");
    if (!a.ok) throw new Error("not acquired");
    expect(statSync(a.path).mode & 0o777).toBe(0o600);
    expect(inspectStateLock(d, "k1")).toMatchObject({ status: "HELD", holder: { operationId: "op-a", pid: process.pid }, ownerProcess: "RUNNING_OR_PID_REUSED" });
    expect(JSON.stringify(inspectStateLock(d, "k1"))).not.toContain(a.token);
    expect(releaseStateLock(d, "k1", "00000000-0000-4000-8000-000000000000")).toMatchObject({ ok: false });
    expect(releaseStateLock(d, "k1", a.token)).toEqual({ ok: true });
    expect(inspectStateLock(d, "k1")).toEqual({ status: "FREE" });

    // Holder killed (SIGKILL) while holding: the lock remains, reported NOT_RUNNING, never removed automatically.
    const holder = runChild(ACQUIRE_SCRIPT, [DIST_MODULE, d.root, "k2", "op-killed", "", "30000"]);
    for (let n = 0; n < 200 && inspectStateLock(d, "k2").status !== "HELD"; n += 1) await new Promise((r) => setTimeout(r, 25));
    holder.kill();
    await holder.done;
    expect(inspectStateLock(d, "k2")).toMatchObject({ status: "HELD", holder: { operationId: "op-killed" }, ownerProcess: "NOT_RUNNING" });
    expect(acquireStateLock(d, "k2", "op-b", "SOURCE_REPLACEMENT")).toMatchObject({ ok: false, inspection: { status: "HELD" } });

    // PID reuse: a record naming a live but unrelated PID is indistinguishable from the owner → treated as held.
    const rec = { v: 1, token: "11111111-1111-4111-8111-111111111111", pid: process.ppid, host: (await import("node:os")).hostname(), operationId: "op-old", purpose: "API_SUBMISSION", since: "2026-01-01T00:00:00.000Z" };
    writeFileSync(join(d.locks, lockName("k3")), JSON.stringify(rec), { mode: 0o600 });
    expect(inspectStateLock(d, "k3")).toMatchObject({ status: "HELD", ownerProcess: "RUNNING_OR_PID_REUSED" });
    expect(acquireStateLock(d, "k3", "op-c", "API_SUBMISSION").ok).toBe(false);

    // Interrupted acquisition (crash after the record file is written, before it is linked into place): no lock exists,
    // only an ignored temporary file; a damaged (empty) lock file is UNCERTAIN and still treated as held.
    expect(() => acquireStateLock(d, "k4", "op-d", "API_SUBMISSION", { afterCreate: () => {
      throw new Error("synthetic crash after create");
    } })).toThrow(/synthetic crash/);
    expect(inspectStateLock(d, "k4")).toEqual({ status: "FREE" });
    expect(readdirSync(d.locks).filter((n) => n.endsWith(".tmp"))).toHaveLength(1);
    writeFileSync(join(d.locks, lockName("k6")), "", { mode: 0o600 });
    expect(inspectStateLock(d, "k6")).toMatchObject({ status: "UNCERTAIN", reason: expect.stringMatching(/empty lock file/) as unknown });
    expect(acquireStateLock(d, "k6", "op-e", "API_SUBMISSION")).toMatchObject({ ok: false, inspection: { status: "UNCERTAIN" } });

    // Symlink attack: a planted symlink at the lock path is never followed, written or removed.
    const victim = join(makeTempDir("lmcp-victim-"), "victim.txt");
    writeFileSync(victim, "do not touch");
    symlinkSync(victim, join(d.locks, lockName("k5")));
    expect(acquireStateLock(d, "k5", "op-f", "SOURCE_REPLACEMENT")).toMatchObject({ ok: false, inspection: { status: "UNSAFE" } });
    expect(readFileSync(victim, "utf8")).toBe("do not touch");
    expect(releaseStateLock(d, "k5", "11111111-1111-4111-8111-111111111111").ok).toBe(false);
    expect(lstatSync(join(d.locks, lockName("k5"))).isSymbolicLink()).toBe(true);
  });
});
