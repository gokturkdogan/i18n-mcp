# Test Strategy — Localization MCP

| Field | Value |
|---|---|
| Document status | PHASE 00 draft — **[PROVISIONAL]**; test tool (Vitest) is **[OWNER]** |
| Last updated | 2026-12-03 |
| Test results to date | **None.** No code or tests exist in PHASE 00. |

## 1. Principles

- Every requirement with an AC (`PROJECT_REQUIREMENTS.md` §6) has at least one automated test referencing its ID in the test name (e.g. `AC-009 …`), unless marked manual.
- **No real API traffic.** A global test setup replaces `fetch` with a guard that fails the test on any request whose host is not `127.0.0.1`/`localhost` (AC-025). The real endpoint host is additionally on a deny list in the guard.
- Tests are hermetic: temporary directories, temporary Git repositories, no reliance on the developer's global Git config (tests set `HOME`, `GIT_CONFIG_GLOBAL=/dev/null`, `GIT_CONFIG_NOSYSTEM=1` for the fixture repos).
- Evidence is the test run output (`pnpm test` with reporter output). Reports never claim results that were not produced by an actual run.

## 2. Test levels

| Level | Scope | Tooling |
|---|---|---|
| Unit | Pure modules: brand registry, payload builder, canonical JSON + plan hash, state machine transitions, key validation, placeholder comparison, path guard, config schema | Vitest |
| Integration — Git | Scope engine against real temporary Git repositories built per test | Vitest + `git` CLI |
| Integration — adapters | Extraction/replacement per framework adapter against fixture files (baseline + current pairs) | Vitest, golden files |
| Integration — API | HTTP client against local mock server on `127.0.0.1`; in-process mock for executor tests | Vitest + Node `http` |
| Protocol | Server over stdio using an MCP client from the SDK: tool listing, schemas, error model, stdout cleanliness, app-only tool visibility metadata | Vitest + SDK client |
| UI | View component tests (brand tri-state, enablement, invalidation, no client-side computation) | Vitest + DOM environment (decided in PHASE 07) |
| End-to-end (mock) | Full session on a fixture repo through the MCP client: start → translate (scripted agent) → review → approval (scripted elicitation response) → mock API → replacement → report | Vitest |
| Manual in Cursor | Connectivity, MCP Apps rendering, elicitation dialogs, themes, fallback mode | Checklist with screenshots, recorded in `PHASE_STATUS.md` |

## 3. Test matrix

| Area | Cases | Verifies |
|---|---|---|
| Workspace | no target given; cwd = MCP dir; target = MCP dir/state dir; non-Git dir; bare repo; `..` traversal; symlinked path to outside; conflicting sources; multi-root roots | AC-002, AC-003 |
| Git scope | staged-only; unstaged-only; staged then reverted in working tree; staged + further unstaged edit; untracked; ignored; added; deleted; `git mv` rename; manual rename (delete + untracked); binary; unsupported extension; symlink file; submodule; empty scope; unborn HEAD; merge in progress; unmerged entries; path with spaces/unicode/Turkish characters | AC-004 |
| Text eligibility | unchanged text in changed file; whitespace-only; reformat/rewrap; attribute reorder; move within file; move across files; genuine modification; duplicate texts with ambiguous excess; text already localized | AC-005 |
| Git immutability | `.git/index` bytes + mtime and `git status --porcelain=v2` identical before/after a full mock run; HEAD unchanged; no new refs or stash entries | AC-006 |
| Rules & profile | `.mdc` with globs and alwaysApply; nested AGENTS.md scoping; conflicting rules → ambiguity → replacement blocked; no rules → inferred profile labeled as inferred; instruction-like text in rules ignored | REQ-RULE-*, AC-022 |
| Key index | resource files; translation calls; constants; dynamic template keys (pattern + unresolved count); uncommitted new keys; excluded dirs; provenance recorded; completeness reported as partial when unresolved | REQ-KEY-001…003 |
| Uniqueness | collision with definition; with usage; with uncommitted key; with dynamic pattern; duplicate in plan; reserved by another session; same Turkish text as existing key → still new key; numeric/random suffix rejected unless profile allows; cross-brand replication not flagged | AC-007 |
| Translation validation | unknown candidate; Turkish altered; empty/whitespace English; control characters; placeholder missing/extra/renamed; key pattern violation; partial submissions; resubmission replaces reservation | AC-008 |
| Brands & payload | each of the 31 non-empty brand subsets: record count `K × B`, exact `(tenantId, storeId)`, `tr` + `en` per record, ordering; Beymen vs Divarese distinct; registry immutability; no manual tenant/store input path | AC-009 |
| UI brand control | 0/1–4/5 selected tri-state; Select All transitions; default none; button disabled at 0; change → new plan hash → approval reset | AC-010, AC-011 |
| Approval | no tool input reaches `APPROVED`; elicitation decline/cancel/timeout; challenge reuse; stale plan hash; approval after edit; approval after file change; server restart drops approval; concurrent execution on same repo | AC-011…AC-014 |
| API safety | live mode refused while prerequisites unmet (no network call observed); non-allowlisted URL; production-like URL; redirect 301/302/307/308 refused; HTTP without `allowInsecureHttp`; secret redaction in logs, errors, tool output, journal | AC-015, AC-016, AC-023 |
| API outcomes (mock) | all created; 4 of 5 brands; all failed; 2xx with item failures; timeout; connection reset; malformed body; oversized body | AC-017, AC-018 |
| Replacement | exact range replacement; CRLF file; BOM file; mixed EOL; file mode preserved; import/hook insertion where safe; hook placement violation → unsupported; required out-of-scope change → refused; file changed after approval → that file skipped; post-write verification failure handling | AC-014, AC-019, AC-020 |
| Recovery | API verified + replacement failed → manifest contents and permissions; recovery completes only own keys; pre-image mismatch → abandoned and reported; no resend of verified records; no new keys | AC-021 |
| Protocol | stdout contains only valid JSON-RPC frames during a full run; logs on stderr; tool output schemas validated | AC-001 |
| Design preservation | golden-file comparison: only approved ranges differ between pre- and post-image | AC-019 |

## 4. Fixtures

- Fixture repositories are generated by test helpers (scripts creating commits and working-tree states), not committed as nested `.git` directories.
- Framework fixtures (baseline/current file pairs) are created per adapter in PHASE 04, based on anonymized patterns from real Beymen repositories supplied by the owner (OD-013). No proprietary source is copied without owner approval.

## 5. Manual Cursor verification checklist (recorded with date, Cursor version, OS)

1. Server appears in Cursor MCP settings and lists tools.
2. Workspace resolution works from the team's chosen configuration (OD-004).
3. MCP Apps review renders; light and dark theme.
4. App-only tools are not visible in the agent's tool list.
5. Elicitation form and confirmation are visible and usable; decline works.
6. Fallback mode works with `ui.mode = "text"`.
7. stdio: no protocol errors in Cursor MCP logs.

## 6. Coverage and quality gates (provisional)

- Line coverage target ≥ 90% for `git/`, `plan/`, `approval/`, `api/`, `execution/`, `brands/`; ≥ 80% overall. Coverage is a signal, not a substitute for the matrix.
- `tsc --noEmit` strict, lint (including no `console.log` in `src/server`), and `pnpm audit` run in the local verification script.
