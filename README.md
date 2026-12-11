<p align="center">
  <img src="docs/assets/hero.svg" alt="Localization MCP — static Turkish text in your Git changes becomes a localized expression with a new key and an English translation" width="100%">
</p>

<p align="center"><b>Localize the static text you just wrote — without leaving Cursor.</b></p>

<p align="center">
  <img src="docs/assets/features.svg" alt="Only your changes · Follows your repo · Server-validated · You decide" width="100%">
</p>

## How it works

<p align="center">
  <img src="docs/assets/workflow.svg" alt="Scan, discover, extract, propose, validate, review, then one Send Request click that sends and localizes automatically" width="100%">
</p>

## The review

<table>
  <tr>
    <td align="center" width="25%"><img src="docs/assets/review-demo.gif" alt="Animated walkthrough of the review" width="210"><br><sub><b>Walkthrough</b></sub></td>
    <td align="center" width="25%"><img src="docs/assets/review-light.png" alt="Review, light theme" width="210"><br><sub>Light</sub></td>
    <td align="center" width="25%"><img src="docs/assets/review-dark.png" alt="Review, dark theme" width="210"><br><sub>Dark</sub></td>
    <td align="center" width="25%"><img src="docs/assets/review-api-response.png" alt="Response checked record by record" width="210"><br><sub>Response check</sub></td>
  </tr>
</table>

<sub>Real review page and compiled server on a synthetic repository; the API response shown is a synthetic illustration.</sub>

## One click, safely

<p align="center">
  <img src="docs/assets/safety.svg" alt="Exact JSON → one Send Request click → one POST → complete response check → automatic source localization; off until the one-time activation" width="100%">
</p>

## Architecture

<p align="center">
  <img src="docs/assets/architecture.svg" alt="Cursor ↔ stdio ↔ Localization MCP server → target repository, owner config, localization API" width="100%">
</p>

## Quick start

Developers install the packaged `.tgz` (no clone, no build): **[docs/QUICK_START.md](docs/QUICK_START.md)**. From a source checkout:

```bash
pnpm install --frozen-lockfile && pnpm build
node scripts/cursor-config.mjs   # prints the Cursor entry — writes nothing
```

Merge the printed entry into `~/.cursor/mcp.json` → restart Cursor (⌘Q) → *“Call localization_health”* → then use the **`localization`** prompt in your frontend repository.

**Claude Code** (Cursor, VS Code, JetBrains, terminal): `node scripts/claude-code-config.mjs` prints one `claude mcp add --scope user …` command → run it → type `/` and pick the `localization` prompt.

**One-click sending** (once per Mac): `node scripts/activation-config.mjs` → run the printed commands → restart. Then **Send Request** in the review (opened in your browser) sends the exact JSON once and localizes the source texts automatically after a verified response.

<sub>macOS only · Node.js ≥ 22.12 · pnpm 10.28.2 · Git ≥ 2.54.0 · Details: <a href="docs/INSTALLATION.md">INSTALLATION</a> · Owner policy: <a href="docs/PRODUCTION_ACTIVATION.md">PRODUCTION_ACTIVATION</a></sub>

<details>
<summary><b>Documentation</b></summary>

| | |
|---|---|
| Setup | [QUICK_START](docs/QUICK_START.md) · [INSTALLATION](docs/INSTALLATION.md) · [OWNER_ACCEPTANCE](docs/OWNER_ACCEPTANCE.md) · [MANUAL_SMOKE_TEST](docs/MANUAL_SMOKE_TEST.md) · [PRODUCTION_ACTIVATION](docs/PRODUCTION_ACTIVATION.md) |
| Design | [ARCHITECTURE](docs/ARCHITECTURE.md) · [PROJECT_REQUIREMENTS](docs/PROJECT_REQUIREMENTS.md) · [SECURITY_POLICY](docs/SECURITY_POLICY.md) |
| Policies | [GIT_SCOPE](docs/GIT_SCOPE_POLICY.md) · [EXTRACTION](docs/EXTRACTION_POLICY.md) · [REPOSITORY_INTELLIGENCE](docs/REPOSITORY_INTELLIGENCE.md) · [KEY_TRANSLATION](docs/KEY_TRANSLATION_POLICY.md) · [REPLACEMENT](docs/REPLACEMENT_POLICY.md) |
| Interfaces | [MCP_TOOL_CONTRACTS](docs/MCP_TOOL_CONTRACTS.md) · [UI_SPECIFICATION](docs/UI_SPECIFICATION.md) · [API_CONTRACT](docs/API_CONTRACT.md) · [BRAND_REGISTRY](docs/BRAND_REGISTRY.md) |
| Contributing | [CLAUDE.md](CLAUDE.md) — run `pnpm check` before every change |
</details>
