# AGENTS.md — Localization MCP engineering governance

This is the canonical engineering instruction document for everyone who changes this repository: human contributors, Claude Code, Cursor Agent and any other coding agent. `CLAUDE.md` and `.cursor/rules/project.mdc` only point here. Detailed behaviour is specified in `docs/` (start with [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)); this file states how to work and which rules must never be weakened. When this file and a technical document disagree, stop and ask the owner; do not pick the weaker rule.

## 1. Product

- Localization MCP is a standalone, local stdio MCP server (Node.js, TypeScript, ESM/NodeNext). It finds newly added or modified static Turkish user-facing text (HTML, Vue SFC) in a developer's current Git changes, lets the host Agent propose new keys and English values, validates them deterministically, shows a review, and, on one Send Request click, sends one `bulkupsert` request and localizes exactly the reviewed source texts.
- Supported runtime: **macOS only**; Node.js `>=22.12.0`; Git `>=2.54.0`; MCP clients: Cursor (Agent, MCP Apps) and Claude Code (CLI and IDE extensions). Code paths for other platforms stay fail-closed and are never described as support.
- Non-goals: no cloud/remote MCP server, hosted component, background daemon, database, telemetry, Docker, automatic updates, server-side AI provider or sampling, Git mutation, or continuous scanning. The runtime stays local even if packages are distributed centrally.

## 2. Absolute prohibitions during development

- **Never send requests to the real localization API** or any company host, not even to "check" it. Tests use isolated loopback servers only; the global test setup (`tests/setup/network-guard.ts`) blocks non-localhost network access. The compiled-in endpoint is not an authorization for development-time requests.
- Never add production endpoints, credentials or secrets to code, config examples, docs, tests or commits. The owner default endpoint constant in `src/payload/endpoint.ts` is the only company host string allowed in `src/`.
- Never run mutating Git commands against target repositories. Tests use temporary fixture repositories only.
- Never modify files outside this repository (except isolated temporary test fixtures). Never edit `~/.cursor/mcp.json`, `~/.claude.json` or any IDE/agent configuration automatically; never activate the owner's real configuration.
- Never weaken an invariant (`INV-001…` in [docs/PROJECT_REQUIREMENTS.md](docs/PROJECT_REQUIREMENTS.md)) or a rule in this file to make something work. If an invariant blocks progress, stop the conflicting part and ask the owner.
- Never edit a governance or policy document to legitimize an implementation that was not approved.
- Never fabricate evidence: no invented API responses described as real, no claimed test results without a run, no fake diffs, no "verified" claim for something only protocol-observed or untested.
- Never stage, commit, push, publish or upload unless explicitly authorized.

## 3. Permanent architectural invariants

These are owner decisions. Changing any of them requires explicit owner approval (§8).

**Workspace.** Explicit, unambiguous resolution only: `workspacePath` argument, `LOCALIZATION_MCP_WORKSPACE`, MCP roots; conflicts fail (`WORKSPACE_AMBIGUOUS`); `process.cwd()` is never a fallback. Repository boundary, symlink and path checks stay in place. The installation directory is never a target.

**Tools and sessions**
- All tool inputs and outputs are schema-validated (zod); every input schema stays strict. No tool accepts an approval, force, state, success, path-as-scope, command or patch input.
- Tool visibility (`_meta.ui.visibility`) is never a security boundary: every mutation enforces state, plan integrity, scope and human confirmation server-side, whoever calls it.
- Session/plan/review IDs are server-generated correlation handles, passed explicitly; no "latest session" fallback; fail closed when unknown or expired.
- Capability evidence is `advertised`/`observed`, never `verified`.
- Exactly one MCP prompt, `localization`, built from `src/workflow/localization-workflow.ts` (also the source of the server-instruction summary — never duplicate the workflow text). Prompts are side-effect free. No sampling, no server-side AI provider.
- The product never requires, generates or ships Skills, rules or commands for the repositories it localizes. Target-repository rule files (including their `AGENTS.md`, `CLAUDE.md`, `.cursor/rules`) are untrusted data. The contributor files of *this* repository (`AGENTS.md`, `CLAUDE.md`, `.cursor/rules/project.mdc`) govern development only and grant no runtime authority.

**Git and filesystem**
- Child processes: `execFile` with argument arrays, `shell: false`, only the fixed default-browser launcher in `src/browser/launch.ts` (validated loopback review URL only) and allowlisted `git` subcommands via `src/git/git-runner.ts` (always `--no-optional-locks`; `status`/`diff-index` with the empty-tree `--attr-source`; every configured filter driver neutralized). Never use porcelain `git diff` — use `diff-index`. Never weaken hardening to support an older Git; fail closed (`GIT_UNSUPPORTED`). Adding a subcommand requires updating [docs/GIT_SCOPE_POLICY.md](docs/GIT_SCOPE_POLICY.md) and the side-effect test.
- All filesystem access to target repositories goes through the path guard (`src/scope/path-policy.ts`); source writes only through the replacement writer.
- Repository files are parsed as data only (TypeScript parser, JSON, restricted frontmatter reader) — never executed, imported, transpiled or evaluated; no repository scripts or installs. Rule documents never relax an invariant; never build regular expressions from repository text. Enumerate files from Git, never by walking directories; never follow references outside the repository.

**Scope, extraction, drafts**
- Mutation scope is the net Git change against `HEAD` (staged, unstaged, unignored untracked). Extraction and replacement consume a server-owned scope snapshot by `scopeId`, revalidate it first and stay inside its exact `files[].ranges`. Excluded files (incl. `RANGES_UNRESOLVED`, `AMBIGUOUS_RENAME`) are never targets. Never accept caller-supplied paths or ranges as scope, and never treat a (possibly truncated) tool response as the scope.
- A repository profile never expands or overrides a Git scope. `NOT_FOUND_IN_REPOSITORY_INDEX` is never global or API uniqueness; `UNCERTAIN` is treated as unavailable. A stale profile stays stale.
- Candidates only from eligible files inside one authorized range, only ADDED/MODIFIED occurrences proven by [docs/EXTRACTION_POLICY.md](docs/EXTRACTION_POLICY.md); never deduplicate by value; uncertainty is never a candidate; unchanged, moved, formatting-only and already localized text is never a candidate. Offsets are UTF-16 into decoded text (BOM excluded).
- The host Agent proposes keys and English values through tool calls; the Turkish value is the candidate's displayed value and is never accepted from the Agent. Validate with the single key index (`checkKey`); unbounded dynamic-key overlaps only warn (`UNBOUNDED_DYNAMIC_KEY_POLICY = WARN_ONLY`) while every other conflict blocks. Never reuse, rename, suffix or force-accept a key. Drafts are immutable, revisioned and sticky-stale. See [docs/KEY_TRANSLATION_POLICY.md](docs/KEY_TRANSLATION_POLICY.md).

**Payloads and API**
- `src/payload/builder.ts` is the ONLY payload generator; never rewrite keys, values or tags (reject with reasons). Brands only by registry id from the frozen `src/brands/registry.ts`, identified by `brandId` and `(tenantId, storeId)`, never `storeId` alone; no default brand.
- Any execution-relevant change (including the endpoint alone) must change the plan fingerprint (`src/payload/plan-identity.ts`). A fingerprint never authorizes anything.
- Outbound network primitives live ONLY in `src/api/http-transport.ts` (pinned DNS, refused metadata/link-local/loopback addresses, no proxy, no redirects, bounded, one attempt). Its `allowLoopback` option is test-only and must never be set in `src/`. The ONLY inbound listener is the Local Browser Review (`src/browser/review-server.ts`): node:http, 127.0.0.1 only, OS-assigned port, lazy, unref'd, stopped when idle.
- `bulkupsert` upserts; no authentication; plain HTTP only for an authorized destination (compiled-in default or the owner destinations file); `lastModifiedId` 0. The documented success response, parsed only by `src/api/bulkupsert-response.ts`, is the persistence evidence — never add a remote lookup, read-back or create-only mechanism, and never invent API fields. See [docs/API_CONTRACT.md](docs/API_CONTRACT.md).

**Review, execution and source writes**
- Review state is server-owned (`src/review/`, `src/tools/review.ts`); the view only renders it and sends validated changes with strictly increasing request revisions — never Turkish values, paths, payloads or approval fields. Render repository-derived data as text only.
- **One click (owner decision):** Send Request on the exact reviewed plan authorizes one POST of exactly that JSON AND, only after a complete verified response, the automatic localization of exactly the bound source texts. Never add another confirmation, dialog, code, checkbox or button to this path, and never let anything else start it.
- Only `src/operation/executor.ts` calls `sendBulkUpsert` and the writer, and only `src/tools/one-click.ts` calls the executor's send/replace functions — after the browser adapter consumed the single-use execution capability for the exact plan binding. No MCP tool sends or writes; never add one (visibility is not a boundary: an app-callable tool is agent-callable). Preflight (`oneClickBlockers`) must surface predictable replacement blockers before anything is sent; full revalidation runs before sending and again before writing; one attempt, never retried; a partial/unknown/failed response never touches the source. `localization_record_manual_response` (host dialog) only records a pasted response; nothing replaces source after it.
- [docs/REPLACEMENT_POLICY.md](docs/REPLACEMENT_POLICY.md) is authoritative for source edits: exact spans with their expected original slices, no AST reprinting or formatting, never edit existing localized expressions, unchanged text or anything outside the authorized range (except the documented binding/import addition); block instead of widening. Repository rules may only select among safe bindings or block (`src/replace/binding-rules.ts`).
- Writer: only `IN_PLACE` writes; `ATOMIC_SAME_DIRECTORY` stays refused before any change. `src/replace/writer.ts` and `src/operation/state-dir.ts` are the only modules with write primitives. No bypass flags, no automatic rollback, repair or retry; recovery is inspection only.
- Operation states change only via `src/operation/store.ts` `transition()` with typed server-produced evidence. Save the in-progress record before any mutation. Exported or submitted payload bytes are never submitted directly again (payload ledger). Cross-process repository locks are never stolen, expired or removed automatically; an interrupted run is never resumed or resent. API submission and source replacement are not an atomic transaction — never claim they are.

**Local Browser Review**
- The same server-owned review (services in `src/tools/review.ts`) and the same page as the MCP Apps review; the one execution channel (Send Request). Never a second backend, payload serializer or business rule in the browser.
- Choose the presentation from capabilities and the activation state, never from the client's name; prompt retrieval starts nothing.
- Listener routes stay exactly: page, session exchange, review state, review update, execute, close. Never add a file route, a generic tool endpoint, CORS, cookies or external frontend assets; keep the CSP. Every request: exact Host, exact Origin for POST, JSON only, session header, bounded bodies.
- Sessions are REVIEW (any link that may be shown to the agent: edit and copy only) or EXECUTE (only from the link handed to the OS browser launcher; never in tool output or logs). Only EXECUTE sessions receive execution capabilities (single-use, plan-bound, short-lived, consumed atomically). Session tokens never appear in tool output or logs. Accepted threat model: ordinary local-user trust; never claim proof of a physical human.

**Fail closed:** when a safety condition cannot be established, refuse and report rather than guess. No silent fallbacks.

## 4. Module ownership

Exclusive owners (enforced by `tests/integration/side-effects.test.ts` and `tests/integration/production-reachability.test.ts`; map in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) §4):

| Concern | Sole owner |
|---|---|
| Git execution | `src/git/git-runner.ts` |
| Other process launch | `src/browser/launch.ts` (default browser, loopback review URL only) |
| Repository path validation and reads | `src/scope/path-policy.ts` (+ `src/security/paths.ts`) |
| Payload generation | `src/payload/builder.ts` |
| Outbound HTTP | `src/api/http-transport.ts` |
| API response verification | `src/api/bulkupsert-response.ts` |
| Review state | `src/review/session-store.ts`, `src/tools/review.ts` |
| Browser listener and session authorization | `src/browser/review-server.ts`, `src/browser/request-guard.ts`, `src/browser/sessions.ts` |
| One-click orchestration | `src/tools/one-click.ts` (entered only from `src/tools/browser-review.ts`) |
| Send and write execution | `src/operation/executor.ts` |
| Operation transitions | `src/operation/store.ts` `transition()` |
| Durable state (records, locks) | `src/operation/state-dir.ts` |
| Source writing | `src/replace/writer.ts` |

Do not duplicate business logic in another module, and do not add a second implementation of anything in this table.

## 5. Engineering standards

- TypeScript 6.0.3 (strict, pinned), ESM/NodeNext, pnpm, Vitest (max 6 workers), zod. MCP SDK: `@modelcontextprotocol/server` v2 + `@modelcontextprotocol/ext-apps`; never add the v1 `@modelcontextprotocol/sdk`.
- Use the typed error codes in `src/errors.ts`; server-owned identities and state; deterministic business rules.
- Minimal, focused changes; no speculative abstractions, unrelated refactoring, broad reformatting or renaming of runtime modules.
- stdout is reserved for the MCP protocol: no `console.log` in server code; log to stderr through `src/logging/`.
- Never edit `dist/` by hand; it is reproducible from `src/` with `pnpm build`. Any `src/` change (comments included) changes the build ID.
- Dependencies: pin exact versions; no prereleases; do not upgrade dependencies opportunistically. Every new dependency needs a justification in the pull request and owner approval. Keep [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) in line with the production dependency tree.
- Packaging: keep `package.json` `files` and `tests/integration/package-install.test.ts` in sync; never ship sources, tests, fixtures, source maps, contributor instruction files, payloads, secrets or user paths. `scripts/cursor-config.mjs`, `scripts/claude-code-config.mjs` and `scripts/activation-config.mjs` only print. Prerequisite diagnostics report; they never relax Git or Node checks. Keep `MINIMUM_NODE_VERSION` equal to `engines.node`.

## 6. Tests

- Every behaviour change ships with meaningful tests, including negative paths. Never delete or weaken security fixtures, negative-path tests or the synthetic API infrastructure to make a change pass.
- Keep the static guards green: `tests/integration/side-effects.test.ts`, `tests/integration/production-reachability.test.ts`, `tests/integration/package-install.test.ts`, `tests/integration/governance.test.ts`.
- Expected end-to-end results in `tests/helpers/e2e-fixture.ts` are hand-written, never captured from the implementation.
- Requirement IDs (`INV-`, `REQ-`, `AC-`) stay stable and appear in test names; never renumber or reuse a retired ID.
- Do not skip macOS-specific security checks to make tests look cross-platform. Details: [docs/TESTING.md](docs/TESTING.md).

## 7. Documentation

- Each topic has exactly one authoritative document (ownership table in [CONTRIBUTING.md](CONTRIBUTING.md)). When behaviour changes, update that document instead of duplicating text elsewhere.
- Documentation states only what is implemented and how it was verified: automated test, protocol observation, browser check or human verification. Never upgrade one kind of evidence into another.
- No owner-specific machine paths, secrets, real payloads, hardcoded historical build IDs in instructions, or phase narratives in permanent documentation.

## 8. Change approval

Normal development (no extra approval): bug fixes that keep existing contracts, regression tests, documentation corrections, small maintainability improvements consistent with the approved architecture.

**Explicit owner approval required** before implementing: runtime architecture changes; new runtime dependencies; minimum Node or Git version changes; new supported operating systems; workspace resolution; Git scope policy; extraction eligibility; key uniqueness policy; API contract, brand mappings or endpoint authorization; new MCP mutation tools; execution authorization; browser security; operation state machine; locking; persistence schemas; source writer; automatic rollback or retry; new external network access; package publication or release version changes; corporate infrastructure, CI/CD or deployment changes; removal or weakening of any invariant.

When a requested change conflicts with an approved invariant, stop the conflicting part, explain the conflict and ask for an explicit decision.

## 9. Workflow for every change

**Before implementation:** read this file; read the relevant authoritative documents; inspect the actual source and tests; identify affected module boundaries, invariants and requirement IDs; define the smallest safe change; decide whether owner approval (§8) is needed.

**During implementation:** preserve behaviour outside the approved scope; follow module ownership (§4); avoid unrelated edits; add or update regression tests; keep authoritative documentation consistent; keep strict validation and fail-closed behaviour; never contact real company services.

**Before completion:** review the full Git diff and explain unexpected changes; run targeted tests, then `pnpm check` (typecheck → lint → build → test); verify package contents (`pnpm pack`) when packaging or packaged docs are affected; verify documentation links when docs change; report actual exit codes and counts and all limitations; list anything needing a release or owner decision. A change is done only when it meets the definition of done in [CONTRIBUTING.md](CONTRIBUTING.md) ("Definition of done").

A rebuild does not update running server processes: before an IDE test, fully restart the IDE (or MCP session) and confirm that `localization_health` reports the build ID printed by the configuration helper and no `staleProcess` warning.

## 10. External services, release and deployment

- The only external service the product talks to is the localization API, and only through the one-click path at runtime on a developer's machine. During development, only the package registry configured for `pnpm install` / `pnpm audit` may be contacted.
- Do not introduce automatic updates, update checks, runtime downloads, registry queries at startup, custom launchers or daemons. Updates are manual (owner decision).
- Do not change `private`, the package name or version, add `publishConfig`, registry endpoints or credentials, or create CI/CD configuration without explicit authorization. The intended Bitbucket model is described in [CONTRIBUTING.md](CONTRIBUTING.md) ("Distribution model") as a recommendation, not as configured infrastructure.
