import { createHash } from "node:crypto";

/**
 * Localization API client FOUNDATION (PHASE 06, API_CONTRACT.md §9–§10).
 *
 * Builds the exact bulkupsert request from an immutable plan and classifies the outcome conservatively.
 * The network transport is INJECTED: production code contains no network transport at all (static guard:
 * no node:http/https/net/dns imports, no fetch). A live Node.js transport is added only after the API
 * blockers are resolved and the owner approves it (ADR-067); until then nothing can send a request.
 * The client is never exposed as an MCP tool, accepts no caller-chosen method, header or body, sends
 * exactly one attempt, never retries and never treats an unverified response as verified creation.
 */

export const REQUEST_HEADERS: Readonly<Record<string, string>> = Object.freeze({ accept: "*/*", "Content-Type": "application/json" });

export interface TransportRequest {
  method: "POST";
  url: string;
  headers: Readonly<Record<string, string>>;
  body: Uint8Array;
  signal: AbortSignal;
  maxResponseBytes: number;
}

export type TransportResult =
  | { kind: "response"; status: number; body: Uint8Array; finalUrl: string }
  /** BEFORE_SEND: provably nothing was transmitted (e.g. refused before connect). Anything else may have reached the server. */
  | { kind: "error"; phase: "BEFORE_SEND" | "AFTER_SEND" | "UNKNOWN"; code: string };

export type Transport = (request: TransportRequest) => Promise<TransportResult>;

/** Response contract used to interpret a response. `null` = no established contract (PHASE 06 production state). */
export interface ResponseContract {
  provenance: "SYNTHETIC_TEST_ONLY" | "ESTABLISHED";
  /**
   * `receipt`: a remote-issued identifier of THIS request, when the contract provides one (PHASE 10). Creation evidence
   * is attributable to an operation only through such a per-request receipt — never through the body hash alone, because
   * identical body bytes can be submitted by other attempts or by an independent manual submission. Unknown for the real
   * API (BLK-002/BLK-003); synthetic contracts invent one for tests only.
   */
  parse(status: number, body: Uint8Array): { ok: true; records: Array<{ key: string; tenantId: number; storeId: number; result: "CREATED" | "ALREADY_EXISTS" | "FAILED" }>; receipt?: string | null } | { ok: false };
}

export interface PreparedRequest {
  url: string;
  body: Uint8Array;
  bodySha256: string;
  records: Array<{ key: string; tenantId: number; storeId: number }>;
}

export type Classification =
  | "VERIFIED_SUCCESS"
  | "SUCCESS_STATUS_UNVERIFIED"
  | "REJECTED"
  | "AUTHENTICATION_OR_AUTHORIZATION_FAILURE"
  | "REMOTE_KEY_CONFLICT"
  | "RATE_LIMITED"
  | "SERVER_FAILURE"
  | "MALFORMED_RESPONSE"
  | "RESPONSE_TOO_LARGE"
  | "PARTIAL_SUCCESS"
  | "REDIRECT_REJECTED"
  | "DESTINATION_MISMATCH"
  | "TIMEOUT"
  | "UNKNOWN_OUTCOME"
  | "NOT_SENT";

export type MutationOutcome = "VERIFIED_APPLIED" | "VERIFIED_NOT_APPLIED" | "PARTIAL" | "UNKNOWN" | "NOT_SENT";

export interface ApiOutcome {
  classification: Classification;
  mutationOutcome: MutationOutcome;
  httpStatus: number | null;
  contractProvenance: "NONE" | ResponseContract["provenance"];
  records: Array<{ key: string; tenantId: number; storeId: number; result: string }>;
  /** Remote-issued receipt of this request from a parsed contract response; null when none was established. */
  receipt: string | null;
  attempts: 1;
  /** Never: a request that may have been applied is never resent automatically. */
  retryPermitted: false;
  /** Only verified creation of EVERY record under an ESTABLISHED (non-synthetic) contract (PHASE 08 prerequisite). */
  replacementEligible: boolean;
  notes: string[];
}

/** Exact request from the plan's exact JSON (no re-serialization); the body hash must equal the plan's. */
export function prepareRequest(plan: { json: string; sha256: string; payload: ReadonlyArray<{ key: string; tenantId: number; storeId: number }> }, destinationCanonical: string): PreparedRequest {
  const body = new Uint8Array(Buffer.from(plan.json, "utf8"));
  const bodySha256 = createHash("sha256").update(body).digest("hex");
  if (bodySha256 !== plan.sha256) throw new Error("request body does not match the plan body hash");
  return { url: destinationCanonical, body, bodySha256, records: plan.payload.map((r) => ({ key: r.key, tenantId: r.tenantId, storeId: r.storeId })) };
}

function outcome(classification: Classification, mutationOutcome: MutationOutcome, httpStatus: number | null, contract: ResponseContract | null, notes: string[], records: ApiOutcome["records"] = [], receipt: string | null = null): ApiOutcome {
  const replacementEligible = classification === "VERIFIED_SUCCESS" && mutationOutcome === "VERIFIED_APPLIED" && contract?.provenance === "ESTABLISHED";
  return { classification, mutationOutcome, httpStatus, contractProvenance: contract?.provenance ?? "NONE", records, receipt, attempts: 1, retryPermitted: false, replacementEligible, notes };
}

/** Conservative classification of one HTTP response. Without an established contract nothing is "verified". */
export function classifyResponse(req: PreparedRequest, status: number, body: Uint8Array, contract: ResponseContract | null): ApiOutcome {
  const unknown = "the request reached the server; whether records were created, updated or left unchanged is unknown — no retry, no rollback, no replacement";
  if (!contract) {
    if (status >= 200 && status < 300) return outcome("SUCCESS_STATUS_UNVERIFIED", "UNKNOWN", status, null, ["HTTP 2xx without an established response contract is NOT verified creation (BLK-003)", unknown]);
    if (status === 401 || status === 403) return outcome("AUTHENTICATION_OR_AUTHORIZATION_FAILURE", "UNKNOWN", status, null, ["authentication requirements unknown (BLK-004)", unknown]);
    if (status === 409) return outcome("REMOTE_KEY_CONFLICT", "UNKNOWN", status, null, ["409 suggests a conflict, but its meaning is not established", unknown]);
    if (status === 429) return outcome("RATE_LIMITED", "UNKNOWN", status, null, ["rate limited; no automatic retry", unknown]);
    if (status >= 500) return outcome("SERVER_FAILURE", "UNKNOWN", status, null, [unknown]);
    if (status >= 400) return outcome("REJECTED", "UNKNOWN", status, null, ["request rejected; without a contract it is not established that nothing was applied", unknown]);
    return outcome("UNKNOWN_OUTCOME", "UNKNOWN", status, null, [unknown]);
  }
  if (status === 401 || status === 403) return outcome("AUTHENTICATION_OR_AUTHORIZATION_FAILURE", "VERIFIED_NOT_APPLIED", status, contract, ["contract: nothing applied"]);
  if (status === 429) return outcome("RATE_LIMITED", "VERIFIED_NOT_APPLIED", status, contract, ["contract: nothing applied; no automatic retry"]);
  if (status >= 500) return outcome("SERVER_FAILURE", "UNKNOWN", status, contract, [unknown]);
  const parsed = contract.parse(status, body);
  if (!parsed.ok) return outcome("MALFORMED_RESPONSE", "UNKNOWN", status, contract, ["response does not match the contract", unknown]);
  const expected = new Map(req.records.map((r) => [`${r.key}\u0000${r.tenantId}\u0000${r.storeId}`, r]));
  const got = new Map(parsed.records.map((r) => [`${r.key}\u0000${r.tenantId}\u0000${r.storeId}`, r]));
  if (got.size !== parsed.records.length || got.size !== expected.size || [...expected.keys()].some((k) => !got.has(k))) {
    return outcome("MALFORMED_RESPONSE", "UNKNOWN", status, contract, ["per-record results do not cover exactly the sent records", unknown], parsed.records);
  }
  const results = parsed.records;
  const receipt = typeof parsed.receipt === "string" && parsed.receipt.length > 0 && parsed.receipt.length <= 200 ? parsed.receipt : null;
  const created = results.filter((r) => r.result === "CREATED").length;
  const exists = results.filter((r) => r.result === "ALREADY_EXISTS").length;
  if (status >= 400 && created === 0) return outcome(exists ? "REMOTE_KEY_CONFLICT" : "REJECTED", "VERIFIED_NOT_APPLIED", status, contract, exists ? ["existing records were not modified; propose NEW keys"] : ["contract: nothing applied"], results, receipt);
  if (created === results.length) return outcome("VERIFIED_SUCCESS", "VERIFIED_APPLIED", status, contract, contract.provenance === "SYNTHETIC_TEST_ONLY" ? ["SYNTHETIC contract: never evidence of real API behavior"] : [], results, receipt);
  if (created === 0 && exists > 0) return outcome("REMOTE_KEY_CONFLICT", "VERIFIED_NOT_APPLIED", status, contract, ["existing records were not modified; propose NEW keys"], results, receipt);
  if (created === 0) return outcome("REJECTED", "VERIFIED_NOT_APPLIED", status, contract, ["contract: no record applied"], results, receipt);
  return outcome("PARTIAL_SUCCESS", created > 0 ? "PARTIAL" : "VERIFIED_NOT_APPLIED", status, contract, ["partial result: reconciliation is PHASE 09; no retry, no rollback"], results, receipt);
}

/** Sends exactly one request through the injected transport with bounded time and response size. */
export async function sendBulkUpsert(req: PreparedRequest, transport: Transport, options: { timeoutMs: number; maxResponseBytes: number; contract: ResponseContract | null }): Promise<ApiOutcome> {
  const hash = createHash("sha256").update(req.body).digest("hex");
  if (hash !== req.bodySha256) return outcome("NOT_SENT", "NOT_SENT", null, options.contract, ["body integrity check failed before sending"]);
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, options.timeoutMs);
  let result: TransportResult;
  try {
    result = await Promise.race([
      transport({ method: "POST", url: req.url, headers: REQUEST_HEADERS, body: req.body, signal: controller.signal, maxResponseBytes: options.maxResponseBytes }),
      new Promise<TransportResult>((resolve) => controller.signal.addEventListener("abort", () => resolve({ kind: "error", phase: "UNKNOWN", code: "ABORTED" }), { once: true })),
    ]);
  } catch {
    result = { kind: "error", phase: "UNKNOWN", code: "TRANSPORT_EXCEPTION" };
  } finally {
    clearTimeout(timer);
  }
  if (timedOut) return outcome("TIMEOUT", "UNKNOWN", null, options.contract, ["timeout: the request may have been applied — never resent automatically (reconciliation: PHASE 09)"]);
  if (result.kind === "error") {
    return result.phase === "BEFORE_SEND"
      ? outcome("NOT_SENT", "NOT_SENT", null, options.contract, [`transport failed before sending (${result.code})`])
      : outcome("UNKNOWN_OUTCOME", "UNKNOWN", null, options.contract, [`transport failed after or during sending (${result.code}); the request may have been applied`]);
  }
  if (result.finalUrl !== req.url) return outcome("DESTINATION_MISMATCH", "UNKNOWN", result.status, options.contract, ["the response came from a different URL than the authorized destination"]);
  if (result.status >= 300 && result.status < 400) return outcome("REDIRECT_REJECTED", "UNKNOWN", result.status, options.contract, ["redirects are never followed; the original request may have been processed"]);
  if (result.body.byteLength > options.maxResponseBytes) return outcome("RESPONSE_TOO_LARGE", "UNKNOWN", result.status, options.contract, [`response larger than ${options.maxResponseBytes} bytes`]);
  return classifyResponse(req, result.status, result.body, options.contract);
}
