# Localization MCP (i18n-mcp)

A local MCP server for **Cursor** that localizes the static user-facing text you just added or changed in a Beymen frontend repository:

1. Reads only your current Git working-tree changes (net, against HEAD).
2. Finds newly added or modified static Turkish text (HTML and Vue 3 SFC templates).
3. Reads the repository's localization rules and existing keys (read-only).
4. Lets the Cursor Agent propose new, unique, rule-compliant keys and natural English translations; the server validates them.
5. Opens an interactive review: edit keys/English (Turkish is read-only), select brands and tags, see the **exact JSON** and the **exact source diff**, copy the JSON.
6. After **your acceptance in a host dialog**, sends the exact JSON once to the localization API (or you paste the API's response to an exported JSON), checks the response record by record, and — after a **separate** host-dialog acceptance — replaces only the corresponding text occurrences. Both are off until the owner enables them (see below).

**It never** modifies existing localization keys or values, rewrites existing localized expressions, touches unchanged text or unrelated code, formats or refactors, changes CSS or logic, runs repository scripts, or runs Git commands that change a repository. It runs only when you invoke it — no background work, no cloud service, no extra AI provider.

## Status — v0.12.0 (activation candidate)

| | Status |
|---|---|
| Development roadmap (PHASE 00–11) + activation candidate | Implemented and tested against isolated loopback test servers and synthetic repositories only |
| Local installation | Ready (source checkout or local package); verified with the official MCP SDK client |
| **Manual JSON export** + source diff preview | **Ready for daily use** — your own Cursor smoke test still pending |
| Cursor GUI (review rendering, dialogs, clipboard) | Not yet verified by the owner (BLK-007) |
| Atlas compatibility | Not verified (deferred, BLK-008d) |
| Direct API submission (host-confirmed, once) · pasted-response validation · source replacement (host-confirmed, once) | Implemented; **off by default** — enabled only by the owner policy in `~/.config/localization-mcp/config.json`. No real API request has been made yet; the first one is the owner-approved test in [docs/PRODUCTION_ACTIVATION.md](docs/PRODUCTION_ACTIVATION.md) |

## Install (macOS)

Requirements: Node.js ≥ 22.12 (verified 24.22.1), pnpm 10.28.2, Git ≥ 2.54.0, Cursor. No Docker, database, cloud service or API key.

```bash
cd ~/Desktop/Projects/i18n-mcp          # or wherever this directory lives
pnpm install --frozen-lockfile
pnpm build
node scripts/cursor-config.mjs           # prints the Cursor entry; writes nothing
```

Merge **only** the printed `"localization-mcp"` entry into `~/.cursor/mcp.json` (keep Figma and every other server), then **fully quit Cursor (⌘Q) and reopen it**. Ask the Agent: *"Call localization_health."* — it must show `0.12.0 (ACTIVATION CANDIDATE)`, the build printed by the script, `41 tools registered`, prerequisites `SUPPORTED`, and no `STALE PROCESS` warning. Details, local package install, update, uninstall and troubleshooting: [docs/INSTALLATION.md](docs/INSTALLATION.md).

## Daily use — one prompt

The server ships its own workflow as the native MCP prompt **`localization`** ("Localize current Git changes and open the interactive Localization Review"; no arguments, nothing to install per developer). In clients that show MCP prompts (often as a `/` command, e.g. `/localization` — the exact syntax depends on the client and is not verified for every IDE), pick it in the chat. Elsewhere, ask in natural language, inside your frontend repository with uncommitted changes:

> Use localization-mcp to localize the newly added or modified static user-facing text in my current Git changes. Follow this repository's i18n rules, generate unique new localization keys and natural English translations, preserve the original Turkish values, and open the interactive localization review. Do not modify existing localization expressions or unrelated code.

The Agent runs scan → discover → extract → draft → proposals (fixing anything the server rejects) → review. It stops and tells you when there are no eligible changes or texts, the syntax is unsupported, evidence is stale or proposals stay unresolved.

In the review: edit keys/English and press **Apply**; untick occurrences you do not want; tick brands (none by default; **Select All** available) — Beymen 1/1, Beymen Club 1/2, Beymen Beauty 1/6, Network 2/3, Divarese 2/1 (tenant/store); add tags (default `atlas`); the **exact JSON** appears — press **Copy JSON**. The source-diff section shows exactly what a future replacement would change. The API URL field (default test endpoint, with Reset) is only needed for direct mode; manual export never needs it. **Send** and **Replace source** are enabled only under the owner policy and always open a host dialog first; with manual export you can paste the API's response to have it validated.

## Key guarantees

- Only the net Git changes are a candidate scope; existing localized expressions and unchanged text are never edited.
- Every new occurrence gets its own new key; keys already present in the repository are never reused. Note: bulkupsert **upserts** — a key that exists only remotely would be updated.
- Nothing is sent and no source file is written without your acceptance in a host dialog for that exact JSON or diff; each execution runs once and is never retried. No tool input, Agent statement or review confirmation can authorize it.
- Without the owner policy (default), sending and source replacement are unavailable.

## Documentation

| Document | Contents |
|---|---|
| [docs/INSTALLATION.md](docs/INSTALLATION.md) | Install, Cursor configuration, package, update, uninstall, diagnostics |
| [docs/MANUAL_SMOKE_TEST.md](docs/MANUAL_SMOKE_TEST.md) | Final activation test (owner) + consolidated installation/Cursor smoke test |
| [docs/PRODUCTION_ACTIVATION.md](docs/PRODUCTION_ACTIVATION.md) | Owner policy, first real API test, remaining risks |
| [docs/PROJECT_REQUIREMENTS.md](docs/PROJECT_REQUIREMENTS.md) | Invariants, requirements, acceptance criteria |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Components, lifecycle, distribution |
| [docs/GIT_SCOPE_POLICY.md](docs/GIT_SCOPE_POLICY.md) · [docs/EXTRACTION_POLICY.md](docs/EXTRACTION_POLICY.md) · [docs/REPOSITORY_INTELLIGENCE.md](docs/REPOSITORY_INTELLIGENCE.md) · [docs/KEY_TRANSLATION_POLICY.md](docs/KEY_TRANSLATION_POLICY.md) · [docs/REPLACEMENT_POLICY.md](docs/REPLACEMENT_POLICY.md) | Behaviour policies |
| [docs/API_CONTRACT.md](docs/API_CONTRACT.md) · [docs/BRAND_REGISTRY.md](docs/BRAND_REGISTRY.md) | API knowledge and evidence checklist; brands |
| [docs/SECURITY_POLICY.md](docs/SECURITY_POLICY.md) · [docs/MCP_TOOL_CONTRACTS.md](docs/MCP_TOOL_CONTRACTS.md) · [docs/UI_SPECIFICATION.md](docs/UI_SPECIFICATION.md) | Controls, tools, review UI |
| [docs/TEST_STRATEGY.md](docs/TEST_STRATEGY.md) · [docs/CURSOR_COMPATIBILITY.md](docs/CURSOR_COMPATIBILITY.md) | Tests and host evidence |
| [docs/PHASE_STATUS.md](docs/PHASE_STATUS.md) · [docs/IMPLEMENTATION_ROADMAP.md](docs/IMPLEMENTATION_ROADMAP.md) · [docs/DECISION_LOG.md](docs/DECISION_LOG.md) · [docs/OPEN_DECISIONS.md](docs/OPEN_DECISIONS.md) | Progress, decisions, blockers |

Development rules for contributors and AI assistants: [CLAUDE.md](CLAUDE.md).
