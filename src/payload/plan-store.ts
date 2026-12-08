import { randomUUID } from "node:crypto";
import type { GateDecision } from "../api/contract.js";
import type { DestinationEvaluation } from "../api/destination.js";
import type { RemoteVerification } from "../api/remote.js";
import type { Brand } from "../brands/registry.js";
import type { BulkUpsertRecord, LocalizationEntry } from "./builder.js";
import type { WorkflowMode } from "./plan-identity.js";

/**
 * Server-owned, immutable payload plans (PHASE 06, API_CONTRACT.md §11). In memory and bounded; a plan is never
 * edited (any change of brands, tags, endpoint, mode, keys, translations or evidence means a new plan); a newer plan
 * of the same draft supersedes older ones; invalidation is sticky. The fingerprint is the PHASE 03.1 execution-plan
 * identity — an identity, never an authorization token.
 */

export const PAYLOAD_PLAN_SCHEMA_VERSION = 1;

export interface PayloadPlanEvidence {
  repository: { root: string; commonDir: string };
  draft: { draftId: string; revision: number; fingerprint: string; status: string };
  extraction: { extractionId: string; fingerprint: string; coverage: "COMPLETE" | "PARTIAL"; consumptionMode: string };
  scope: { scopeId: string; fingerprint: string };
  profile: { profileId: string; fingerprint: string };
  workflowMode: WorkflowMode;
  brands: Brand[];
  tags: string[];
  entries: LocalizationEntry[];
  candidateIds: string[];
  /** Exact request body / export text (builder output, never re-serialized). */
  json: string;
  sha256: string;
  payload: BulkUpsertRecord[];
  counts: { logicalKeys: number; brands: number; records: number; languageValues: number; tags: number; bytes: number };
  destination: DestinationEvaluation | null;
  endpointIgnored: string | null;
  localValidation: { status: "LOCALLY_VALIDATED"; detail: string };
  remoteVerification: RemoteVerification;
  reviewRequirements: string[];
  exportInfo: { available: true; warnings: string[] };
  gate: GateDecision;
}

export interface PayloadPlan extends PayloadPlanEvidence {
  schemaVersion: typeof PAYLOAD_PLAN_SCHEMA_VERSION;
  planId: string;
  fingerprint: string;
  createdAt: string;
  expiresAt: string;
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value as Record<string, unknown>)) deepFreeze(v);
  }
  return value;
}

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export type PlanLookup = { ok: true; plan: PayloadPlan } | { ok: false; reason: "UNKNOWN_PLAN" | "EXPIRED" | "MALFORMED_ID" };
export interface PlanReason {
  code: string;
  detail: string;
  paths?: string[];
}

export function createPlanStore(options: { maxPlans: number; ttlMs: number; now?: () => number }) {
  const now = options.now ?? Date.now;
  const plans = new Map<string, PayloadPlan>();
  const expired = new Set<string>();
  const invalidated = new Map<string, { at: string; reasons: PlanReason[] }>();
  const remember = (id: string): void => {
    expired.add(id);
    if (expired.size > 256) expired.delete(expired.values().next().value as string);
  };
  const prune = (): void => {
    const t = now();
    for (const [id, p] of plans) {
      if (Date.parse(p.expiresAt) <= t) {
        plans.delete(id);
        remember(id);
      }
    }
    while (plans.size > options.maxPlans) {
      const oldest = plans.keys().next().value as string;
      plans.delete(oldest);
      remember(oldest);
    }
  };
  const invalidate = (planId: string, reasons: PlanReason[]): void => {
    if (!invalidated.has(planId)) invalidated.set(planId, { at: new Date(now()).toISOString(), reasons: structuredClone(reasons) });
    if (invalidated.size > 1024) invalidated.delete(invalidated.keys().next().value as string);
  };
  return {
    /** Stores a new plan; every older plan of the same draft becomes SUPERSEDED (sticky). */
    create(evidence: PayloadPlanEvidence, fingerprint: string): PayloadPlan {
      const t = now();
      for (const p of plans.values()) {
        if (p.draft.draftId === evidence.draft.draftId && p.repository.root === evidence.repository.root) invalidate(p.planId, [{ code: "SUPERSEDED_BY_NEWER_PLAN", detail: "a newer payload plan was prepared for the same translation draft" }]);
      }
      const plan = deepFreeze<PayloadPlan>({ ...structuredClone(evidence), schemaVersion: PAYLOAD_PLAN_SCHEMA_VERSION, planId: randomUUID(), fingerprint, createdAt: new Date(t).toISOString(), expiresAt: new Date(t + options.ttlMs).toISOString() });
      plans.set(plan.planId, plan);
      prune();
      return plan;
    },
    lookup(id: string): PlanLookup {
      if (!ID.test(id)) return { ok: false, reason: "MALFORMED_ID" };
      prune();
      const p = plans.get(id);
      if (p) return { ok: true, plan: p };
      return { ok: false, reason: expired.has(id) ? "EXPIRED" : "UNKNOWN_PLAN" };
    },
    invalidate,
    invalidation(planId: string): { at: string; reasons: PlanReason[] } | null {
      return invalidated.get(planId) ?? null;
    },
    size(): number {
      prune();
      return plans.size;
    },
  };
}

export type PlanStore = ReturnType<typeof createPlanStore>;
