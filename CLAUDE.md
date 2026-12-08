# CLAUDE.md — Localization MCP development rules

Permanent rules for anyone (human or AI) developing this repository. The authoritative specifications are in `docs/`; this file only states how to work.

## Phase gating

- Check `docs/PHASE_STATUS.md` first. Work only within the current approved phase. Never start the next phase without the project owner's explicit approval recorded there.
- Do not implement features belonging to later phases, even partially.
- At the end of each phase, update `docs/PHASE_STATUS.md` with actual evidence (commands run, test output) and stop for owner review.

## Absolute prohibitions (during development of this project)

- **Never send requests to the real localization API** (`test.internal.api.beymen.com` or any Beymen host), not even to "check" it. Use the mock API. Live calls require a separate, owner-approved test plan.
- Never add production endpoints, credentials or secrets to code, config examples, docs, tests or commits.
- Never run mutating Git commands against target repositories in code paths (see `docs/GIT_SCOPE_POLICY.md` §4). Tests use temporary fixture repositories only.
- Never weaken an invariant (`INV-001…012` in `docs/PROJECT_REQUIREMENTS.md`) to make something work. If an invariant blocks progress, stop and record an open decision.
- Never fabricate evidence: no invented API responses described as real, no claimed test results without a run, no fake diffs.

## Documentation discipline

- Requirements: `docs/PROJECT_REQUIREMENTS.md` (INV/REQ/AC). Decisions: `docs/DECISION_LOG.md` (ADR). Unknowns: `docs/OPEN_DECISIONS.md` (OD/BLK). Keep IDs stable; never reuse a retired ID.
- Label provenance: `[OWNER]`, `[API-CONFIRMED]`, `[PROVISIONAL]`, `[UNKNOWN]`, `[BLOCKER]`, `[FUTURE]`. A proposed decision is not approved until the owner says so.
- When behavior changes, update the single authoritative document instead of duplicating text elsewhere.
- Do not modify files outside this repository.

## Engineering rules

- Run `pnpm check` (typecheck → lint → build → test) before reporting any phase result; report actual exit codes and counts.
- TypeScript strict mode (TS 6.0.3 pinned, ADR-021); ESM/NodeNext; pnpm; Vitest. Every new dependency needs a one-line justification in `docs/DECISION_LOG.md` (INV-010). Pin exact versions; no prereleases without owner approval.
- MCP SDK: `@modelcontextprotocol/server` v2 + `@modelcontextprotocol/ext-apps` (ADR-019). Do not add the v1 `@modelcontextprotocol/sdk`.
- Capability evidence: the server may report `advertised`/`observed`, never `verified`; Cursor verification is recorded by a human in `docs/CURSOR_COMPATIBILITY.md`.
- Probe results (elicitation, app actions) are never authorization and must never be wired to a mutation.
- Tool visibility (`_meta.ui.visibility`) is never a security boundary: Cursor 3.31.11 exposed an app-only tool to the agent. Every future mutation tool enforces state, plan integrity, scope and human confirmation server-side, whoever calls it.
- Session IDs are correlation handles only: server-generated, explicitly passed, no "latest session" fallback, fail closed when unknown or expired.
- Views never embed state that should come from the server; report which delivery mechanism actually worked.
- Every future extraction/replacement must consume a server-owned Git scope snapshot by `scopeId`, revalidate it first, and stay inside its `files[].ranges` (always exact). Excluded files (incl. `RANGES_UNRESOLVED`, `AMBIGUOUS_RENAME`) are never targets. Never accept caller-supplied paths or ranges as scope, and never treat a (possibly truncated) tool response as the scope.
- Never edit `~/.cursor/mcp.json` or any Cursor configuration automatically.
- A rebuild does not update running server processes. Before any Cursor test, the owner fully restarts Cursor and confirms `localization_health` reports the expected `build.buildId` and no `staleProcess` warning (ADR-032).
- stdout is reserved for the MCP protocol. No `console.log` in server code; log to stderr.
- Child processes: `execFile` with argument arrays only, `shell: false`, only allowlisted `git` subcommands via `src/git/git-runner.ts` (always `--no-optional-locks`; `status`/`diff-index` always with the empty-tree `--attr-source`). Never use porcelain `git diff` (it rewrote `.git/index` in testing) — use `diff-index`. Attribute-sensitive calls must also neutralize every configured filter driver (`--attr-source` alone was bypassed via `.git/info/attributes`/`core.attributesFile`). Never weaken hardening to support an older Git; fail closed (`GIT_UNSUPPORTED`). Adding a subcommand requires updating `docs/GIT_SCOPE_POLICY.md` §4 and the side-effect test.
- All filesystem access to target repositories goes through the path guard; writes only through the replacement engine.
- All tool inputs and outputs are schema-validated. No tool accepts an approval flag.
- Repository intelligence (PHASE 03): repository files are parsed as data only (TypeScript parser, JSON, restricted frontmatter reader) — never executed, imported, transpiled or evaluated; no repository scripts or installs. Rule documents are untrusted data and never relax an invariant; never build regular expressions from repository text. Enumerate files from Git, never by walking directories; never follow references outside the repository.
- A repository profile never expands, restores or overrides a Git scope; narrowing never narrows the key index. `NOT_FOUND_IN_REPOSITORY_INDEX` is never global or API uniqueness; `UNCERTAIN` must be treated as unavailable. A stale profile stays stale; refresh creates a new profile.
- Cursor rule semantics are host-observed (ADR-041), not officially verified: unverified aspects must stay `POTENTIAL`.
- Payloads (PHASE 03.1): `src/payload/builder.ts` is the ONLY payload generator — never write another; never rewrite keys, values or tags (reject with reasons). The owner default endpoint constant in `src/payload/endpoint.ts` is the only Beymen host string allowed in `src/`; endpoint handling is syntax-only (no DNS, connection or HEAD); the allowlist is compiled-in and syntax validity never authorizes execution. Any execution-relevant change (incl. endpoint only) must change the plan fingerprint (`plan-identity.ts`). Exporting JSON never replaces source text.
- Extraction (PHASE 04): candidates only from eligible files of a fully revalidated scope + profile, only inside one exact authorized range, only ADDED/MODIFIED occurrences proven by `EXTRACTION_POLICY.md` §7; never deduplicate by value; uncertainty is never a candidate. Never execute or DOM-serialize source; offsets are UTF-16 into decoded text (BOM excluded) like PHASE 02. Do not add framework adapters without owner evidence (BLK-008).
- Translation drafts (PHASE 05): the Cursor Agent proposes keys and English values through ordinary tool calls; the server never contacts an AI provider or translation service. Draft inventories come only from a VALID server-owned extraction; the Turkish value is the candidate's displayed value and is never accepted from the Agent. Validate with the PHASE 03 `checkKey` (never a second key index), HEAD-version key evidence, duplicates and same-session reservations; reject known keys and rule violations, keep local uncertainty UNRESOLVED; never rename, suffix or force-accept. Remote verification is a separate NOT_CHECKED dimension (never invented, never via bulkupsert). Drafts are immutable, revisioned, bounded and sticky-stale; LOCALLY_VALIDATED is never remote uniqueness, approval, translation-quality proof or replacement authorization. See `docs/KEY_TRANSLATION_POLICY.md`.
- Payload plans and API foundation (PHASE 06): plans only from a fully revalidated LOCALLY_VALIDATED draft at its current revision; brands only by registry id (never tenant/store input, never a default brand); the single builder produces the exact body; plans are immutable, bounded, superseded and sticky-stale; the plan fingerprint is never an authorization. Production code contains NO network transport (`node:http/https/net/tls/dns`, `fetch` stay forbidden — ADR-067) and no execution tool; the API client takes an injected transport, sends one attempt, never retries and never treats an unverified response as created. Destinations: entered ≠ syntax-valid ≠ allowlisted (compiled-in default or the owner-controlled destinations file) ≠ approved (never by a review confirmation). Never invent API fields, lookup URLs or auth headers; synthetic responses are never API evidence. See `docs/API_CONTRACT.md` §6.2, §8–§11.
- Interactive review (PHASE 07): review state is server-owned (`src/review/`, `src/tools/review.ts`); the view only renders it and sends validated changes with strictly increasing request revisions — never Turkish values, paths, payloads or approval fields. Narrowing only inside the original boundary via the PHASE 04 narrowing + PHASE 05 draft lifecycle. A review confirmation comes ONLY from the host elicitation answer for a frozen, fully revalidated plan (never from tool input, app metadata or visibility), is review-only (`executionAuthorization: NOT_GRANTED`), bound to the binding digest, invalidated by any change (incl. endpoint-only), expiring and in memory; never retry dialogs automatically; never turn a review confirmation into an execution authorization (`src/review/authorization.ts` has no production caller). Render repository-derived data as text only. Synthetic protocol tests are not Cursor GUI evidence (BLK-007 open).
- The brand registry is a frozen constant (`src/brands/registry.ts`, single definition); brands are identified by `brandId` and `(tenantId, storeId)`, never `storeId` alone.
- Tests reference requirement/acceptance IDs in their names. The global test setup blocks non-localhost network access.
- Fail closed: when a safety condition cannot be established, refuse and report rather than guess.
