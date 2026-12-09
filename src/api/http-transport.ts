import { lookup } from "node:dns/promises";
import { Agent as HttpAgent, request as httpRequest } from "node:http";
import { Agent as HttpsAgent, request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import type { Transport, TransportResult } from "./client.js";
import { forbiddenResolvedAddress } from "./destination.js";

/**
 * The ONLY module with network primitives (activation milestone, OD-051; static guard). Built-in Node.js http/https —
 * no dependency. It sends exactly what the client prepared (POST, the owner headers, the exact immutable body) to the
 * exact URL the operation authorized, once:
 *
 * - http/https only; embedded credentials refused; any other method refused (nothing is sent);
 * - DNS is resolved ONCE and the connection is pinned to that address (no rebinding between check and connect); the
 *   connected socket's remote address must equal it (destination identity at the connection boundary); the Host header
 *   and TLS SNI carry the authorized host name;
 * - metadata, link-local, unspecified and multicast addresses are refused; private addresses are allowed (the
 *   authorized internal endpoint lives on the company network over VPN); LOOPBACK is refused unless the TEST-ONLY
 *   `allowLoopback` option is set — production code never sets it (compiled reachability test);
 * - a fresh agent per request (no keep-alive, no environment proxy), redirects are never followed (a 3xx is returned
 *   to the client, which rejects it), the response body is bounded (one byte over the limit is reported, the socket is
 *   destroyed), and there is no retry;
 * - errors before the socket connected are BEFORE_SEND (provably nothing sent); anything later is AFTER_SEND.
 */

export interface NodeTransportOptions {
  /** TEST-ONLY: permits loopback destinations for isolated test servers. Never set by production code. */
  allowLoopback?: boolean;
  /** Test seam for DNS (production: the system resolver). */
  resolve?: (host: string) => Promise<Array<{ address: string; family: number }>>;
}

const isLoopback = (a: string): boolean => a === "::1" || a.startsWith("127.") || a.toLowerCase().startsWith("::ffff:127.");
const isMulticast = (a: string): boolean => /^(22[4-9]|23\d)\./.test(a) || a.toLowerCase().startsWith("ff");

/** Address policy at the connection boundary: metadata, link-local, unspecified, multicast and (outside tests) loopback are refused; private ranges are allowed. */
export function refusedAddress(address: string, allowLoopback = false): boolean {
  return forbiddenResolvedAddress(address) || isMulticast(address) || (isLoopback(address) && !allowLoopback);
}

export function createNodeHttpTransport(options: NodeTransportOptions = {}): Transport {
  const resolve = options.resolve ?? ((host: string) => lookup(host, { all: true, verbatim: true }));
  return async (req): Promise<TransportResult> => {
    const refuse = (code: string): TransportResult => ({ kind: "error", phase: "BEFORE_SEND", code });
    if (req.method !== "POST") return refuse("METHOD_NOT_ALLOWED");
    let url: URL;
    try {
      url = new URL(req.url);
    } catch {
      return refuse("INVALID_URL");
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") return refuse("UNSUPPORTED_SCHEME");
    if (url.username || url.password) return refuse("CREDENTIALS_IN_URL");
    const host = url.hostname.replace(/^\[|\]$/g, "");
    let address: string;
    let family: number;
    if (isIP(host)) {
      address = host;
      family = isIP(host);
    } else {
      try {
        const found = await resolve(host);
        if (!found[0]) return refuse("ENOTFOUND");
        ({ address, family } = found[0]);
      } catch (error) {
        return refuse((error as NodeJS.ErrnoException).code ?? "ENOTFOUND");
      }
    }
    if (refusedAddress(address, options.allowLoopback === true)) return refuse("FORBIDDEN_ADDRESS");
    const https = url.protocol === "https:";
    const agent = https ? new HttpsAgent({ keepAlive: false, maxSockets: 1 }) : new HttpAgent({ keepAlive: false, maxSockets: 1 });
    return new Promise<TransportResult>((done) => {
      let settled = false;
      let connected = false;
      const finish = (r: TransportResult): void => {
        if (settled) return;
        settled = true;
        agent.destroy();
        done(r);
      };
      const r = (https ? httpsRequest : httpRequest)(
        {
          host: address,
          family,
          port: url.port ? Number(url.port) : https ? 443 : 80,
          path: `${url.pathname}${url.search}`,
          method: "POST",
          headers: { ...req.headers, Host: url.host, "Content-Length": String(req.body.byteLength) },
          agent,
          ...(https && !isIP(host) ? { servername: host } : {}),
        },
        (res) => {
          const status = res.statusCode ?? 0;
          const chunks: Buffer[] = [];
          let size = 0;
          res.on("data", (chunk: Buffer) => {
            if (settled) return;
            size += chunk.length;
            if (size > req.maxResponseBytes) {
              chunks.push(chunk);
              const body = Buffer.concat(chunks).subarray(0, req.maxResponseBytes + 1);
              res.destroy();
              finish({ kind: "response", status, body: new Uint8Array(body), finalUrl: req.url });
              return;
            }
            chunks.push(chunk);
          });
          res.on("end", () => finish({ kind: "response", status, body: new Uint8Array(Buffer.concat(chunks)), finalUrl: req.url }));
          res.on("error", () => finish({ kind: "error", phase: "AFTER_SEND", code: "RESPONSE_ABORTED" }));
        },
      );
      r.on("socket", (socket) => {
        socket.once("connect", () => {
          const remote = socket.remoteAddress ?? "";
          if (remote !== address && remote !== `::ffff:${address}`) {
            r.destroy(Object.assign(new Error("connected peer differs from the resolved destination"), { code: "DESTINATION_IDENTITY" }));
            return;
          }
          connected = true;
        });
      });
      r.on("error", (error: NodeJS.ErrnoException) => finish({ kind: "error", phase: connected ? "AFTER_SEND" : "BEFORE_SEND", code: error.code ?? "TRANSPORT_ERROR" }));
      req.signal.addEventListener("abort", () => r.destroy(Object.assign(new Error("aborted"), { code: "ABORTED" })), { once: true });
      r.end(Buffer.from(req.body));
    });
  };
}
