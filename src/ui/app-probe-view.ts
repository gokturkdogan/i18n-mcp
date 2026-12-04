/**
 * Browser-side script of the MCP Apps compatibility probe (PHASE 01.1).
 *
 * Plain JavaScript embedded as a string (no UI framework, no bundler). It runs
 * inside the host's sandboxed iframe after the inlined ext-apps bundle has
 * defined `__LocalizationMcpApp` and the page has defined the pure functions
 * from probe-logic.ts. All state transitions go through `reduceProbeView`,
 * which is unit-tested; this script only wires events and renders.
 *
 * Server calls (both harmless, app-only):
 *   localization_probe_app_state  — read-only state fetch for THIS probe session (fallback)
 *   localization_probe_app_action — diagnostic echo, optional confirmation dialog
 * No network requests are made by the page.
 */
export const VIEW_SCRIPT = String.raw`
(() => {
  "use strict";
  const AppClass = __LocalizationMcpApp;
  const NATIVE_RESULT_WAIT_MS = 8000;
  const OBSERVED = ["accepted", "accepted_unconfirmed", "declined", "cancelled"];
  let state = initialViewState();
  let fallbackRequested = false;
  const byId = (id) => document.getElementById(id);

  const CHECKS = [
    ["connect", "Connected to host (ui/initialize handshake)"],
    ["native", "Native initial tool result (structured = spec path)"],
    ["fallback", "Fallback state fetch for this probe session"],
    ["correlation", "Probe session correlation"],
    ["readiness", "Application readiness (server state loaded)"],
    ["checkbox", "Checkbox interaction updated view state"],
    ["serverCall", "App → server diagnostic call returned a valid structured result"],
    ["confirmation", "Host confirmation dialog outcome (optional)"],
  ];

  function badgeClass(name, value) {
    if (["pass", "structured", "ready"].includes(value) || OBSERVED.includes(value)) return "pass";
    if (name === "fallback" && value === "not-needed") return "pass";
    if (["fail", "not-ready", "unexpected", "timed_out", "invalid", "unsupported", "aborted", "unknown"].includes(value)) return "fail";
    return "pending";
  }

  function render() {
    const s = state;
    byId("status").textContent = s.message + (s.stateSource !== "none" ? " · state source: " + s.stateSource : "");
    byId("state-build").textContent = "Server state build: " + (s.stateBuild || (s.brands ? "not reported" : "not loaded"));
    const list = byId("checks");
    list.textContent = "";
    const rendered = document.createElement("li");
    rendered.innerHTML = '<span class="pass">[PASS] </span>MCP App rendered (view script is running)';
    list.append(rendered);
    for (const [name, label] of CHECKS) {
      const value = s.checks[name];
      const item = document.createElement("li");
      const badge = document.createElement("span");
      badge.className = badgeClass(name, value);
      badge.textContent = "[" + String(value).toUpperCase() + "] ";
      item.append(badge, document.createTextNode(label));
      list.append(item);
    }

    const container = byId("brands");
    if (s.brands && container.childElementCount === 0) {
      for (const brand of s.brands) {
        const label = document.createElement("label");
        const box = document.createElement("input");
        box.type = "checkbox";
        box.dataset.brandId = brand.id;
        box.addEventListener("change", () => dispatch({ type: "toggle", id: brand.id }));
        const text = document.createElement("span");
        text.textContent = brand.displayName + " (tenantId " + brand.tenantId + " / storeId " + brand.storeId + ")";
        label.append(box, text);
        container.append(label);
      }
    }
    for (const box of container.querySelectorAll("input[type=checkbox]")) {
      box.checked = s.selected.includes(box.dataset.brandId);
      box.disabled = s.running;
    }
    const total = s.brands ? s.brands.length : 0;
    const sas = selectAllState(s.selected.length, total);
    const selectAll = byId("select-all");
    selectAll.disabled = !s.brands || s.running;
    selectAll.checked = total > 0 && sas === "all";
    selectAll.indeterminate = sas === "partial";
    selectAll.setAttribute("aria-checked", sas === "partial" ? "mixed" : String(total > 0 && sas === "all"));
    const pairs = (s.brands || []).filter((b) => s.selected.includes(b.id)).map((b) => b.id + "=" + b.tenantId + "/" + b.storeId);
    const n = s.selected.length;
    byId("brand-summary").textContent = s.brands
      ? "Select All: " + sas + " · selected brands: " + n + " · keys: 1 · records: " + n + " · language values: " + n * 2 + (pairs.length ? " · tenant/store: " + pairs.join(", ") : "")
      : "Brands appear once server state is loaded.";

    if (s.translation) {
      byId("t-key").textContent = s.translation.key;
      byId("t-tr").textContent = s.translation.tr;
      byId("t-en").textContent = s.translation.en;
    }
    const payload = s.brands && s.translation ? buildSyntheticPayload(s.brands, s.selected, s.translation) : [];
    byId("payload").textContent = payload.length ? JSON.stringify(payload, null, 2) : "Select at least one brand to generate the synthetic request body.";

    byId("run").disabled = !canRun(s);
    byId("request-confirmation").disabled = s.running;
    byId("run-hint").textContent = s.running
      ? "Running… (selection locked)"
      : s.checks.readiness !== "ready"
        ? "Not ready: server state not loaded."
        : n === 0
          ? "Select at least one brand."
          : "";
    if (s.lastResult) {
      byId("result").textContent = s.lastResult.text;
      byId("result-note").textContent =
        (s.lastResult.ok ? "Valid result" : "Invalid or failed result") +
        " for selection [" + s.lastResult.selection.join(", ") + "]" +
        (s.resultStale ? " — STALE: selection changed since this run." : "");
    }
  }

  function dispatch(event) {
    state = reduceProbeView(state, event);
    render();
    maybeFetchFallback();
  }

  function maybeFetchFallback() {
    if (fallbackRequested || state.brands || state.checks.fallback !== "pending" || !state.probeSessionId) return;
    fallbackRequested = true;
    const requestedSessionId = state.probeSessionId;
    dispatch({ type: "fallback-started" });
    app
      .callServerTool({ name: "localization_probe_app_state", arguments: { probeSessionId: requestedSessionId } })
      .then((r) => dispatch({ type: "fallback-result", requestedSessionId, isError: !!(r && r.isError), structured: r && r.structuredContent }))
      .catch((error) => dispatch({ type: "fallback-failed", error: error && error.message ? error.message : String(error) }));
  }

  byId("select-all").addEventListener("change", () => dispatch({ type: "toggle-all" }));

  byId("run").addEventListener("click", () => {
    if (!canRun(state)) return;
    const requestConfirmation = byId("request-confirmation").checked;
    dispatch({ type: "run-started", requestConfirmation });
    const seq = state.runSeq;
    app
      .callServerTool({
        name: "localization_probe_app_action",
        arguments: { probeSessionId: state.probeSessionId, selectedBrandIds: state.runSelection, requestConfirmation },
      })
      .then((r) => dispatch({ type: "run-finished", seq, isError: !!(r && r.isError), structured: r && r.structuredContent }))
      .catch((error) => dispatch({ type: "run-failed", seq, error: error && error.message ? error.message : String(error) }));
  });

  function applyTheme(context) {
    const theme = context && context.theme;
    if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
  }

  const app = new AppClass({ name: "localization-mcp-compatibility-probe", version: "0.1.0" }, {});
  // Handlers are registered BEFORE connect(), so a tool result sent right after initialization cannot be missed.
  app.ontoolresult = (params) => dispatch({ type: "native-result", params });
  app.onhostcontextchanged = (params) => applyTheme(params);

  render();
  app
    .connect()
    .then(() => {
      dispatch({ type: "connected" });
      applyTheme(app.getHostContext());
      setTimeout(() => dispatch({ type: "native-timeout" }), NATIVE_RESULT_WAIT_MS);
    })
    .catch((error) => dispatch({ type: "connect-failed", error: error && error.message ? error.message : String(error) }));
})();
`;
