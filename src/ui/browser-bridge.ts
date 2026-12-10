/**
 * Page-side bridge of the Local Browser Review (plain JavaScript inlined into the browser page; it never runs in Node).
 *
 * It stands in for the MCP Apps `App` class the shared review view expects (`connect`, `ontoolresult`,
 * `getHostContext`, `callServerTool`), so the compact view runs unchanged:
 * - `connect` reads the single-use bootstrap capability from the URL fragment, removes the fragment from the address
 *   bar and history immediately, exchanges it once for a session token (kept in sessionStorage: origin- and tab-scoped)
 *   and loads the server-owned review state;
 * - `callServerTool` forwards ONLY `localization_update_review` to the narrow update endpoint (the server binds the
 *   review session; any session id from the page is dropped). Every other tool is refused here AND has no endpoint;
 * - requests are same-origin `fetch` calls with the session token in a custom header, no cookies, no caching, no
 *   redirects and no referrer.
 * Clipboard handling stays in the shared view (explicit user action; success reported only when it happened).
 */
export const BROWSER_BRIDGE_SCRIPT = String.raw`
class BrowserReviewBridge {
  constructor() {
    this.ontoolresult = null;
    this.onhostcontextchanged = null;
    this.token = null;
    const close = document.getElementById("close-review");
    if (close) close.addEventListener("click", () => { this.close(); });
    // A new review link opened in this same tab changes only the fragment (no page load): reload to exchange it.
    if (typeof window !== "undefined") window.addEventListener("hashchange", () => { if (/^#b=/.test(location.hash)) location.reload(); });
  }
  storageKey() { return "lmcp-review-session:" + location.port; }
  readToken() { try { return sessionStorage.getItem(this.storageKey()); } catch (e) { return null; } }
  writeToken(value) { try { if (value) sessionStorage.setItem(this.storageKey(), value); else sessionStorage.removeItem(this.storageKey()); } catch (e) { /* storage unavailable */ } }
  async request(method, path, body) {
    const headers = { accept: "application/json" };
    if (this.token) headers["x-lmcp-session"] = this.token;
    if (body !== undefined) headers["content-type"] = "application/json";
    let res;
    try {
      res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), credentials: "omit", cache: "no-store", redirect: "error", referrerPolicy: "no-referrer" });
    } catch (e) {
      return { ok: false, status: 0, data: null };
    }
    let data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    if (res.status === 401) { this.token = null; this.writeToken(null); }
    return { ok: res.ok, status: res.status, data };
  }
  static message(r, fallback) {
    const c = r && r.data && Array.isArray(r.data.content) ? r.data.content[0] : null;
    return c && typeof c.text === "string" ? c.text : fallback;
  }
  async connect() {
    const fragment = location.hash.length > 1 ? location.hash.slice(1) : "";
    if (location.hash) history.replaceState(null, "", location.pathname);
    const bootstrap = new URLSearchParams(fragment).get("b");
    this.token = this.readToken();
    if (bootstrap) {
      const r = await this.request("POST", "/api/session", { bootstrap });
      if (r.ok && r.data && typeof r.data.sessionToken === "string") { this.token = r.data.sessionToken; this.writeToken(this.token); }
      else if (!this.token) throw new Error(BrowserReviewBridge.message(r, "This review link has expired or was already used. Ask the agent to open the browser review again."));
    }
    if (!this.token) throw new Error("This review link has expired or was already used. Ask the agent to open the browser review again.");
    const state = await this.request("GET", "/api/review");
    if (!state.ok || !state.data) throw new Error(BrowserReviewBridge.message(state, "The review could not be loaded (HTTP " + state.status + ")."));
    setTimeout(() => { if (this.ontoolresult) this.ontoolresult(state.data); }, 0);
  }
  getHostContext() { return {}; }
  async callServerTool(request) {
    if (!request || request.name !== "localization_update_review") return { isError: true, content: [{ type: "text", text: "Not available in the browser review." }] };
    const args = Object.assign({}, request.arguments || {});
    delete args.reviewSessionId;
    const r = await this.request("POST", "/api/review/update", args);
    if (r.data && typeof r.data === "object") return r.data;
    return { isError: true, content: [{ type: "text", text: "The review server did not answer (HTTP " + r.status + ")." }] };
  }
  async close() {
    if (this.token) await this.request("POST", "/api/review/close", {});
    this.token = null;
    this.writeToken(null);
    const done = document.createElement("p");
    done.className = "hint";
    done.textContent = "Review closed. You can close this tab.";
    document.body.replaceChildren(done);
  }
}
const __LocalizationMcpApp = BrowserReviewBridge;
`;
