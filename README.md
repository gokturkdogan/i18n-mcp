# Localization MCP (i18n-mcp)

A local MCP server for **Cursor** that localizes the static user-facing text you just added or changed in a frontend repository:

1. Reads only your current Git working-tree changes (net, against HEAD).
2. Finds newly added or modified static Turkish text (HTML and Vue 3 SFC templates).
3. Reads the repository's localization rules and existing keys (read-only).
4. Lets the Cursor Agent propose new, unique, rule-compliant keys and natural English translations; the server validates them.
5. Opens an interactive review: edit keys and English (Turkish is read-only), select stores and tags, see the **exact JSON**, copy it.
6. After **your acceptance in a host dialog**, sends the exact JSON once to the localization API (or validates the API response you paste after a manual submission), checks the response record by record, and — after a **separate** host-dialog acceptance — replaces only the corresponding text occurrences. Sending and replacement are off until the owner enables them (see below).

**It never** modifies existing localization keys or values, rewrites existing localized expressions, touches unchanged text or unrelated code, formats or refactors, changes CSS or logic, runs repository scripts, or runs Git commands that change a repository. It runs only when you invoke it — no background work, no cloud service, no extra AI provider.

## Install (macOS)

Requirements: Node.js ≥ 22.12, pnpm 10.28.2, Git ≥ 2.54.0, Cursor. No Docker, database, cloud service or API key.

```bash
cd ~/Desktop/Projects/i18n-mcp          # or wherever this directory lives
pnpm install --frozen-lockfile
pnpm build
node scripts/cursor-config.mjs           # prints the Cursor entry; writes nothing
```

Merge **only** the printed `"localization-mcp"` entry into `~/.cursor/mcp.json` (keep every other server), then **fully quit Cursor (⌘Q) and reopen it**. Ask the Agent: *"Call localization_health."* — it must show the version, the build printed by the script, `35 tools registered`, prerequisites `SUPPORTED`, and no `STALE PROCESS` warning. Details, local package install, update, uninstall and troubleshooting: [docs/INSTALLATION.md](docs/INSTALLATION.md).

## Daily use — one prompt

The server ships its workflow as the native MCP prompt **`localization`** (no arguments, nothing to install per developer). In clients that show MCP prompts (often as a `/` command, e.g. `/localization`; the exact syntax depends on the client), pick it in the chat. Elsewhere, ask in natural language, inside your frontend repository with uncommitted changes:

> Use localization-mcp to localize the newly added or modified static user-facing text in my current Git changes. Follow this repository's i18n rules, generate unique new localization keys and natural English translations, preserve the original Turkish values, and open the interactive localization review. Do not modify existing localization expressions or unrelated code.

The Agent runs scan → discover → extract → draft → proposals (fixing anything the server rejects) → review. It stops and tells you when there are no eligible changes or texts, the syntax is unsupported, evidence is stale or proposals stay unresolved.

In the review: edit keys or English (validated automatically); tick stores (none by default; **Select all** available); add tags (default `atlas`); the **exact JSON** appears — press **Copy**. **API settings** (collapsed) hold the endpoint for direct mode; manual export never needs it. **Send Request** and **Replace Static Texts…** work only under the owner policy and always open a host dialog first; after a manual submission you can paste the API's response to have it checked.

## Owner activation policy

Direct submission and source replacement are enabled only by the owner config `~/.config/localization-mcp/config.json` (`activation.stateDirectory`, `activation.sourceWriter`; default `DISABLED`). See [docs/INSTALLATION.md](docs/INSTALLATION.md) and [docs/PRODUCTION_ACTIVATION.md](docs/PRODUCTION_ACTIVATION.md).

## Key guarantees

- Only the net Git changes are a candidate scope; existing localized expressions and unchanged text are never edited.
- Every new occurrence gets its own new key; keys already present in the repository are never reused. Note: bulkupsert **upserts** — a key that exists only remotely would be updated.
- Nothing is sent and no source file is written without your acceptance in a host dialog for that exact JSON or diff; each execution runs once and is never retried. No tool input, Agent statement or review confirmation can authorize it.
- Without the owner policy (default), sending and source replacement are unavailable.

## Documentation

| Document | Contents |
|---|---|
| [docs/INSTALLATION.md](docs/INSTALLATION.md) | Install, Cursor configuration, package, update, uninstall, diagnostics |
| [docs/MANUAL_SMOKE_TEST.md](docs/MANUAL_SMOKE_TEST.md) | Manual verification in Cursor |
| [docs/PRODUCTION_ACTIVATION.md](docs/PRODUCTION_ACTIVATION.md) | Owner policy, first real API request, remaining risks |
| [docs/PROJECT_REQUIREMENTS.md](docs/PROJECT_REQUIREMENTS.md) | Invariants, requirements, acceptance criteria (referenced by test names) |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Components, lifecycle, module map |
| [docs/GIT_SCOPE_POLICY.md](docs/GIT_SCOPE_POLICY.md) · [docs/EXTRACTION_POLICY.md](docs/EXTRACTION_POLICY.md) · [docs/REPOSITORY_INTELLIGENCE.md](docs/REPOSITORY_INTELLIGENCE.md) · [docs/KEY_TRANSLATION_POLICY.md](docs/KEY_TRANSLATION_POLICY.md) · [docs/REPLACEMENT_POLICY.md](docs/REPLACEMENT_POLICY.md) | Behaviour policies |
| [docs/API_CONTRACT.md](docs/API_CONTRACT.md) · [docs/BRAND_REGISTRY.md](docs/BRAND_REGISTRY.md) | Localization API contract; stores (brands) |
| [docs/SECURITY_POLICY.md](docs/SECURITY_POLICY.md) · [docs/MCP_TOOL_CONTRACTS.md](docs/MCP_TOOL_CONTRACTS.md) · [docs/UI_SPECIFICATION.md](docs/UI_SPECIFICATION.md) | Security controls, tools, review UI |

Contributor and AI-assistant rules: [CLAUDE.md](CLAUDE.md).
