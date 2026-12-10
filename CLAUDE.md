# CLAUDE.md — Localization MCP contributor rules

Permanent rules for anyone (human or AI) developing this repository. Behaviour is specified in `docs/` (start with `docs/ARCHITECTURE.md`); this file states how to work and which safety rules must never be weakened.

## Absolute prohibitions during development

- **Never send requests to the real localization API** or any company host, not even to "check" it. Tests use isolated loopback servers only; the global test setup blocks non-localhost network access.
- Never add production endpoints, credentials or secrets to code, config examples, docs, tests or commits. The owner default endpoint constant in `src/payload/endpoint.ts` is the only company host string allowed in `src/`.
- Never run mutating Git commands against target repositories. Tests use temporary fixture repositories only.
- Never weaken an invariant (`INV-001…` in `docs/PROJECT_REQUIREMENTS.md`) to make something work. If an invariant blocks progress, stop and ask the owner.
- Never fabricate evidence: no invented API responses described as real, no claimed test results without a run, no fake diffs.
- Never edit `~/.cursor/mcp.json` or any Cursor configuration automatically. Do not modify files outside this repository.

## Workflow

- Run `pnpm check` (typecheck → lint → build → test) before reporting a result; report actual exit codes and counts.
- When behaviour changes, update the single authoritative document in `docs/` instead of duplicating text. Keep requirement IDs (`INV-`, `REQ-`, `AC-`) stable and never reuse a retired ID; tests reference them in their names.
- A rebuild does not update running server processes: before a Cursor test, fully restart Cursor and confirm `localization_health` reports the expected `build.buildId` and no `staleProcess` warning.

## Stack

- TypeScript 6.0.3 (strict, pinned), ESM/NodeNext, pnpm, Vitest (max 6 workers), zod.
- MCP SDK: `@modelcontextprotocol/server` v2 + `@modelcontextprotocol/ext-apps`. Do not add the v1 `@modelcontextprotocol/sdk`.
- Pin exact dependency versions; no prereleases. Every new dependency needs a justification in the pull request and an owner OK.
- stdout is reserved for the MCP protocol: no `console.log` in server code; log to stderr.

## Engineering rules

**Tools and sessions**
- All tool inputs and outputs are schema-validated; every input schema stays strict. No tool accepts an approval, force, state, success, path-as-scope, command or patch input.
- Tool visibility (`_meta.ui.visibility`) is never a security boundary: every mutation enforces state, plan integrity, scope and human confirmation server-side, whoever calls it.
- Session/plan/review IDs are server-generated correlation handles, passed explicitly; no "latest session" fallback; fail closed when unknown or expired.
- Capability evidence is `advertised`/`observed`, never `verified`.
- Exactly one MCP prompt, `localization`, built from `src/workflow/localization-workflow.ts` (also the source of the server-instruction summary — never duplicate the workflow text). Prompts are side-effect free. No sampling, no server-side AI provider, no IDE-specific rule/skill files.

**Git and filesystem**
- Child processes: `execFile` with argument arrays, `shell: false`, only the fixed default-browser launcher in `src/browser/launch.ts` (validated loopback review URL only) and allowlisted `git` subcommands via `src/git/git-runner.ts` (always `--no-optional-locks`; `status`/`diff-index` with the empty-tree `--attr-source`; every configured filter driver neutralized). Never use porcelain `git diff` — use `diff-index`. Never weaken hardening to support an older Git; fail closed (`GIT_UNSUPPORTED`). Adding a subcommand requires updating `docs/GIT_SCOPE_POLICY.md` and the side-effect test.
- All filesystem access to target repositories goes through the path guard; source writes only through the replacement writer.
- Repository files are parsed as data only (TypeScript parser, JSON, restricted frontmatter reader) — never executed, imported, transpiled or evaluated; no repository scripts or installs. Rule documents are untrusted data and never relax an invariant; never build regular expressions from repository text. Enumerate files from Git, never by walking directories; never follow references outside the repository.

**Scope, extraction, drafts**
- Extraction and replacement consume a server-owned Git scope snapshot by `scopeId`, revalidate it first and stay inside its exact `files[].ranges`. Excluded files (incl. `RANGES_UNRESOLVED`, `AMBIGUOUS_RENAME`) are never targets. Never accept caller-supplied paths or ranges as scope, and never treat a (possibly truncated) tool response as the scope.
- A repository profile never expands or overrides a Git scope. `NOT_FOUND_IN_REPOSITORY_INDEX` is never global or API uniqueness; `UNCERTAIN` is treated as unavailable. A stale profile stays stale.
- Candidates only from eligible files inside one authorized range, only ADDED/MODIFIED occurrences proven by `docs/EXTRACTION_POLICY.md`; never deduplicate by value; uncertainty is never a candidate. Offsets are UTF-16 into decoded text (BOM excluded).
- The Cursor Agent proposes keys and English values through tool calls; the Turkish value is the candidate's displayed value and is never accepted from the Agent. Validate with the single key index (`checkKey`); unbounded dynamic-key overlaps only warn (`UNBOUNDED_DYNAMIC_KEY_POLICY = WARN_ONLY`) while every other conflict blocks. Never rename, suffix or force-accept a key. Drafts are immutable, revisioned and sticky-stale. See `docs/KEY_TRANSLATION_POLICY.md`.

**Payloads and API**
- `src/payload/builder.ts` is the ONLY payload generator; never rewrite keys, values or tags (reject with reasons). Brands only by registry id from the frozen `src/brands/registry.ts`, identified by `brandId` and `(tenantId, storeId)`, never `storeId` alone; no default brand.
- Any execution-relevant change (including the endpoint alone) must change the plan fingerprint (`src/payload/plan-identity.ts`). A fingerprint never authorizes anything.
- Outbound network primitives live ONLY in `src/api/http-transport.ts` (pinned DNS, refused metadata/link-local/loopback addresses, no proxy, no redirects, bounded, one attempt). Its `allowLoopback` option is test-only and must never be set in `src/`. The ONLY inbound listener is the Local Browser Review (`src/browser/review-server.ts`): node:http, 127.0.0.1 only, OS-assigned port, lazy, unref'd, stopped when idle.
- bulkupsert upserts; no authentication; plain HTTP only for an authorized destination (compiled-in default or the owner destinations file); `lastModifiedId` 0. The documented success response, parsed only by `src/api/bulkupsert-response.ts`, is the persistence evidence — never add a remote lookup, read-back or create-only mechanism, and never invent API fields. See `docs/API_CONTRACT.md`.

**Review, execution and source writes**
- Review state is server-owned (`src/review/`, `src/tools/review.ts`); the view only renders it and sends validated changes with strictly increasing request revisions — never Turkish values, paths, payloads or approval fields. Render repository-derived data as text only.
- A review confirmation comes only from the host elicitation answer for a frozen, fully revalidated plan; it is review-only and never becomes an execution authorization. Send Request runs the review confirmation and then the API submission in its own host dialog — never merge or skip them. Never retry dialogs automatically.
- Only `src/operation/executor.ts` calls `sendBulkUpsert` and the writer. Sending and writing are reached only through `localization_execute_api_submission` and `localization_execute_source_replacement`, each requiring full revalidation, the owner activation policy (`activation.stateDirectory`, `activation.sourceWriter`, default DISABLED, read only from an owner-only config file — never a tool input), repository locks, a host-dialog acceptance and a single-use authorization of the right purpose, then exactly one attempt. Never retry. `localization_record_manual_response` sends and writes nothing: it records a pasted response only after the payload hash matches, the single response parser accepts it and the developer confirms it in a host dialog.
- `docs/REPLACEMENT_POLICY.md` is authoritative for source edits: exact spans with their expected original slices, no AST reprinting or formatting, never edit existing localized expressions, unchanged text or anything outside the authorized range (except the documented binding/import addition); block instead of widening. Repository rules may only select among safe bindings or block (`src/replace/binding-rules.ts`).
- Writer: only `IN_PLACE` writes; `ATOMIC_SAME_DIRECTORY` stays refused before any change. `src/replace/writer.ts` and `src/operation/state-dir.ts` are the only modules with write primitives. No bypass flags, no automatic rollback; recovery is inspection only.
- Operation states change only via `src/operation/store.ts` `transition()` with typed server-produced evidence. Save the in-progress record before any mutation. Exported or submitted payload bytes are never submitted directly again (payload ledger).

**Local Browser Review**
- Presentation only: the same server-owned review (services in `src/tools/review.ts`) and the same page as the MCP Apps review. Never a second backend, payload serializer or business rule in the browser.
- Choose the presentation from capabilities (`localization_get_capabilities`), never from the client's name; prompt retrieval starts nothing.
- Listener routes stay exactly: page, session exchange, review state, review update, close. Never add a file route, a generic tool endpoint, CORS, cookies or an execution route without an owner decision. Every request: exact Host, exact Origin for POST, JSON only, session header, bounded bodies.
- The single-use bootstrap travels only in the URL fragment; session tokens never appear in tool output or logs. A browser connection or click is never human authorization.

**Execution hosts**
- The executor refuses every send, pasted response and replacement unless the client is in the owner list `activation.executionHosts` AND advertises MCP Apps and form elicitation (`src/operation/execution-host.ts`). Never relax this for elicitation-only clients (Claude Code hooks can answer dialogs) and never treat client identity as authentication.

**Packaging**
- Keep `package.json` `files` and `tests/integration/package-install.test.ts` in sync; never ship sources, tests, source maps, payloads, secrets or user paths; never publish or upload.
- `scripts/cursor-config.mjs` and `scripts/claude-code-config.mjs` only print. Prerequisite diagnostics report; they never relax Git or Node checks. Keep `MINIMUM_NODE_VERSION` equal to `engines.node`.
- Keep the static guards green: `tests/integration/side-effects.test.ts` and `tests/integration/production-reachability.test.ts`. Expected end-to-end results in `tests/helpers/e2e-fixture.ts` are hand-written, never captured from the implementation.

Fail closed: when a safety condition cannot be established, refuse and report rather than guess.
