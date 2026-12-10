import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { addTagsFromInput, removeTag, tagLimits, tagProblem } from "../payload/tags.js";

/**
 * Shared building blocks of the self-contained review page (MCP Apps, no external resources):
 * - the official `App` class from @modelcontextprotocol/ext-apps (`app-with-deps`) is inlined; its trailing
 *   `export{…}` statement is rewritten into a local binding, so no CDN, bundler or hand-written protocol code is needed;
 * - the base stylesheet (light/dark via CSS variables, overridable by the host theme);
 * - small pure helpers that are inlined into the page via Function.prototype.toString() (they must not reference
 *   imports other than the functions listed in REVIEW_PAGE_HELPERS).
 */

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

// ---------- store selection (inlined into the page)
export type SelectAllState = "none" | "partial" | "all";

export function selectAllState(selectedCount: number, total: number): SelectAllState {
  if (selectedCount <= 0) return "none";
  if (selectedCount >= total) return "all";
  return "partial";
}

/** Toggles one brand. Result is always in registry order and contains only known IDs. */
export function toggleBrand(selected: readonly string[], id: string, allIds: readonly string[]): string[] {
  if (!allIds.includes(id)) return allIds.filter((x) => selected.includes(x));
  const next = selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id];
  return allIds.filter((x) => next.includes(x));
}

/** Select All: from none or partial selects all; from all clears all. */
export function toggleAll(selected: readonly string[], allIds: readonly string[]): string[] {
  const allSelected = allIds.every((x) => selected.includes(x));
  return allSelected ? [] : [...allIds];
}

/** Pure helpers inlined into the review page (store selection and tag editing). */
export const REVIEW_PAGE_HELPERS = [selectAllState, toggleBrand, toggleAll, tagLimits, tagProblem, addTagsFromInput, removeTag];
