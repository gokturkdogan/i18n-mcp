import { randomUUID } from "node:crypto";
import { allowedTransition, TERMINAL_STATES, type HistoryEntry, type OperationState, type RecordVerification, type TransitionEvidence } from "./model.js";
import type { ExpectedRecord, ReconciliationResult } from "./reconcile.js";

/**
 * Server-owned localization operations (PHASE 09). In memory and bounded: operations expire after `ttlMs`; when the
 * store is full the oldest TERMINAL operation is evicted — a non-terminal operation is never evicted (creation is
 * refused instead). The identity and the exact historical payload are frozen at preparation; only the lifecycle
 * state, remote verification and execution evidence change, and only through server code. Nothing is persisted:
 * the historical JSON lives as long as the operation record (OD-042 decision for durable retention pending).
 */

export interface OperationIdentity {
  repository: { root: string; commonDir: string; name: string };
  scope: { scopeId: string; fingerprint: string };
  profile: { profileId: string; fingerprint: string };
  extraction: { extractionId: string; fingerprint: string; coverage: "COMPLETE" | "PARTIAL" };
  draft: { draftId: string; revision: number; fingerprint: string };
  payloadPlan: { planId: string; fingerprint: string; sha256: string };
  workflowMode: "MANUAL_EXPORT" | "DIRECT_API_SUBMISSION";
  candidateIds: string[];
  brands: Array<{ id: string; tenantId: number; storeId: number }>;
  tags: string[];
  destination: { canonical: string | null; policyDigest: string | null; allowlisted: boolean } | null;
  replacementPlan: { replacementPlanId: string; fingerprint: string; eligibility: string; files: Array<{ path: string; beforeSha256: string; afterSha256: string }> } | null;
  reviewRequirements: string[];
}

export interface FileExecutionOutcome {
  path: string;
  outcome: "WRITTEN_VERIFIED" | "WRITTEN_UNVERIFIED" | "NOT_WRITTEN_EXTERNAL_CHANGE" | "WRITE_FAILED" | "WRITE_FAILED_CONTENT_UNKNOWN" | "NOT_ATTEMPTED";
  detail: string;
}

export interface LocalizationOperation {
  operationId: string;
  createdAt: string;
  expiresAt: string;
  updatedAt: string;
  state: OperationState;
  /** SYNTHETIC_TEST once any synthetic evidence (contract, read-back, authorization) touched the operation — permanently. */
  evidenceClass: "PRODUCTION" | "SYNTHETIC_TEST";
  identity: OperationIdentity;
  /** Exact historical payload (never regenerated). */
  payload: { json: string; sha256: string; records: ExpectedRecord[] };
  remote: { outcome: ReconciliationResult["outcome"] | "NOT_CHECKED"; provenance: ReconciliationResult["provenance"]; productionEligible: boolean; records: RecordVerification[]; checkedAt: string | null; notes: string[] };
  submission: { classification: string; mutationOutcome: string; httpStatus: number | null; receipt: string | null; at: string; notes: string[] } | null;
  replacement: { status: "COMPLETE" | "PARTIAL" | "FAILED_BEFORE_WRITE"; stage: string; files: FileExecutionOutcome[]; gitMetadataUnchanged: boolean | null; at: string; reasons: string[] } | null;
  submissionAttempted: boolean;
  replacementAttempted: boolean;
  /** Local source evidence became stale after export: the payload keeps its record, but this operation can no longer use its replacement plan. */
  sourceEvidence: "CURRENT" | "STALE" | "NOT_REVALIDATED_AFTER_EXECUTION";
  blockers: string[];
  history: HistoryEntry[];
}

export type TransitionResult = { ok: true; operation: LocalizationOperation } | { ok: false; reason: string };
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export type OperationLookup = { ok: true; operation: LocalizationOperation } | { ok: false; reason: "UNKNOWN_OPERATION" | "EXPIRED" | "MALFORMED_ID" };

const describe = (e: TransitionEvidence): string => {
  switch (e.kind) {
    case "SUBMISSION_RESULT":
      return `${e.classification} (${e.mutationOutcome})`;
    case "RECONCILIATION":
      return `reconciliation ${e.outcome}`;
    case "WRITER_REPORT":
      return `writer ${e.status}, ${e.written} file(s) written`;
    case "EVIDENCE_STALE":
    case "BLOCKED_REASON":
      return e.reasons.join("; ").slice(0, 400);
    case "INTERRUPTED":
      return e.detail;
    default:
      return e.kind;
  }
};

/**
 * Payload ledger (PHASE 10): which exact payload bodies (SHA-256) were EXPORTED or SUBMITTED by any operation of this
 * server process. It outlives operation expiry and eviction, so a new operation or a superseding plan with identical
 * body bytes can never be submitted directly after the JSON was exported (it may have been submitted manually) or
 * submitted. Bounded: when full, every further submission is refused (fail closed). Memory-only like the rest of the
 * store — it does not survive a restart (BLK-009).
 */
export interface PayloadUse {
  exportedBy: string[];
  submittedBy: string[];
}

export function createOperationStore(options: { maxOperations: number; ttlMs: number; now?: () => number; maxPayloadLedger?: number }) {
  const now = options.now ?? Date.now;
  const ops = new Map<string, LocalizationOperation>();
  const expired = new Set<string>();
  const ledger = new Map<string, PayloadUse>();
  const maxLedger = options.maxPayloadLedger ?? 4096;
  const use = (sha: string): PayloadUse | null => {
    const u = ledger.get(sha);
    if (u) return u;
    if (ledger.size >= maxLedger) return null;
    const fresh: PayloadUse = { exportedBy: [], submittedBy: [] };
    ledger.set(sha, fresh);
    return fresh;
  };
  const prune = (): void => {
    const t = now();
    for (const [k, o] of ops) {
      if (Date.parse(o.expiresAt) <= t) {
        ops.delete(k);
        expired.add(k);
      }
    }
    while (expired.size > 256) expired.delete(expired.values().next().value as string);
  };
  return {
    create(identity: OperationIdentity, payload: LocalizationOperation["payload"]): { ok: true; operation: LocalizationOperation } | { ok: false; reason: string } {
      prune();
      if (ops.size >= options.maxOperations) {
        const victim = [...ops.values()].find((o) => TERMINAL_STATES.has(o.state));
        if (!victim) return { ok: false, reason: `operation limit ${options.maxOperations} reached and no operation is terminal (in-progress operations are never evicted)` };
        ops.delete(victim.operationId);
        expired.add(victim.operationId);
      }
      const t = new Date(now()).toISOString();
      const op: LocalizationOperation = {
        operationId: randomUUID(),
        createdAt: t,
        updatedAt: t,
        expiresAt: new Date(now() + options.ttlMs).toISOString(),
        state: "PREPARED",
        evidenceClass: "PRODUCTION",
        identity: structuredClone(identity),
        payload: structuredClone(payload),
        remote: { outcome: "NOT_CHECKED", provenance: "NONE", productionEligible: false, records: payload.records.map((r) => ({ key: r.key, tenantId: r.tenantId, storeId: r.storeId, state: "NOT_CHECKED", detail: "not checked" })), checkedAt: null, notes: [] },
        submission: null,
        replacement: null,
        submissionAttempted: false,
        replacementAttempted: false,
        sourceEvidence: "CURRENT",
        blockers: [],
        history: [],
      };
      Object.freeze(op.identity);
      Object.freeze(op.payload);
      ops.set(op.operationId, op);
      return { ok: true, operation: op };
    },
    lookup(id: string): OperationLookup {
      if (!ID.test(id)) return { ok: false, reason: "MALFORMED_ID" };
      prune();
      const o = ops.get(id);
      return o ? { ok: true, operation: o } : { ok: false, reason: expired.has(id) ? "EXPIRED" : "UNKNOWN_OPERATION" };
    },
    /** The only way a state changes. Impossible transitions and repeated mutation transitions are rejected. */
    transition(id: string, to: OperationState, evidence: TransitionEvidence): TransitionResult {
      const o = ops.get(id);
      if (!o) return { ok: false, reason: "unknown operation" };
      if (!allowedTransition(o.state, to, evidence)) return { ok: false, reason: `transition ${o.state} → ${to} with ${evidence.kind} is not allowed` };
      if (to === "SUBMISSION_IN_PROGRESS") {
        if (o.submissionAttempted) return { ok: false, reason: "a submission was already attempted for this operation (never repeated)" };
        const prior = ledger.get(o.payload.sha256);
        if (prior && (prior.exportedBy.length > 0 || prior.submittedBy.length > 0)) {
          return { ok: false, reason: `these exact payload bytes were already ${prior.submittedBy.length ? `submitted by operation ${prior.submittedBy[0] ?? ""}` : `exported by operation ${prior.exportedBy[0] ?? ""} (it may have been submitted manually)`}: a direct submission could duplicate it — never submitted again` };
        }
        const u = use(o.payload.sha256);
        if (!u) return { ok: false, reason: `the payload ledger is full (${maxLedger} entries): submissions are refused because earlier exports could not be ruled out` };
        u.submittedBy.push(o.operationId);
        o.submissionAttempted = true;
      }
      if (to === "REPLACEMENT_IN_PROGRESS") {
        if (o.replacementAttempted) return { ok: false, reason: "a source replacement was already attempted for this operation (never repeated)" };
        o.replacementAttempted = true;
      }
      if (to === "EXPORTED") use(o.payload.sha256)?.exportedBy.push(o.operationId);
      const at = new Date(now()).toISOString();
      o.history.push({ at, from: o.state, to, evidence: evidence.kind, detail: describe(evidence) });
      if (o.history.length > 100) o.history.splice(0, o.history.length - 100);
      o.state = to;
      o.updatedAt = at;
      if (evidence.kind === "EVIDENCE_STALE" || evidence.kind === "BLOCKED_REASON") o.blockers = [...evidence.reasons].slice(0, 20);
      return { ok: true, operation: o };
    },
    /** Server-internal evidence updates (never from tool input). */
    record(id: string, update: (o: LocalizationOperation) => void): void {
      const o = ops.get(id);
      if (!o) return;
      update(o);
      o.updatedAt = new Date(now()).toISOString();
    },
    markSynthetic(id: string): void {
      const o = ops.get(id);
      if (o) o.evidenceClass = "SYNTHETIC_TEST";
    },
    byPayloadPlan(planIds: ReadonlySet<string>): LocalizationOperation[] {
      prune();
      return [...ops.values()].filter((o) => planIds.has(o.identity.payloadPlan.planId));
    },
    /** Exports and submissions of exact payload bytes recorded in this process (never cleared by expiry or eviction). */
    payloadUse(sha256: string): PayloadUse {
      const u = ledger.get(sha256);
      return { exportedBy: [...(u?.exportedBy ?? [])], submittedBy: [...(u?.submittedBy ?? [])] };
    },
    activeForPlan(planId: string): LocalizationOperation | null {
      prune();
      return [...ops.values()].find((o) => o.identity.payloadPlan.planId === planId && !TERMINAL_STATES.has(o.state)) ?? null;
    },
    size(): number {
      prune();
      return ops.size;
    },
  };
}

export type OperationStore = ReturnType<typeof createOperationStore>;
