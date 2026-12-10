import { describe, expect, it } from "vitest";
import { classifyResponse, prepareRequest, REQUEST_HEADERS, sendBulkUpsert, type PreparedRequest } from "../../src/api/client.js";
import { buildBulkUpsertPayload, type BuiltPayload } from "../../src/payload/builder.js";
import { DEFAULT_LOCALIZATION_ENDPOINT } from "../../src/payload/endpoint.js";
import { RAW_RESPONSE_DISPLAY_BYTES, rawResponseOf } from "../../src/tools/execution.js";
import { upsertResponse } from "../helpers/bulkupsert-server.js";
import { json, scriptedTransport } from "../helpers/synthetic-api.js";

/**
 * API client with an injected in-memory transport. Responses follow the OWNER-SUPPLIED bulkupsert success contract
 * (activation milestone); two-language responses are synthetic (the owner example returned one language).
 */

const built = buildBulkUpsertPayload({
  entries: [
    { key: "productDetail.shipping.freeShipping", tr: "Ücretsiz Kargo", en: "Free Shipping" },
    { key: "campaign.cta.discover", tr: "Keşfet", en: "Discover" },
  ],
  brandIds: ["beymen", "network"],
  tags: ["atlas", "cop_locales"],
}) as BuiltPayload;
const expected = built.payload.map((r) => ({ key: r.key, tenantId: r.tenantId, storeId: r.storeId, tr: r.values[0].value, en: r.values[1].value, tags: r.tag }));
const req: PreparedRequest = prepareRequest({ json: built.json, sha256: built.sha256, expected }, DEFAULT_LOCALIZATION_ENDPOINT);
const opts = { timeoutMs: 1_000, maxResponseBytes: 64 * 1024 };
const bytes = (s: string): Uint8Array => new Uint8Array(Buffer.from(s, "utf8"));
const ok = (status: number, body: Uint8Array) => scriptedTransport(() => ({ kind: "response", status, body, finalUrl: DEFAULT_LOCALIZATION_ENDPOINT }));

describe("REQ-API-012 request construction (exact body, exact headers, one attempt)", () => {
  it("AC-131 POSTs exactly the plan bytes with exactly the owner headers (no authentication), once; lastModifiedId 0", async () => {
    const t = ok(200, bytes(upsertResponse(built.json)));
    await sendBulkUpsert(req, t.transport, opts);
    expect(t.calls).toHaveLength(1);
    const c = t.calls[0];
    expect(c?.method).toBe("POST");
    expect(c?.url).toBe(DEFAULT_LOCALIZATION_ENDPOINT);
    expect(c?.headers).toEqual({ accept: "*/*", "Content-Type": "application/json" });
    expect(REQUEST_HEADERS).toEqual(c?.headers);
    expect(Buffer.from(c?.body ?? []).toString("utf8")).toBe(built.json);
    expect(built.payload.every((r) => r.lastModifiedId === 0)).toBe(true);
  });

  it("refuses a body that does not match the plan hash (no request is made)", async () => {
    expect(() => prepareRequest({ json: built.json, sha256: "0".repeat(64), expected }, DEFAULT_LOCALIZATION_ENDPOINT)).toThrow(/does not match/);
    const t = ok(200, bytes(upsertResponse(built.json)));
    const tampered: PreparedRequest = { ...req, body: new Uint8Array(Buffer.from(built.json.replace("Keşfet", "Kesfet"), "utf8")) };
    expect(await sendBulkUpsert(tampered, t.transport, opts)).toMatchObject({ classification: "NOT_SENT", mutationOutcome: "NOT_SENT" });
    expect(t.calls).toHaveLength(0);
  });
});

describe("REQ-API-013 classification against the owner-supplied bulkupsert response contract", () => {
  it("AC-131 a complete success response confirms every record (created or updated: upsert); incomplete responses are PARTIAL, never success", async () => {
    const success = await sendBulkUpsert(req, ok(200, bytes(upsertResponse(built.json, { reverse: true }))).transport, opts);
    expect(success).toMatchObject({ classification: "UPSERT_CONFIRMED", mutationOutcome: "CONFIRMED", httpStatus: 200, retryPermitted: false, attempts: 1 });
    expect(success.analysis?.counts).toMatchObject({ expected: 4, confirmed: 4 });
    const partial = await sendBulkUpsert(req, ok(200, bytes(upsertResponse(built.json, { drop: (r) => r.key.startsWith("campaign") }))).transport, opts);
    expect(partial).toMatchObject({ classification: "INCOMPLETE_RESPONSE", mutationOutcome: "PARTIAL" });
    const trOnly = await sendBulkUpsert(req, ok(200, bytes(upsertResponse(built.json, { languages: ["tr"] }))).transport, opts);
    expect(trOnly).toMatchObject({ classification: "INCOMPLETE_RESPONSE", mutationOutcome: "PARTIAL" });
    expect(trOnly.notes.join(" ")).toMatch(/not filled in/);
  });

  it("AC-131 isSuccess false, malformed JSON, missing upsertedDataList and non-2xx statuses are UNKNOWN (the error schema is unknown); never retried", () => {
    expect(classifyResponse(req, 200, bytes(upsertResponse(built.json, { isSuccess: false })))).toMatchObject({ classification: "NOT_SUCCESS", mutationOutcome: "UNKNOWN" });
    expect(classifyResponse(req, 200, bytes("<html>ok</html>"))).toMatchObject({ classification: "SUCCESS_STATUS_MALFORMED_RESPONSE", mutationOutcome: "UNKNOWN" });
    expect(classifyResponse(req, 200, json({ isSuccess: true, data: {} }))).toMatchObject({ classification: "SUCCESS_STATUS_MALFORMED_RESPONSE", mutationOutcome: "UNKNOWN" });
    for (const [status, cls] of [[400, "REJECTED"], [401, "AUTHENTICATION_OR_AUTHORIZATION_FAILURE"], [403, "AUTHENTICATION_OR_AUTHORIZATION_FAILURE"], [409, "REJECTED"], [429, "RATE_LIMITED"], [503, "SERVER_FAILURE"]] as const) {
      expect(classifyResponse(req, status, bytes(upsertResponse(built.json))), String(status)).toMatchObject({ classification: cls, mutationOutcome: "UNKNOWN", retryPermitted: false });
    }
  });

  it("oversized responses, redirects and destination substitution are UNKNOWN outcomes", async () => {
    expect(await sendBulkUpsert(req, ok(200, new Uint8Array(70 * 1024)).transport, opts)).toMatchObject({ classification: "RESPONSE_TOO_LARGE", mutationOutcome: "UNKNOWN" });
    const redirect = scriptedTransport(() => ({ kind: "response", status: 307, body: new Uint8Array(), finalUrl: DEFAULT_LOCALIZATION_ENDPOINT }));
    expect(await sendBulkUpsert(req, redirect.transport, opts)).toMatchObject({ classification: "REDIRECT_REJECTED", mutationOutcome: "UNKNOWN" });
    expect(redirect.calls).toHaveLength(1);
    const moved = scriptedTransport(() => ({ kind: "response", status: 200, body: bytes(upsertResponse(built.json)), finalUrl: "https://elsewhere.example.invalid/bulkupsert" }));
    expect(await sendBulkUpsert(req, moved.transport, opts)).toMatchObject({ classification: "DESTINATION_MISMATCH", mutationOutcome: "UNKNOWN" });
  });

  it("timeouts and failures after sending are unknown and never retried; failures before sending are NOT_SENT with a VPN hint for unreachable hosts", async () => {
    const hang = scriptedTransport(() => "HANG");
    const t0 = Date.now();
    expect(await sendBulkUpsert(req, hang.transport, { ...opts, timeoutMs: 50 })).toMatchObject({ classification: "TIMEOUT", mutationOutcome: "UNKNOWN", retryPermitted: false, attempts: 1 });
    expect(Date.now() - t0).toBeLessThan(2_000);
    expect(hang.calls).toHaveLength(1);
    expect(hang.calls[0]?.signal.aborted).toBe(true);
    const after = scriptedTransport(() => ({ kind: "error", phase: "AFTER_SEND", code: "ECONNRESET" }));
    expect(await sendBulkUpsert(req, after.transport, opts)).toMatchObject({ classification: "UNKNOWN_OUTCOME", mutationOutcome: "UNKNOWN" });
    expect(after.calls).toHaveLength(1);
    const before = scriptedTransport(() => ({ kind: "error", phase: "BEFORE_SEND", code: "ENOTFOUND" }));
    const ns = await sendBulkUpsert(req, before.transport, opts);
    expect(ns).toMatchObject({ classification: "NOT_SENT", mutationOutcome: "NOT_SENT" });
    expect(ns.notes.join(" ")).toMatch(/check the VPN/);
    const throws = { transport: () => Promise.reject(new Error("boom")) };
    expect(await sendBulkUpsert(req, throws.transport, opts)).toMatchObject({ classification: "UNKNOWN_OUTCOME", mutationOutcome: "UNKNOWN" });
  });
});

describe("AC-141 raw response for display (text only, never cut)", () => {
  it("AC-141 returns the bytes as text when small enough and UTF-8; otherwise reports size or encoding instead of cutting; absent when nothing was received", () => {
    expect(rawResponseOf(undefined)).toEqual({ status: "NOT_RECEIVED", bytes: null, text: null });
    expect(rawResponseOf(new Uint8Array(Buffer.from('{"isSuccess":true}')))).toEqual({ status: "AVAILABLE", bytes: 18, text: '{"isSuccess":true}' });
    expect(rawResponseOf(new Uint8Array(RAW_RESPONSE_DISPLAY_BYTES + 1))).toEqual({ status: "TOO_LARGE_TO_DISPLAY", bytes: RAW_RESPONSE_DISPLAY_BYTES + 1, text: null });
    expect(rawResponseOf(new Uint8Array([0xff, 0xfe]))).toEqual({ status: "NOT_UTF8", bytes: 2, text: null });
  });
});
