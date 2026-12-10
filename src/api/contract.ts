/**
 * Localization API contract evidence and the direct-submission gate (API_CONTRACT.md).
 *
 * Owner contract: bulkupsert UPSERTS (existing remote records may be updated), no authentication, plain HTTP authorized
 * for the exact internal destination, lastModifiedId 0, user tags, and the documented success response is sufficient
 * evidence. A remote lookup, read-back, create-only guarantee or creation attribution is NOT_REQUIRED. Synthetic test
 * fixtures never establish anything. The gate decides whether a plan MAY be offered for submission; the submission
 * itself still needs the Send Request click (single-use execution capability) and an internal single-use API_SUBMISSION authorization.
 */

export type EvidenceStatus = "KNOWN_FROM_OWNER" | "NOT_REQUIRED" | "UNKNOWN";

export interface ContractRequirement {
  id: string;
  requirement: string;
  status: EvidenceStatus;
  evidence: string;
  /** Only requirements marked `requiredForExecution` block the gate. */
  requiredForExecution: boolean;
}

export const API_CONTRACT_EVIDENCE: readonly ContractRequirement[] = Object.freeze([
  { id: "method", requirement: "HTTP method", status: "KNOWN_FROM_OWNER", evidence: "POST", requiredForExecution: true },
  { id: "headers", requirement: "Request headers", status: "KNOWN_FROM_OWNER", evidence: "accept: */*, Content-Type: application/json; nothing else is sent", requiredForExecution: true },
  { id: "body", requirement: "Request body shape", status: "KNOWN_FROM_OWNER", evidence: "JSON array of { key, storeId, tenantId, lastModifiedId, tag[], values[{value, languageCode}] }", requiredForExecution: true },
  { id: "authentication", requirement: "Authentication requirements", status: "KNOWN_FROM_OWNER", evidence: "none: no header, API key or token; VPN connectivity is sufficient", requiredForExecution: true },
  { id: "lastModifiedId", requirement: "lastModifiedId value", status: "KNOWN_FROM_OWNER", evidence: "0", requiredForExecution: true },
  { id: "tags", requirement: "Tags", status: "KNOWN_FROM_OWNER", evidence: "developer-entered strings, several allowed; local validation unchanged", requiredForExecution: true },
  { id: "createOrUpdate", requirement: "Does bulkupsert create, update or both?", status: "KNOWN_FROM_OWNER", evidence: "upsert: an existing remote key is updated, which the owner accepts", requiredForExecution: true },
  { id: "transportSecurity", requirement: "Plain-HTTP internal endpoint", status: "KNOWN_FROM_OWNER", evidence: "authorized by the company for the exact internal destination only", requiredForExecution: true },
  { id: "successResponse", requirement: "Success response", status: "KNOWN_FROM_OWNER", evidence: "{ data: { upsertedDataList: [{ key, storeId, tenantId, createTime, lastModifiedId, tags[], values[{value, languageCode, id}], id }] }, isSuccess: true } — sufficient persistence evidence", requiredForExecution: true },
  { id: "lookup", requirement: "Existing-key lookup", status: "NOT_REQUIRED", evidence: "not required: upsert is accepted", requiredForExecution: false },
  { id: "remoteUniqueness", requirement: "Remote key uniqueness verification", status: "NOT_REQUIRED", evidence: "not required; repository-local key protection stays mandatory", requiredForExecution: false },
  { id: "createOnly", requirement: "Atomic create-only guarantee", status: "NOT_REQUIRED", evidence: "not required", requiredForExecution: false },
  { id: "readBack", requirement: "Separate read-back verification", status: "NOT_REQUIRED", evidence: "not required: the success response is sufficient", requiredForExecution: false },
  { id: "creationAttribution", requirement: "Creation attribution to one submission", status: "NOT_REQUIRED", evidence: "not required", requiredForExecution: false },
  { id: "errorResponse", requirement: "Error / failure response schema", status: "UNKNOWN", evidence: "none supplied; failures are classified conservatively (UNKNOWN / PARTIAL), never as success", requiredForExecution: false },
  { id: "twoLanguageResponse", requirement: "Response shape for a TR + EN request", status: "UNKNOWN", evidence: "the owner example returns one language; a response missing a language is reported as a coverage limitation, never filled in", requiredForExecution: false },
  { id: "partialSuccess", requirement: "Partial success behavior", status: "UNKNOWN", evidence: "none; incomplete responses are PARTIAL, never complete", requiredForExecution: false },
  { id: "timeouts", requirement: "Timeout semantics", status: "UNKNOWN", evidence: "a timed-out request may have been applied: UNKNOWN outcome, never retried automatically", requiredForExecution: false },
  { id: "limits", requirement: "Payload size / record count limits", status: "UNKNOWN", evidence: "local builder limits only (1 000 entries, 4 MiB)", requiredForExecution: false },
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
  destination: { authorized: boolean; transportAcceptable: boolean } | null;
  /** Owner storage policy: durable operation records and cross-process locks enabled in the owner config. */
  durableRecords: boolean;
  bodyVerified: boolean;
}

export interface GateDecision {
  /** READY = may be offered for submission; the Send Request click and single-use authorization are still required at execution. */
  status: "READY" | "BLOCKED";
  prerequisites: Prerequisite[];
  blockers: string[];
}

export function evaluateExecutionGate(i: GateInput): GateDecision {
  const missing = i.contract.filter((c) => c.requiredForExecution && c.status !== "KNOWN_FROM_OWNER");
  const p = (id: string, title: string, ok: boolean, detail: string): Prerequisite => ({ id, title, status: ok ? "SATISFIED" : "NOT_SATISFIED", detail });
  const direct = i.workflowMode === "DIRECT_API_SUBMISSION";
  const prerequisites: Prerequisite[] = [
    p("P1", "Current authoritative payload plan", i.planCurrent, i.planCurrent ? "plan is current" : "plan is stale, superseded or expired"),
    p("P2", "Full Git scope, profile, extraction and draft validation", i.evidenceValid, i.evidenceValid ? "revalidated" : "evidence not VALID"),
    p("P3", "Valid same-session key reservations", i.reservationsValid, i.reservationsValid ? "held" : "missing or released"),
    p("P4", "No unresolved repository-local key conflicts", i.localConflictsResolved, i.localConflictsResolved ? "all entries LOCALLY_VALIDATED" : "draft not LOCALLY_VALIDATED"),
    p("P5", "Owner API contract (method, headers, body, no auth, upsert, success response)", missing.length === 0, missing.length === 0 ? "established by the owner" : `missing: ${missing.map((c) => c.id).join(", ")}`),
    p("P6", "Direct mode with an allowlisted destination and authorized transport", direct && !!i.destination?.authorized && !!i.destination.transportAcceptable, !direct ? "MANUAL_EXPORT: no direct submission requested" : !i.destination ? "no destination" : `allowlisted ${i.destination.authorized}, transport authorized ${i.destination.transportAcceptable}`),
    p("P7", "Durable operation records and cross-process lock (owner storage policy)", i.durableRecords, i.durableRecords ? "enabled in the owner configuration" : "activation.stateDirectory is not ENABLED in the owner configuration"),
    p("P8", "Verified request body", i.bodyVerified, i.bodyVerified ? "rebuilt body hash matches the plan" : "body not re-verified"),
  ];
  const blockers = prerequisites.filter((x) => x.status === "NOT_SATISFIED").map((x) => `${x.id} ${x.title}: ${x.detail}`);
  return { status: blockers.length ? "BLOCKED" : "READY", prerequisites, blockers };
}

/** Owner checklist of API evidence still unknown (none of it blocks execution; it limits what a response can prove). */
export function missingApiEvidence(contract: readonly ContractRequirement[] = API_CONTRACT_EVIDENCE): string[] {
  return contract.filter((c) => c.status === "UNKNOWN").map((c) => `${c.requirement} — ${c.evidence}`);
}
