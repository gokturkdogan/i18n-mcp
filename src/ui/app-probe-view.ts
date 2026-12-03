/**
 * Browser-side script of the PHASE 01 MCP Apps compatibility probe.
 *
 * Plain JavaScript embedded as a string (no UI framework, no bundler — the
 * final PHASE 07 review UI is a separate decision). It runs inside the host's
 * sandboxed iframe, after the inlined ext-apps bundle has defined
 * `__LocalizationMcpApp` and the page has defined `__PROBE_FIXTURE` and the
 * pure functions from probe-logic.ts.
 *
 * It calls exactly one server tool, `localization_probe_app_action`, which is
 * diagnostic and harmless by construction. It performs no network requests.
 */
export const VIEW_SCRIPT = String.raw`
(() => {
  "use strict";
  const AppClass = __LocalizationMcpApp;
  const F = __PROBE_FIXTURE;
  const allIds = F.brands.map((b) => b.id);
  const OBSERVED = ["accepted", "declined", "cancelled"];
  const state = {
    selected: [],
    running: false,
    checks: {
      script: "pass",
      connect: "pending",
      toolResult: "pending",
      checkbox: "pending",
      serverCall: "pending",
      confirmation: "not requested",
    },
  };
  const CHECK_LABELS = {
    script: "MCP App rendered (view script is running)",
    connect: "Connected to host (ui/initialize handshake)",
    toolResult: "Initial tool result delivered to the view by the host",
    checkbox: "Checkbox interaction updated view state",
    serverCall: "App → server diagnostic tool call returned a structured result",
    confirmation: "Host confirmation dialog outcome (optional)",
  };
  const byId = (id) => document.getElementById(id);

  function checkClass(value) {
    if (value === "pass" || OBSERVED.includes(value)) return "pass";
    if (value === "fail" || value === "timed_out" || value === "invalid" || value === "unsupported") return "fail";
    return "pending";
  }

  function setCheck(name, value) {
    state.checks[name] = value;
  }

  function renderChecks() {
    const list = byId("checks");
    list.textContent = "";
    for (const [name, label] of Object.entries(CHECK_LABELS)) {
      const value = state.checks[name];
      const item = document.createElement("li");
      const badge = document.createElement("span");
      badge.className = checkClass(value);
      badge.textContent = "[" + String(value).toUpperCase() + "] ";
      item.append(badge, document.createTextNode(label));
      list.append(item);
    }
  }

  function renderBrands() {
    const container = byId("brands");
    if (container.childElementCount === 0) {
      for (const brand of F.brands) {
        const label = document.createElement("label");
        const box = document.createElement("input");
        box.type = "checkbox";
        box.dataset.brandId = brand.id;
        box.addEventListener("change", () => {
          state.selected = toggleBrand(state.selected, brand.id, allIds);
          setCheck("checkbox", "pass");
          render();
        });
        const text = document.createElement("span");
        text.textContent = brand.displayName + " (tenantId " + brand.tenantId + " / storeId " + brand.storeId + ")";
        label.append(box, text);
        container.append(label);
      }
    }
    for (const box of container.querySelectorAll("input[type=checkbox]")) {
      box.checked = state.selected.includes(box.dataset.brandId);
    }
    const selectAll = byId("select-all");
    const sas = selectAllState(state.selected.length, allIds.length);
    selectAll.checked = sas === "all";
    selectAll.indeterminate = sas === "partial";
    selectAll.setAttribute("aria-checked", sas === "partial" ? "mixed" : String(sas === "all"));
    const pairs = F.brands
      .filter((b) => state.selected.includes(b.id))
      .map((b) => b.id + "=" + b.tenantId + "/" + b.storeId);
    const n = state.selected.length;
    byId("brand-summary").textContent =
      "Select All: " + sas + " · selected brands: " + n + " · keys: 1 · records: " + n +
      " · language values: " + n * 2 + (pairs.length ? " · tenant/store: " + pairs.join(", ") : "");
  }

  function render() {
    renderChecks();
    renderBrands();
    const payload = buildSyntheticPayload(F.brands, state.selected, F.translation);
    byId("payload").textContent = payload.length
      ? JSON.stringify(payload, null, 2)
      : "Select at least one brand to generate the synthetic request body.";
    const connected = state.checks.connect === "pass";
    byId("run").disabled = state.running || !connected || state.selected.length === 0;
    byId("run-hint").textContent = !connected
      ? "Waiting for host connection…"
      : state.selected.length === 0
        ? "Select at least one brand."
        : state.running
          ? "Running…"
          : "";
  }

  function applyTheme(context) {
    const theme = context && context.theme;
    if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
  }

  byId("select-all").addEventListener("change", () => {
    state.selected = toggleAll(state.selected, allIds);
    setCheck("checkbox", "pass");
    render();
  });

  const app = new AppClass({ name: "localization-mcp-compatibility-probe", version: "0.1.0" }, {});

  app.ontoolresult = (params) => {
    const sc = params && params.structuredContent;
    setCheck("toolResult", sc && sc.kind === "localization-mcp/app-probe" ? "pass" : "fail");
    render();
  };
  app.onhostcontextchanged = (params) => applyTheme(params);

  byId("run").addEventListener("click", async () => {
    const requestConfirmation = byId("request-confirmation").checked;
    state.running = true;
    if (requestConfirmation) setCheck("confirmation", "waiting");
    byId("result").textContent =
      "Calling localization_probe_app_action…" +
      (requestConfirmation ? " Watch for the host's confirmation dialog." : "");
    render();
    try {
      const result = await app.callServerTool({
        name: "localization_probe_app_action",
        arguments: { selectedBrandIds: state.selected, requestConfirmation },
      });
      const sc = result && result.structuredContent;
      if (result && result.isError) {
        setCheck("serverCall", "fail");
        byId("result").textContent = "Server returned an error:\n" + JSON.stringify(sc || result.content, null, 2);
      } else if (sc && sc.kind === "localization-mcp/app-probe-action") {
        setCheck("serverCall", "pass");
        if (requestConfirmation) setCheck("confirmation", (sc.confirmation && sc.confirmation.outcome) || "unknown");
        byId("result").textContent = JSON.stringify(sc, null, 2);
      } else {
        setCheck("serverCall", "fail");
        byId("result").textContent = "Unexpected result shape:\n" + JSON.stringify(result, null, 2);
      }
    } catch (error) {
      setCheck("serverCall", "fail");
      byId("result").textContent = "Call failed: " + (error && error.message ? error.message : String(error));
    } finally {
      state.running = false;
      render();
    }
  });

  render();
  app
    .connect()
    .then(() => {
      setCheck("connect", "pass");
      applyTheme(app.getHostContext());
      render();
    })
    .catch((error) => {
      setCheck("connect", "fail");
      byId("result").textContent = "Host connection failed: " + (error && error.message ? error.message : String(error));
      render();
    });
})();
`;
