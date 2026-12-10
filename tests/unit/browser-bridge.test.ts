import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { BROWSER_BRIDGE_SCRIPT } from "../../src/ui/browser-bridge.js";
import { buildBrowserReviewHtml, buildReviewHtml } from "../../src/ui/review-html.js";

interface Call {
  path: string;
  init: { method: string; headers: Record<string, string>; body?: string; credentials: string; redirect: string; cache: string; referrerPolicy: string };
}

function load(hash: string, responses: Record<string, { status: number; body: unknown }>) {
  const calls: Call[] = [];
  const replaced: string[] = [];
  const storage = new Map<string, string>();
  const ctx: Record<string, unknown> = {
    location: { hash, pathname: "/review", port: "5123" },
    history: { replaceState: (_s: unknown, _t: string, url: string) => replaced.push(url) },
    sessionStorage: { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v), removeItem: (k: string) => storage.delete(k) },
    document: { getElementById: () => null, createElement: () => ({}), body: { replaceChildren: () => undefined } },
    URLSearchParams,
    setTimeout,
    window: { addEventListener: () => undefined },
    fetch: (path: string, init: Call["init"]) => {
      calls.push({ path, init });
      const r = responses[`${init.method} ${path}`] ?? { status: 404, body: { isError: true, content: [{ type: "text", text: "not found" }] } };
      return Promise.resolve({ ok: r.status < 300, status: r.status, json: () => Promise.resolve(r.body) });
    },
  };
  runInNewContext(`${BROWSER_BRIDGE_SCRIPT}\nglobalThis.Bridge = __LocalizationMcpApp;`, ctx);
  const Bridge = ctx.Bridge as new () => { connect(): Promise<void>; ontoolresult: ((r: unknown) => void) | null; callServerTool(r: { name: string; arguments?: Record<string, unknown> }): Promise<{ isError?: boolean }> };
  return { bridge: new Bridge(), calls, replaced, storage };
}

const BOOT = "b".repeat(43);
const TOKEN = "t".repeat(43);
const STATE = { content: [{ type: "text", text: "Review state." }], structuredContent: { kind: "localization-mcp/review" } };

describe("REQ-UI-018 browser review bridge (AC-144)", () => {
  it("AC-144 clears the fragment immediately, exchanges the bootstrap once, then loads the server-owned state with the session header only", async () => {
    const { bridge, calls, replaced, storage } = load(`#b=${BOOT}`, { "POST /api/session": { status: 200, body: { sessionToken: TOKEN } }, "GET /api/review": { status: 200, body: STATE } });
    const results: unknown[] = [];
    bridge.ontoolresult = (r) => results.push(r);
    await bridge.connect();
    await new Promise((r) => setTimeout(r, 5));
    expect(replaced).toEqual(["/review"]);
    expect(calls.map((c) => `${c.init.method} ${c.path}`)).toEqual(["POST /api/session", "GET /api/review"]);
    expect(JSON.parse(calls[0]?.init.body ?? "{}")).toEqual({ bootstrap: BOOT });
    expect(calls[0]?.init.headers["x-lmcp-session"]).toBeUndefined();
    expect(calls[1]?.init.headers["x-lmcp-session"]).toBe(TOKEN);
    for (const c of calls) expect(c.init).toMatchObject({ credentials: "omit", redirect: "error", cache: "no-store", referrerPolicy: "no-referrer" });
    expect([...storage.values()]).toEqual([TOKEN]);
    expect(results).toEqual([STATE]);
  });

  it("AC-144 forwards only review updates (session id dropped; the server binds it) and refuses every other tool without a request", async () => {
    const { bridge, calls } = load(`#b=${BOOT}`, { "POST /api/session": { status: 200, body: { sessionToken: TOKEN } }, "GET /api/review": { status: 200, body: STATE }, "POST /api/review/update": { status: 200, body: STATE } });
    await bridge.connect();
    await bridge.callServerTool({ name: "localization_update_review", arguments: { reviewSessionId: "foreign-session", requestRevision: 2, brandIds: ["beymen"] } });
    const update = calls.at(-1);
    expect(update?.path).toBe("/api/review/update");
    expect(JSON.parse(update?.init.body ?? "{}")).toEqual({ requestRevision: 2, brandIds: ["beymen"] });
    const before = calls.length;
    for (const name of ["localization_execute_api_submission", "localization_execute_source_replacement", "localization_record_manual_response", "localization_confirm_review", "localization_prepare_operation", "localization_get_operation_payload"]) {
      expect((await bridge.callServerTool({ name, arguments: {} })).isError, name).toBe(true);
    }
    expect(calls.length).toBe(before);
  });

  it("AC-144 a used or expired link without a stored session fails with a plain message", async () => {
    const { bridge } = load(`#b=${BOOT}`, { "POST /api/session": { status: 401, body: { isError: true, content: [{ type: "text", text: "This review link has expired or was already used." }] } } });
    await expect(bridge.connect()).rejects.toThrow(/expired or was already used/);
  });
});

describe("REQ-UI-017 shared review page in both presentations (AC-143)", () => {
  it("AC-143 the browser page reuses the compact markup and view, carries the CSP nonce on every inline block, and does not embed the MCP Apps bundle", () => {
    const native = buildReviewHtml();
    const browser = buildBrowserReviewHtml("NONCE_abcdefghijklmnop");
    for (const id of ["entries-scroll", "brands", "tag-input", "json", "copy", "api-settings", "direct"]) {
      expect(native).toContain(`id="${id}"`);
      expect(browser).toContain(`id="${id}"`);
    }
    expect(browser).toContain('<style nonce="NONCE_abcdefghijklmnop">');
    expect(browser).toContain('<script type="module" nonce="NONCE_abcdefghijklmnop">');
    expect(browser.match(/<script/g)).toHaveLength(1);
    expect(browser).toContain('id="close-review"');
    expect(browser).toContain("class BrowserReviewBridge");
    expect(browser).not.toContain("__LocalizationMcpApp=");
    expect(native).not.toContain("BrowserReviewBridge");
    expect(native).not.toContain('id="close-review"');
    expect(browser).not.toMatch(/\son[a-z]+=|style="|<link |src="http/);
    expect(() => buildBrowserReviewHtml('x" onload="alert(1)')).toThrow();
  });
});
