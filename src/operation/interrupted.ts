import { hostname } from "node:os";
import { join } from "node:path";
import type { RepositoryCoordinator } from "./coordinator.js";
import { classifyStoredManifests, type ManifestStore, type OperationManifest } from "./manifest.js";
import type { OperationState } from "./model.js";
import { inspectStateLock, lockName, type StateDirectory } from "./state-dir.js";

/**
 * READ-ONLY detection of execution locks and stored operations left by earlier MCP processes (PRODUCTION_ACTIVATION §F).
 *
 * Nothing here deletes, steals, expires or replaces a lock, resends a request or resumes a replacement: it only reads the
 * private state directory and reports. Evidence rules:
 * - A lock held by THIS server process with an in-process holder is an ACTIVE run here.
 * - A lock whose recorded process still exists on this host is treated as ACTIVE in another process (PIDs can be
 *   reused, so a living PID never proves the lock is stale) — never as abandoned, whatever its age.
 * - Only a lock whose recorded process does not exist on this host (ESRCH) is INTERRUPTED. That proves the process is
 *   gone, NOT that its API request was never processed: an interrupted submission has an UNKNOWN remote outcome.
 * - Unreadable, malformed, foreign-host or mismatching lock/record evidence is UNCERTAIN and blocks like a held lock.
 * Repository isolation: only the lock of the given repository identity and the record named by that lock (and bound to
 * the same repository) are consulted. Outputs carry identifiers, states, hashes-free counts and file names only.
 */

export interface StoredRecordSummary {
  operationId: string;
  state: OperationState;
  inProgress: "SUBMISSION" | "REPLACEMENT" | null;
  remoteOutcome: string;
  repositoryName: string;
  plannedFiles: number;
  updatedAt: string;
  /** What the record proves — and what it does not. */
  interpretation: string;
}

export type RepositoryExecutionStatus =
  | { status: "FREE" }
  | { status: "ACTIVE_IN_THIS_SERVER"; operationId: string; purpose: string; since: string }
  | { status: "ACTIVE_IN_OTHER_PROCESS"; operationId: string; purpose: string; since: string; pid: number; record: StoredRecordSummary | null; lockFile: string }
  | { status: "INTERRUPTED"; operationId: string; purpose: string; since: string; pid: number; record: StoredRecordSummary | null; lockFile: string }
  | { status: "UNCERTAIN"; reason: string; operationId: string | null; record: StoredRecordSummary | null; lockFile: string };

export interface ExecutionStatusEnv {
  stateDir: StateDirectory | null;
  manifests: ManifestStore;
  coordinator: RepositoryCoordinator;
}

export function interpretRecord(m: OperationManifest): string {
  if (m.inProgress === "SUBMISSION") return "the API request was started; whether the service processed it is UNKNOWN (check the records in the service). Its source files were not changed by this operation";
  if (m.inProgress === "REPLACEMENT") return "the API response had been confirmed; the source localization was interrupted — some planned files may be localized and others not (inspect them)";
  if (m.state === "PREPARED") return "the record shows no request was started (the request is sent only after its write-ahead record is saved)";
  return `the record is ${m.state} with no step in progress`;
}

export function summarizeRecord(m: OperationManifest): StoredRecordSummary {
  // The write-ahead record of a submission is saved BEFORE sending, so its stored remote outcome predates the request:
  // an interrupted submission is always reported as UNKNOWN, never as not submitted.
  return { operationId: m.operationId, state: m.state, inProgress: m.inProgress, remoteOutcome: m.inProgress === "SUBMISSION" ? "UNKNOWN" : m.remote.outcome, repositoryName: m.repository.name, plannedFiles: m.files.length, updatedAt: m.updatedAt, interpretation: interpretRecord(m) };
}

/** The stored record of one operation (strict codec; corrupt records are reported, never trusted). */
export function storedRecord(manifests: ManifestStore, operationId: string): { found: false } | { found: true; ok: true; manifest: OperationManifest } | { found: true; ok: false; reason: string } {
  for (const c of classifyStoredManifests(manifests)) {
    if (c.key !== operationId) continue;
    return c.status === "CORRUPT" ? { found: true, ok: false, reason: c.reason } : { found: true, ok: true, manifest: c.manifest };
  }
  return { found: false };
}

/** Execution lock status of one repository identity (Git common directory), read-only. */
export function repositoryExecutionStatus(env: ExecutionStatusEnv, repositoryKey: string): RepositoryExecutionStatus {
  const local = env.coordinator.holder(repositoryKey);
  if (local) return { status: "ACTIVE_IN_THIS_SERVER", operationId: local.operationId, purpose: local.purpose, since: local.since };
  if (!env.stateDir) return { status: "FREE" };
  const lockFile = join("state", "locks", lockName(repositoryKey));
  const i = inspectStateLock(env.stateDir, repositoryKey);
  if (i.status === "FREE") return { status: "FREE" };
  if (i.status !== "HELD") return { status: "UNCERTAIN", reason: i.reason, operationId: null, record: null, lockFile };
  const h = i.holder;
  let record: StoredRecordSummary | null = null;
  let mismatch: string | null = null;
  try {
    const r = storedRecord(env.manifests, h.operationId);
    if (r.found && r.ok) {
      if (r.manifest.repository.commonDir === repositoryKey) record = summarizeRecord(r.manifest);
      else mismatch = "the lock names an operation recorded for another repository";
    } else if (r.found) mismatch = `the lock's operation record is unreadable (${r.reason})`;
  } catch (error) {
    mismatch = `operation records could not be read (${error instanceof Error ? error.message : String(error)})`;
  }
  if (mismatch) return { status: "UNCERTAIN", reason: mismatch, operationId: h.operationId, record: null, lockFile };
  if (h.host === hostname() && h.pid === process.pid) return { status: "UNCERTAIN", reason: "this server process holds the lock without an active run", operationId: h.operationId, record, lockFile };
  if (i.ownerProcess === "OTHER_HOST_UNKNOWN") return { status: "UNCERTAIN", reason: `the lock was taken on another host (${h.host})`, operationId: h.operationId, record, lockFile };
  if (i.ownerProcess === "NOT_RUNNING") return { status: "INTERRUPTED", operationId: h.operationId, purpose: h.purpose, since: h.since, pid: h.pid, record, lockFile };
  return { status: "ACTIVE_IN_OTHER_PROCESS", operationId: h.operationId, purpose: h.purpose, since: h.since, pid: h.pid, record, lockFile };
}

/** One concise, actionable blocker line for the review (null when the repository is free). */
export function repositoryBlocker(s: RepositoryExecutionStatus): string | null {
  switch (s.status) {
    case "FREE":
      return null;
    case "ACTIVE_IN_THIS_SERVER":
      return `another Send Request is running for this repository (operation ${s.operationId}); wait until it finishes`;
    case "ACTIVE_IN_OTHER_PROCESS":
      return `another localization run holds this repository's execution lock (operation ${s.operationId}, process ${s.pid}, since ${s.since}); wait until it finishes. If no other IDE or Claude Code session is sending, the owner inspects it with localization_inspect_recovery`;
    case "INTERRUPTED":
      return `an earlier run was interrupted (operation ${s.operationId}${s.record ? `, ${s.record.inProgress === "SUBMISSION" ? "remote outcome unknown" : s.record.inProgress === "REPLACEMENT" ? "source localization interrupted" : s.record.state}` : ""}); its repository lock is kept and nothing is sent until the owner resolves it — localization_inspect_recovery, then PRODUCTION_ACTIVATION.md §F`;
    case "UNCERTAIN":
      return `the repository's execution lock cannot be evaluated safely (${s.reason}); nothing is sent until the owner inspects it — localization_inspect_recovery${s.operationId ? ` (operation ${s.operationId})` : ""}, then PRODUCTION_ACTIVATION.md §F`;
  }
}

export interface StoredOperationsReport {
  available: boolean;
  /** Records left in progress, each with the evidence of its repository lock. Bounded. */
  inProgress: Array<{ operationId: string; repositoryName: string; inProgress: "SUBMISSION" | "REPLACEMENT"; state: OperationState; updatedAt: string; classification: "ACTIVE_IN_THIS_SERVER" | "ACTIVE_IN_OTHER_PROCESS" | "INTERRUPTED" | "UNCERTAIN" | "UNRESOLVED_LOCK_RELEASED" }>;
  inProgressTotal: number;
  corrupt: number;
  problem: string | null;
}

/** Health summary of stored operations (read-only). Never authorizes or changes anything. */
export function storedOperationsReport(env: ExecutionStatusEnv, limit = 10): StoredOperationsReport {
  if (!env.stateDir) return { available: false, inProgress: [], inProgressTotal: 0, corrupt: 0, problem: null };
  try {
    const all = classifyStoredManifests(env.manifests);
    const open = all.flatMap((c) => (c.status === "INTERRUPTED" ? [c.manifest] : []));
    const inProgress = open.slice(0, limit).map((m) => {
      const s = repositoryExecutionStatus(env, m.repository.commonDir);
      const classification: StoredOperationsReport["inProgress"][number]["classification"] = s.status !== "FREE" && s.operationId === m.operationId ? s.status : "UNRESOLVED_LOCK_RELEASED";
      return { operationId: m.operationId, repositoryName: m.repository.name, inProgress: m.inProgress as "SUBMISSION" | "REPLACEMENT", state: m.state, updatedAt: m.updatedAt, classification };
    });
    return { available: true, inProgress, inProgressTotal: open.length, corrupt: all.filter((c) => c.status === "CORRUPT").length, problem: null };
  } catch (error) {
    return { available: true, inProgress: [], inProgressTotal: 0, corrupt: 0, problem: `operation records could not be read (${error instanceof Error ? error.message : String(error)})` };
  }
}
