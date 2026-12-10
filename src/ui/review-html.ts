import { STARTUP_BUILD } from "../build-info.js";
import { CURRENT_PHASE, SERVER_VERSION } from "../version.js";
import { escapeHtml, loadInlinedAppBundle, STYLES } from "./app-probe-html.js";
import { PAYLOAD_DEMO_HELPERS } from "./payload-demo-logic.js";
import { REVIEW_FUNCTIONS } from "./review-logic.js";
import { REVIEW_VIEW_SCRIPT } from "./review-view.js";

/**
 * Self-contained HTML of the interactive localization review (PHASE 07). Same construction as the compatibility probe
 * and the payload demo (ADR-024): inlined official ext-apps `App` bundle, inlined unit-tested pure functions, no external
 * resources, no network access. The page embeds NO repository data: everything comes from the server for THIS review
 * session and is rendered as text.
 */

export const REVIEW_URI = "ui://localization-mcp/review";
export const REVIEW_NOTICE = "Nothing is sent or written without your confirmation in the host dialog. Sending upserts (updates existing remote keys).";

const EXTRA_STYLES = `
body { overflow-wrap: anywhere; }
/* Compact layout: a few bounded areas scroll internally (max-height, never a fixed height); headings, counts and
   buttons stay outside them; text wraps instead of overflowing horizontally; nothing is truncated. */
.scroll-box { overflow-y: auto; overflow-x: hidden; overscroll-behavior: contain; border: 1px solid var(--border); border-radius: 4px; scrollbar-width: thin; scrollbar-color: var(--border) transparent; }
.scroll-box::-webkit-scrollbar { width: 8px; height: 8px; }
.scroll-box::-webkit-scrollbar-thumb { background: var(--border); border-radius: 4px; }
.scroll-box::-webkit-scrollbar-track { background: transparent; }
#entries-scroll { max-height: 220px; }
#replacement-files { max-height: 220px; padding: 0 6px; }
#replacement-files:empty, #op-detail:empty { display: none; }
#op-detail { max-height: 160px; margin: 4px 0; padding: 4px 6px 4px 22px; }
textarea.json-out { min-height: 0; max-height: 160px; resize: none; overflow-y: auto; overflow-x: hidden; white-space: pre-wrap; overflow-wrap: anywhere; scrollbar-width: thin; scrollbar-color: var(--border) transparent; }
#api-response { max-height: 160px; white-space: pre-wrap; overflow-wrap: anywhere; margin: 0; padding: 8px; background: var(--code-bg); }
#manual-response { min-height: 72px; max-height: 160px; resize: vertical; }
pre.diff { max-height: none; overflow: visible; white-space: pre-wrap; overflow-wrap: anywhere; border: none; border-radius: 0; padding: 4px 0; background: transparent; }
/* Single-line values that wrap instead of scrolling sideways (keys, English, endpoint URL); Enter adds no line. */
textarea.wrap-field { display: block; width: 100%; min-height: 0; height: auto; resize: none; overflow: hidden; white-space: pre-wrap; overflow-wrap: anywhere; font: inherit; font-size: 13px; padding: 4px 6px; border-radius: 4px; background: var(--bg); }
textarea.wrap-field.mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; }
#entries-table { table-layout: fixed; }
#entries-table col.c-use { width: 34px; } #entries-table col.c-loc { width: 18%; } #entries-table col.c-tr { width: 18%; } #entries-table col.c-key { width: 23%; } #entries-table col.c-en { width: 20%; }
#entries-table thead th { position: sticky; top: 0; z-index: 1; background: var(--bg); border-top: none; }
@media (max-width: 560px) {
  /* Narrow chat panels: each entry becomes a compact two-column card (no horizontal scrolling). */
  #entries-table, #entries-table tbody { display: block; width: 100%; }
  #entries-table colgroup, #entries-table thead { display: none; }
  #entries-table tr { display: grid; grid-template-columns: 24px minmax(0, 1fr); gap: 2px 6px; padding: 6px 4px; border-bottom: 1px solid var(--border); }
  #entries-table td { display: block; border: none; padding: 0; min-width: 0; }
  #entries-table td.use-cell { grid-row: 1 / span 2; padding-top: 2px; }
  #entries-table td.key-cell, #entries-table td.en-cell, #entries-table td.status-cell { grid-column: 1 / -1; }
  #entries-table td.key-cell, #entries-table td.en-cell { display: flex; align-items: center; gap: 6px; }
  #entries-table td.key-cell::before, #entries-table td.en-cell::before { content: attr(data-label); flex: 0 0 48px; font-size: 11px; color: var(--muted); }
  #entries-table td:empty { display: none; }
  #entries-table .cid { display: none; }
}

.chips { display: flex; flex-wrap: wrap; gap: 6px; margin: 6px 0; }
.chip { display: inline-flex; align-items: center; gap: 4px; border: 1px solid var(--border); border-radius: 12px; padding: 1px 4px 1px 8px; background: var(--code-bg); }
.chip button { padding: 0 6px; background: transparent; color: var(--fg); border: none; }
.row { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
input[type=text], input[type=url] { font: inherit; padding: 4px 6px; border: 1px solid var(--border); border-radius: 4px; background: var(--bg); color: var(--fg); min-width: 0; width: 100%; box-sizing: border-box; }
textarea { width: 100%; min-height: 200px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; background: var(--code-bg); color: var(--fg); border: 1px solid var(--border); border-radius: 4px; padding: 8px; box-sizing: border-box; }
button.secondary { background: transparent; color: var(--accent); }
.small { font-size: 12px; }
.tr-value { font-weight: 600; }
.reason { color: #c0392b; }
.status-LOCALLY_VALIDATED { color: #1e8449; }
.status-REJECTED, .status-UNRESOLVED { color: #c0392b; }
table { width: 100%; border-collapse: collapse; }
td { vertical-align: top; padding: 4px; border-bottom: 1px solid var(--border); }
ul.plain { margin: 4px 0; padding-left: 18px; }
`;

export function buildReviewHtml(): string {
  const logic = [...PAYLOAD_DEMO_HELPERS, ...REVIEW_FUNCTIONS].map((fn) => fn.toString()).join("\n");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Localization MCP — Review</title>
<style>${STYLES}${EXTRA_STYLES}</style>
</head>
<body>
<h1>Localization MCP — Localization Review</h1>
<p class="notice" role="note">${escapeHtml(REVIEW_NOTICE)}</p>
<p class="mono small" id="page-build">Page served by: Localization MCP ${escapeHtml(SERVER_VERSION)} · ${escapeHtml(CURRENT_PHASE)} · build ${escapeHtml(STARTUP_BUILD.buildId)}</p>
<p class="mono small" id="state-build">Server state build: not loaded</p>
<p id="status" class="mono small" aria-live="polite"></p>
<p class="notice" id="stale" role="alert" hidden></p>

<h2>A. Repository and scope</h2>
<p class="mono" id="repo">—</p>
<p class="small" id="scope-counts"></p>
<ul class="plain small" id="warnings"></ul>

<h2>B. Localization entries</h2>
<p class="mono small" id="entries-count">—</p>
<p class="muted small">Turkish values are read-only (server-owned). Edit keys and English, then Apply: the server validates them. Unticking an occurrence narrows the review; nothing outside the original eligible occurrences can be added.</p>
<div class="scroll-box" id="entries-scroll"><table id="entries-table"><colgroup><col class="c-use"><col class="c-loc"><col class="c-tr"><col class="c-key"><col class="c-en"><col></colgroup><thead><tr><th>Use</th><th>Location</th><th>Turkish (read-only)</th><th>Key</th><th>English</th><th>Validation</th></tr></thead><tbody id="entries"></tbody></table></div>
<div class="row"><button type="button" id="apply" disabled>Apply edits</button><button type="button" class="secondary" id="discard" disabled>Discard edits</button><span class="muted small" id="edit-status"></span></div>

<h2>C. Target brands</h2>
<label><input type="checkbox" id="select-all" disabled> <strong>Select All</strong></label>
<div class="brands" id="brands"></div>

<h2>D. Localization tags</h2>
<div class="row"><input type="text" id="tag-input" placeholder="atlas, cop_locales — Enter, comma or space separated" aria-label="Add tags" disabled><button type="button" id="tag-add" disabled>Add</button></div>
<div class="chips" id="tags" aria-live="polite"></div>
<p class="muted small" id="tag-message"></p>

<h2>E. JSON payload (exact bulkupsert body)</h2>
<p class="mono" id="counts">—</p>
<textarea id="json" class="json-out" rows="2" readonly aria-label="Exact JSON payload (select to copy manually)"></textarea>
<div class="row"><button type="button" id="copy" disabled>Copy JSON Payload</button><span id="copy-status" class="muted small" aria-live="polite"></span></div>
<ul class="plain small" id="export-notes"></ul>

<h2>F. API endpoint</h2>
<p class="small">Method: <span class="mono">POST</span> · headers <span class="mono">accept: */*</span>, <span class="mono">Content-Type: application/json</span></p>
<div class="row"><textarea id="endpoint" class="wrap-field mono" rows="1" spellcheck="false" aria-label="API endpoint URL" disabled></textarea><button type="button" class="secondary" id="endpoint-reset" disabled>Reset to Default</button></div>
<ul class="plain small mono" id="endpoint-status"></ul>

<h2>G. Workflow</h2>
<div class="row small"><label><input type="radio" name="mode" value="MANUAL_EXPORT" checked disabled> Manual Export</label><label><input type="radio" name="mode" value="DIRECT_API_SUBMISSION" disabled> Direct API Submission</label></div>
<p><button type="button" id="direct" disabled>Send to API (POST, host-confirmed)</button> <span class="muted small" id="direct-reasons"></span></p>
<p class="mono small" id="review-code"></p>
<p><button type="button" id="confirm" disabled>Confirm review (host dialog)</button></p>
<p class="small" id="confirm-status" aria-live="polite"></p>
<p class="muted small" id="fallback-hint"></p>

<h2>H. Source replacement preview (exact localization-only diff)</h2>
<p class="muted small">Server-built preview of the exact source change. Existing localized expressions and unchanged text are never edited. Replacing requires a complete confirmed API response, the owner writer policy and your confirmation in the host dialog.</p>
<p class="mono small" id="replacement-summary">—</p>
<div class="scroll-box" id="replacement-files"></div>
<ul class="plain small" id="replacement-blocked"></ul>
<ul class="plain small mono" id="replacement-blockers"></ul>
<p><button type="button" id="replace" disabled>Replace source text (host-confirmed)</button> <span class="muted small" id="replace-reason"></span></p>

<h2>I. Operation, API response and recovery</h2>
<ul class="plain small mono" id="operation-summary"></ul>
<div class="row"><button type="button" class="secondary" id="op-prepare" disabled>Prepare operation for the current payload</button></div>
<h3>Manual export: paste the API response</h3>
<p class="muted small" id="manual-reason"></p>
<textarea id="manual-response" maxlength="1000000" aria-label="Paste the bulkupsert response JSON (validated against the exact exported payload; nothing is sent)" placeholder="{ &quot;data&quot;: { &quot;upsertedDataList&quot;: [ … ] }, &quot;isSuccess&quot;: true }" disabled></textarea>
<div class="row"><button type="button" id="manual-validate" disabled>Validate pasted response (host-confirmed)</button></div>
<div class="row"><button type="button" class="secondary" id="op-copy-historical" disabled>Copy retained JSON</button><button type="button" class="secondary" id="op-status" disabled>Inspect status</button><button type="button" class="secondary" id="op-recovery" disabled>Inspect recovery</button><span class="muted small" id="op-message" aria-live="polite"></span></div>
<textarea id="op-json" class="json-out" rows="2" readonly hidden aria-label="Retained historical JSON (select to copy manually)"></textarea>
<ul class="plain small mono scroll-box" id="op-detail"></ul>
<div id="api-response-section" hidden>
<h3>API response</h3>
<p class="mono small" id="api-response-summary"></p>
<pre class="mono small scroll-box" id="api-response" aria-label="Result of the API request as validated by the server"></pre>
</div>
<h3>Status dimensions</h3>
<ul class="plain small mono" id="separation"></ul>

<script type="module">
${loadInlinedAppBundle()}
${logic}
${REVIEW_VIEW_SCRIPT}
</script>
</body>
</html>
`;
}
