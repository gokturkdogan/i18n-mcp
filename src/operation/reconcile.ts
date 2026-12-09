import type { ReconciliationOutcome, RecordState, RecordVerification } from "./model.js";

/**
 * Per-record remote reconciliation (PHASE 09 §9–§10, API_CONTRACT §12).
 *
 * Input is a read-back of remote records for the operation's EXACT payload inventory. No production source of such a
 * read-back exists (BLK-002: no verified lookup/read-back contract), so production always reconciles with `null` →
 * UNSUPPORTED_VERIFICATION. Synthetic read-backs exist only in tests and stay labelled SYNTHETIC_TEST.
 *
 * Rules: every expected key × tenant/store is accounted for; matching values alone never prove creation (creation must
 * be attributed to THIS request body); a pre-existing record is a conflict and is never reused or overwritten; rows for
 * targets that were not requested are reported, never counted; uniqueness scope comes from the contract, not from here.
 */

export interface ExpectedRecord {
  key: string;
  tenantId: number;
  storeId: number;
  tr: string;
  en: string;
}

export interface RemoteReadback {
  provenance: "SYNTHETIC_TEST" | "ESTABLISHED_CONTRACT";
  /** Atomic create-only semantics established for the request that created the records (BLK-001). */
  createOnly: boolean;
  rows: Array<{
    key: string;
    tenantId: number;
    storeId: number;
    state: "PRESENT" | "ABSENT" | "UNKNOWN";
    tr: string | null;
    en: string | null;
    /** Body SHA-256 of the request that created the record, when the contract attributes creation; null = unknown. */
    createdByRequestSha256: string | null;
    /** The record existed before the operation's request (contract-provided). */
    preExisting: boolean | null;
  }>;
}

export interface ReconciliationResult {
  phase: "BEFORE_SUBMISSION" | "AFTER_SUBMISSION";
  outcome: ReconciliationOutcome;
  provenance: "NONE" | RemoteReadback["provenance"];
  records: RecordVerification[];
  counts: { expected: number; verified: number; conflicts: number; failed: number; unknown: number; unsupported: number };
  unexpectedRows: Array<{ key: string; tenantId: number; storeId: number }>;
  /** Only complete verification under an ESTABLISHED create-only contract can ever satisfy the production prerequisite. */
  productionEligible: boolean;
  notes: string[];
}

const id = (r: { key: string; tenantId: number; storeId: number }): string => `${r.key}\u0000${r.tenantId}\u0000${r.storeId}`;

export function reconcileRecords(expected: readonly ExpectedRecord[], payloadSha256: string, phase: ReconciliationResult["phase"], readback: RemoteReadback | null): ReconciliationResult {
  const notes: string[] = [];
  const rows = new Map((readback?.rows ?? []).map((r) => [id(r), r]));
  const expectedIds = new Set(expected.map(id));
  const unexpectedRows = (readback?.rows ?? []).filter((r) => !expectedIds.has(id(r))).map((r) => ({ key: r.key, tenantId: r.tenantId, storeId: r.storeId }));
  if (unexpectedRows.length) notes.push(`${unexpectedRows.length} read-back row(s) for keys or tenant/store pairs that were not requested were ignored`);
  if (!readback) notes.push("no verified remote read-back contract exists (BLK-002): remote verification is UNSUPPORTED; manual submissions cannot be verified and replacement stays blocked");
  if (readback?.provenance === "SYNTHETIC_TEST") notes.push("SYNTHETIC read-back: never production evidence");
  const records: RecordVerification[] = expected.map((e) => {
    const r = rows.get(id(e));
    const v = (state: RecordState, detail: string): RecordVerification => ({ key: e.key, tenantId: e.tenantId, storeId: e.storeId, state, detail });
    if (!readback) return v("UNSUPPORTED_VERIFICATION", "no read-back contract (BLK-002)");
    if (!r) return v("NOT_CHECKED", "the read-back contains no row for this key and tenant/store");
    if (r.state === "UNKNOWN") return v("UNKNOWN_OUTCOME", "the remote state could not be established");
    if (phase === "BEFORE_SUBMISSION") return r.state === "ABSENT" ? v("NOT_FOUND_BEFORE_CREATION", "absent at check time (not a create-only guarantee)") : v("EXISTING_KEY_CONFLICT", "the key already exists remotely: a new key is required; the existing record is never reused or overwritten");
    if (r.state === "ABSENT") return v("MISSING_AFTER_SUBMISSION", "not present after the submission");
    if (r.preExisting === true) return v("EXISTING_KEY_CONFLICT", "a pre-existing record: never reused or overwritten");
    const createdByThis = r.createdByRequestSha256 !== null && r.createdByRequestSha256 === payloadSha256;
    if (!createdByThis) return v("UNKNOWN_OUTCOME", r.createdByRequestSha256 === null ? "present, but creation by this request is not established (matching values are not creation proof)" : "created by a different request body");
    if (r.tr === null || r.en === null) return v("CREATION_CONFIRMED", "creation by this request confirmed; values not returned by the read-back");
    if (r.tr !== e.tr || r.en !== e.en) return v("VALUE_MISMATCH", `remote values differ (${r.tr !== e.tr ? "Turkish" : ""}${r.tr !== e.tr && r.en !== e.en ? " and " : ""}${r.en !== e.en ? "English" : ""})`);
    return v("VALUES_VERIFIED", "created by this request with exactly the planned Turkish and English values");
  });
  const n = (...s: RecordState[]): number => records.filter((r) => s.includes(r.state)).length;
  const counts = { expected: records.length, verified: n("VALUES_VERIFIED"), conflicts: n("EXISTING_KEY_CONFLICT"), failed: n("MISSING_AFTER_SUBMISSION", "VALUE_MISMATCH"), unknown: n("UNKNOWN_OUTCOME", "NOT_CHECKED", "CREATION_CONFIRMED"), unsupported: n("UNSUPPORTED_VERIFICATION") };
  let outcome: ReconciliationOutcome;
  if (!readback) outcome = "UNSUPPORTED";
  else if (counts.conflicts > 0) outcome = "CONFLICT";
  else if (phase === "BEFORE_SUBMISSION") outcome = n("NOT_FOUND_BEFORE_CREATION") === records.length ? "CLEAR" : "UNKNOWN";
  else if (counts.verified === records.length && records.length > 0) outcome = "VERIFIED";
  else if (counts.failed > 0) outcome = "PARTIAL";
  else outcome = "UNKNOWN";
  if (outcome === "VERIFIED" && !readback?.createOnly) notes.push("all records match, but create-only semantics were not established (BLK-001): not production-eligible");
  return {
    phase,
    outcome,
    provenance: readback?.provenance ?? "NONE",
    records,
    counts,
    unexpectedRows,
    productionEligible: outcome === "VERIFIED" && readback?.provenance === "ESTABLISHED_CONTRACT" && readback.createOnly,
    notes,
  };
}
