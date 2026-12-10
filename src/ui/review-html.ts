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
export const REVIEW_NOTICE = "Send opens confirmation dialogs in Cursor. Existing remote keys are updated (upsert).";

const EXTRA_STYLES = `
/* Compact everyday review (PHASE 12.1): one column, tight spacing; technical detail lives in the server, the tools and
   collapsed secondary sections. Bounded areas scroll internally with max-height; nothing is truncated. */
body { padding: 8px; overflow-wrap: anywhere; }
h1 { font-size: 14px; margin: 0; display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
h2 { font-size: 11px; margin: 0; letter-spacing: .04em; }
section { margin-top: 10px; }
.sec-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 4px; }
.sec-head .grow { flex: 1 1 auto; }
.count { font-size: 12px; font-weight: 400; color: var(--muted); }
.status { font-size: 12px; color: var(--muted); }
.status.err, .err { color: var(--bad); }
.note { font-size: 12px; margin: 4px 0 0; color: var(--warn-fg); }
.small { font-size: 12px; }
.hint { font-size: 11px; color: var(--muted); margin: 4px 0 0; }
p { margin: 4px 0; }
button { padding: 4px 10px; }
button.secondary, button.link { background: transparent; color: var(--accent); }
button.link { border: none; padding: 0 2px; font-size: 12px; text-decoration: underline; }
button.primary { width: 100%; padding: 7px 10px; font-weight: 600; }
.scroll-box { overflow-y: auto; overflow-x: hidden; overscroll-behavior: contain; border: 1px solid var(--border); border-radius: 4px; scrollbar-width: thin; scrollbar-color: var(--border) transparent; }
.scroll-box::-webkit-scrollbar { width: 8px; height: 8px; }
.scroll-box::-webkit-scrollbar-thumb { background: var(--border); border-radius: 4px; }
.scroll-box::-webkit-scrollbar-track { background: transparent; }
#entries-scroll { max-height: 220px; margin-top: 6px; }
ul.entries { list-style: none; margin: 0; padding: 0; }
li.entry { display: grid; grid-template-columns: 20px minmax(0, 1fr); gap: 2px 6px; padding: 5px 6px; border-bottom: 1px solid var(--border); }
li.entry:last-child { border-bottom: none; }
li.entry input[type=checkbox] { margin: 4px 0 0; }
li.entry .fields { display: grid; gap: 3px; min-width: 0; }
li.entry .tr-value { font-weight: 600; }
li.entry .lang { display: grid; grid-template-columns: 22px minmax(0, 1fr); align-items: center; gap: 4px; }
li.entry .lang > span { font-size: 10px; color: var(--muted); }
li.entry.off .fields { color: var(--muted); }
textarea.wrap-field { display: block; width: 100%; min-height: 0; height: auto; resize: none; overflow: hidden; white-space: pre-wrap; overflow-wrap: anywhere; font: inherit; font-size: 13px; padding: 3px 6px; border: 1px solid var(--border); border-radius: 4px; background: var(--bg); color: var(--fg); box-sizing: border-box; }
textarea.wrap-field.mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; }
textarea.wrap-field.invalid { border-color: var(--bad); }
.stores { display: flex; flex-wrap: wrap; gap: 2px 12px; }
.stores label { gap: 4px; font-size: 13px; }
.chips { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; }
.chip { display: inline-flex; align-items: center; gap: 2px; border: 1px solid var(--border); border-radius: 12px; padding: 0 2px 0 8px; background: var(--code-bg); font-size: 12px; }
.chip button { padding: 0 6px; background: transparent; color: var(--fg); border: none; }
#tag-input { font: inherit; font-size: 12px; padding: 2px 6px; border: 1px solid var(--border); border-radius: 12px; background: var(--bg); color: var(--fg); width: 9em; min-width: 0; }
#tag-add { padding: 0 8px; border-radius: 12px; }
textarea { width: 100%; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; background: var(--code-bg); color: var(--fg); border: 1px solid var(--border); border-radius: 4px; padding: 6px; box-sizing: border-box; }
textarea.json-out { min-height: 0; max-height: 160px; resize: none; overflow-y: auto; overflow-x: hidden; white-space: pre-wrap; overflow-wrap: anywhere; scrollbar-width: thin; scrollbar-color: var(--border) transparent; }
#api-response, #api-check { max-height: 160px; white-space: pre-wrap; overflow-wrap: anywhere; margin: 0; padding: 6px; background: var(--code-bg); }
#manual-response { min-height: 56px; max-height: 160px; resize: vertical; }
#replacement-files { max-height: 220px; padding: 0 6px; }
#op-detail { max-height: 160px; margin: 4px 0; padding: 4px 6px 4px 22px; }
#replacement-files:empty, #op-detail:empty { display: none; }
pre.diff { max-height: none; overflow: visible; white-space: pre-wrap; overflow-wrap: anywhere; border: none; border-radius: 0; padding: 4px 0; background: transparent; }
details { margin-top: 8px; }
details > summary { cursor: pointer; font-size: 12px; color: var(--accent); }
details[open] > summary { margin-bottom: 4px; }
.row { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.tone-ok { color: var(--ok); font-weight: 600; } .tone-warn { color: var(--warn-fg); font-weight: 600; } .tone-bad { color: var(--bad); font-weight: 600; }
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
<h1>Localization <span class="count" id="entries-count">—</span> <span class="status" id="status" aria-live="polite"></span></h1>
<p class="notice small" id="stale" role="alert" hidden></p>
<p class="note" id="left-out" hidden></p>
<div class="scroll-box" id="entries-scroll"><ul class="entries" id="entries" aria-label="Localization entries"></ul></div>

<section aria-labelledby="h-stores">
<div class="sec-head"><h2 id="h-stores">Stores</h2><button type="button" class="link" id="select-all" disabled>Select all</button></div>
<div class="stores" id="brands"></div>
</section>

<section aria-labelledby="h-tags">
<div class="sec-head"><h2 id="h-tags">Tags</h2></div>
<div class="chips"><span class="chips" id="tags" aria-live="polite"></span><input type="text" id="tag-input" placeholder="Add tag" aria-label="Add tags (Enter, comma or space separated)" disabled><button type="button" id="tag-add" class="secondary" aria-label="Add tag" disabled>+</button></div>
<p class="err small" id="tag-message"></p>
</section>

<section aria-labelledby="h-json">
<div class="sec-head"><h2 id="h-json">JSON Output</h2><span class="count grow" id="counts"></span><span class="hint" id="copy-status" aria-live="polite"></span><button type="button" id="copy" disabled>Copy</button></div>
<textarea id="json" class="json-out" rows="2" readonly aria-label="Exact JSON payload (select to copy manually)"></textarea>
</section>

<details id="api-settings">
<summary>API settings</summary>
<div class="row"><textarea id="endpoint" class="wrap-field mono" rows="1" spellcheck="false" aria-label="API endpoint URL" disabled></textarea><button type="button" class="secondary" id="endpoint-reset" disabled>Reset</button></div>
<p class="hint" id="endpoint-status"></p>
</details>

<section>
<button type="button" class="primary" id="direct" disabled>Send Request</button>
<p class="hint" id="direct-reasons">${escapeHtml(REVIEW_NOTICE)}</p>
<p class="small" id="op-message" aria-live="polite"></p>
</section>

<section id="api-response-section" hidden aria-labelledby="h-api">
<div class="sec-head"><h2 id="h-api">API Response</h2></div>
<p class="small" id="api-response-summary"></p>
<div class="sec-head"><span class="hint grow" id="raw-label">Raw response (as received)</span><button type="button" class="secondary" id="copy-response" disabled>Copy Response</button></div>
<pre class="mono small scroll-box" id="api-response" aria-label="Raw API response exactly as received (untrusted text)"></pre>
<details id="api-check-details"><summary id="api-check-summary">Server check of each record</summary><pre class="mono small scroll-box" id="api-check" aria-label="Server's normalized validation of the response"></pre></details>
</section>

<section id="replace-section" hidden>
<button type="button" class="secondary" id="replace-open">Replace Static Texts…</button> <span class="hint" id="replace-reason"></span>
<div id="replace-review" hidden>
<p class="small" id="replacement-summary"></p>
<div class="scroll-box" id="replacement-files"></div>
<ul class="plain small" id="replacement-blocked"></ul>
<button type="button" id="replace" disabled>Confirm replacement (host dialog)</button>
</div>
</section>

<details id="manual-section" hidden>
<summary>Manual submission</summary>
<p class="hint">Copy above is for manual use only. To check a response you received, record the export first (this JSON is then never sent directly).</p>
<div class="row"><button type="button" class="secondary" id="op-prepare" disabled>Record export &amp; copy JSON</button></div>
<textarea id="manual-response" maxlength="1000000" aria-label="Paste the bulkupsert response JSON (validated against the exact exported payload; nothing is sent)" placeholder="Paste the API response here" disabled></textarea>
<div class="row"><button type="button" class="secondary" id="manual-validate" disabled>Check response</button><span class="hint" id="manual-reason"></span></div>
</details>

<details id="recovery-section" hidden>
<summary>Status &amp; recovery</summary>
<ul class="plain small" id="operation-summary"></ul>
<div class="row"><button type="button" class="secondary" id="op-status" disabled>Inspect status</button><button type="button" class="secondary" id="op-recovery" disabled>Inspect recovery</button><button type="button" class="secondary" id="op-copy-historical" disabled>Copy retained JSON</button></div>
<textarea id="op-json" class="json-out" rows="2" readonly hidden aria-label="Retained historical JSON (select to copy manually)"></textarea>
<ul class="plain small mono scroll-box" id="op-detail"></ul>
</details>

<div hidden id="diagnostics">
<p id="page-build">Page served by: Localization MCP ${escapeHtml(SERVER_VERSION)} · ${escapeHtml(CURRENT_PHASE)} · build ${escapeHtml(STARTUP_BUILD.buildId)}</p>
<p id="state-build">Server state build: not loaded</p>
<p id="review-code"></p>
<p id="confirm-status"></p>
<p id="fallback-hint"></p>
<ul id="separation"></ul>
<ul id="warnings"></ul>
</div>

<script type="module">
${loadInlinedAppBundle()}
${logic}
${REVIEW_VIEW_SCRIPT}
</script>
</body>
</html>
`;
}
