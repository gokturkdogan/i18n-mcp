# Changelog

All notable changes to Localization MCP are recorded here. The package is private and has never been published; version numbers are internal. Earlier internal version numbers exist only in the Git history and are not reconstructed here.

## Unreleased

### Changed
- Repository governance: `AGENTS.md` is the canonical contributor and agent rule set; `CLAUDE.md` imports it and `.cursor/rules/project.mdc` points Cursor Agent to it. Added `CONTRIBUTING.md`, `SECURITY.md` and this changelog.
- Documentation consolidated: quick start and IDE integration guides merged into `docs/INSTALLATION.md`; production activation, troubleshooting and recovery into `docs/OPERATIONS.md`; the manual smoke test and owner acceptance into `docs/TESTING.md`; the brand registry into `docs/API_CONTRACT.md` §3.
- Recovery and capability messages of `localization_health`, `localization_inspect_recovery`, `localization_get_capabilities` and the review's Send Request blocker now point to `docs/OPERATIONS.md` §F and `docs/INSTALLATION.md` §7, both shipped in the package (text only; no behaviour change).
- `localization-mcp.config.example.json` no longer shows the obsolete `activation.executionHosts` (still accepted and ignored with a warning).
- README simplified; outdated and decorative images removed.
- Operation state machine: `MANUAL_RESPONSE_CONFIRMED` (a pasted, host-confirmed response) no longer has a transition into `REPLACEMENT_IN_PROGRESS`, and the replacement gate (R3) no longer reports READY after a pasted response. No code path used it; source replacement still follows only a complete verified direct response. Stored records are unchanged and still readable.
- Tests: the AC-155 concurrency test synchronizes on the request actually received and releases the response explicitly (no fixed delay); Vitest runs with at most 4 workers (measured); the full suite must run on an awake Mac (`docs/TESTING.md` §1).
- The manual "Atelier Nuxt" fixture is built from `tests/helpers/e2e-fixture.ts` instead of a copied script; the architecture diagram no longer states a tool count.

## 0.12.0

Current internal version (no release date; not published).

- Local stdio MCP server for macOS with 34 tools and the native `localization` prompt, for Cursor and Claude Code.
- Git-scoped extraction of new or modified static Turkish text from HTML and Vue single-file components; repository rule discovery and existing-key index; host-Agent key and English proposals validated deterministically.
- Compact review (MCP Apps view or Local Browser Review on 127.0.0.1) with store and tag selection and the exact `bulkupsert` JSON (Copy).
- One-click Send Request after a one-time owner activation: one POST of the reviewed JSON, record-by-record response verification, then automatic in-place localization of exactly the reviewed source texts; never retried.
- Durable value-free operation records, cross-process repository locks and inspection-only recovery (`localization_inspect_recovery`).
