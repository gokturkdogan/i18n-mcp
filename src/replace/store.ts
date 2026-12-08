import { randomUUID } from "node:crypto";
import { canonicalJson } from "../scope/scope-store.js";
import { sha256 } from "../scope/source-text.js";
import type { BlockedCandidate, PlannedEdit } from "./planner.js";
import type { BindingSource } from "./vue-binding.js";

/**
 * Server-owned, immutable replacement plans (PHASE 08, REPLACEMENT_POLICY §7). A plan is the exact, fingerprinted
 * source change derived from a current payload plan: per-file original and resulting hashes, every exact edit with its
 * expected original slice, binding additions and the localization-only unified diff. Plans are bounded, expire, are
 * superseded by newer plans of the same payload plan, and invalidation is sticky. The fingerprint is an identity,
 * never an authorization. Production code has no path that writes a plan to disk.
 */

export const REPLACEMENT_PLAN_SCHEMA_VERSION = 1;

export interface ReplacementFile {
  path: string;
  bom: boolean;
  eol: "lf" | "crlf" | "mixed" | "none";
  finalNewline: boolean;
  beforeSha256: string;
  afterSha256: string;
  binding: { name: string; source: BindingSource; detail: string } | null;
  edits: PlannedEdit[];
  replacements: number;
  additions: number;
  diff: string;
}

export interface ReplacementPlanEvidence {
  repository: { root: string; commonDir: string };
  payloadPlan: { planId: string; fingerprint: string; sha256: string; workflowMode: string; brandIds: string[]; tags: string[] };
  draft: { draftId: string; revision: number };
  extraction: { extractionId: string; fingerprint: string; coverage: "COMPLETE" | "PARTIAL" };
  scope: { scopeId: string; fingerprint: string };
  profile: { profileId: string; fingerprint: string };
  /** Selected candidates of the payload plan (in payload order) and the subset with an exact planned edit. */
  candidateIds: string[];
  replaceableCandidateIds: string[];
  /** candidateId → key, for every selected candidate. */
  keys: Array<{ candidateId: string; key: string }>;
  files: ReplacementFile[];
  blocked: BlockedCandidate[];
  fileErrors: Array<{ path: string; code: string; detail: string }>;
  counts: { selected: number; files: number; replacements: number; bindingAdditions: number; blocked: number };
  eligibility: "ELIGIBLE" | "PARTIALLY_ELIGIBLE" | "NOT_ELIGIBLE";
  coverageRestrictions: string[];
  diff: string;
  diffSha256: string;
}

export interface ReplacementPlan extends ReplacementPlanEvidence {
  schemaVersion: typeof REPLACEMENT_PLAN_SCHEMA_VERSION;
  replacementPlanId: string;
  fingerprint: string;
  createdAt: string;
  expiresAt: string;
}

/** Deterministic identity over every before/after source fact and every input identity (IDs of the plan itself and times excluded). */
export function computeReplacementFingerprint(e: ReplacementPlanEvidence): string {
  return sha256(canonicalJson({ v: REPLACEMENT_PLAN_SCHEMA_VERSION, ...e }));
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value as Record<string, unknown>)) deepFreeze(v);
  }
  return value;
}

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export type ReplacementLookup = { ok: true; plan: ReplacementPlan } | { ok: false; reason: "UNKNOWN_PLAN" | "EXPIRED" | "MALFORMED_ID" };
export interface ReplacementReason {
  code: string;
  detail: string;
}

export function createReplacementStore(options: { maxPlans: number; ttlMs: number; now?: () => number }) {
  const now = options.now ?? Date.now;
  const plans = new Map<string, ReplacementPlan>();
  const expired = new Set<string>();
  const invalidated = new Map<string, { at: string; reasons: ReplacementReason[] }>();
  const remember = (id: string): void => {
    expired.add(id);
    if (expired.size > 256) expired.delete(expired.values().next().value as string);
  };
  const prune = (): void => {
    const t = now();
    for (const [id, p] of plans) {
      if (Date.parse(p.expiresAt) <= t) {
        plans.delete(id);
        invalidated.delete(id);
        remember(id);
      }
    }
    while (plans.size > options.maxPlans) {
      const oldest = plans.keys().next().value as string;
      plans.delete(oldest);
      invalidated.delete(oldest);
      remember(oldest);
    }
  };
  const invalidate = (id: string, reasons: ReplacementReason[]): void => {
    if (!plans.has(id) || invalidated.has(id)) return;
    invalidated.set(id, { at: new Date(now()).toISOString(), reasons });
  };
  return {
    create(evidence: ReplacementPlanEvidence): ReplacementPlan {
      prune();
      const t = now();
      const plan: ReplacementPlan = { ...evidence, schemaVersion: REPLACEMENT_PLAN_SCHEMA_VERSION, replacementPlanId: randomUUID(), fingerprint: computeReplacementFingerprint(evidence), createdAt: new Date(t).toISOString(), expiresAt: new Date(t + options.ttlMs).toISOString() };
      for (const [id, p] of plans) if (p.payloadPlan.planId === evidence.payloadPlan.planId) invalidate(id, [{ code: "SUPERSEDED_BY_NEWER_PLAN", detail: `superseded by ${plan.replacementPlanId}` }]);
      plans.set(plan.replacementPlanId, deepFreeze(plan));
      prune();
      return plan;
    },
    lookup(id: string): ReplacementLookup {
      if (!ID.test(id)) return { ok: false, reason: "MALFORMED_ID" };
      prune();
      const p = plans.get(id);
      if (p) return { ok: true, plan: p };
      return { ok: false, reason: expired.has(id) ? "EXPIRED" : "UNKNOWN_PLAN" };
    },
    invalidate,
    invalidation(id: string): { at: string; reasons: ReplacementReason[] } | null {
      return invalidated.get(id) ?? null;
    },
    size(): number {
      prune();
      return plans.size;
    },
  };
}

export type ReplacementStore = ReturnType<typeof createReplacementStore>;
