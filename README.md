<p align="center">
  <img src="docs/assets/hero.svg" alt="Localization MCP — static Turkish text in your Git changes becomes a localized expression with a new key and an English translation" width="100%">
</p>

<p align="center">
  <b>Localize the static text you just wrote — without leaving Cursor.</b><br>
  A local MCP server that finds new Turkish UI text in your Git changes, lets the Agent propose keys and English,<br>
  validates everything, and shows you the exact JSON before anything is sent or written.
</p>

<p align="center">
  <a href="#-quick-start">Quick start</a> ·
  <a href="#-how-it-works">How it works</a> ·
  <a href="#-the-review">The review</a> ·
  <a href="#-architecture">Architecture</a> ·
  <a href="#-documentation">Docs</a>
</p>

---

## ✨ How it works

<p align="center">
  <img src="docs/assets/workflow.svg" alt="Workflow: scan, discover, extract, propose, validate, review, then host-confirmed send and replace" width="100%">
</p>

| | |
|---|---|
| 🔍 **Only your changes** | Reads the net Git working-tree changes against HEAD — HTML and Vue 3 SFC templates. Unchanged text is never touched. |
| 🧠 **Follows your repo** | Reads the repository's i18n rules and existing keys (as data, never executed). Every new text gets its own new, rule-compliant key. |
| ✅ **Server-validated** | The Agent proposes keys and natural English; the server rejects existing keys, duplicates and rule violations. Turkish stays exactly as written. |
| 🛡️ **You decide** | Sending the JSON and replacing source text each need your acceptance in a Cursor dialog, run once, and are off until the owner enables them. |

## 🎬 The review

<table>
  <tr>
    <td width="44%" align="center" valign="top">
      <img src="docs/assets/review-demo.gif" alt="Animated walkthrough of the review: validated keys, store selection, tags, an inline key error, the exact JSON and the record-by-record response check" width="300"><br>
      <sub>Walkthrough on a synthetic Nuxt project</sub>
    </td>
    <td valign="top">
      <h4>1 · Keys, Turkish, English</h4>
      Edit keys and English inline — every change is validated by the server automatically. Turkish is read-only.
      <h4>2 · Stores and tags</h4>
      Nothing is preselected. Tick stores (or <b>Select all</b>) and add tags — <code>atlas</code> by default.
      <h4>3 · The exact JSON</h4>
      What you see is byte-for-byte what would be sent. <b>Copy</b> it, or use <b>Send Request</b> under the owner policy.
      <h4>4 · Checked record by record</h4>
      The API response (direct, or pasted after a manual submission) is matched against every key and store before <b>Replace Static Texts…</b> becomes possible.
    </td>
  </tr>
</table>

<table>
  <tr>
    <td align="center"><img src="docs/assets/review-light.png" alt="Review in light theme" width="250"><br><sub>Light</sub></td>
    <td align="center"><img src="docs/assets/review-dark.png" alt="Review in dark theme" width="250"><br><sub>Dark — follows Cursor</sub></td>
    <td align="center"><img src="docs/assets/review-api-response.png" alt="Response checked record by record" width="250"><br><sub>Response check</sub></td>
  </tr>
</table>

<sub>Screenshots come from the real review page and the compiled server running on a synthetic repository. The API response shown is a synthetic illustration built from the exact JSON, not a real API reply.</sub>

## 🏗️ Architecture

<p align="center">
  <img src="docs/assets/architecture.svg" alt="Architecture: Cursor talks to the local server over stdio; the server reads the repository with read-only Git and, only under the owner policy and a host dialog, sends one request and writes exact source spans" width="100%">
</p>

- **Local and on demand** — a stdio process started by Cursor. No background work, no cloud service, no extra AI provider; the Cursor Agent does the language work.
- **One prompt, 35 tools** — the native MCP prompt `localization` drives the whole flow; one MCP Apps resource renders the review.
- **Server owns the truth** — scope, extraction, drafts, payload plans and review state live in the server; the view only renders them.
- **Narrow execution path** — only the executor sends (one attempt, never retried) or writes (in place, exact original slices), and only after your acceptance in a host dialog.

<details>
<summary><b>Stack</b></summary>

Node.js ≥ 22.12 · TypeScript 6 (strict, ESM) · `@modelcontextprotocol/server` 2 + `@modelcontextprotocol/ext-apps` · zod · `@vue/compiler-dom` · parse5 · Vitest · pnpm.
</details>

## 🚀 Quick start

Requirements: macOS, Node.js ≥ 22.12, pnpm 10.28.2, Git ≥ 2.54.0, Cursor. No Docker, database, cloud service or API key.

```bash
pnpm install --frozen-lockfile
pnpm build
node scripts/cursor-config.mjs     # prints the Cursor entry — writes nothing
```

1. Merge **only** the printed `"localization-mcp"` entry into `~/.cursor/mcp.json` (keep every other server).
2. Fully quit Cursor (**⌘Q**) and reopen it.
3. Ask the Agent: *“Call localization_health.”* → the version, the build printed by the script, `35 tools registered`, prerequisites `SUPPORTED`, no `STALE PROCESS` warning.

Package install, update, uninstall and troubleshooting: [docs/INSTALLATION.md](docs/INSTALLATION.md).

## 💬 Daily use

Inside your frontend repository with uncommitted changes, pick the **`localization`** prompt (often `/localization`, depending on the client) — or just ask:

> Use localization-mcp to localize the newly added or modified static user-facing text in my current Git changes and open the interactive localization review.

<details>
<summary>Full natural-language prompt</summary>

> Use localization-mcp to localize the newly added or modified static user-facing text in my current Git changes. Follow this repository's i18n rules, generate unique new localization keys and natural English translations, preserve the original Turkish values, and open the interactive localization review. Do not modify existing localization expressions or unrelated code.
</details>

The Agent stops and tells you when there are no eligible changes, the syntax is unsupported, evidence is stale or proposals stay unresolved.

## 🔐 Guarantees

- Only net Git changes are in scope; existing localized expressions and unchanged text are never edited.
- Keys already present in the repository are never reused. Note: bulkupsert **upserts** — a key that exists only remotely would be updated.
- Nothing is sent and no file is written without your acceptance in a host dialog for that exact JSON or diff. No tool input, Agent statement or review confirmation can authorize it.
- Sending and replacement are **off by default**; the owner enables them in `~/.config/localization-mcp/config.json` — see [docs/PRODUCTION_ACTIVATION.md](docs/PRODUCTION_ACTIVATION.md).

## 📚 Documentation

<details>
<summary>Open the documentation map</summary>

| Document | Contents |
|---|---|
| [INSTALLATION](docs/INSTALLATION.md) | Install, Cursor configuration, package, update, uninstall, diagnostics |
| [MANUAL_SMOKE_TEST](docs/MANUAL_SMOKE_TEST.md) | Manual verification in Cursor |
| [PRODUCTION_ACTIVATION](docs/PRODUCTION_ACTIVATION.md) | Owner policy, first real API request, remaining risks |
| [ARCHITECTURE](docs/ARCHITECTURE.md) | Components, lifecycle, module map |
| [PROJECT_REQUIREMENTS](docs/PROJECT_REQUIREMENTS.md) | Invariants, requirements, acceptance criteria (referenced by test names) |
| [GIT_SCOPE_POLICY](docs/GIT_SCOPE_POLICY.md) · [EXTRACTION_POLICY](docs/EXTRACTION_POLICY.md) · [REPOSITORY_INTELLIGENCE](docs/REPOSITORY_INTELLIGENCE.md) · [KEY_TRANSLATION_POLICY](docs/KEY_TRANSLATION_POLICY.md) · [REPLACEMENT_POLICY](docs/REPLACEMENT_POLICY.md) | Behaviour policies |
| [API_CONTRACT](docs/API_CONTRACT.md) · [BRAND_REGISTRY](docs/BRAND_REGISTRY.md) | Localization API contract; stores |
| [SECURITY_POLICY](docs/SECURITY_POLICY.md) · [MCP_TOOL_CONTRACTS](docs/MCP_TOOL_CONTRACTS.md) · [UI_SPECIFICATION](docs/UI_SPECIFICATION.md) | Security controls, tools, review UI |
</details>

Contributing (humans and AI assistants): read [CLAUDE.md](CLAUDE.md) and run `pnpm check` before every change.
