import { canonicalJson } from "../scope/scope-store.js";
import { sha256 } from "../scope/source-text.js";

/**
 * Future execution-plan identity (ARCHITECTURE §5.3, PHASE 03.1 brief §11).
 *
 * A deterministic fingerprint over every execution-relevant value. A future
 * approval (PHASE 07) will be bound to this fingerprint; ANY change — including
 * only the endpoint while the body is identical — yields a different
 * fingerprint and therefore invalidates the approval. This module computes and
 * compares identities only; it authorizes nothing.
 */

export type WorkflowMode = "MANUAL_EXPORT" | "DIRECT_API_SUBMISSION";

export interface ExecutionPlanInput {
  workflowMode: WorkflowMode;
  scopeId: string | null;
  profileId: string | null;
  entries: ReadonlyArray<{ key: string; tr: string; en: string }>;
  brandIds: readonly string[];
  tags: readonly string[];
  payloadSha256: string | null;
  /** Canonical endpoint for DIRECT_API_SUBMISSION; null in MANUAL_EXPORT (the endpoint is unused). */
  endpoint: string | null;
  sourcePatchId: string | null;
}

export const PLAN_IDENTITY_VERSION = 1;

export function computePlanFingerprint(plan: ExecutionPlanInput): string {
  return sha256(canonicalJson({ v: PLAN_IDENTITY_VERSION, ...plan, endpoint: plan.workflowMode === "MANUAL_EXPORT" ? null : plan.endpoint }));
}

export type ApprovalImpact = "NO_PRIOR_PLAN" | "UNCHANGED" | "INVALIDATED";

/** Effect of a change on an approval bound to `previousFingerprint` (diagnostic; there is no approval in PHASE 03.1). */
export function approvalImpact(previousFingerprint: string | null, current: string): ApprovalImpact {
  if (previousFingerprint === null) return "NO_PRIOR_PLAN";
  return previousFingerprint === current ? "UNCHANGED" : "INVALIDATED";
}
