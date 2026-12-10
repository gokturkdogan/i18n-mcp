/**
 * Browser-side script of the interactive localization review (PHASE 07, activation). Plain JavaScript; every state
 * transition goes through the unit-tested `reduceReview`. Server calls: localization_update_review (validated changes,
 * correlated by review session ID and strictly increasing request revisions), localization_confirm_review (host
 * dialog), and the execution tools (prepare operation, send, pasted response, replace) with identifiers and expected
 * hashes only — the server decides availability and asks the HOST for the developer's confirmation. All repository- and
 * response-derived values are rendered with textContent / input values only — never as HTML. The page itself makes no
 * network requests; the endpoint field is text only. Clipboard success is reported only when it actually happened.
 */
export const REVIEW_VIEW_SCRIPT = String.raw`
(() => {
  "use strict";
  const AppClass = __LocalizationMcpApp;
  const NATIVE_RESULT_WAIT_MS = 8000;
  const UPDATE_DELAY_MS = 400;
  let state = initialReviewState();
  let fallbackRequested = false;
  let timer = null;
  let renderedServer = null;
  let opSeq = 0;
  let opPending = false;
  let opShownFor = null;
  let execPending = false;
  let apiResponse = null;
  const byId = (id) => document.getElementById(id);
  const JSON_MAX_HEIGHT = 160;
  // Grows with its content up to the CSS max-height, then scrolls internally (no fixed height, no truncation).
  function fitHeight(area) {
    if (area.hidden) return;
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
  const el = (tag, text, cls) => { const n = document.createElement(tag); if (text !== undefined && text !== null) n.textContent = String(text); if (cls) n.className = cls; return n; };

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
      const tr = document.createElement("tr");
      const box = document.createElement("input");
      box.type = "checkbox";
      box.checked = selected.includes(e.candidateId);
      box.dataset.candidateId = e.candidateId;
      box.setAttribute("aria-label", "Include occurrence " + e.candidateId);
      box.addEventListener("change", () => dispatch({ type: "toggle-candidate", candidateId: e.candidateId }));
      const where = el("td", null, "loc-cell");
      where.title = e.candidateId;
      where.append(el("div", e.path + ":" + e.line, "mono small"), el("div", excluded ? "excluded from this review (re-selectable)" : (e.component + " · " + e.purpose), "muted small"), el("div", e.candidateId, "mono small muted cid"));
      const trCell = el("td", null, "tr-cell");
      trCell.append(el("div", e.tr, "tr-value"));
      if (!excluded && e.trReview && e.trReview.length) trCell.append(el("div", e.trReview.join(", "), "muted small"));
      const keyCell = el("td", null, "key-cell");
      const enCell = el("td", null, "en-cell");
      const statusCell = el("td", null, "status-cell");
      if (!excluded) {
        const edit = s.edits[e.candidateId];
        const key = wrapField(edit ? edit.key : (e.key || ""), "Localization key for " + e.candidateId, true);
        key.dataset.candidateId = e.candidateId;
        key.dataset.field = "key";
        key.addEventListener("input", (ev) => dispatch({ type: "edit", candidateId: e.candidateId, field: "key", value: ev.target.value }));
        const en = wrapField(edit ? edit.en : (e.en || ""), "English translation for " + e.candidateId, false);
        en.dataset.candidateId = e.candidateId;
        en.dataset.field = "en";
        en.addEventListener("input", (ev) => dispatch({ type: "edit", candidateId: e.candidateId, field: "en", value: ev.target.value }));
        keyCell.append(key);
        enCell.append(en);
        statusCell.append(el("div", e.status, "mono small status-" + e.status));
        for (const r of e.reasons) statusCell.append(el("div", r.code + ": " + r.detail, "small reason"));
        if (e.review.length) statusCell.append(el("div", e.review.join(", "), "muted small"));
      }
      const useCell = el("td", null, "use-cell");
      useCell.append(box);
      const labels = ["Use", "Location", "Turkish (read-only)", "Key", "English", "Validation"];
      [useCell, where, trCell, keyCell, enCell, statusCell].forEach((c, i) => { c.dataset.label = labels[i]; tr.append(c); });
      body.append(tr);
    }
    if (st.entriesTruncated) body.append(el("tr", "More entries exist than shown; the server-owned inventory is complete.", "muted small"));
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

  function render() {
    const s = state;
    const st = s.server;
    const ready = s.checks.readiness === "ready" && st;
    const busy = !!s.inFlight;
    byId("status").textContent = s.message + (s.stateSource !== "none" ? " · state source: " + s.stateSource : "") + (s.rejectedResults ? " · rejected stale/foreign results: " + s.rejectedResults : "") + (busy ? " · validating…" : "");
    byId("state-build").textContent = "Server state build: " + (st ? st.build : "not loaded");
    if (!st) return;
    byId("repo").textContent = st.repository.name + " @ " + (st.repository.branch || "detached HEAD");
    byId("scope-counts").textContent = st.eligibleFiles + " eligible changed file(s) · " + st.extraction.boundaryOccurrences + " extracted occurrence(s) · " + displayedSelection(s).length + " selected · coverage " + st.extraction.coverage + " · draft revision " + st.draft.revision + " (" + st.draft.status + ")";
    const warn = byId("warnings");
    warn.textContent = "";
    for (const w of st.warnings) warn.append(el("li", w));
    if (renderedServer !== st) { renderEntries(s); renderedServer = st; }
    byId("entries-count").textContent = st.entries.length + " entr" + (st.entries.length === 1 ? "y" : "ies") + " · " + displayedSelection(s).length + " selected" + (st.excluded.length ? " · " + st.excluded.length + " excluded (re-selectable)" : "");
    for (const box of byId("entries").querySelectorAll("input[type=checkbox]")) box.checked = displayedSelection(s).includes(box.dataset.candidateId);
    const editCount = Object.keys(s.edits).length;
    byId("apply").disabled = !ready || editCount === 0 || busy;
    byId("discard").disabled = editCount === 0;
    byId("edit-status").textContent = editCount ? editCount + " unapplied edit(s) — Apply validates them on the server (naming rules, existing keys, duplicates, dynamic keys, reservations)." : "";

    const brands = byId("brands");
    if (brands.childElementCount === 0) {
      for (const b of st.brands) {
        const label = document.createElement("label");
        const box = document.createElement("input");
        box.type = "checkbox";
        box.dataset.brandId = b.id;
        box.addEventListener("change", () => dispatch({ type: "set-brands", ids: toggleBrand(state.brands, b.id, state.server.brands.map((x) => x.id)) }));
        label.append(box, el("span", b.displayName + " (tenantId " + b.tenantId + " / storeId " + b.storeId + ")"));
        brands.append(label);
      }
    }
    for (const box of brands.querySelectorAll("input")) { box.checked = s.brands.includes(box.dataset.brandId); box.disabled = !ready; }
    const sas = selectAllState(s.brands.length, st.brands.length);
    const all = byId("select-all");
    all.disabled = !ready;
    all.checked = sas === "all";
    all.indeterminate = sas === "partial";
    all.setAttribute("aria-checked", sas === "partial" ? "mixed" : String(sas === "all"));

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
    if (s.tags.length === 0) chips.textContent = "No tags — at least one tag is required (provisional policy).";
    byId("tag-message").textContent = s.tagMessage;
    byId("tag-input").disabled = byId("tag-add").disabled = !ready;
    if (byId("tag-input").value !== s.tagDraft) byId("tag-input").value = s.tagDraft;

    const json = exportableJson(s);
    byId("counts").textContent = json ? reviewCountsLine(st) : (s.dirty || busy ? "Validating the current selection… (no current payload)" : "No current payload: " + (st.planIssues.join("; ") || "—"));
    const area = byId("json");
    setAreaText(area, json || "");
    area.placeholder = json ? "" : "No exportable payload for the current selection.";
    byId("copy").disabled = !json;
    byId("copy-status").textContent = s.copy === "idle" ? "" : "Copy: " + s.copy;
    const notes = byId("export-notes");
    notes.textContent = "";
    if (st.plan) for (const w of st.plan.exportWarnings) notes.append(el("li", w));
    notes.append(el("li", "Exporting authorizes no API request and no source replacement."));

    for (const radio of document.querySelectorAll("input[name=mode]")) { radio.disabled = !ready; radio.checked = radio.value === s.mode; }
    const ep = byId("endpoint");
    ep.disabled = !ready;
    if (ep.value !== s.endpoint) { ep.value = s.endpoint; fitFields([ep]); }
    byId("endpoint-reset").disabled = !ready || s.endpoint === st.defaults.endpoint;
    const dest = st.plan && st.plan.destination;
    const lines = byId("endpoint-status");
    lines.textContent = "";
    if (s.mode === "MANUAL_EXPORT") lines.append(el("li", "Manual Export: the URL is not used."));
    else if (json && dest) {
      lines.append(el("li", "Entered: " + (dest.entered || "(empty)")));
      lines.append(el("li", "Syntax: " + (dest.syntaxStatus || "-") + (dest.canonical ? " · canonical " + dest.canonical : "")));
      lines.append(el("li", "Allowlisted destination: " + (dest.allowlisted ? "yes (" + dest.allowlistSource + ")" : "no") + " · transport " + (dest.transport || "-")));
      lines.append(el("li", "Approved live destination: no"));
      for (const b of dest.blockers) lines.append(el("li", "Blocker: " + b));
    } else lines.append(el("li", "Waiting for the server's destination assessment…"));

    const settled = !!exportableJson(state);
    byId("direct").disabled = !settled || !st.directSubmissionEnabled || execPending;
    byId("direct-reasons").textContent = st.directSubmissionEnabled ? "Opens a host dialog showing endpoint, brands, tags, record count and payload hash; sent once." : st.directSubmissionReasons.join(" ");
    byId("replace").disabled = !settled || !st.sourceReplacementEnabled || execPending;
    byId("replace-reason").textContent = st.sourceReplacementReason;
    const currentOp = st.operation && st.operation.currentPlan ? st.operation : null;
    byId("op-prepare").disabled = !settled || !!currentOp || execPending || !!st.stale;
    byId("manual-reason").textContent = st.manualResponseReason;
    byId("manual-response").disabled = !st.manualResponseEnabled || execPending;
    byId("manual-validate").disabled = !st.manualResponseEnabled || execPending || !byId("manual-response").value.trim();
    const staleEl = byId("stale");
    staleEl.hidden = !st.stale;
    staleEl.textContent = st.stale ? "STALE REVIEW — evidence changed: " + st.stale.join("; ") + ". Nothing can be confirmed; open a new review." : "";
    const rep = visibleReplacement(s);
    const files = byId("replacement-files");
    files.textContent = "";
    const blockedList = byId("replacement-blocked");
    blockedList.textContent = "";
    const blockers = byId("replacement-blockers");
    blockers.textContent = "";
    if (!rep) {
      byId("replacement-summary").textContent = st.replacement && !st.stale ? "Validating the current selection… (source diff withdrawn until the server answers)" : st.plan ? "No source diff: " + (st.replacementIssues.join("; ") || "not available") : "No source diff without a current payload.";
    } else {
      byId("replacement-summary").textContent = rep.eligibility + " · " + rep.counts.replacements + " of " + rep.counts.selected + " occurrence(s) in " + rep.counts.files + " file(s) · " + rep.counts.bindingAdditions + " binding/import addition(s) · " + rep.counts.blocked + " blocked · replacement plan " + rep.replacementPlanId + " · fingerprint " + rep.fingerprint.slice(0, 16);
      for (const f of rep.files) {
        files.append(el("p", f.path + " — " + f.replacements + " replacement(s)" + (f.additions ? ", " + f.additions + " binding/import addition(s) (GIT_SCOPE_POLICY §8.4)" : "") + (f.binding ? " · binding " + f.binding : ""), "mono small"));
        files.append(el("pre", f.diff + (f.diffTruncated ? "\n… (diff truncated; use localization_get_source_diff)" : ""), "mono small diff"));
      }
      for (const b of rep.blocked) blockedList.append(el("li", "BLOCKED " + b.path + ":" + b.line + " " + b.reason + " — " + b.detail + (b.requiredEdit ? " (required edit: " + b.requiredEdit + ")" : "")));
      for (const r of rep.coverageRestrictions) blockedList.append(el("li", r));
      for (const x of rep.execution.blockers) blockers.append(el("li", x));
    }
    const code = byId("review-code");
    code.textContent = json && st.plan ? "Review code " + st.plan.reviewCode + " · plan " + st.plan.planId + " · fingerprint " + st.plan.fingerprint : "No current plan to confirm.";
    byId("confirm").disabled = !json || s.confirm.status === "pending";
    byId("confirm-status").textContent = (s.confirm.status !== "idle" ? "Last confirmation request: " + s.confirm.status.toUpperCase() + (s.confirm.detail ? " — " + s.confirm.detail : "") + ". " : "") + "Server confirmation state: " + st.separation.reviewConfirmation + ". Execution authorization: NOT_GRANTED.";
    byId("fallback-hint").textContent = json && st.plan ? "If no host dialog appears, ask the agent: \"Call localization_confirm_review with reviewSessionId " + st.reviewSessionId + ", planId " + st.plan.planId + " and expectedFingerprint " + st.plan.fingerprint + "\" and compare review code " + st.plan.reviewCode + " in the dialog." : "";
    const opList = byId("operation-summary");
    opList.textContent = "";
    for (const line of operationLines(st.operation)) opList.append(el("li", line));
    const hasOp = !!st.operation;
    for (const b of ["op-copy-historical", "op-status", "op-recovery"]) byId(b).disabled = !hasOp || opPending;
    if (!hasOp || (opShownFor && opShownFor !== st.operation.operationId)) { byId("op-detail").textContent = ""; opShownFor = null; }
    const sep = byId("separation");
    sep.textContent = "";
    for (const k of Object.keys(st.separation)) sep.append(el("li", k + ": " + st.separation[k]));
    // API response: only after an actual request (a sent POST or a recorded response) for the current operation.
    const showApi = !!apiResponse && hasOp && st.operation.operationId === apiResponse.operationId;
    byId("api-response-section").hidden = !showApi;
    if (showApi) {
      byId("api-response-summary").textContent = apiResponse.summary;
      const pre = byId("api-response");
      if (pre.textContent !== apiResponse.text) { const top = pre.scrollTop; pre.textContent = apiResponse.text; pre.scrollTop = top; }
    }
  }
  // The full server-validated result (never cut to fit the area; the area scrolls). Values are rendered as text only.
  function setApiResponse(operationId, origin, sc, analysis) {
    const records = Array.isArray(sc.records) ? sc.records : [];
    const counts = analysis && analysis.counts ? analysis.counts : null;
    const body = origin === "DIRECT" ? { classification: sc.api.classification, mutationOutcome: sc.api.mutationOutcome, httpStatus: sc.api.httpStatus, counts, notes: sc.api.notes, records } : { origin: "pasted response (owner-provided)", outcome: analysis.outcome, counts, notes: analysis.notes, records };
    const head = origin === "DIRECT" ? "POST sent once · HTTP " + (sc.api.httpStatus === null ? "—" : sc.api.httpStatus) + " · " + sc.api.classification : "Pasted response recorded · " + analysis.outcome;
    const expected = counts ? counts.expected : records.length;
    apiResponse = { operationId, text: JSON.stringify(body, null, 2), summary: head + (counts ? " · " + counts.confirmed + " of " + counts.expected + " record(s) confirmed" : "") + " · " + records.length + " record state(s)" + (records.length < expected ? " (the server returns at most " + records.length + "; use Inspect status for the rest)" : "") };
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
    const message = r.rejected.length ? "Not added: " + r.rejected.map((x) => JSON.stringify(x.fragment) + " (" + x.reason + ")").join(", ") : r.added.length ? "" : "Nothing to add.";
    dispatch({ type: "set-tags", tags: r.tags, message });
    if (r.rejected.length === 0) byId("tag-input").value = "";
  }

  async function copyJson() {
    const text = exportableJson(state);
    if (!text) return;
    let method = null;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(text); method = "clipboard API"; }
    } catch (e) { method = null; }
    if (!method) {
      try { const area = byId("json"); area.focus(); area.select(); if (document.execCommand && document.execCommand("copy")) method = "selection copy"; } catch (e) { method = null; }
    }
    if (!method) { byId("json").focus(); byId("json").select(); }
    dispatch({ type: "copy-result", method });
  }

  // Operation actions: each response is shown only if it answers the newest request for the current operation.
  function opCall(name, onResult) {
    const st = state.server;
    if (!st || !st.operation) return;
    const seq = ++opSeq;
    const opId = st.operation.operationId;
    opPending = true;
    byId("op-message").textContent = "Requesting…";
    render();
    app
      .callServerTool({ name, arguments: { operationId: opId } })
      .then((res) => {
        if (seq !== opSeq || !state.server || !state.server.operation || state.server.operation.operationId !== opId) return;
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
    let method = null;
    try { if (text && navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(text); method = "clipboard API"; } } catch (e) { method = null; }
    if (!method && text) { try { area.focus(); area.select(); if (document.execCommand && document.execCommand("copy")) method = "selection copy"; } catch (e) { method = null; } }
    if (!method) { area.focus(); area.select(); }
    byId("op-message").textContent = (method ? "Retained JSON copied (" + method + ")" : "Retained JSON not copied — select it manually") + " · SHA-256 " + sc.payloadSha256 + (sc.historical ? " · HISTORICAL" : "") + " · copying authorizes nothing.";
  }
  function confirmReview() {
    const st = state.server;
    if (!exportableJson(state) || !st || !st.plan) return;
    dispatch({ type: "confirm-sent" });
    app
      .callServerTool({ name: "localization_confirm_review", arguments: { reviewSessionId: st.reviewSessionId, planId: st.plan.planId, expectedFingerprint: st.plan.fingerprint } })
      .then((res) => dispatch({ type: "confirm-result", isError: !!(res && res.isError), structured: res && res.structuredContent, error: null }))
      .catch((error) => dispatch({ type: "confirm-result", isError: true, structured: null, error: error && error.message ? error.message : String(error) }));
  }

  // Execution actions: the server decides availability and asks the HOST for the developer's confirmation; the view
  // sends identifiers and expected hashes only (never a URL, body, state or approval) and then refreshes the state.
  function execCall(name, args, describe) {
    if (execPending) return Promise.resolve(null);
    execPending = true;
    byId("op-message").textContent = "Waiting for the server and the host dialog…";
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
    const args = { planId: st.plan.planId, expectedFingerprint: st.plan.fingerprint };
    if (st.replacement) { args.replacementPlanId = st.replacement.replacementPlanId; args.expectedReplacementFingerprint = st.replacement.fingerprint; }
    return execCall("localization_prepare_operation", args, (sc) => "Operation " + (sc.operation ? sc.operation.operationId + " " + sc.operation.state : "prepared") + ".");
  }
  async function sendDirect() {
    let st = state.server;
    if (!st || !st.plan) return;
    let op = st.operation && st.operation.currentPlan ? st.operation : null;
    if (!op) {
      const sc = await prepareOperation();
      if (!sc || !sc.operation) return;
      op = { operationId: sc.operation.operationId, payloadSha256: sc.operation.payloadPlan.sha256 };
    }
    const sc = await execCall("localization_execute_api_submission", { operationId: op.operationId, expectedPayloadSha256: op.payloadSha256 }, (r) => r.outcome === "SENT" ? "Sent once: " + r.api.classification + " · " + (r.operation ? r.operation.remote.confirmed + " of " + r.operation.remote.expected + " record(s) confirmed" : "") : "Not sent: " + (r.reason || (r.api ? r.api.notes.join("; ") : "")));
    if (sc && sc.outcome === "SENT" && sc.api) { setApiResponse(op.operationId, "DIRECT", sc, sc.api); render(); }
  }
  function replaceSourceText() {
    const st = state.server;
    const op = st && st.operation && st.operation.currentPlan ? st.operation : null;
    if (!op || !op.replacementPlanId || !op.replacementFingerprint) return;
    execCall("localization_execute_source_replacement", { operationId: op.operationId, replacementPlanId: op.replacementPlanId, expectedReplacementFingerprint: op.replacementFingerprint }, (sc) => sc.outcome === "EXECUTED" ? "Source replacement executed: " + (sc.operation ? sc.operation.state : "") + (sc.files || []).map((f) => " · " + f.path + " " + f.outcome).join("") : "Not executed: " + sc.reason);
  }
  function validateManualResponse() {
    const st = state.server;
    const op = st && st.operation && st.operation.currentPlan ? st.operation : null;
    const text = byId("manual-response").value;
    if (!op || !text.trim() || text.length > 1000000) return;
    execCall("localization_record_manual_response", { operationId: op.operationId, expectedPayloadSha256: op.payloadSha256, responseJson: text }, (sc) => (sc.outcome === "RECORDED" ? "Response recorded: " : "Response not recorded: " + sc.reason + " · ") + (sc.analysis && sc.analysis.counts ? sc.analysis.counts.confirmed + " of " + sc.analysis.counts.expected + " record(s) confirmed" : "")).then((sc) => {
      if (sc && sc.outcome === "RECORDED" && sc.analysis) { setApiResponse(op.operationId, "MANUAL", sc, sc.analysis); render(); }
    });
  }

  byId("select-all").addEventListener("change", () => dispatch({ type: "set-brands", ids: toggleAll(state.brands, state.server ? state.server.brands.map((b) => b.id) : []) }));
  byId("tag-input").addEventListener("input", (ev) => dispatch({ type: "tag-draft", text: ev.target.value }));
  byId("tag-input").addEventListener("keydown", (ev) => { if (ev.key === "Enter") { ev.preventDefault(); addTags(); } });
  byId("tag-add").addEventListener("click", addTags);
  byId("endpoint").addEventListener("input", (ev) => { fitFields([ev.target]); dispatch({ type: "endpoint-input", text: ev.target.value }); });
  byId("endpoint-reset").addEventListener("click", () => dispatch({ type: "endpoint-reset" }));
  for (const radio of document.querySelectorAll("input[name=mode]")) radio.addEventListener("change", (ev) => dispatch({ type: "mode", mode: ev.target.value }));
  byId("apply").addEventListener("click", () => { renderedServer = null; dispatch({ type: "apply-edits" }); });
  byId("discard").addEventListener("click", () => { renderedServer = null; dispatch({ type: "discard-edits" }); });
  byId("copy").addEventListener("click", () => { copyJson(); });
  byId("confirm").addEventListener("click", confirmReview);
  byId("direct").addEventListener("click", () => { sendDirect(); });
  byId("replace").addEventListener("click", replaceSourceText);
  byId("op-prepare").addEventListener("click", () => { prepareOperation(); });
  byId("manual-response").addEventListener("input", () => render());
  byId("manual-validate").addEventListener("click", validateManualResponse);
  // Retrieving the payload marks the operation EXPORTED on the server: refresh so the pasted-response input becomes available.
  byId("op-copy-historical").addEventListener("click", () => opCall("localization_get_operation_payload", (res, sc) => { copyHistorical(res, sc); dispatch({ type: "refresh" }); }));
  byId("op-status").addEventListener("click", () => opCall("localization_get_operation_status", (res, sc) => {
    byId("op-message").textContent = "Status loaded.";
    const recs = Array.isArray(sc.records) ? sc.records : [];
    const lines = recs.slice(0, 50).map((r) => r.key + " @ " + r.tenantId + "/" + r.storeId + ": " + r.state);
    if (recs.length > 50) lines.push("… " + (recs.length - 50) + " more record(s)");
    for (const f of Array.isArray(sc.replacementFiles) ? sc.replacementFiles : []) lines.push("file " + f.path + ": " + f.outcome);
    const gates = sc.executionGate || {};
    for (const k of ["apiSubmission", "sourceReplacement"]) for (const b of (gates[k] && Array.isArray(gates[k].blockers) ? gates[k].blockers : [])) lines.push(k + " blocker: " + b);
    showDetail(lines);
  }));
  byId("op-recovery").addEventListener("click", () => opCall("localization_inspect_recovery", (res, sc) => {
    byId("op-message").textContent = sc.manualInterventionRequired ? "MANUAL INTERVENTION REQUIRED for at least one file." : "No file requires manual intervention.";
    showDetail((Array.isArray(sc.files) ? sc.files : []).map((f) => f.path + ": " + f.classification + " (execution " + f.executionOutcome + ") — " + f.manualAction));
  }));

  byId("endpoint").addEventListener("keydown", (ev) => { if (ev.key === "Enter") ev.preventDefault(); });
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
