import { createHash } from "node:crypto";
import { analyzeBulkUpsertResponse, type ExpectedUpsertRecord, type UpsertResponseAnalysis } from "./bulkupsert-response.js";

/** Transport error codes that mean the destination could not be reached (VPN hint). */
const CONNECTIVITY = new Set(["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "EHOSTUNREACH", "ENETUNREACH", "ETIMEDOUT", "CONNECT_TIMEOUT"]);

/**
 * Localization API client (PHASE 06 foundation, activation milestone; API_CONTRACT.md §9–§10).
 *
 * Builds the exact bulkupsert request from an immutable plan, sends it ONCE through an injected transport (production:
 * `http-transport.ts`, the only module with network primitives) and classifies the outcome conservatively against the
 * owner-supplied success contract (`bulkupsert-response.ts`). The client is never exposed as an MCP tool, accepts no
 * caller-chosen method, header, body or URL, never retries and never treats an incomplete response as success.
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

export interface PreparedRequest {
  url: string;
  body: Uint8Array;
  bodySha256: string;
  /** Exact expected records (from the immutable payload) used to validate the response. */
  expected: ExpectedUpsertRecord[];
}

export type Classification =
  | "UPSERT_CONFIRMED"
  | "INCOMPLETE_RESPONSE"
  | "NOT_SUCCESS"
  | "SUCCESS_STATUS_MALFORMED_RESPONSE"
  | "AUTHENTICATION_OR_AUTHORIZATION_FAILURE"
  | "RATE_LIMITED"
  | "SERVER_FAILURE"
  | "REJECTED"
  | "RESPONSE_TOO_LARGE"
  | "REDIRECT_REJECTED"
  | "DESTINATION_MISMATCH"
  | "TIMEOUT"
  | "UNKNOWN_OUTCOME"
  | "NOT_SENT";

/** CONFIRMED = the documented success response covers every record; PARTIAL = success response, some records unproven. */
export type MutationOutcome = "CONFIRMED" | "PARTIAL" | "UNKNOWN" | "NOT_SENT";

export interface ApiOutcome {
  classification: Classification;
  mutationOutcome: MutationOutcome;
  httpStatus: number | null;
  analysis: UpsertResponseAnalysis | null;
  attempts: 1;
  /** Never: a request that may have been applied is never resent automatically (even though the API upserts). */
  retryPermitted: false;
  notes: string[];
  /** Raw response bytes exactly as received from the authorized destination (bounded by maxResponseBytes; memory only, never persisted). */
  responseBody?: Uint8Array;
}

/** Exact request from the plan's exact JSON (no re-serialization); the body hash must equal the plan's. */
export function prepareRequest(plan: { json: string; sha256: string; expected: readonly ExpectedUpsertRecord[] }, destinationCanonical: string): PreparedRequest {
  const body = new Uint8Array(Buffer.from(plan.json, "utf8"));
  const bodySha256 = createHash("sha256").update(body).digest("hex");
  if (bodySha256 !== plan.sha256) throw new Error("request body does not match the plan body hash");
  return { url: destinationCanonical, body, bodySha256, expected: plan.expected.map((r) => ({ ...r, tags: [...r.tags] })) };
}

function outcome(classification: Classification, mutationOutcome: MutationOutcome, httpStatus: number | null, notes: string[], analysis: UpsertResponseAnalysis | null = null): ApiOutcome {
  return { classification, mutationOutcome, httpStatus, analysis, attempts: 1, retryPermitted: false, notes };
}

const UNKNOWN_NOTE = "the request reached the server; whether records were applied is not established — never retried automatically";

/** Conservative classification of one HTTP response against the owner-supplied success contract. */
export function classifyResponse(req: PreparedRequest, status: number, body: Uint8Array): ApiOutcome {
  if (status >= 200 && status < 300) {
    const a = analyzeBulkUpsertResponse(body, req.expected);
    if (a.outcome === "CONFIRMED") return outcome("UPSERT_CONFIRMED", "CONFIRMED", status, [`all ${a.counts.expected} record(s) confirmed by the bulkupsert response (records may have been created or updated)`], a);
    if (a.outcome === "INCOMPLETE") return outcome("INCOMPLETE_RESPONSE", "PARTIAL", status, [`${a.counts.confirmed} of ${a.counts.expected} record(s) confirmed; the rest are unproven`, ...a.notes], a);
    if (a.outcome === "NOT_SUCCESS") return outcome("NOT_SUCCESS", "UNKNOWN", status, [...a.notes, UNKNOWN_NOTE], a);
    return outcome("SUCCESS_STATUS_MALFORMED_RESPONSE", "UNKNOWN", status, [...a.notes, UNKNOWN_NOTE], a);
  }
  if (status === 401 || status === 403) return outcome("AUTHENTICATION_OR_AUTHORIZATION_FAILURE", "UNKNOWN", status, ["the API needs no authentication (owner): check the destination and the VPN", UNKNOWN_NOTE]);
  if (status === 429) return outcome("RATE_LIMITED", "UNKNOWN", status, ["rate limited; no automatic retry", UNKNOWN_NOTE]);
  if (status >= 500) return outcome("SERVER_FAILURE", "UNKNOWN", status, [UNKNOWN_NOTE]);
  if (status >= 400) return outcome("REJECTED", "UNKNOWN", status, ["the error-response schema is unknown: it is not established that nothing was applied", UNKNOWN_NOTE]);
  return outcome("UNKNOWN_OUTCOME", "UNKNOWN", status, [UNKNOWN_NOTE]);
}

/** Sends exactly one request through the injected transport with bounded time and response size. */
export async function sendBulkUpsert(req: PreparedRequest, transport: Transport, options: { timeoutMs: number; maxResponseBytes: number }): Promise<ApiOutcome> {
  const hash = createHash("sha256").update(req.body).digest("hex");
  if (hash !== req.bodySha256) return outcome("NOT_SENT", "NOT_SENT", null, ["body integrity check failed before sending"]);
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
  if (timedOut) return outcome("TIMEOUT", "UNKNOWN", null, ["timeout: the request may have been applied — never resent automatically"]);
  if (result.kind === "error") {
    return result.phase === "BEFORE_SEND"
      ? outcome("NOT_SENT", "NOT_SENT", null, [`nothing was sent (${result.code})${CONNECTIVITY.has(result.code) ? " — check the VPN connection to the internal network" : ""}`])
      : outcome("UNKNOWN_OUTCOME", "UNKNOWN", null, [`transport failed after or during sending (${result.code}); the request may have been applied`]);
  }
  if (result.finalUrl !== req.url) return outcome("DESTINATION_MISMATCH", "UNKNOWN", result.status, ["the response came from a different URL than the authorized destination"]);
  if (result.status >= 300 && result.status < 400) return outcome("REDIRECT_REJECTED", "UNKNOWN", result.status, ["redirects are never followed; the original request may have been processed"]);
  if (result.body.byteLength > options.maxResponseBytes) return outcome("RESPONSE_TOO_LARGE", "UNKNOWN", result.status, [`response larger than ${options.maxResponseBytes} bytes`]);
  return { ...classifyResponse(req, result.status, result.body), responseBody: result.body };
}
