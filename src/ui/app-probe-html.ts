import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { DIAGNOSTIC_NOTICE } from "../diagnostics/brand-fixture.js";
import { STARTUP_BUILD } from "../build-info.js";
import { CURRENT_PHASE, SERVER_VERSION } from "../version.js";
import { PROBE_LOGIC_FUNCTIONS } from "./probe-logic.js";
import { VIEW_SCRIPT } from "./app-probe-view.js";

/**
 * Assembles the self-contained HTML for the PHASE 01 MCP Apps compatibility
 * probe (ADR-024).
 *
 * - The official `App` class from @modelcontextprotocol/ext-apps
 *   (`app-with-deps`, a self-contained ES module) is inlined. Its single
 *   trailing `export{…}` statement is rewritten into a local binding, so no
 *   CDN, bundler or hand-written protocol code is needed.
 * - View logic is inlined from probe-logic.ts via toString(), so the
 *   unit-tested functions are the functions the view runs.
 * - The page embeds NO brand or translation data (FIX-001): the view must
 *   obtain server-held state, natively from the tool result or through the
 *   session-correlated state fetch, and reports which mechanism worked.
 * - No external scripts, styles, fonts or network access.
 */

export const APP_PROBE_URI = "ui://localization-mcp/compatibility-probe";
const APP_BINDING = "__LocalizationMcpApp";

export function transformAppBundle(source: string): string {
  const exportIndex = source.lastIndexOf("export{");
  if (exportIndex < 0) throw new Error("ext-apps bundle: trailing export statement not found");
  const tail = source.slice(exportIndex);
  const match = /^export\{([^}]*)\};?\s*$/.exec(tail);
  if (!match?.[1]) throw new Error("ext-apps bundle: unexpected export statement shape");
  const appEntry = match[1].split(",").map((s) => s.trim()).find((s) => /\bas App$/.test(s));
  const local = appEntry?.split(/\s+as\s+/)[0];
  if (!local || !/^[A-Za-z_$][\w$]*$/.test(local)) throw new Error("ext-apps bundle: App export not found");
  const body = source.slice(0, exportIndex);
  if (/(^|[;}\n])\s*export\s/.test(body) || /(^|[;}\n])\s*import[\s{(]/.test(body.slice(0, 2000))) {
    throw new Error("ext-apps bundle: additional import/export statements found; refusing to inline");
  }
  // Prevent the inline <script> from being terminated early by HTML parsing.
  const safeBody = body.replace(/<\/script/gi, "<\\/script").replace(/<!--/g, "<\\u0021--");
  return `${safeBody}\nconst ${APP_BINDING}=${local};\n`;
}

let cachedBundle: string | undefined;

export function loadInlinedAppBundle(): string {
  if (cachedBundle === undefined) {
    const require = createRequire(import.meta.url);
    const bundlePath = require.resolve("@modelcontextprotocol/ext-apps/app-with-deps");
    cachedBundle = transformAppBundle(readFileSync(bundlePath, "utf8"));
  }
  return cachedBundle;
}

export function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}


export const STYLES = `
:root { color-scheme: light dark; --bg:#ffffff; --fg:#1f2328; --muted:#59636e; --border:#d1d9e0; --accent:#0969da; --warn-bg:#fff8c5; --warn-fg:#4d2d00; --ok:#1a7f37; --bad:#cf222e; --code-bg:#f6f8fa; }
@media (prefers-color-scheme: dark) { :root { --bg:#0d1117; --fg:#e6edf3; --muted:#9198a1; --border:#3d444d; --accent:#4493f8; --warn-bg:#3b2e00; --warn-fg:#f2cc60; --ok:#3fb950; --bad:#f85149; --code-bg:#151b23; } }
:root[data-theme="light"] { --bg:#ffffff; --fg:#1f2328; --muted:#59636e; --border:#d1d9e0; --accent:#0969da; --warn-bg:#fff8c5; --warn-fg:#4d2d00; --ok:#1a7f37; --bad:#cf222e; --code-bg:#f6f8fa; }
:root[data-theme="dark"] { --bg:#0d1117; --fg:#e6edf3; --muted:#9198a1; --border:#3d444d; --accent:#4493f8; --warn-bg:#3b2e00; --warn-fg:#f2cc60; --ok:#3fb950; --bad:#f85149; --code-bg:#151b23; }
* { box-sizing: border-box; }
body { margin: 0; padding: 12px; font: 13px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; background: var(--bg); color: var(--fg); }
h1 { font-size: 15px; margin: 0 0 8px; }
h2 { font-size: 12px; text-transform: uppercase; letter-spacing: .04em; color: var(--muted); margin: 14px 0 6px; }
.notice { background: var(--warn-bg); color: var(--warn-fg); border: 1px solid var(--border); padding: 6px 8px; font-weight: 600; border-radius: 4px; }
.brands { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 4px 12px; }
label { display: flex; align-items: center; gap: 6px; cursor: pointer; }
.mono, pre, code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; }
.muted { color: var(--muted); }
pre { background: var(--code-bg); border: 1px solid var(--border); border-radius: 4px; padding: 8px; overflow: auto; max-height: 220px; margin: 0; }
table { border-collapse: collapse; width: 100%; }
td, th { border: 1px solid var(--border); padding: 4px 6px; text-align: left; }
button { font: inherit; padding: 6px 12px; border-radius: 4px; border: 1px solid var(--accent); background: var(--accent); color: #fff; cursor: pointer; }
button:disabled { opacity: .45; cursor: not-allowed; }
ul.checks { list-style: none; padding: 0; margin: 0; }
ul.checks li { padding: 1px 0; }
.pass { color: var(--ok); font-weight: 600; }
.fail { color: var(--bad); font-weight: 600; }
.pending { color: var(--muted); font-weight: 600; }
`;

export function buildAppProbeHtml(): string {
  const logic = PROBE_LOGIC_FUNCTIONS.map((fn) => fn.toString()).join("\n");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Localization MCP — Compatibility Test</title>
<style>${STYLES}</style>
</head>
<body>
<h1>Localization MCP — Compatibility Test</h1>
<p class="notice" role="note">${escapeHtml(DIAGNOSTIC_NOTICE)}</p>
<p class="muted">Host capability probe with synthetic data. This is not the localization review interface.</p>
<p class="mono" id="page-build">Page served by: Localization MCP ${escapeHtml(SERVER_VERSION)} · ${escapeHtml(CURRENT_PHASE)} · build ${escapeHtml(STARTUP_BUILD.buildId)}</p>
<p class="mono" id="state-build">Server state build: not loaded</p>
<p id="status" class="mono" aria-live="polite"></p>

<h2>Host checks</h2>
<ul class="checks" id="checks" aria-live="polite"></ul>

<h2>Target brands (synthetic)</h2>
<label><input type="checkbox" id="select-all" aria-describedby="brand-summary" disabled> <strong>Select All</strong></label>
<div class="brands" id="brands"></div>
<p id="brand-summary" class="mono"></p>

<h2>Synthetic translation</h2>
<table><thead><tr><th>Key (synthetic)</th><th>tr</th><th>en</th></tr></thead>
<tbody><tr><td class="mono" id="t-key">—</td><td id="t-tr">—</td><td id="t-en">—</td></tr></tbody></table>

<h2>Synthetic request body preview (never sent)</h2>
<pre id="payload" aria-label="Synthetic request body preview"></pre>

<h2>Action</h2>
<label><input type="checkbox" id="request-confirmation"> Also ask the host to show a harmless confirmation dialog</label>
<p><button id="run" type="button" disabled>Run Compatibility Test</button> <span id="run-hint" class="muted"></span></p>

<h2>Result</h2>
<p id="result-note" class="muted"></p>
<pre id="result" aria-live="polite">No test run yet.</pre>

<script type="module">
${loadInlinedAppBundle()}
${logic}
${VIEW_SCRIPT}
</script>
</body>
</html>
`;
}
