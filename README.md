# Localization MCP

Localization MCP is a local MCP server for frontend developers. It finds newly added or modified static Turkish text (HTML and Vue single-file components) in your current Git changes, lets your IDE's agent propose new localization keys and English translations, validates them, and shows a review of the exact `bulkupsert` JSON. One **Send Request** click sends that JSON once and, after a verified response, replaces exactly the reviewed texts in your source files.

**Who it is for:** developers of the company's frontend repositories who use Cursor or Claude Code. Nothing has to be added to those repositories.

**Supported:** macOS only · Node.js ≥ 22.12 · Git ≥ 2.54.0 · pnpm 10.28.2 · Cursor (Agent, MCP Apps) and Claude Code (CLI, or the extension in Cursor, VS Code or JetBrains).

<p align="center">
  <img src="docs/assets/workflow.svg" alt="Scan, discover, extract, propose, validate, review, then one Send Request click that sends and localizes automatically" width="100%">
</p>

## How it works

1. You write Turkish static text and leave it uncommitted.
2. You run the `localization` prompt (or ask *"Localize my current Git changes and open the Localization Review."*).
3. The agent proposes keys and English values through the server's tools; the server validates every key against your repository's rules and existing keys and never changes the Turkish text.
4. The review shows keys, Turkish and English, stores, tags and the exact JSON. You can copy the JSON at any time.
5. After a one-time activation, **Send Request** in the browser review sends the exact JSON once, checks the response record by record and, only after a complete success, localizes the reviewed source texts. Nothing is retried; if the response is not a complete success, your files are not changed. Git is never touched.

No agent tool can send the request or edit your files: only the Send Request click in the review the server opened in your browser can. The server runs locally over stdio; there is no hosted service, database or extra AI provider.

<p align="center">
  <img src="docs/assets/architecture.svg" alt="The IDE talks to the local Localization MCP server over stdio; the server reads the target repository with read-only Git and, only after activation and one Send Request click, sends one bulkupsert request and writes exact source spans" width="100%">
</p>

## Getting started

```bash
node scripts/cursor-config.mjs        # Cursor: prints the ~/.cursor/mcp.json entry (writes nothing)
node scripts/claude-code-config.mjs   # Claude Code: prints one `claude mcp add` command (writes nothing)
node scripts/activation-config.mjs    # optional, once per Mac: enables Send Request (prints the commands)
```

Register the server, fully restart your IDE, ask the agent to *"Call localization_health"*, then run the `localization` prompt in your frontend repository. Step-by-step instructions, including package installation, upgrade and uninstall: **[docs/INSTALLATION.md](docs/INSTALLATION.md)**. Activation, troubleshooting and recovery: **[docs/OPERATIONS.md](docs/OPERATIONS.md)**.

## Documentation

The installed package contains this README, `docs/INSTALLATION.md`, `docs/OPERATIONS.md` and `THIRD_PARTY_NOTICES.md`. Everything else is in the source repository:

| | |
|---|---|
| Contributing | `AGENTS.md` (engineering governance for humans and agents) · `CONTRIBUTING.md` · `SECURITY.md` · `CHANGELOG.md` |
| Design | `docs/ARCHITECTURE.md` · `docs/PROJECT_REQUIREMENTS.md` · `docs/SECURITY_POLICY.md` |
| Policies | `docs/GIT_SCOPE_POLICY.md` · `docs/EXTRACTION_POLICY.md` · `docs/REPOSITORY_INTELLIGENCE.md` · `docs/KEY_TRANSLATION_POLICY.md` · `docs/REPLACEMENT_POLICY.md` |
| Interfaces | `docs/MCP_TOOL_CONTRACTS.md` · `docs/UI_SPECIFICATION.md` · `docs/API_CONTRACT.md` (incl. the brand registry) |
| Verification | `docs/TESTING.md` |

Localization MCP is internal software (`UNLICENSED`, private, not published). Third-party licenses: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
