import { STARTUP_BUILD } from "../build-info.js";
import { CURRENT_PHASE, SERVER_VERSION } from "../version.js";
import { escapeHtml, loadInlinedAppBundle, STYLES } from "./app-probe-html.js";
import { PAYLOAD_DEMO_FUNCTIONS, PAYLOAD_DEMO_HELPERS } from "./payload-demo-logic.js";
import { PAYLOAD_DEMO_VIEW_SCRIPT } from "./payload-demo-view.js";

/**
 * Self-contained HTML of the synthetic payload export demo (PHASE 03.1).
 * Same construction as the compatibility probe (ADR-024): inlined official
 * ext-apps `App` bundle, inlined unit-tested pure functions, no external
 * resources, no network access. The page embeds no brand, entry or payload
 * data: everything comes from the server for THIS demo session.
 */

export const PAYLOAD_DEMO_URI = "ui://localization-mcp/payload-export-demo";
export const PAYLOAD_DEMO_NOTICE = "DIAGNOSTIC ONLY — NO API REQUESTS OR SOURCE MODIFICATIONS.";

const EXTRA_STYLES = `
.chips { display: flex; flex-wrap: wrap; gap: 6px; margin: 6px 0; }
.chip { display: inline-flex; align-items: center; gap: 4px; border: 1px solid var(--border); border-radius: 12px; padding: 1px 4px 1px 8px; background: var(--code-bg); }
.chip button { padding: 0 6px; background: transparent; color: var(--fg); border: none; }
.row { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
input[type=text], input[type=url] { font: inherit; padding: 5px 6px; border: 1px solid var(--border); border-radius: 4px; background: var(--bg); color: var(--fg); min-width: 0; flex: 1; }
textarea { width: 100%; min-height: 200px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; background: var(--code-bg); color: var(--fg); border: 1px solid var(--border); border-radius: 4px; padding: 8px; }
button.secondary { background: transparent; color: var(--accent); }
.small { font-size: 12px; }
`;

export function buildPayloadDemoHtml(): string {
  const logic = [...PAYLOAD_DEMO_HELPERS, ...PAYLOAD_DEMO_FUNCTIONS].map((fn) => fn.toString()).join("\n");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Localization MCP — Payload Export Demo</title>
<style>${STYLES}${EXTRA_STYLES}</style>
</head>
<body>
<h1>Localization MCP — Payload Export Demo (synthetic)</h1>
<p class="notice" role="note">${escapeHtml(PAYLOAD_DEMO_NOTICE)}</p>
<p class="mono small" id="page-build">Page served by: Localization MCP ${escapeHtml(SERVER_VERSION)} · ${escapeHtml(CURRENT_PHASE)} · build ${escapeHtml(STARTUP_BUILD.buildId)}</p>
<p class="mono small" id="state-build">Server state build: not loaded</p>
<p id="status" class="mono small" aria-live="polite"></p>

<h2>1. Synthetic localization entries</h2>
<table><thead><tr><th>Use</th><th>Key (synthetic)</th><th>tr</th><th>en</th></tr></thead><tbody id="entries"></tbody></table>

<h2>2. Target brands</h2>
<label><input type="checkbox" id="select-all" disabled> <strong>Select All</strong></label>
<div class="brands" id="brands"></div>

<h2>3. Tags</h2>
<div class="row"><input type="text" id="tag-input" placeholder="atlas cop_locales — Enter or comma/space separated" aria-label="Add tags" disabled><button type="button" id="tag-add" disabled>Add</button></div>
<div class="chips" id="tags" aria-live="polite"></div>
<p class="muted small" id="tag-message"></p>

<h2>4. Counts</h2>
<p class="mono" id="counts">—</p>

<h2>5. JSON payload (exact export content)</h2>
<p class="muted small">Schema-valid payload built by the server. Repository key collisions and remote API state are NOT verified here.</p>
<textarea id="json" readonly aria-label="Generated JSON payload (select to copy manually)"></textarea>
<div class="row"><button type="button" id="copy" disabled>Copy JSON Payload</button><span id="copy-status" class="muted small" aria-live="polite"></span></div>

<h2>6. Workflow and API endpoint (future)</h2>
<div class="row small"><label><input type="radio" name="mode" value="MANUAL_EXPORT" checked disabled> Manual export (URL unused)</label><label><input type="radio" name="mode" value="DIRECT_API_SUBMISSION" disabled> Direct API submission (future)</label></div>
<div class="row"><input type="url" id="endpoint" aria-label="API endpoint URL" disabled><button type="button" class="secondary" id="endpoint-reset" disabled>Reset to Default Endpoint</button></div>
<p class="mono small" id="endpoint-status"></p>
<p class="mono small" id="plan"></p>
<p><button type="button" id="submit" disabled>Submit to API (disabled)</button> <span class="muted small" id="submit-reason"></span></p>

<script type="module">
${loadInlinedAppBundle()}
${logic}
${PAYLOAD_DEMO_VIEW_SCRIPT}
</script>
</body>
</html>
`;
}
