import { canonicalJson } from "../scope/scope-store.js";
import { sha256 } from "../scope/source-text.js";

/**
 * Future execution-plan identity (ARCHITECTURE).
 *
 * A deterministic fingerprint over every execution-relevant value. A future
 * approval will be bound to this fingerprint; ANY change — including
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
