# Changelog

All notable changes to Localization MCP are recorded here. The package is private and has never been published; version numbers are internal. Earlier internal version numbers exist only in the Git history and are not reconstructed here.

## Unreleased

### Changed
- Repository governance: `AGENTS.md` is the canonical contributor and agent rule set; `CLAUDE.md` imports it and `.cursor/rules/project.mdc` points Cursor Agent to it. Added `CONTRIBUTING.md`, `SECURITY.md` and this changelog.
- Documentation consolidated: quick start and IDE integration guides merged into `docs/INSTALLATION.md`; production activation, troubleshooting and recovery into `docs/OPERATIONS.md`; the manual smoke test and owner acceptance into `docs/TESTING.md`; the brand registry into `docs/API_CONTRACT.md` §3.
- Recovery and capability messages of `localization_health`, `localization_inspect_recovery`, `localization_get_capabilities` and the review's Send Request blocker now point to `docs/OPERATIONS.md` §F and `docs/TESTING.md` (text only; no behaviour change).
- `localization-mcp.config.example.json` no longer shows the obsolete `activation.executionHosts` (still accepted and ignored with a warning).
- README simplified; outdated and decorative images removed.

## 0.12.0

Current internal version (no release date; not published).

- Local stdio MCP server for macOS with 34 tools and the native `localization` prompt, for Cursor and Claude Code.
- Git-scoped extraction of new or modified static Turkish text from HTML and Vue single-file components; repository rule discovery and existing-key index; host-Agent key and English proposals validated deterministically.
- Compact review (MCP Apps view or Local Browser Review on 127.0.0.1) with store and tag selection and the exact `bulkupsert` JSON (Copy).
- One-click Send Request after a one-time owner activation: one POST of the reviewed JSON, record-by-record response verification, then automatic in-place localization of exactly the reviewed source texts; never retried.
- Durable value-free operation records, cross-process repository locks and inspection-only recovery (`localization_inspect_recovery`).
