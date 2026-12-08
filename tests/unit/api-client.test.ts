import { describe, expect, it } from "vitest";
import { classifyResponse, prepareRequest, REQUEST_HEADERS, sendBulkUpsert, type PreparedRequest } from "../../src/api/client.js";
import { buildBulkUpsertPayload, type BuiltPayload } from "../../src/payload/builder.js";
import { DEFAULT_LOCALIZATION_ENDPOINT } from "../../src/payload/endpoint.js";
import { json, scriptedTransport, SYNTHETIC_CONTRACT } from "../helpers/synthetic-api.js";

/** PHASE 06 API client foundation with an INJECTED SYNTHETIC transport (no network exists in src/). */

const built = buildBulkUpsertPayload({
  entries: [
    { key: "productDetail.shipping.freeShipping", tr: "Ücretsiz Kargo", en: "Free Shipping" },
    { key: "campaign.cta.discover", tr: "Keşfet", en: "Discover" },
  ],
  brandIds: ["beymen", "network"],
  tags: ["atlas", "cop_locales"],
}) as BuiltPayload;
const req: PreparedRequest = prepareRequest(built, DEFAULT_LOCALIZATION_ENDPOINT);
const opts = { timeoutMs: 1_000, maxResponseBytes: 64 * 1024, contract: SYNTHETIC_CONTRACT };
const results = (result: "CREATED" | "ALREADY_EXISTS" | "FAILED" | ((i: number) => "CREATED" | "ALREADY_EXISTS" | "FAILED")) => json({ results: built.payload.map((r, i) => ({ key: r.key, tenantId: r.tenantId, storeId: r.storeId, result: typeof result === "function" ? result(i) : result })) });
const ok = (status: number, body: Uint8Array) => scriptedTransport(() => ({ kind: "response", status, body, finalUrl: DEFAULT_LOCALIZATION_ENDPOINT }));

describe("REQ-API-012 request construction (exact body, exact headers, one attempt)", () => {
  it("POSTs exactly the plan bytes with exactly the owner headers, once", async () => {
    const t = ok(200, results("CREATED"));
    await sendBulkUpsert(req, t.transport, opts);
    expect(t.calls).toHaveLength(1);
    const c = t.calls[0];
    expect(c?.method).toBe("POST");
    expect(c?.url).toBe(DEFAULT_LOCALIZATION_ENDPOINT);
    expect(c?.headers).toEqual({ accept: "*/*", "Content-Type": "application/json" });
    expect(REQUEST_HEADERS).toEqual(c?.headers);
    expect(Buffer.from(c?.body ?? []).toString("utf8")).toBe(built.json);
    expect(JSON.parse(built.json)).toEqual(built.payload);
  });

  it("refuses a body that does not match the plan hash (no request is made)", async () => {
    expect(() => prepareRequest({ ...built, sha256: "0".repeat(64) }, DEFAULT_LOCALIZATION_ENDPOINT)).toThrow(/does not match/);
    const t = ok(200, results("CREATED"));
    const tampered: PreparedRequest = { ...req, body: new Uint8Array(Buffer.from(built.json.replace("Keşfet", "Kesfet"), "utf8")) };
    expect(await sendBulkUpsert(tampered, t.transport, opts)).toMatchObject({ classification: "NOT_SENT", mutationOutcome: "NOT_SENT" });
    expect(t.calls).toHaveLength(0);
  });
});

describe("REQ-API-013 conservative response classification (SYNTHETIC contract; never real API evidence)", () => {
  it("without an established contract an HTTP 2xx is NOT verified creation", async () => {
    const r = await sendBulkUpsert(req, ok(200, json({ ok: true })).transport, { ...opts, contract: null });
    expect(r).toMatchObject({ classification: "SUCCESS_STATUS_UNVERIFIED", mutationOutcome: "UNKNOWN", replacementEligible: false, retryPermitted: false, attempts: 1, contractProvenance: "NONE" });
    for (const [status, cls] of [[400, "REJECTED"], [401, "AUTHENTICATION_OR_AUTHORIZATION_FAILURE"], [403, "AUTHENTICATION_OR_AUTHORIZATION_FAILURE"], [409, "REMOTE_KEY_CONFLICT"], [429, "RATE_LIMITED"], [503, "SERVER_FAILURE"]] as const) {
      expect(classifyResponse(req, status, new Uint8Array(), null), String(status)).toMatchObject({ classification: cls, mutationOutcome: "UNKNOWN", replacementEligible: false });
    }
  });

  it("with the synthetic contract: success, existing-key conflict, partial success, authentication, rate limiting, server failure", async () => {
    const success = await sendBulkUpsert(req, ok(200, results("CREATED")).transport, opts);
    // Verified only under the SYNTHETIC contract: never replacement-eligible (no ESTABLISHED contract exists).
    expect(success).toMatchObject({ classification: "VERIFIED_SUCCESS", mutationOutcome: "VERIFIED_APPLIED", contractProvenance: "SYNTHETIC_TEST_ONLY", replacementEligible: false });
    expect(success.notes.join(" ")).toMatch(/SYNTHETIC/);
    expect(await sendBulkUpsert(req, ok(200, results("ALREADY_EXISTS")).transport, opts)).toMatchObject({ classification: "REMOTE_KEY_CONFLICT", mutationOutcome: "VERIFIED_NOT_APPLIED" });
    expect(await sendBulkUpsert(req, ok(409, results((i) => (i === 0 ? "ALREADY_EXISTS" : "FAILED"))).transport, opts)).toMatchObject({ classification: "REMOTE_KEY_CONFLICT", mutationOutcome: "VERIFIED_NOT_APPLIED" });
    expect(await sendBulkUpsert(req, ok(207, results((i) => (i < 2 ? "CREATED" : "FAILED"))).transport, opts)).toMatchObject({ classification: "PARTIAL_SUCCESS", mutationOutcome: "PARTIAL", replacementEligible: false });
    expect(await sendBulkUpsert(req, ok(200, results("FAILED")).transport, opts)).toMatchObject({ classification: "REJECTED", mutationOutcome: "VERIFIED_NOT_APPLIED" });
    expect(await sendBulkUpsert(req, ok(401, json({})).transport, opts)).toMatchObject({ classification: "AUTHENTICATION_OR_AUTHORIZATION_FAILURE", mutationOutcome: "VERIFIED_NOT_APPLIED" });
    expect(await sendBulkUpsert(req, ok(429, json({})).transport, opts)).toMatchObject({ classification: "RATE_LIMITED", retryPermitted: false });
    expect(await sendBulkUpsert(req, ok(500, json({})).transport, opts)).toMatchObject({ classification: "SERVER_FAILURE", mutationOutcome: "UNKNOWN" });
  });

  it("malformed, incomplete or oversized responses, redirects and destination substitution are UNKNOWN outcomes", async () => {
    expect(await sendBulkUpsert(req, ok(200, new Uint8Array(Buffer.from("<html>ok</html>"))).transport, opts)).toMatchObject({ classification: "MALFORMED_RESPONSE", mutationOutcome: "UNKNOWN" });
    const missing = json({ results: built.payload.slice(1).map((r) => ({ key: r.key, tenantId: r.tenantId, storeId: r.storeId, result: "CREATED" })) });
    expect(await sendBulkUpsert(req, ok(200, missing).transport, opts)).toMatchObject({ classification: "MALFORMED_RESPONSE", mutationOutcome: "UNKNOWN" });
    expect(await sendBulkUpsert(req, ok(200, new Uint8Array(70 * 1024)).transport, opts)).toMatchObject({ classification: "RESPONSE_TOO_LARGE", mutationOutcome: "UNKNOWN" });
    const redirect = scriptedTransport(() => ({ kind: "response", status: 307, body: new Uint8Array(), finalUrl: DEFAULT_LOCALIZATION_ENDPOINT }));
    expect(await sendBulkUpsert(req, redirect.transport, opts)).toMatchObject({ classification: "REDIRECT_REJECTED", mutationOutcome: "UNKNOWN" });
    expect(redirect.calls).toHaveLength(1);
    const moved = scriptedTransport(() => ({ kind: "response", status: 200, body: results("CREATED"), finalUrl: "https://elsewhere.example.invalid/bulkupsert" }));
    expect(await sendBulkUpsert(req, moved.transport, opts)).toMatchObject({ classification: "DESTINATION_MISMATCH", mutationOutcome: "UNKNOWN" });
  });

  it("timeouts and failures after sending are unknown mutation outcomes and are never retried; failures before sending are NOT_SENT", async () => {
    const hang = scriptedTransport(() => "HANG");
    const t0 = Date.now();
    expect(await sendBulkUpsert(req, hang.transport, { ...opts, timeoutMs: 50 })).toMatchObject({ classification: "TIMEOUT", mutationOutcome: "UNKNOWN", retryPermitted: false, attempts: 1 });
    expect(Date.now() - t0).toBeLessThan(2_000);
    expect(hang.calls).toHaveLength(1);
    expect(hang.calls[0]?.signal.aborted).toBe(true);
    const after = scriptedTransport(() => ({ kind: "error", phase: "AFTER_SEND", code: "ECONNRESET" }));
    expect(await sendBulkUpsert(req, after.transport, opts)).toMatchObject({ classification: "UNKNOWN_OUTCOME", mutationOutcome: "UNKNOWN" });
    expect(after.calls).toHaveLength(1);
    const before = scriptedTransport(() => ({ kind: "error", phase: "BEFORE_SEND", code: "ECONNREFUSED" }));
    expect(await sendBulkUpsert(req, before.transport, opts)).toMatchObject({ classification: "NOT_SENT", mutationOutcome: "NOT_SENT" });
    const throws = { transport: () => Promise.reject(new Error("boom")) };
    expect(await sendBulkUpsert(req, throws.transport, opts)).toMatchObject({ classification: "UNKNOWN_OUTCOME", mutationOutcome: "UNKNOWN" });
  });
});
