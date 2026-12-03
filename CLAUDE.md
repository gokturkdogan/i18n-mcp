# CLAUDE.md — Localization MCP development rules

Permanent rules for anyone (human or AI) developing this repository. The authoritative specifications are in `docs/`; this file only states how to work.

## Phase gating

- Check `docs/PHASE_STATUS.md` first. Work only within the current approved phase. Never start the next phase without the project owner's explicit approval recorded there.
- Do not implement features belonging to later phases, even partially.
- At the end of each phase, update `docs/PHASE_STATUS.md` with actual evidence (commands run, test output) and stop for owner review.

## Absolute prohibitions (during development of this project)

- **Never send requests to the real localization API** (`test.internal.api.beymen.com` or any Beymen host), not even to "check" it. Use the mock API. Live calls require a separate, owner-approved test plan.
- Never add production endpoints, credentials or secrets to code, config examples, docs, tests or commits.
- Never run mutating Git commands against target repositories in code paths (see `docs/GIT_SCOPE_POLICY.md` §3). Tests use temporary fixture repositories only.
- Never weaken an invariant (`INV-001…012` in `docs/PROJECT_REQUIREMENTS.md`) to make something work. If an invariant blocks progress, stop and record an open decision.
- Never fabricate evidence: no invented API responses described as real, no claimed test results without a run, no fake diffs.

## Documentation discipline

- Requirements: `docs/PROJECT_REQUIREMENTS.md` (INV/REQ/AC). Decisions: `docs/DECISION_LOG.md` (ADR). Unknowns: `docs/OPEN_DECISIONS.md` (OD/BLK). Keep IDs stable; never reuse a retired ID.
- Label provenance: `[OWNER]`, `[API-CONFIRMED]`, `[PROVISIONAL]`, `[UNKNOWN]`, `[BLOCKER]`, `[FUTURE]`. A proposed decision is not approved until the owner says so.
- When behavior changes, update the single authoritative document instead of duplicating text elsewhere.
- Do not modify files outside this repository.

## Engineering rules

- TypeScript strict mode; pnpm; Vitest. Every new dependency needs a one-line justification in `docs/DECISION_LOG.md` (INV-010).
- stdout is reserved for the MCP protocol. No `console.log` in server code; log to stderr.
- Child processes: `execFile` with argument arrays only, `shell: false`, only allowlisted `git` subcommands.
- All filesystem access to target repositories goes through the path guard; writes only through the replacement engine.
- All tool inputs and outputs are schema-validated. No tool accepts an approval flag.
- The brand registry is a frozen constant; brands are identified by `brandId` and `(tenantId, storeId)`, never `storeId` alone.
- Tests reference requirement/acceptance IDs in their names. The global test setup blocks non-localhost network access.
- Fail closed: when a safety condition cannot be established, refuse and report rather than guess.
