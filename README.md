# Localization MCP (i18n-mcp)

A local MCP server, used from Cursor IDE, that will automate the localization step **after** frontend implementation is done in Beymen frontend repositories:

1. Locks the developer's current Git working-tree changes as the only modifiable scope.
2. Discovers the repository's localization rules and indexes existing keys (read-only).
3. Extracts newly introduced static Turkish user-facing text occurrences from those changes.
4. Has the Cursor Agent propose contextual English translations and new, unique, repository-compliant keys, then validates them deterministically.
5. Shows an interactive review (brands, translations, keys, exact API body, exact code diff) and requires explicit human confirmation.
6. Creates the records through the Beymen localization API, verifies them for every selected brand, and only then replaces the static texts with the new keys.

## Status

**PHASE 03.1 — Dynamic Tags, Payload Export & Configurable API Endpoint (v0.3.1).** The server runs over stdio and exposes **17 read-only tools**: diagnostics (health, capabilities, workspace, confirmation and MCP Apps probes), Git scope tools (scan, get, validate, narrow), repository intelligence tools (discover, get profile, check existing keys, validate profile) and a synthetic payload export demo (brands, dynamic tags, exact `bulkupsert` JSON with copy, editable endpoint that is never contacted). There is no extraction, translation, key generation, API client or source-modification functionality. Cursor smoke test of the PHASE 03.1 build is pending. See [docs/PHASE_STATUS.md](docs/PHASE_STATUS.md).

Live writes to the localization API remain blocked (see [docs/OPEN_DECISIONS.md](docs/OPEN_DECISIONS.md)).

Supported frameworks for extraction: **none yet**. A framework is listed here only after its extraction adapter is implemented and tested (PHASE 04). PHASE 03 *detects* frameworks and recognizes existing keys of i18next/react-i18next, next-intl and (partially) ngx-translate on synthetic fixtures only — see [docs/REPOSITORY_INTELLIGENCE.md](docs/REPOSITORY_INTELLIGENCE.md).

## Quick start

```bash
pnpm install --frozen-lockfile
pnpm check          # typecheck, lint, build, tests
```

Then add the server to Cursor: [integrations/cursor/README.md](integrations/cursor/README.md), and follow [docs/MANUAL_SMOKE_TEST.md](docs/MANUAL_SMOKE_TEST.md). Details: [docs/INSTALLATION.md](docs/INSTALLATION.md).

Requirements: Node.js ≥ 22.12, pnpm 10, Git. No cloud service, database, container, remote Git provider or AI API key.

## Key guarantees (summary — authoritative text in the requirements)

- Runs locally over stdio; no cloud services, databases or extra AI providers.
- Never modifies files outside the locked Git change scope; never runs Git commands that change the repository or its index.
- Never reuses an existing localization key; never knowingly overwrites remote records.
- Nothing is sent to the API and no source file is changed without explicit human confirmation of the exact plan.

## Documentation

| Document | Contents |
|---|---|
| [docs/PROJECT_REQUIREMENTS.md](docs/PROJECT_REQUIREMENTS.md) | Invariants (INV), requirements (REQ), acceptance criteria (AC), provenance labels |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Components, data model, approval design, state machine, host capability findings |
| [docs/GIT_SCOPE_POLICY.md](docs/GIT_SCOPE_POLICY.md) | Scope semantics, Git commands, file- and occurrence-level eligibility, revalidation |
| [docs/REPOSITORY_INTELLIGENCE.md](docs/REPOSITORY_INTELLIGENCE.md) | Rules discovery, framework/mechanism detection, existing key index, coverage, key conflict checker, profile freshness |
| [docs/API_CONTRACT.md](docs/API_CONTRACT.md) | Confirmed `bulkupsert` contract, unknowns, live-write prerequisites, mock API |
| [docs/BRAND_REGISTRY.md](docs/BRAND_REGISTRY.md) | The five brands, composite identity, payload expansion |
| [docs/SECURITY_POLICY.md](docs/SECURITY_POLICY.md) | Threat model and controls |
| [docs/MCP_TOOL_CONTRACTS.md](docs/MCP_TOOL_CONTRACTS.md) | Implemented diagnostic tools (§0) and the future tool surface |
| [docs/UI_SPECIFICATION.md](docs/UI_SPECIFICATION.md) | Review interface and fallback |
| [docs/TEST_STRATEGY.md](docs/TEST_STRATEGY.md) | Test levels, matrix, implemented tests, manual checklist |
| [docs/IMPLEMENTATION_ROADMAP.md](docs/IMPLEMENTATION_ROADMAP.md) | Phases 00–11 and exit criteria |
| [docs/DECISION_LOG.md](docs/DECISION_LOG.md) | Architecture decisions (ADR), statuses, dependency justifications |
| [docs/OPEN_DECISIONS.md](docs/OPEN_DECISIONS.md) | Open decisions (OD) and blockers (BLK) |
| [docs/PHASE_STATUS.md](docs/PHASE_STATUS.md) | Phase progress, gate results, pending approvals |
| [docs/CURSOR_COMPATIBILITY.md](docs/CURSOR_COMPATIBILITY.md) | Evidence-based Cursor capability matrix |
| [docs/INSTALLATION.md](docs/INSTALLATION.md) | Local installation, configuration, development commands |
| [docs/MANUAL_SMOKE_TEST.md](docs/MANUAL_SMOKE_TEST.md) | Owner-executable Cursor smoke test |

Development rules for contributors and AI assistants: [CLAUDE.md](CLAUDE.md).
