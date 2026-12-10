/**
 * Browser-side script of the compact localization review (shared by the MCP Apps view and the Local Browser Review).
 * Plain JavaScript; every state transition goes through the unit-tested `reduceReview`. Server calls:
 * localization_update_review (validated changes, strictly increasing request revisions; key/English edits are validated
 * automatically) and Send Request:
 * - browser review: one click posts the single-use capability for the plan on screen (bridge `executeOneClick`); the
 *   server sends the exact JSON once and, after a complete verified response, localizes the source texts itself; the
 *   page only polls the read-only state for progress and the final result;
 * - MCP Apps review: hands the same review to the browser (localization_open_browser_review), where Send Request runs.
 * All repository- and response-derived values are rendered with textContent / input values only — never as HTML.
 * Clipboard success is reported only when it actually happened.
 */
export const REVIEW_VIEW_SCRIPT = String.raw`
(() => {
  "use strict";
  const AppClass = __LocalizationMcpApp;
  const NATIVE_RESULT_WAIT_MS = 8000;
  const UPDATE_DELAY_MS = 400;
  const EDIT_VALIDATE_DELAY_MS = 800;
  const JSON_MAX_HEIGHT = 160;
  let state = initialReviewState();
  let fallbackRequested = false;
  let timer = null;
  let editTimer = null;
  let renderedServer = null;
  let opSeq = 0;
  let opPending = false;
  let opShownFor = null;
  let execPending = false;
  let apiResponse = null;
  let modeRequested = false;
  let polling = false;
  const byId = (id) => document.getElementById(id);
  const el = (tag, text, cls) => { const n = document.createElement(tag); if (text !== undefined && text !== null) n.textContent = String(text); if (cls) n.className = cls; return n; };

  // Grows with its content up to the CSS max-height, then scrolls internally (no fixed height, no truncation).
  function fitHeight(area) {
    if (area.hidden || area.offsetParent === null) return;
    area.style.height = "auto";
    area.style.height = Math.min(area.scrollHeight + 2, JSON_MAX_HEIGHT) + "px";
  }
  // Wrapping single-line fields: height follows the content (batched: all writes, one layout read, all writes).
  function fitFields(fields) {
    const list = [...fields].filter((f) => f.offsetParent !== null);
    for (const f of list) f.style.height = "auto";
    const heights = list.map((f) => f.scrollHeight + 2);
    list.forEach((f, i) => { f.style.height = heights[i] + "px"; });
  }
  function wrapField(value, label, mono) {
    const f = document.createElement("textarea");
    f.rows = 1;
    f.className = "wrap-field" + (mono ? " mono" : "");
    f.spellcheck = false;
    f.value = value;
    f.setAttribute("aria-label", label);
    f.addEventListener("keydown", (ev) => { if (ev.key === "Enter") ev.preventDefault(); });
    f.addEventListener("input", () => fitFields([f]));
    return f;
  }
  // Replaces a read-only text area's value without losing the reader's scroll position.
  function setAreaText(area, text) {
    if (area.value === text) return;
    const top = area.scrollTop;
    area.value = text;
    fitHeight(area);
    area.scrollTop = top;
  }
  async function copyText(text, area) {
    let method = null;
    try { if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(text); method = "clipboard"; } } catch (e) { method = null; }
    if (!method && area) { try { area.focus(); area.select(); if (document.execCommand && document.execCommand("copy")) method = "selection"; } catch (e) { method = null; } }
    return method;
  }

  // ---------- entries: key, Turkish (read-only), English, selection
  function renderEntries(s) {
    const st = s.server;
    const body = byId("entries");
    // Keep the reader's place: scroll offset and the focused key/English field (with its caret) survive a re-render.
    const scroller = byId("entries-scroll");
    const top = scroller.scrollTop;
    const active = document.activeElement;
    const focus = active && active.dataset && active.dataset.field && body.contains(active) ? { id: active.dataset.candidateId, field: active.dataset.field, start: active.selectionStart, end: active.selectionEnd } : null;
    body.textContent = "";
    const selected = displayedSelection(s);
    const rows = [...st.entries.map((e) => ({ e, excluded: false })), ...st.excluded.map((x) => ({ e: x, excluded: true }))];
    for (const { e, excluded } of rows) {
      const li = el("li", null, "entry" + (selected.includes(e.candidateId) ? "" : " off"));
      li.title = e.path + ":" + e.line;
      const box = document.createElement("input");
      box.type = "checkbox";
      box.checked = selected.includes(e.candidateId);
      box.dataset.candidateId = e.candidateId;
      box.setAttribute("aria-label", "Include \"" + e.tr + "\"");
      box.addEventListener("change", () => dispatch({ type: "toggle-candidate", candidateId: e.candidateId }));
      const fields = el("div", null, "fields");
      if (!excluded) {
        const edit = s.edits[e.candidateId];
        const problem = edit ? null : entryProblem(e);
        const key = wrapField(edit ? edit.key : (e.key || ""), "Localization key for \"" + e.tr + "\"", true);
        key.dataset.candidateId = e.candidateId;
        key.dataset.field = "key";
        key.addEventListener("input", (ev) => { dispatch({ type: "edit", candidateId: e.candidateId, field: "key", value: ev.target.value }); scheduleEditValidation(); });
        const en = wrapField(edit ? edit.en : (e.en || ""), "English translation for \"" + e.tr + "\"", false);
        en.dataset.candidateId = e.candidateId;
        en.dataset.field = "en";
        en.addEventListener("input", (ev) => { dispatch({ type: "edit", candidateId: e.candidateId, field: "en", value: ev.target.value }); scheduleEditValidation(); });
        if (problem) { key.classList.add("invalid"); key.setAttribute("aria-invalid", "true"); }
        const trLine = el("div", null, "lang");
        trLine.append(el("span", "TR"), el("div", e.tr, "tr-value"));
        const enLine = el("div", null, "lang");
        enLine.append(el("span", "EN"), en);
        fields.append(key, trLine, enLine);
        if (problem) {
          const p = el("div", problem, "err small");
          p.title = e.reasons.map((r) => r.code + ": " + r.detail).join("\n");
          fields.append(p);
        }
      } else {
        fields.append(el("div", e.tr, "tr-value"), el("div", "Not included", "hint"));
      }
      li.append(box, fields);
      body.append(li);
    }
    if (st.entriesTruncated) body.append(el("li", "More entries exist than shown.", "hint"));
    fitFields(body.querySelectorAll("textarea.wrap-field"));
    scroller.scrollTop = top;
    if (focus) {
      for (const input of body.querySelectorAll("[data-field]")) {
        if (input.dataset.candidateId !== focus.id || input.dataset.field !== focus.field) continue;
        input.focus({ preventScroll: true });
        try { if (focus.start !== null && focus.end !== null) input.setSelectionRange(focus.start, focus.end); } catch (e) { /* not a text field */ }
        break;
      }
    }
  }
  // Edits are validated by the server automatically: after a short pause, or at once when a field loses focus.
  function scheduleEditValidation() {
    if (editTimer) clearTimeout(editTimer);
    editTimer = setTimeout(validateEdits, EDIT_VALIDATE_DELAY_MS);
  }
  function validateEdits() {
    if (editTimer) { clearTimeout(editTimer); editTimer = null; }
    if (Object.keys(state.edits).length === 0) return;
    if (state.inFlight) { scheduleEditValidation(); return; }
    dispatch({ type: "apply-edits" });
  }

  function render() {
    const s = state;
    const st = s.server;
    const ready = s.checks.readiness === "ready" && st;
    const busy = !!s.inFlight || s.dirty || Object.keys(s.edits).length > 0;
    const statusEl = byId("status");
    const problem = /^(Rejected|Request failed|Host connection failed|No initial|The review session|Invalid|The initial)/.test(s.message);
    statusEl.textContent = !st ? (s.message || "Loading…") : problem ? s.message : busy ? "checking…" : "";
    statusEl.className = "status" + (problem ? " err" : "");
    byId("state-build").textContent = "Server state build: " + (st ? st.build : "not loaded");
    if (!st) return;
    if (!modeRequested && ready) {
      modeRequested = true;
      // One Send Request action: the review always prepares the direct-submission plan (the JSON body is identical).
      if (s.mode !== "DIRECT_API_SUBMISSION") { dispatch({ type: "mode", mode: "DIRECT_API_SUBMISSION" }); return; }
    }
    const sel = displayedSelection(s).length;
    const total = st.entries.length + st.excluded.length;
    byId("entries-count").textContent = sel === total ? sel + (sel === 1 ? " key" : " keys") : sel + " of " + total + " keys";
    const notes = [];
    if (st.extraction.notInReview) notes.push(st.extraction.notInReview + (st.extraction.notInReview === 1 ? " detected text could not be localized and is not included." : " detected texts could not be localized and are not included."));
    if (st.extraction.partial) notes.push("Some changed text could not be detected automatically.");
    const leftOut = byId("left-out");
    leftOut.hidden = notes.length === 0;
    leftOut.textContent = notes.join(" ");
    const warn = byId("warnings");
    warn.textContent = "";
    for (const w of st.warnings) warn.append(el("li", w));
    if (renderedServer !== st) { renderEntries(s); renderedServer = st; }
    for (const box of byId("entries").querySelectorAll("input[type=checkbox]")) box.checked = displayedSelection(s).includes(box.dataset.candidateId);
    const staleEl = byId("stale");
    staleEl.hidden = !st.stale;
    staleEl.textContent = st.stale ? "This review is out of date (the code changed). Ask the agent to open a new review." : "";

    // Stores: names only; no default selection; one Select all / Clear all toggle.
    const brands = byId("brands");
    if (brands.childElementCount === 0) {
      for (const b of st.brands) {
        const label = document.createElement("label");
        const box = document.createElement("input");
        box.type = "checkbox";
        box.dataset.brandId = b.id;
        box.addEventListener("change", () => dispatch({ type: "set-brands", ids: toggleBrand(state.brands, b.id, state.server.brands.map((x) => x.id)) }));
        label.title = "tenantId " + b.tenantId + " / storeId " + b.storeId;
        label.append(box, el("span", b.displayName));
        brands.append(label);
      }
    }
    for (const box of brands.querySelectorAll("input")) { box.checked = s.brands.includes(box.dataset.brandId); box.disabled = !ready; }
    const all = byId("select-all");
    const allSelected = selectAllState(s.brands.length, st.brands.length) === "all";
    all.disabled = !ready;
    all.textContent = allSelected ? "Clear all" : "Select all";

    const chips = byId("tags");
    chips.textContent = "";
    for (const tag of s.tags) {
      const chip = el("span", null, "chip mono");
      const remove = el("button", "×");
      remove.type = "button";
      remove.setAttribute("aria-label", "Remove tag " + tag);
      remove.addEventListener("click", () => dispatch({ type: "set-tags", tags: removeTag(state.tags, tag), message: "" }));
      chip.append(el("span", tag), remove);
      chips.append(chip);
    }
    byId("tag-message").textContent = s.tags.length === 0 ? "Add at least one tag." : s.tagMessage;
    byId("tag-input").disabled = byId("tag-add").disabled = !ready;
    if (byId("tag-input").value !== s.tagDraft) byId("tag-input").value = s.tagDraft;

    // JSON: only the server's current payload for exactly the displayed, settled selection (withdrawn while anything is pending).
    const json = exportableJson(s);
    const c = st.plan ? st.plan.counts : null;
    byId("counts").textContent = json && c ? c.records + (c.records === 1 ? " record" : " records") : "";
    const area = byId("json");
    setAreaText(area, json || "");
    area.placeholder = json ? "" : busy ? "Checking…" : st.plan ? "" : sendBlockedReason(st) || "No JSON for the current selection.";
    fitHeight(area);
    byId("copy").disabled = !json;
    byId("copy-status").textContent = s.copy === "idle" ? "" : s.copy.startsWith("copied") ? "Copied" : "Not copied — select the text";

    const ep = byId("endpoint");
    ep.disabled = !ready;
    if (ep.value !== s.endpoint) { ep.value = s.endpoint; fitFields([ep]); }
    byId("endpoint-reset").disabled = !ready || s.endpoint === st.defaults.endpoint;
    const dest = json && st.plan ? st.plan.destination : null;
    byId("endpoint-status").textContent = s.endpoint === st.defaults.endpoint ? "Default URL." : !dest ? "" : dest.allowlisted && dest.blockers.length === 0 ? "Authorized URL." : "This URL is not authorized for sending.";

    const settled = !!json;
    const reason = settled ? sendBlockedReason(st) : null;
    const exec = st.execution;
    const running = !!exec && exec.running;
    const oneClick = typeof app.executeOneClick === "function";
    byId("direct").disabled = !settled || !st.directSubmissionEnabled || execPending || running;
    const reasons = byId("direct-reasons");
    reasons.textContent = running ? exec.message : execPending ? (oneClick ? "Sending…" : "Opening your browser…") : reason || (oneClick ? "On success, the corresponding source texts will be localized automatically. Existing remote keys are updated (upsert)." : "Send Request continues in your browser, where one click sends the JSON; on success the source texts are localized automatically.");
    reasons.title = st.directSubmissionReasons.join("\n");

    // Secondary sections, only when relevant.
    const op = st.operation;
    const currentOp = op && op.currentPlan ? op : null;
    byId("manual-section").hidden = !settled && !(currentOp && st.manualResponseEnabled);
    byId("op-prepare").disabled = !settled || execPending || !!st.stale || (!!currentOp && currentOp.state !== "PREPARED" && currentOp.state !== "EXPORTED");
    byId("manual-response").disabled = !st.manualResponseEnabled || execPending;
    byId("manual-validate").disabled = !st.manualResponseEnabled || execPending || !byId("manual-response").value.trim();
    const responseRecorded = !!currentOp && (currentOp.state === "DIRECT_RESPONSE_CONFIRMED" || currentOp.state === "MANUAL_RESPONSE_CONFIRMED" || currentOp.state === "COMPLETED");
    byId("manual-reason").textContent = st.manualResponseEnabled ? "" : responseRecorded ? "A complete response is recorded for this payload." : "Record the export first.";
    byId("recovery-section").hidden = !op;
    const opList = byId("operation-summary");
    opList.textContent = "";
    for (const line of operationLines(op)) opList.append(el("li", line));
    for (const b of ["op-copy-historical", "op-status", "op-recovery"]) byId(b).disabled = !op || opPending;
    if (!op || (opShownFor && opShownFor !== op.operationId)) { byId("op-detail").textContent = ""; opShownFor = null; }

    // API response: only after an actual submission attempt or a recorded pasted response for the current operation.
    // One-click result: the actual API outcome and the automatic source localization, from the server-owned run.
    const finalList = byId("final-result");
    finalList.textContent = "";
    const showRun = !!exec && !exec.running && (!!exec.api || !!exec.source || exec.status === "FAILED");
    if (showRun) {
      const tone = exec.status === "COMPLETED" ? "ok" : exec.status === "FAILED" || exec.status === "RECOVERY_REQUIRED" ? "bad" : "warn";
      if (exec.api) finalList.append(el("li", "API: " + exec.api.summary));
      if (exec.source) finalList.append(el("li", "Source: " + exec.source.summary));
      finalList.append(el("li", exec.message, "tone-" + tone));
      const details = app.details || { rawResponse: null, checks: [] };
      const raw = details.rawResponse;
      byId("api-response-summary").textContent = "";
      byId("raw-label").textContent = raw && raw.status === "AVAILABLE" ? "Raw response (as received, " + raw.bytes + " bytes)" : raw && raw.status === "TOO_LARGE_TO_DISPLAY" ? "Raw response not shown: " + raw.bytes + " bytes" : "No response body was received.";
      const pre = byId("api-response");
      const text = raw && raw.status === "AVAILABLE" ? raw.text : null;
      pre.hidden = text === null;
      if (text !== null && pre.textContent !== text) { const t = pre.scrollTop; pre.textContent = text; pre.scrollTop = t; }
      apiResponse = text !== null ? { operationId: exec.operationId, headline: { tone, text: "" }, raw: text, rawLabel: "", records: details.checks.length, check: details.checks.join("\n") } : null;
      byId("copy-response").disabled = text === null;
      byId("api-check-summary").textContent = "Server check of each record (" + details.checks.length + ")";
      const check = byId("api-check");
      const checkText = details.checks.join("\n");
      if (check.textContent !== checkText) check.textContent = checkText;
      byId("api-check-details").hidden = details.checks.length === 0;
    }
    if (running && !polling) pollExecution();
    document.body.classList.toggle("frozen", running);
    if (running) for (const input of document.querySelectorAll("#entries textarea, #entries input, #brands input, #tag-input, #tag-add, #select-all, #endpoint, #endpoint-reset, #copy-response")) input.disabled = true;
    const showApi = !showRun && !!apiResponse && !!op && op.operationId === apiResponse.operationId;
    byId("api-response-section").hidden = !showApi && !showRun;
    if (showApi) {
      const head = byId("api-response-summary");
      head.textContent = apiResponse.headline.text;
      head.className = "small tone-" + apiResponse.headline.tone;
      byId("raw-label").textContent = apiResponse.rawLabel;
      const pre = byId("api-response");
      pre.hidden = apiResponse.raw === null;
      if (apiResponse.raw !== null && pre.textContent !== apiResponse.raw) { const t = pre.scrollTop; pre.textContent = apiResponse.raw; pre.scrollTop = t; }
      byId("copy-response").disabled = apiResponse.raw === null;
      byId("api-check-summary").textContent = "Server check of each record (" + apiResponse.records + ")";
      const check = byId("api-check");
      if (check.textContent !== apiResponse.check) { const t = check.scrollTop; check.textContent = apiResponse.check; check.scrollTop = t; }
    }

    // Diagnostics (not displayed; kept for support).
    byId("review-code").textContent = json && st.plan ? "Review code " + st.plan.reviewCode + " · plan " + st.plan.planId + " · fingerprint " + st.plan.fingerprint : "No current plan.";
    byId("confirm-status").textContent = (s.confirm.status !== "idle" ? s.confirm.status + " " + s.confirm.detail + " · " : "") + "server: " + st.separation.reviewConfirmation;
    byId("fallback-hint").textContent = json && st.plan ? "review " + st.reviewSessionId + " · plan " + st.plan.planId : "";
    const sep = byId("separation");
    sep.textContent = "";
    for (const k of Object.keys(st.separation)) sep.append(el("li", k + ": " + st.separation[k]));
  }

  // The full result, never cut to fit (the areas scroll). Raw response = bytes as received; server check = normalized.
  function setApiResponse(operationId, origin, sc, rawText, rawLabel) {
    const records = Array.isArray(sc.records) ? sc.records : [];
    const api = origin === "DIRECT" ? sc.api : null;
    const analysis = origin === "MANUAL" ? sc.analysis : null;
    const counts = api ? api.counts : analysis ? analysis.counts : null;
    const mutationOutcome = api ? api.mutationOutcome : analysis && analysis.outcome === "CONFIRMED" ? "CONFIRMED" : "PARTIAL";
    const headline = apiResultHeadline({ origin, mutationOutcome, httpStatus: api ? api.httpStatus : null, confirmed: counts ? counts.confirmed : null, expected: counts ? counts.expected : null, notes: api ? api.notes : analysis ? analysis.notes : [] });
    const check = { origin: origin === "DIRECT" ? "API request (sent once)" : "pasted response (owner-provided)", classification: api ? api.classification : analysis.outcome, httpStatus: api ? api.httpStatus : null, counts, notes: api ? api.notes : analysis.notes, records };
    apiResponse = { operationId, headline, raw: rawText, rawLabel, records: records.length, check: JSON.stringify(check, null, 2) };
  }

  function scheduleUpdate() {
    if (timer) clearTimeout(timer);
    timer = setTimeout(sendUpdate, UPDATE_DELAY_MS);
  }

  function sendUpdate() {
    timer = null;
    const args = nextReviewArguments(state);
    if (!args) return;
    dispatch({ type: "request-sent", revision: args.requestRevision });
    app
      .callServerTool({ name: "localization_update_review", arguments: args })
      .then((res) => dispatch({ type: "server-result", revision: args.requestRevision, isError: !!(res && res.isError), structured: res && res.structuredContent }))
      .catch((error) => dispatch({ type: "request-failed", revision: args.requestRevision, error: error && error.message ? error.message : String(error) }));
  }

  function dispatch(event) {
    state = reduceReview(state, event);
    render();
    if ((state.dirty || state.refresh) && !state.inFlight) scheduleUpdate();
    if (!state.inFlight && !state.dirty && Object.keys(state.edits).length && !editTimer) scheduleEditValidation();
    maybeFetchFallback();
  }

  function maybeFetchFallback() {
    if (fallbackRequested || state.server || state.checks.fallback !== "pending" || !state.sessionId) return;
    fallbackRequested = true;
    const requestedSessionId = state.sessionId;
    app
      .callServerTool({ name: "localization_update_review", arguments: { reviewSessionId: requestedSessionId, requestRevision: 1 } })
      .then((res) => dispatch({ type: "fallback-result", requestedSessionId, isError: !!(res && res.isError), structured: res && res.structuredContent }))
      .catch(() => dispatch({ type: "fallback-result", requestedSessionId, isError: true, structured: null }));
  }

  function addTags() {
    const r = addTagsFromInput(state.tags, byId("tag-input").value);
    const message = r.rejected.length ? "Not added: " + r.rejected.map((x) => JSON.stringify(x.fragment) + " (" + x.reason + ")").join(", ") : "";
    dispatch({ type: "set-tags", tags: r.tags, message });
    if (r.rejected.length === 0) byId("tag-input").value = "";
  }

  // Copy = clipboard only (manual use). It records nothing, authorizes nothing and never sends.
  async function copyJson() {
    const text = exportableJson(state);
    if (!text) return;
    const method = await copyText(text, byId("json"));
    if (!method) { byId("json").focus(); byId("json").select(); }
    dispatch({ type: "copy-result", method });
  }

  // operationId: explicit right after the view prepared it (the refreshed state may not have arrived yet).
  function opCall(name, onResult, operationId) {
    const st = state.server;
    const opId = operationId || (st && st.operation ? st.operation.operationId : null);
    if (!st || !opId) return;
    const seq = ++opSeq;
    opPending = true;
    byId("op-message").textContent = "Requesting…";
    render();
    app
      .callServerTool({ name, arguments: { operationId: opId } })
      .then((res) => {
        if (seq !== opSeq || !state.server || (state.server.operation && state.server.operation.operationId !== opId)) return;
        opPending = false;
        const sc = res && res.structuredContent;
        if (!res || res.isError || !sc || typeof sc !== "object") { byId("op-message").textContent = "Rejected by the server."; render(); return; }
        opShownFor = opId;
        onResult(res, sc);
        render();
      })
      .catch((error) => {
        if (seq !== opSeq) return;
        opPending = false;
        byId("op-message").textContent = "Request failed: " + (error && error.message ? error.message : String(error));
        render();
      });
  }
  function showDetail(lines) {
    const d = byId("op-detail");
    d.textContent = "";
    for (const line of lines) d.append(el("li", line));
  }
  async function copyHistorical(res, sc) {
    const text = typeof sc.json === "string" ? sc.json : "";
    const area = byId("op-json");
    area.hidden = false;
    setAreaText(area, text);
    const method = text ? await copyText(text, area) : null;
    if (!method) { area.focus(); area.select(); }
    byId("op-message").textContent = (method ? "Retained JSON copied." : "Select the retained JSON to copy it.") + (sc.historical ? " (historical payload)" : "");
  }

  // Execution actions: the server decides availability and asks the HOST for the developer's confirmation; the view
  // sends identifiers and expected hashes only (never a URL, body, state or approval) and then refreshes the state.
  function execCall(name, args, describe) {
    execPending = true;
    render();
    return app
      .callServerTool({ name, arguments: args })
      .then((res) => {
        execPending = false;
        const sc = res && res.structuredContent;
        byId("op-message").textContent = !res || res.isError || !sc ? "Rejected by the server." : describe(sc);
        dispatch({ type: "refresh" });
        return sc || null;
      })
      .catch((error) => {
        execPending = false;
        byId("op-message").textContent = "Request failed: " + (error && error.message ? error.message : String(error));
        render();
        return null;
      });
  }
  function prepareOperation() {
    const st = state.server;
    if (!st || !st.plan || !exportableJson(state)) return Promise.resolve(null);
    const op = st.operation && st.operation.currentPlan ? st.operation : null;
    if (op) return Promise.resolve({ operation: { operationId: op.operationId, payloadPlan: { sha256: op.payloadSha256 }, state: op.state } });
    const args = { planId: st.plan.planId, expectedFingerprint: st.plan.fingerprint };
    if (st.replacement) { args.replacementPlanId = st.replacement.replacementPlanId; args.expectedReplacementFingerprint = st.replacement.fingerprint; }
    return execCall("localization_prepare_operation", args, () => "");
  }
  // Resolves once the server state is settled again (no request pending), or false after the timeout.
  function waitSettled(timeoutMs) {
    return new Promise((resolve) => {
      const t0 = Date.now();
      const poll = () => {
        if (!state.inFlight && !state.refresh && !state.dirty) return resolve(true);
        if (Date.now() - t0 > timeoutMs) return resolve(false);
        setTimeout(poll, 100);
      };
      poll();
    });
  }
  // Send Request — browser review: ONE click; the server sends the exact JSON once and localizes the source texts
  // automatically after a complete verified response. MCP Apps review: the same review continues in the browser.
  async function sendRequest() {
    const st = state.server;
    if (execPending || !st || !st.plan || !exportableJson(state) || !st.directSubmissionEnabled) return;
    execPending = true;
    byId("op-message").textContent = "";
    render();
    if (typeof app.executeOneClick === "function") {
      const r = await app.executeOneClick();
      if (!r.ok) {
        execPending = false;
        byId("op-message").textContent = r.message;
        pollOnce();
        return;
      }
      execPending = false;
      pollExecution();
      return;
    }
    const res = await app.callServerTool({ name: "localization_open_browser_review", arguments: { reviewSessionId: st.reviewSessionId } }).catch(() => null);
    execPending = false;
    const sc = res && res.structuredContent;
    byId("op-message").textContent = !sc || res.isError ? "The review could not be opened in your browser." : sc.browserConnected ? "Continued in your browser: click Send Request there to send and localize." : "Your browser did not open. Ask the agent to open the review in the browser.";
    render();
  }
  // Read-only progress polling (GET in the browser review); it never starts or repeats anything.
  async function pollOnce() {
    if (typeof app.readState !== "function") return null;
    const data = await app.readState().catch(() => null);
    if (data && data.structuredContent) dispatch({ type: "poll-result", structured: data.structuredContent });
    else render();
    return data;
  }
  async function pollExecution() {
    if (polling || typeof app.readState !== "function") return;
    polling = true;
    try {
      for (let i = 0; i < 7200; i += 1) {
        const data = await pollOnce();
        const ex = data && data.structuredContent && data.structuredContent.execution;
        if (ex && !ex.running) break;
        await new Promise((r) => setTimeout(r, 750));
      }
    } finally {
      polling = false;
      render();
    }
  }
  // Manual submission: record the export (operation + retained JSON; these bytes are then never sent directly) and copy.
  async function recordExport() {
    const prep = await prepareOperation();
    if (!prep || !prep.operation) return;
    opCall("localization_get_operation_payload", (res, sc) => { copyHistorical(res, sc); dispatch({ type: "refresh" }); }, prep.operation.operationId);
  }
  function validateManualResponse() {
    const st = state.server;
    const op = st && st.operation && st.operation.currentPlan ? st.operation : null;
    const text = byId("manual-response").value;
    if (!op || !text.trim() || text.length > 1000000 || execPending) return;
    execCall("localization_record_manual_response", { operationId: op.operationId, expectedPayloadSha256: op.payloadSha256, responseJson: text }, (sc) => sc.outcome === "RECORDED" ? "" : "Response not recorded: " + sc.reason).then((sc) => {
      if (sc && sc.outcome === "RECORDED" && sc.analysis) { setApiResponse(op.operationId, "MANUAL", sc, text, "Pasted response (as entered)"); render(); }
    });
  }

  byId("select-all").addEventListener("click", () => {
    const ids = state.server ? state.server.brands.map((b) => b.id) : [];
    dispatch({ type: "set-brands", ids: selectAllState(state.brands.length, ids.length) === "all" ? [] : ids });
  });
  byId("tag-input").addEventListener("input", (ev) => dispatch({ type: "tag-draft", text: ev.target.value }));
  byId("tag-input").addEventListener("keydown", (ev) => { if (ev.key === "Enter" || ev.key === ",") { ev.preventDefault(); addTags(); } });
  byId("tag-add").addEventListener("click", addTags);
  byId("endpoint").addEventListener("keydown", (ev) => { if (ev.key === "Enter") ev.preventDefault(); });
  byId("endpoint").addEventListener("input", (ev) => { fitFields([ev.target]); dispatch({ type: "endpoint-input", text: ev.target.value }); });
  byId("endpoint-reset").addEventListener("click", () => dispatch({ type: "endpoint-reset" }));
  byId("api-settings").addEventListener("toggle", () => fitFields([byId("endpoint")]));
  byId("entries").addEventListener("focusout", (ev) => { if (ev.target && ev.target.dataset && ev.target.dataset.field) validateEdits(); });
  byId("copy").addEventListener("click", () => { copyJson(); });
  byId("direct").addEventListener("click", () => { sendRequest(); });
  byId("op-prepare").addEventListener("click", () => { recordExport(); });
  byId("manual-response").addEventListener("input", () => render());
  byId("manual-validate").addEventListener("click", validateManualResponse);
  byId("copy-response").addEventListener("click", async () => {
    if (!apiResponse || apiResponse.raw === null) return;
    const method = await copyText(apiResponse.raw, null);
    byId("op-message").textContent = method ? "Response copied." : "Select the response text to copy it.";
  });
  // Retrieving the payload marks the operation EXPORTED on the server: refresh so the pasted-response input becomes available.
  byId("op-copy-historical").addEventListener("click", () => opCall("localization_get_operation_payload", (res, sc) => { copyHistorical(res, sc); dispatch({ type: "refresh" }); }));
  byId("op-status").addEventListener("click", () => opCall("localization_get_operation_status", (res, sc) => {
    byId("op-message").textContent = "Status loaded.";
    const recs = Array.isArray(sc.records) ? sc.records : [];
    const lines = recs.map((r) => r.key + " @ " + r.tenantId + "/" + r.storeId + ": " + r.state);
    for (const f of Array.isArray(sc.replacementFiles) ? sc.replacementFiles : []) lines.push("file " + f.path + ": " + f.outcome);
    const gates = sc.executionGate || {};
    for (const k of ["apiSubmission", "sourceReplacement"]) for (const b of (gates[k] && Array.isArray(gates[k].blockers) ? gates[k].blockers : [])) lines.push(k + " blocker: " + b);
    showDetail(lines);
  }));
  byId("op-recovery").addEventListener("click", () => opCall("localization_inspect_recovery", (res, sc) => {
    byId("op-message").textContent = sc.manualInterventionRequired ? "MANUAL INTERVENTION REQUIRED for at least one file." : "No file requires manual intervention.";
    showDetail((Array.isArray(sc.files) ? sc.files : []).map((f) => f.path + ": " + f.classification + " (execution " + f.executionOutcome + ") — " + f.manualAction));
  }));

  window.addEventListener("resize", () => { fitHeight(byId("json")); fitHeight(byId("op-json")); fitFields(document.querySelectorAll("textarea.wrap-field")); });
  function applyTheme(context) {
    const theme = context && context.theme;
    if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
  }

  const app = new AppClass({ name: "localization-mcp-review", version: "0.1.0" }, {});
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
