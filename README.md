# Localization MCP (i18n-mcp)

A local MCP server, used from Cursor IDE, that automates the localization step **after** frontend implementation is done in Beymen frontend repositories:

1. Locks the developer's current Git working-tree changes as the only modifiable scope.
2. Discovers the repository's localization rules and indexes existing keys (read-only).
3. Extracts newly introduced static Turkish user-facing texts from those changes.
4. Has the Cursor Agent propose contextual English translations and new, unique, repository-compliant keys, then validates them deterministically.
5. Shows a review (brands, translations, keys, exact API body, exact code diff) and requires explicit human approval.
6. Creates the records through the Beymen localization API, verifies them for every selected brand, and only then replaces the static texts with the new keys.

## Status

**PHASE 00 — Requirements & Architecture. No functionality is implemented yet.** There is nothing to install or run. See [docs/PHASE_STATUS.md](docs/PHASE_STATUS.md).

Live writes to the localization API are disabled by design until the blockers in [docs/OPEN_DECISIONS.md](docs/OPEN_DECISIONS.md) are resolved. Development and testing use a mock API.

Supported frameworks: **none yet**. A framework is listed here only after its adapter is implemented and tested.

## Key guarantees (summary — authoritative text in the requirements)

- Runs locally over stdio; no cloud services, databases or extra AI providers.
- Never modifies files outside the locked Git change scope; never runs Git commands that change the repository or its index.
- Never reuses an existing localization key; never knowingly overwrites remote records.
- Nothing is sent to the API and no source file is changed without explicit human approval of the exact plan.

## Documentation

| Document | Contents |
|---|---|
| [docs/PROJECT_REQUIREMENTS.md](docs/PROJECT_REQUIREMENTS.md) | Invariants (INV), requirements (REQ), acceptance criteria (AC), provenance labels |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Components, data model, approval design, state machine, host capability findings |
| [docs/GIT_SCOPE_POLICY.md](docs/GIT_SCOPE_POLICY.md) | Scope semantics, Git commands, file- and text-level eligibility, revalidation |
| [docs/API_CONTRACT.md](docs/API_CONTRACT.md) | Confirmed `bulkupsert` contract, unknowns, live-write prerequisites, mock API |
| [docs/BRAND_REGISTRY.md](docs/BRAND_REGISTRY.md) | The five brands, composite identity, payload expansion |
| [docs/SECURITY_POLICY.md](docs/SECURITY_POLICY.md) | Threat model and controls |
| [docs/MCP_TOOL_CONTRACTS.md](docs/MCP_TOOL_CONTRACTS.md) | Tool surface, inputs/outputs, side effects, failures |
| [docs/UI_SPECIFICATION.md](docs/UI_SPECIFICATION.md) | Review interface and text fallback |
| [docs/TEST_STRATEGY.md](docs/TEST_STRATEGY.md) | Test levels, matrix, fixtures, manual Cursor checklist |
| [docs/IMPLEMENTATION_ROADMAP.md](docs/IMPLEMENTATION_ROADMAP.md) | Phases 00–11 and exit criteria |
| [docs/DECISION_LOG.md](docs/DECISION_LOG.md) | Architecture decisions (ADR) and their approval status |
| [docs/OPEN_DECISIONS.md](docs/OPEN_DECISIONS.md) | Open decisions (OD) and blockers (BLK) |
| [docs/PHASE_STATUS.md](docs/PHASE_STATUS.md) | Phase progress, gate results, pending approvals |

Development rules for contributors and AI assistants: [CLAUDE.md](CLAUDE.md).
