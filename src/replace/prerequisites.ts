/**
 * Source replacement prerequisites (REPLACEMENT_POLICY §9): a current, fully revalidated source diff (R1); an exact edit
 * for every selected occurrence (R2); a COMPLETE confirmed bulkupsert response for every key × brand of the operation
 * bound to this exact diff (R3); the owner's writer policy (R4); durable records + cross-process locks (R5). R6 is the
 * one-click Send Request on exactly the reviewed plan, checked by the server at execution — never satisfiable by a tool
 * argument, dialog answer, agent statement or app metadata.
 */

/**
 * Metadata safety of the writer policy. A same-directory atomic replace
 * creates a NEW file: extended attributes, ACLs and BSD file flags of the original are not carried over, and the owner and
 * group become those of the server process. This server cannot inspect or copy that metadata (Node.js has no xattr/ACL
 * API; only allowlisted Git child processes are permitted; no native dependency is approved), so it cannot prove that a
 * file carries none. Fail closed: ATOMIC_SAME_DIRECTORY is refused for every file BEFORE any modification (gate R4,
 * executor and writer). IN_PLACE keeps the same inode and therefore every piece of metadata.
 */
export const ATOMIC_WRITER_METADATA_REFUSAL =
  "ATOMIC_SAME_DIRECTORY is refused before any modification: an atomic replace creates a new file and would silently discard extended attributes, ACLs and file flags (and may change owner/group), which this server cannot inspect or preserve. Use IN_PLACE (same file, all metadata kept).";

/** Whether the owner's writer policy can write at all (R4). */
export function writerPolicyUsable(policy: "DISABLED" | "IN_PLACE" | "ATOMIC_SAME_DIRECTORY"): { ok: boolean; detail: string } {
  if (policy === "DISABLED") return { ok: false, detail: "activation.sourceWriter is DISABLED" };
  if (policy === "ATOMIC_SAME_DIRECTORY") return { ok: false, detail: ATOMIC_WRITER_METADATA_REFUSAL };
  return { ok: true, detail: "IN_PLACE (same inode; permissions, owner, extended attributes and ACLs kept)" };
}

export interface ReplacementGateInput {
  replacementValid: boolean;
  eligibility: "ELIGIBLE" | "PARTIALLY_ELIGIBLE" | "NOT_ELIGIBLE";
  /** The operation bound to this exact diff, if any. */
  operation: { state: string; responseOutcome: string; responseConfirmed: boolean; boundToThisDiff: boolean; sourceEvidenceStale: boolean } | null;
  writerPolicy: "DISABLED" | "IN_PLACE" | "ATOMIC_SAME_DIRECTORY";
  durableRecords: boolean;
}

export interface ReplacementPrerequisite {
  id: string;
  title: string;
  status: "SATISFIED" | "NOT_SATISFIED" | "AT_EXECUTION";
  detail: string;
}

export interface ReplacementGateDecision {
  /** READY = may be offered; the host dialog and single-use authorization are still required at execution. */
  status: "READY" | "BLOCKED";
  prerequisites: ReplacementPrerequisite[];
  blockers: string[];
}

export function evaluateReplacementGate(i: ReplacementGateInput): ReplacementGateDecision {
  const p = (id: string, title: string, ok: boolean, detail: string): ReplacementPrerequisite => ({ id, title, status: ok ? "SATISFIED" : "NOT_SATISFIED", detail });
  const op = i.operation;
  // Only the direct response of the one-click Send Request authorizes a replacement; a pasted (manual) response never does.
  const responseOk = !!op && op.state === "DIRECT_RESPONSE_CONFIRMED" && op.boundToThisDiff && op.responseConfirmed && op.responseOutcome === "CONFIRMED" && !op.sourceEvidenceStale;
  const prerequisites: ReplacementPrerequisite[] = [
    p("R1", "Current, fully revalidated source diff", i.replacementValid, i.replacementValid ? "revalidated" : "stale, superseded, expired or not revalidated"),
    p("R2", "Every selected occurrence has an exact supported edit", i.eligibility === "ELIGIBLE", i.eligibility === "ELIGIBLE" ? "all selected occurrences replaceable" : `eligibility ${i.eligibility}: narrow blocked occurrences out first`),
    p(
      "R3",
      "Complete confirmed bulkupsert response for every key and selected brand (direct response of the one-click Send Request), bound to this diff",
      responseOk,
      !op ? "no localization operation is bound to this source diff" : !op.boundToThisDiff ? "the operation is bound to a different source diff" : op.sourceEvidenceStale ? "source evidence changed after the response" : op.state === "MANUAL_RESPONSE_CONFIRMED" ? "a pasted (manual) response never leads to source localization" : `operation ${op.state}, response ${op.responseOutcome}`,
    ),
    p("R4", "Owner source-writer policy that preserves file metadata", writerPolicyUsable(i.writerPolicy).ok, writerPolicyUsable(i.writerPolicy).detail),
    p("R5", "Durable operation records and cross-process locks", i.durableRecords, i.durableRecords ? "enabled" : "activation.stateDirectory is not ENABLED"),
    { id: "R6", title: "Send Request click on exactly this reviewed plan (single-use, server-checked)", status: "AT_EXECUTION", detail: "given by the one-click Send Request in the browser review; never from a tool argument, dialog answer or agent statement" },
  ];
  const blockers = prerequisites.filter((x) => x.status === "NOT_SATISFIED").map((x) => `${x.id} ${x.title}: ${x.detail}`);
  return { status: blockers.length ? "BLOCKED" : "READY", prerequisites, blockers };
}
