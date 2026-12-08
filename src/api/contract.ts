/**
 * Localization API contract evidence and the live-execution gate (PHASE 06, API_CONTRACT.md §8–§9).
 *
 * Every requirement is labelled by its evidence. Synthetic test fixtures never establish anything.
 * The gate is pure and returns BLOCKED until every prerequisite is satisfied by established evidence
 * AND a trusted human approval bound to the exact plan exists (PHASE 07). There is no bypass input.
 */

export type EvidenceStatus = "KNOWN_FROM_OWNER" | "UNKNOWN";

export interface ContractRequirement {
  id: string;
  requirement: string;
  status: EvidenceStatus;
  evidence: string;
  blocker: string | null;
}

export const API_CONTRACT_EVIDENCE: readonly ContractRequirement[] = Object.freeze([
  { id: "method", requirement: "HTTP method", status: "KNOWN_FROM_OWNER", evidence: "POST (owner, PHASE 00/03.1 briefs)", blocker: null },
  { id: "headers", requirement: "Request headers", status: "KNOWN_FROM_OWNER", evidence: "accept: */*, Content-Type: application/json (owner); nothing else is sent", blocker: null },
  { id: "body", requirement: "Request body shape", status: "KNOWN_FROM_OWNER", evidence: "JSON array of { key, storeId, tenantId, lastModifiedId, tag[], values[{value, languageCode}] } (owner examples)", blocker: null },
  { id: "authentication", requirement: "Authentication requirements", status: "UNKNOWN", evidence: "none supplied; no header is invented", blocker: "BLK-004" },
  { id: "requiredFields", requirement: "Required vs optional request fields", status: "UNKNOWN", evidence: "only examples", blocker: "BLK-003" },
  { id: "lastModifiedId", requirement: "lastModifiedId semantics", status: "UNKNOWN", evidence: "examples used 0 and 1; provisional 1", blocker: "BLK-006" },
  { id: "tags", requirement: "Tag semantics and limits", status: "UNKNOWN", evidence: "owner examples [\"atlas\"], [\"atlas\",\"cop_locales\"]; provisional validation", blocker: "OD-040" },
  { id: "limits", requirement: "Payload size / record count limits", status: "UNKNOWN", evidence: "local builder limits only (1 000 entries, 4 MiB)", blocker: "BLK-003" },
  { id: "responseSchema", requirement: "Response schema (success and errors)", status: "UNKNOWN", evidence: "none", blocker: "BLK-003" },
  { id: "createOrUpdate", requirement: "Does bulkupsert create, update or both?", status: "UNKNOWN", evidence: "the name suggests upsert; never inferred", blocker: "BLK-001" },
  { id: "lookup", requirement: "Existing-key lookup per tenant/store", status: "UNKNOWN", evidence: "no lookup endpoint known; none is invented", blocker: "BLK-002" },
  { id: "remoteUniqueness", requirement: "Remote key uniqueness scope", status: "UNKNOWN", evidence: "per store, per tenant or global — unknown", blocker: "BLK-002" },
  { id: "createOnly", requirement: "Atomic create-only (no overwrite) guarantee", status: "UNKNOWN", evidence: "none; a preflight lookup alone is not sufficient", blocker: "BLK-001" },
  { id: "perRecordResults", requirement: "Per-record success/failure reporting", status: "UNKNOWN", evidence: "none", blocker: "BLK-003" },
  { id: "partialSuccess", requirement: "Partial success behavior", status: "UNKNOWN", evidence: "none", blocker: "BLK-003" },
  { id: "timeouts", requirement: "Timeout / ambiguous outcome semantics", status: "UNKNOWN", evidence: "none", blocker: "BLK-003" },
  { id: "idempotency", requirement: "Retry / idempotency guarantees", status: "UNKNOWN", evidence: "none; no automatic retry is ever made", blocker: "BLK-001" },
  { id: "readBack", requirement: "Verification / read-back of created records", status: "UNKNOWN", evidence: "none", blocker: "BLK-002" },
  { id: "transportSecurity", requirement: "Plain-HTTP internal endpoint acceptable?", status: "UNKNOWN", evidence: "default endpoint is http://; owner/security confirmation missing", blocker: "BLK-005" },
] satisfies ContractRequirement[]);

export type PrerequisiteStatus = "SATISFIED" | "NOT_SATISFIED";

export interface Prerequisite {
  id: string;
  title: string;
  status: PrerequisiteStatus;
  detail: string;
}

export interface GateInput {
  workflowMode: "MANUAL_EXPORT" | "DIRECT_API_SUBMISSION";
  planCurrent: boolean;
  evidenceValid: boolean;
  reservationsValid: boolean;
  localConflictsResolved: boolean;
  contract: readonly ContractRequirement[];
  remote: { status: "NOT_CHECKED" | "VERIFIED_ABSENT" | "EXISTS" | "UNKNOWN"; provenance: "NONE" | "SYNTHETIC_TEST" | "ESTABLISHED_CONTRACT" };
  destination: { authorized: boolean; transportAcceptable: boolean } | null;
  /** Trusted human approval bound to the exact plan fingerprint (PHASE 07). Always null in PHASE 06. */
  approval: null;
  bodyVerified: boolean;
}

export interface GateDecision {
  status: "BLOCKED";
  prerequisites: Prerequisite[];
  blockers: string[];
}

/**
 * Live-execution gate. In PHASE 06 the result type is BLOCKED only: the trusted approval input cannot be supplied
 * (type `null`) and no tool calls the API client. The prerequisites are reported for transparency.
 */
export function evaluateExecutionGate(i: GateInput): GateDecision {
  const unknown = i.contract.filter((c) => c.status !== "KNOWN_FROM_OWNER");
  const established = (id: string): boolean => i.contract.some((c) => c.id === id && c.status === "KNOWN_FROM_OWNER");
  const p = (id: string, title: string, ok: boolean, detail: string): Prerequisite => ({ id, title, status: ok ? "SATISFIED" : "NOT_SATISFIED", detail });
  const remoteOk = i.remote.status === "VERIFIED_ABSENT" && i.remote.provenance === "ESTABLISHED_CONTRACT";
  const prerequisites: Prerequisite[] = [
    p("P1", "Current authoritative payload plan", i.planCurrent, i.planCurrent ? "plan is current" : "plan is stale, superseded or expired"),
    p("P2", "Full Git scope, profile, extraction and draft validation", i.evidenceValid, i.evidenceValid ? "revalidated in this call" : "evidence not VALID"),
    p("P3", "Valid same-session key reservations", i.reservationsValid, i.reservationsValid ? "held" : "missing or released"),
    p("P4", "No unresolved local key conflicts", i.localConflictsResolved, i.localConflictsResolved ? "all entries LOCALLY_VALIDATED" : "draft not LOCALLY_VALIDATED"),
    p("P5", "Verified API contract", unknown.length === 0, unknown.length === 0 ? "all requirements established" : `unknown: ${unknown.map((c) => `${c.id} (${c.blocker ?? "?"})`).join(", ")}`),
    p(
      "P6",
      "Verified remote uniqueness and create-only protection",
      remoteOk && established("createOnly"),
      `remote ${i.remote.status} (${i.remote.provenance}); create-only guarantee ${established("createOnly") ? "established" : "NOT established — a lookup alone never authorizes an upsert"}`,
    ),
    p("P7", "Authorized destination and acceptable transport", i.workflowMode === "DIRECT_API_SUBMISSION" && !!i.destination?.authorized && !!i.destination.transportAcceptable, i.workflowMode === "MANUAL_EXPORT" ? "MANUAL_EXPORT: no destination (direct execution not requested)" : !i.destination ? "no destination" : `authorized ${i.destination.authorized}, transport acceptable ${i.destination.transportAcceptable}`),
    p("P8", "Trusted human approval bound to the exact plan", false, "no trusted approval channel exists before PHASE 07 (BLK-007); no tool argument or agent statement can satisfy this"),
    p("P9", "Verified request body and destination identity", i.bodyVerified, i.bodyVerified ? "rebuilt body hash matches the plan" : "body not re-verified"),
  ];
  return { status: "BLOCKED", prerequisites, blockers: prerequisites.filter((x) => x.status === "NOT_SATISFIED").map((x) => `${x.id} ${x.title}: ${x.detail}`) };
}

/** Owner checklist of API evidence still required before live execution (derived from the table above). */
export function missingApiEvidence(contract: readonly ContractRequirement[] = API_CONTRACT_EVIDENCE): string[] {
  return contract.filter((c) => c.status !== "KNOWN_FROM_OWNER").map((c) => `${c.requirement} — ${c.blocker ?? ""}`);
}
