/**
 * Pure request admission rules of the Local Browser Review listener (no I/O; unit-tested).
 *
 * Localhost is not an authorization boundary. Before any route runs, a request must:
 * - carry exactly `Host: 127.0.0.1:<port>` (defeats DNS rebinding and Host manipulation);
 * - use an explicitly listed method + path (six routes; no query strings, no file paths, no generic tool endpoint);
 * - for every state-changing request (POST): carry `Origin: http://127.0.0.1:<port>` and `Content-Type: application/json`
 *   (cross-origin pages cannot send this without a CORS preflight, which is never granted);
 * - for API reads: not be a cross-site request (`Sec-Fetch-Site`, when present, must be same-origin or none) and, when an
 *   Origin is present, carry the exact loopback origin.
 * Session authentication (custom header) is checked afterwards by the server.
 */

export const LOOPBACK_ADDRESS = "127.0.0.1";

export type Route = "PAGE" | "SESSION" | "STATE" | "UPDATE" | "EXECUTE" | "CLOSE";

const ROUTES: Readonly<Record<string, { method: "GET" | "POST"; route: Route }>> = Object.freeze({
  "/review": { method: "GET", route: "PAGE" },
  "/api/session": { method: "POST", route: "SESSION" },
  "/api/review": { method: "GET", route: "STATE" },
  "/api/review/update": { method: "POST", route: "UPDATE" },
  "/api/review/execute": { method: "POST", route: "EXECUTE" },
  "/api/review/close": { method: "POST", route: "CLOSE" },
});

export interface RequestFacts {
  method: string | undefined;
  url: string | undefined;
  host: string | undefined;
  origin: string | undefined;
  secFetchSite: string | undefined;
  contentType: string | undefined;
  port: number;
}

export type Admission = { ok: true; route: Route } | { ok: false; status: 400 | 403 | 404 | 405 | 415 | 421; reason: string };

export function expectedOrigin(port: number): string {
  return `http://${LOOPBACK_ADDRESS}:${port}`;
}

export function admitRequest(r: RequestFacts): Admission {
  if (r.host !== `${LOOPBACK_ADDRESS}:${r.port}`) return { ok: false, status: 421, reason: "unexpected Host" };
  const url = r.url ?? "";
  if (!url.startsWith("/") || url.includes("?") || url.includes("#") || url.includes("\\") || url.includes("%")) return { ok: false, status: 404, reason: "not found" };
  const entry = ROUTES[url];
  if (!entry) return { ok: false, status: 404, reason: "not found" };
  if (r.method !== entry.method) return { ok: false, status: 405, reason: "method not allowed" };
  const origin = expectedOrigin(r.port);
  if (r.origin !== undefined && r.origin !== origin) return { ok: false, status: 403, reason: "cross-origin request refused" };
  if (entry.route !== "PAGE" && r.secFetchSite !== undefined && r.secFetchSite !== "same-origin" && r.secFetchSite !== "none") return { ok: false, status: 403, reason: "cross-site request refused" };
  if (entry.method === "POST") {
    if (r.origin !== origin) return { ok: false, status: 403, reason: "missing or foreign Origin" };
    const type = (r.contentType ?? "").split(";")[0]?.trim().toLowerCase();
    if (type !== "application/json") return { ok: false, status: 415, reason: "JSON required" };
  }
  return { ok: true, route: entry.route };
}

/** Headers sent with every response (the page itself additionally gets its nonce-based CSP). */
export function securityHeaders(contentType: string, csp: string): Record<string, string> {
  return {
    "Content-Type": contentType,
    "Cache-Control": "no-store",
    Pragma: "no-cache",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
    "Content-Security-Policy": csp,
  };
}

export function pageCsp(nonce: string): string {
  return [
    "default-src 'none'",
    `script-src 'nonce-${nonce}'`,
    `style-src 'nonce-${nonce}'`,
    "connect-src 'self'",
    "img-src 'none'",
    "font-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
}

export const API_CSP = "default-src 'none'; frame-ancestors 'none'";
