/**
 * Browser-side script of the synthetic payload export demo (PHASE 03.1).
 * Plain JavaScript; all state transitions go through the unit-tested
 * `reduceDemo`. The only server call is the app-only, harmless
 * `localization_payload_demo_update` (correlated by demo session ID and
 * revision). The page makes no network requests; the endpoint field is
 * text only. Clipboard success is reported only when it actually happened.
 */
export const PAYLOAD_DEMO_VIEW_SCRIPT = String.raw`
(() => {
  "use strict";
  const AppClass = __LocalizationMcpApp;
  const NATIVE_RESULT_WAIT_MS = 8000;
  const UPDATE_DELAY_MS = 150;
  let state = initialDemoState();
  let fallbackRequested = false;
  let timer = null;
  const byId = (id) => document.getElementById(id);

  function render() {
    const s = state;
    const ready = s.checks.readiness === "ready" && s.session;
    byId("status").textContent = s.message + (s.stateSource !== "none" ? " · state source: " + s.stateSource : "") + (s.rejectedResults ? " · rejected stale/foreign results: " + s.rejectedResults : "");
    byId("state-build").textContent = "Server state build: " + ((s.session && s.session.build) || "not loaded");
    if (s.session && byId("entries").childElementCount === 0) {
      for (const entry of s.session.entries) {
        const tr = document.createElement("tr");
        const box = document.createElement("input");
        box.type = "checkbox";
        box.dataset.key = entry.key;
        box.addEventListener("change", () => dispatch({ type: "toggle-entry", key: entry.key }));
        const cells = [box, entry.key, entry.tr, entry.en].map((v) => { const td = document.createElement("td"); if (typeof v === "string") td.textContent = v; else td.append(v); return td; });
        cells[1].className = "mono";
        tr.append(...cells);
        byId("entries").append(tr);
      }
      for (const brand of s.session.brands) {
        const label = document.createElement("label");
        const box = document.createElement("input");
        box.type = "checkbox";
        box.dataset.brandId = brand.id;
        box.addEventListener("change", () => dispatch({ type: "set-brands", ids: toggleBrand(state.selectedBrands, brand.id, state.session.brands.map((b) => b.id)) }));
        const text = document.createElement("span");
        text.textContent = brand.displayName + " (tenantId " + brand.tenantId + " / storeId " + brand.storeId + ")";
        label.append(box, text);
        byId("brands").append(label);
      }
    }
    for (const box of byId("entries").querySelectorAll("input")) box.checked = s.selectedEntries.includes(box.dataset.key);
    for (const box of byId("brands").querySelectorAll("input")) box.checked = s.selectedBrands.includes(box.dataset.brandId);
    const total = s.session ? s.session.brands.length : 0;
    const sas = selectAllState(s.selectedBrands.length, total);
    const all = byId("select-all");
    all.disabled = !ready;
    all.checked = total > 0 && sas === "all";
    all.indeterminate = sas === "partial";
    all.setAttribute("aria-checked", sas === "partial" ? "mixed" : String(total > 0 && sas === "all"));

    const chips = byId("tags");
    chips.textContent = "";
    for (const tag of s.tags) {
      const chip = document.createElement("span");
      chip.className = "chip mono";
      const label = document.createElement("span");
      label.textContent = tag;
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "×";
      remove.setAttribute("aria-label", "Remove tag " + tag);
      remove.addEventListener("click", () => dispatch({ type: "set-tags", tags: removeTag(state.tags, tag), message: "" }));
      chip.append(label, remove);
      chips.append(chip);
    }
    if (s.tags.length === 0) chips.textContent = "No tags — at least one tag is required to export (provisional policy).";
    byId("tag-message").textContent = s.tagMessage;
    byId("tag-input").disabled = byId("tag-add").disabled = !ready;
    if (byId("tag-input").value !== s.tagDraft) byId("tag-input").value = s.tagDraft;

    byId("counts").textContent = countsLine(s.result, sas);
    const r = s.result;
    const json = r && r.ready ? r.json : "";
    if (byId("json").value !== json) byId("json").value = json;
    byId("json").placeholder = r && !r.ready ? "Not ready: " + r.issues.join("; ") : "Waiting for the server…";
    byId("copy").disabled = !(r && r.ready) || s.pending;
    byId("copy-status").textContent = s.copy === "idle" ? "" : "Copy: " + s.copy;

    for (const radio of document.querySelectorAll("input[name=mode]")) { radio.disabled = !ready; radio.checked = radio.value === s.mode; }
    const ep = byId("endpoint");
    ep.disabled = !ready;
    if (ep.value !== s.endpoint) ep.value = s.endpoint;
    byId("endpoint-reset").disabled = !ready || (s.session && s.endpoint === s.session.defaultEndpoint);
    if (r) {
      const e = r.endpoint;
      const syntax = e.status === "EMPTY" ? "empty (allowed in manual export)" : e.status === "VALID_SYNTAX" ? "valid syntax" : "invalid: " + e.reasons.join("; ");
      byId("endpoint-status").textContent = "Endpoint: " + syntax + (e.status === "VALID_SYNTAX" ? " · locally allowlisted: " + (e.locallyAllowlisted ? "yes" : "no") + (e.isDefault ? " (default)" : "") : "") + " · approved for live execution: no" + (e.warnings.length ? " · " + e.warnings.join("; ") : "");
      byId("plan").textContent = "Future plan fingerprint " + r.plan.fingerprint.slice(0, 16) + " · effect on a plan-bound approval: " + r.plan.approvalImpact + (r.sha256 ? " · payload sha256 " + r.sha256.slice(0, 16) : "");
      byId("submit-reason").textContent = r.directSubmissionReasons.join(" · ");
    }
    byId("submit").disabled = true;
  }

  function scheduleUpdate() {
    if (timer) clearTimeout(timer);
    timer = setTimeout(sendUpdate, UPDATE_DELAY_MS);
  }

  function sendUpdate() {
    timer = null;
    const args = nextUpdateArguments(state);
    if (!args) return;
    dispatch({ type: "request-sent", revision: args.revision });
    app
      .callServerTool({ name: "localization_payload_demo_update", arguments: args })
      .then((res) => dispatch({ type: "server-result", revision: args.revision, isError: !!(res && res.isError), structured: res && res.structuredContent }))
      .catch((error) => dispatch({ type: "request-failed", revision: args.revision, error: error && error.message ? error.message : String(error) }));
  }

  function dispatch(event) {
    state = reduceDemo(state, event);
    render();
    if (state.dirty) scheduleUpdate();
    maybeFetchFallback();
  }

  function maybeFetchFallback() {
    if (fallbackRequested || state.session || state.checks.fallback !== "pending" || !state.sessionId) return;
    fallbackRequested = true;
    const requestedSessionId = state.sessionId;
    app
      .callServerTool({ name: "localization_payload_demo_update", arguments: { demoSessionId: requestedSessionId, revision: 1, selectedBrandIds: [], selectedEntryKeys: [], tags: [], endpoint: "", workflowMode: "MANUAL_EXPORT" } })
      .then((res) => { state = { ...state, sentRevision: 1 }; dispatch({ type: "fallback-result", requestedSessionId, isError: !!(res && res.isError), structured: res && res.structuredContent }); })
      .catch((error) => dispatch({ type: "fallback-failed", error: error && error.message ? error.message : String(error) }));
  }

  function addTags() {
    const r = addTagsFromInput(state.tags, byId("tag-input").value);
    const message = r.rejected.length ? "Not added: " + r.rejected.map((x) => JSON.stringify(x.fragment) + " (" + x.reason + ")").join(", ") : r.added.length ? "" : "Nothing to add.";
    dispatch({ type: "set-tags", tags: r.tags, message });
    if (r.rejected.length === 0) byId("tag-input").value = "";
  }

  async function copyJson() {
    const text = state.result && state.result.ready ? state.result.json : null;
    if (!text) return;
    let method = null;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        method = "clipboard API";
      }
    } catch (e) { method = null; }
    if (!method) {
      try {
        const area = byId("json");
        area.focus();
        area.select();
        if (document.execCommand && document.execCommand("copy")) method = "selection copy";
      } catch (e) { method = null; }
    }
    if (!method) { byId("json").focus(); byId("json").select(); }
    dispatch({ type: "copy-result", method });
  }

  byId("select-all").addEventListener("change", () => dispatch({ type: "set-brands", ids: toggleAll(state.selectedBrands, state.session ? state.session.brands.map((b) => b.id) : []) }));
  byId("tag-input").addEventListener("input", (ev) => dispatch({ type: "tag-draft", text: ev.target.value }));
  byId("tag-input").addEventListener("keydown", (ev) => { if (ev.key === "Enter") { ev.preventDefault(); addTags(); } });
  byId("tag-add").addEventListener("click", addTags);
  byId("endpoint").addEventListener("input", (ev) => dispatch({ type: "endpoint-input", text: ev.target.value }));
  byId("endpoint-reset").addEventListener("click", () => dispatch({ type: "endpoint-reset" }));
  for (const radio of document.querySelectorAll("input[name=mode]")) radio.addEventListener("change", (ev) => dispatch({ type: "mode", mode: ev.target.value }));
  byId("copy").addEventListener("click", () => { copyJson(); });

  function applyTheme(context) {
    const theme = context && context.theme;
    if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
  }

  const app = new AppClass({ name: "localization-mcp-payload-demo", version: "0.1.0" }, {});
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
