import { createHash } from "node:crypto";
import { z } from "zod";

/**
 * In-memory progress and result of one-click executions, per review session (no secrets, no payload values). The
 * operation record (src/operation/) stays authoritative; this is the presentation of the server-owned run.
 */

export const EXECUTION_STATUSES = ["VALIDATING", "SENDING", "LOCALIZING", "COMPLETED", "FAILED", "UNKNOWN_REMOTE", "API_OK_SOURCE_NOT_CHANGED", "RECOVERY_REQUIRED"] as const;
export type ExecutionStatus = (typeof EXECUTION_STATUSES)[number];
const RUNNING: ReadonlySet<ExecutionStatus> = new Set(["VALIDATING", "SENDING", "LOCALIZING"]);

export const ExecutionOut = z.object({
  status: z.enum(EXECUTION_STATUSES),
  running: z.boolean(),
  operationId: z.string().nullable(),
  startedAt: z.string(),
  finishedAt: z.string().nullable(),
  api: z.object({ outcome: z.string(), httpStatus: z.int().nullable(), confirmed: z.int(), expected: z.int(), summary: z.string() }).nullable(),
  source: z.object({ status: z.enum(["NOT_STARTED", "NOT_CHANGED", "COMPLETED", "BLOCKED", "RECOVERY_REQUIRED"]), localized: z.int(), files: z.int(), summary: z.string() }).nullable(),
  message: z.string(),
});
export type ExecutionView = z.infer<typeof ExecutionOut>;

export interface RawResponse {
  status: "AVAILABLE" | "NOT_RECEIVED" | "TOO_LARGE_TO_DISPLAY" | "NOT_UTF8";
  bytes: number | null;
  text: string | null;
}

export interface OneClickRun {
  view: ExecutionView;
  /** Raw API response (browser presentation only; never part of MCP tool output). */
  raw: RawResponse | null;
  /** Per-record check lines for the browser presentation. */
  checks: string[];
}

export type OneClickRuns = Map<string, OneClickRun>;

export function createOneClickRuns(): OneClickRuns {
  return new Map();
}

export function isRunning(view: ExecutionView | null | undefined): boolean {
  return !!view && RUNNING.has(view.status);
}

/** The exact reviewed object a Send Request click authorizes: review revision, payload plan and source diff identities. */
export function executionBinding(st: { reviewSessionId: string; serverRevision: number; plan: { planId: string; fingerprint: string; sha256: string } | null; replacement: { replacementPlanId: string; fingerprint: string } | null; selection: { endpoint: string } }): string | null {
  if (!st.plan || !st.replacement) return null;
  return createHash("sha256")
    .update([st.reviewSessionId, st.serverRevision, st.plan.planId, st.plan.fingerprint, st.plan.sha256, st.replacement.replacementPlanId, st.replacement.fingerprint, st.selection.endpoint].join("|"))
    .digest("hex");
}
