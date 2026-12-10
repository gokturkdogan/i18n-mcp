import { RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { describe, expect, it } from "vitest";
import { createBrowserLauncher, isLaunchableReviewUrl, launcherFor } from "../../src/browser/launch.js";
import { admitRequest, pageCsp, securityHeaders, type RequestFacts } from "../../src/browser/request-guard.js";
import { evaluateExecutionHost } from "../../src/operation/execution-host.js";

const PORT = 51234;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const base: RequestFacts = { method: "POST", url: "/api/review/update", host: `127.0.0.1:${PORT}`, origin: ORIGIN, secFetchSite: "same-origin", contentType: "application/json", port: PORT };

describe("REQ-SEC-013 loopback review request admission (AC-145)", () => {
  it("AC-145 admits exactly the listed routes with the exact Host, Origin and JSON content type", () => {
    expect(admitRequest(base)).toEqual({ ok: true, route: "UPDATE" });
    expect(admitRequest({ ...base, method: "GET", url: "/review", origin: undefined, secFetchSite: "none", contentType: undefined })).toEqual({ ok: true, route: "PAGE" });
    expect(admitRequest({ ...base, method: "GET", url: "/api/review", origin: undefined, contentType: undefined })).toEqual({ ok: true, route: "STATE" });
    expect(admitRequest({ ...base, url: "/api/session", contentType: "application/json; charset=utf-8" })).toEqual({ ok: true, route: "SESSION" });
  });

  it("AC-145 refuses DNS rebinding / Host manipulation, cross-origin and cross-site requests, wrong methods and content types", () => {
    for (const host of ["localhost:51234", `127.0.0.1:${PORT + 1}`, "attacker.example", "127.0.0.1", undefined]) expect(admitRequest({ ...base, host })).toMatchObject({ ok: false, status: 421 });
    for (const origin of ["http://localhost:51234", "https://attacker.example", "null", `http://127.0.0.1:${PORT + 1}`]) expect(admitRequest({ ...base, origin })).toMatchObject({ ok: false, status: 403 });
    expect(admitRequest({ ...base, origin: undefined })).toMatchObject({ ok: false, status: 403 }); // POST without Origin
    expect(admitRequest({ ...base, method: "GET", url: "/api/review", origin: undefined, secFetchSite: "cross-site" })).toMatchObject({ ok: false, status: 403 });
    expect(admitRequest({ ...base, contentType: "text/plain" })).toMatchObject({ ok: false, status: 415 });
    expect(admitRequest({ ...base, contentType: "application/x-www-form-urlencoded" })).toMatchObject({ ok: false, status: 415 });
    expect(admitRequest({ ...base, method: "GET" })).toMatchObject({ ok: false, status: 405 });
    expect(admitRequest({ ...base, method: "OPTIONS" })).toMatchObject({ ok: false, status: 405 });
  });

  it("AC-145 serves no files and no generic endpoints: traversal, encoded paths, queries and unknown routes are 404", () => {
    for (const url of ["/", "/../../etc/passwd", "/review/../api/review", "/api/review?x=1", "/api/%2e%2e/review", "/api/tools/call", "/api/call", "/dist/index.js", "\\review", "/review#b=x", "/favicon.ico"]) {
      expect(admitRequest({ ...base, method: "GET", url, origin: undefined }), url).toMatchObject({ ok: false, status: 404 });
    }
  });

  it("AC-145 every response carries no-store, no-referrer, nosniff, frame denial and a nonce-based CSP without remote sources", () => {
    const h = securityHeaders("text/html", pageCsp("abcdefghijklmnopqrstuv"));
    expect(h).toMatchObject({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY" });
    expect(h["Content-Security-Policy"]).toContain("default-src 'none'");
    expect(h["Content-Security-Policy"]).toContain("script-src 'nonce-abcdefghijklmnopqrstuv'");
    expect(h["Content-Security-Policy"]).toContain("connect-src 'self'");
    expect(h["Content-Security-Policy"]).toContain("frame-ancestors 'none'");
    expect(h["Content-Security-Policy"]).not.toMatch(/https?:|\*|unsafe-inline|unsafe-eval/);
    expect(Object.keys(h).some((k) => k.toLowerCase().startsWith("access-control"))).toBe(false);
  });
});

describe("REQ-SEC-015 default-browser launcher (AC-148)", () => {
  const good = `http://127.0.0.1:${PORT}/review#b=${"a".repeat(43)}`;
  it("AC-148 launches only this listener's loopback review URL", () => {
    expect(isLaunchableReviewUrl(good, PORT)).toBe(true);
    for (const url of [`http://127.0.0.1:${PORT + 1}/review#b=${"a".repeat(43)}`, `http://localhost:${PORT}/review#b=${"a".repeat(43)}`, `https://127.0.0.1:${PORT}/review#b=${"a".repeat(43)}`, `http://127.0.0.1:${PORT}/review#b=short`, `http://127.0.0.1:${PORT}/review`, `http://127.0.0.1:${PORT}/review#b=${"a".repeat(43)}&x=1`, `file:///etc/passwd`, `http://127.0.0.1:${PORT}/review#b=${"a".repeat(42)};`, "javascript:alert(1)"]) {
      expect(isLaunchableReviewUrl(url, PORT), url).toBe(false);
    }
  });

  it("AC-148 fixed platform launchers with argument arrays (no shell, no configurable command)", () => {
    expect(launcherFor("darwin", undefined).file).toBe("/usr/bin/open");
    expect(launcherFor("darwin", undefined).args(good)).toEqual([good]);
    expect(launcherFor("win32", "C:\\Windows").args(good)).toEqual(["url.dll,FileProtocolHandler", good]);
    expect(launcherFor("win32", "D:\\Win").file).toMatch(/^D:\\Win.System32.rundll32\.exe$/);
    expect(launcherFor("win32", "\\\\evil\\share").file).toMatch(/^C:\\Windows.System32.rundll32\.exe$/);
    expect(launcherFor("linux", undefined).file).toBe("xdg-open");
  });

  it("AC-148 an invalid URL is refused before any process is started", async () => {
    const launch = createBrowserLauncher({ platform: "darwin", systemRoot: undefined });
    await expect(launch("https://attacker.example/", PORT)).resolves.toMatchObject({ status: "REFUSED" });
  });
});

describe("REQ-ACT-007 execution host gate (AC-147)", () => {
  const apps = { elicitation: { form: {} }, extensions: { "io.modelcontextprotocol/ui": { mimeTypes: [RESOURCE_MIME_TYPE] } } };
  it("AC-147 nothing may execute while the owner approved no host (the default)", () => {
    expect(evaluateExecutionHost({ clientName: "cursor", capabilities: apps, approvedHosts: [] })).toMatchObject({ allowed: false });
  });
  it("AC-147 Claude Code (form elicitation, no MCP Apps) is refused even when the owner lists it", () => {
    const claudeCode = { roots: { listChanged: true }, elicitation: { form: {}, url: {} } };
    const d = evaluateExecutionHost({ clientName: "claude-code", capabilities: claudeCode, approvedHosts: ["claude-code"] });
    expect(d.allowed).toBe(false);
    expect(d.reason).toMatch(/MCP Apps/);
  });
  it("AC-147 a spoofed name alone or spoofed capabilities alone are insufficient", () => {
    expect(evaluateExecutionHost({ clientName: "approved-host", capabilities: { elicitation: { form: {} } }, approvedHosts: ["approved-host"] }).allowed).toBe(false);
    expect(evaluateExecutionHost({ clientName: "unknown", capabilities: apps, approvedHosts: ["approved-host"] }).allowed).toBe(false);
    expect(evaluateExecutionHost({ clientName: undefined, capabilities: apps, approvedHosts: ["approved-host"] }).allowed).toBe(false);
    expect(evaluateExecutionHost({ clientName: "approved-host", capabilities: { extensions: apps.extensions }, approvedHosts: ["approved-host"] }).allowed).toBe(false);
  });
  it("AC-147 an owner-approved MCP Apps host with form elicitation passes the gate (all other gates still apply)", () => {
    expect(evaluateExecutionHost({ clientName: "approved-host", capabilities: apps, approvedHosts: ["approved-host"] })).toMatchObject({ allowed: true, client: "approved-host" });
  });
});
