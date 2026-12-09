import { createServer } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { REQUEST_HEADERS, sendBulkUpsert, type TransportRequest } from "../../src/api/client.js";
import { createNodeHttpTransport, refusedAddress } from "../../src/api/http-transport.js";
import { startTestApiServer, type TestApiServer } from "../helpers/bulkupsert-server.js";

/**
 * The REAL Node.js transport (activation milestone, OD-051) against ISOLATED loopback servers only. Loopback is
 * permitted solely through the TEST-ONLY `allowLoopback` option, which production code never sets (reachability test).
 */

const servers: TestApiServer[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) await s.close();
});
const server = async () => {
  const s = await startTestApiServer();
  servers.push(s);
  // Raw transport tests post a tiny non-payload body: answer with a fixed JSON document.
  s.reply(() => ({ status: 200, body: '{"isSuccess":true}' }));
  return s;
};
const request = (url: string, over: Partial<TransportRequest> = {}): TransportRequest => ({ method: "POST", url, headers: REQUEST_HEADERS, body: new Uint8Array(Buffer.from('[{"key":"a"}]')), signal: new AbortController().signal, maxResponseBytes: 4096, ...over });

describe("Real Node.js HTTP transport (AC-133)", { timeout: 60_000 }, () => {
  it("AC-133 sends exactly one POST with the exact headers and body; loopback is refused unless the test-only option is set (nothing is sent)", async () => {
    const s = await server();
    const prod = createNodeHttpTransport();
    expect(await prod(request(s.url))).toEqual({ kind: "error", phase: "BEFORE_SEND", code: "FORBIDDEN_ADDRESS" });
    expect(s.requests).toHaveLength(0);
    const t = createNodeHttpTransport({ allowLoopback: true });
    const r = await t(request(s.url));
    expect(r).toMatchObject({ kind: "response", status: 200, finalUrl: s.url });
    expect(s.requests).toHaveLength(1);
    expect(s.requests[0]).toMatchObject({ method: "POST", body: '[{"key":"a"}]' });
    expect(s.requests[0]?.headers).toMatchObject({ accept: "*/*", "content-type": "application/json", "content-length": "13" });
    expect(s.requests[0]?.headers.authorization).toBeUndefined();
  });

  it("AC-133 refuses unsupported schemes, embedded credentials, other methods and metadata / link-local / unspecified addresses before sending", async () => {
    const t = createNodeHttpTransport({ allowLoopback: true });
    expect(await t(request("ftp://127.0.0.1/x"))).toMatchObject({ phase: "BEFORE_SEND", code: "UNSUPPORTED_SCHEME" });
    expect(await t(request("http://user:pw@127.0.0.1/x"))).toMatchObject({ phase: "BEFORE_SEND", code: "CREDENTIALS_IN_URL" });
    expect(await t(request("http://127.0.0.1/x", { method: "GET" as "POST" }))).toMatchObject({ phase: "BEFORE_SEND", code: "METHOD_NOT_ALLOWED" });
    for (const ip of ["169.254.169.254", "0.0.0.0", "100.100.100.200", "224.0.0.1"]) {
      const r = createNodeHttpTransport({ resolve: () => Promise.resolve([{ address: ip, family: 4 }]) });
      expect(await r(request("http://metadata.internal.example/x")), ip).toMatchObject({ phase: "BEFORE_SEND", code: "FORBIDDEN_ADDRESS" });
    }
    const failing = createNodeHttpTransport({ resolve: () => Promise.reject(Object.assign(new Error("no"), { code: "ENOTFOUND" })) });
    expect(await failing(request("http://unknown.internal.example/x"))).toMatchObject({ phase: "BEFORE_SEND", code: "ENOTFOUND" });
  });

  it("AC-133 DNS is resolved once and pinned (Host header keeps the authorized name); private addresses are allowed for the internal endpoint; environment proxies are ignored", async () => {
    const s = await server();
    const port = new URL(s.url).port;
    const t = createNodeHttpTransport({ allowLoopback: true, resolve: () => Promise.resolve([{ address: "127.0.0.1", family: 4 }]) });
    const saved = { HTTP_PROXY: process.env.HTTP_PROXY, http_proxy: process.env.http_proxy, NODE_USE_ENV_PROXY: process.env.NODE_USE_ENV_PROXY };
    process.env.HTTP_PROXY = "http://127.0.0.1:9";
    process.env.http_proxy = "http://127.0.0.1:9";
    process.env.NODE_USE_ENV_PROXY = "1";
    try {
      const r = await t(request(`http://test.internal.api.example:${port}/localization-api/api/Localization/bulkupsert`));
      expect(r).toMatchObject({ kind: "response", status: 200 });
    } finally {
      for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    expect(s.requests[0]?.headers.host).toBe(`test.internal.api.example:${port}`);
    // Private ranges are allowed (the internal endpoint lives on the company network over VPN) — checked without connecting.
    for (const ip of ["10.1.2.3", "172.16.5.4", "192.168.1.10", "fd12::1"]) expect(refusedAddress(ip), ip).toBe(false);
    for (const ip of ["127.0.0.1", "::1", "169.254.169.254", "0.0.0.0", "239.1.1.1"]) expect(refusedAddress(ip), ip).toBe(true);
    expect(refusedAddress("127.0.0.1", true)).toBe(false);
  });

  it("AC-133 redirects are returned, never followed; response size is bounded; refused connections are BEFORE_SEND; a hanging server times out once without retry", async () => {
    const s = await server();
    const t = createNodeHttpTransport({ allowLoopback: true });
    s.reply(() => ({ status: 302, body: "", headers: { location: `${s.url}?again=1` } }));
    expect(await t(request(s.url))).toMatchObject({ kind: "response", status: 302 });
    expect(s.requests).toHaveLength(1);
    s.reply(() => ({ status: 200, body: "x".repeat(10_000) }));
    const big = await t(request(s.url, { maxResponseBytes: 1_000 }));
    expect(big.kind === "response" ? big.body.byteLength : 0).toBe(1_001);
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, "127.0.0.1", () => resolve()));
    const port = (closed.address() as { port: number }).port;
    await new Promise<void>((resolve) => closed.close(() => resolve()));
    expect(await t(request(`http://127.0.0.1:${port}/x`))).toMatchObject({ kind: "error", phase: "BEFORE_SEND", code: "ECONNREFUSED" });
    s.reply(() => "HANG");
    const before = s.requests.length;
    const out = await sendBulkUpsert({ url: s.url, body: new Uint8Array(Buffer.from("[]")), bodySha256: "4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945", expected: [] }, t, { timeoutMs: 300, maxResponseBytes: 4096 });
    expect(out).toMatchObject({ classification: "TIMEOUT", mutationOutcome: "UNKNOWN", retryPermitted: false });
    expect(s.requests.length - before).toBe(1);
  });
});
