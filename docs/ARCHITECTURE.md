# Architecture — Localization MCP

| Field | Value |
|---|---|
| Scope | Architectural entrypoint for maintainers: current implementation, ownership boundaries and permanent decisions |
| Governance | [AGENTS.md](../AGENTS.md) (rules for every change) |
| Requirements | [PROJECT_REQUIREMENTS.md](PROJECT_REQUIREMENTS.md) (INV/REQ/AC IDs) |
| Detailed contracts | §16 |

## 1. Purpose and non-goals

Localization MCP is a local MCP server that a developer's IDE starts over stdio. It finds newly added or modified static Turkish user-facing text (HTML and Vue single-file components) in the developer's current Git changes, lets the host Agent (Cursor Agent or Claude Code) propose new keys and English values, validates everything deterministically, shows a review of the exact `bulkupsert` JSON and — only after one Send Request click in a server-launched browser review — sends that JSON once and, after a complete verified response, replaces exactly the reviewed source texts.

Non-goals (owner decisions): no cloud or remote MCP server, hosted component, central backend, database, daemon, telemetry, Docker, automatic updates, server-side AI provider or MCP sampling, Git mutation, background scanning, or translation memory. Figma and unrelated development tasks are out of scope.

Architectural drivers:

1. **Deterministic server, generative agent.** The agent proposes keys and English; the server never contacts an AI or translation service and trusts nothing the agent says (INV-011).
2. **Server-owned evidence.** Every step consumes immutable, fingerprinted server objects by ID (scope → profile → extraction → draft → plan → operation). Callers never supply paths as scope, ranges, payloads, states or approvals.
3. **Read widely, write narrowly.** Repository-wide reads for rules and keys; writes only inside the exact authorized ranges of a Git scope snapshot (INV-003).
4. **Authorization from a channel the agent cannot call.** Sending and source replacement start only from a Send Request click in a browser session the server launched itself; no MCP tool sends or writes (INV-006…008).
5. **Fail closed.** If a safety condition cannot be established, refuse and report.

## 2. Runtime architecture

- One Node.js process per MCP session (`node <install>/dist/index.js`, absolute Node path from the IDE registration), ESM/NodeNext, stdio transport. stdout carries only MCP traffic; logs go to stderr.
- Official runtime support: **macOS only** (Node `>=22.12.0`, Git `>=2.54.0`). Code paths for other platforms are fail-closed and not supported.
- Clients: Cursor (Agent, MCP Apps) and Claude Code (CLI and IDE extensions). Presentation is chosen from client capabilities and the activation state, never from the client's name.
- Stack (exact versions in `package.json`): TypeScript 6.0.3 (also used as a parser), `@modelcontextprotocol/server` 2.4.0, `@modelcontextprotocol/ext-apps` 2.0.4, zod 4.6.7, parse5 8.1.1, `@vue/compiler-dom` 3.5.47.

## 3. System context

```
 Developer ──(chat, native review)──► IDE: Cursor or Claude Code (host Agent + MCP client)
     │                                      │ stdio
     │ review + Send Request                ▼
     └──► Default browser ──HTTP──► ┌───────────────────────────────────────────┐
          (launched by the server)  │ Localization MCP (one process per session) │
                     127.0.0.1 only │  loopback review listener; in-memory       │
                                    │  stores; private state dir (records+locks) │
                                    └──────┬───────────────┬───────────────┬─────┘
              read-only allowlisted git    │  in-place     │               │ one HTTP POST per
              + guarded file reads         │  writes, exact│               │ Send Request click
                                           ▼  ranges only  ▼               ▼
                                  Target repository (Git working tree)    Localization API
```

Owner configuration lives outside every repository in `<XDG_CONFIG_HOME or ~/.config>/localization-mcp/` (`config.json`, optional `authorized-destinations.json`, `state/`). Nothing is written inside the installation directory.

## 4. Module ownership map

Plain TypeScript modules with narrow function interfaces; no DI framework, plugin loader or event bus (INV-010). Derived from the current imports.

| Directory | Responsibility |
|---|---|
| `src/index.ts` | stdio entry: logger, config load, Node prerequisite check, server start and shutdown |
| `src/server/` | `create-server.ts`: builds all stores, opens the state directory if activated, registers tools, the prompt and the review resource; server instructions. The only module that imports `src/tools/` |
| `src/tools/` | MCP tool registration (one file per area; `tool-info.ts` lists the 34 tools), the review services (`review.ts`), the browser review adapter (`browser-review.ts`) and the one-click service (`one-click.ts`, `one-click-state.ts`) |
| `src/config/` | Strict config schema (unknown keys rejected), loader, owner activation policy |
| `src/logging/` | Single-line JSON logger on stderr with secret redaction |
| `src/diagnostics/` | Capability report (`advertised`/`observed`), connection observations, host elicitation helper, Node/Git prerequisite checks |
| `src/workspace/` | Target repository resolution and validation |
| `src/security/` | Path string checks (control characters) |
| `src/git/` | `git-runner.ts`: hardened, read-only, allowlisted Git |
| `src/scope/` | Git state parsing, eligibility, the path guard and safe reads (`path-policy.ts`), decoding and hashing, line ranges, scope engine, snapshots and narrowing |
| `src/intel/` | Git-enumerated inventory, rule discovery, framework/Nuxt detection, existing key index, key check, repository profile |
| `src/vue/` | Vue SFC parsing (`@vue/compiler-dom` `parse` only) |
| `src/extract/` | Extraction engine, HTML adapter (parse5), Vue adapter (`vue-sfc@1`), occurrence matching, extraction snapshots |
| `src/draft/` | Translation drafts: candidate evidence, deterministic proposal validation, revisioned store with same-session reservations |
| `src/brands/` | Frozen brand registry (single definition) |
| `src/payload/` | The single `bulkupsert` builder, tag model, endpoint model (owner default endpoint constant), plan fingerprint, payload plan store |
| `src/api/` | Contract evidence and gate P1–P8, destination policy, client (injected transport, one attempt), success-response parser, remote dimension (`NOT_CHECKED`), `http-transport.ts` |
| `src/review/` | Review sessions, optional review-only confirmation, single-use internal authorizations |
| `src/replace/` | Vue binding resolution, exact edit planner, rule-driven binding policy, replacement plan store, prerequisites gate R1–R6, `writer.ts` |
| `src/operation/` | Operation model and transition table, store and payload ledger, lifecycle helpers, value-free manifests, private state directory, in-process coordinator, executor, interrupted-operation detection, recovery inspection |
| `src/workflow/`, `src/prompts/` | Canonical workflow text and the single MCP prompt `localization` |
| `src/ui/` | The shared review page: markup and styles (`review-html.ts`), runtime (`review-view.ts`), pure state logic (`review-logic.ts`), shared helpers and the ext-apps bundle loader (`page-shared.ts`), browser bridge (`browser-bridge.ts`) |
| `src/browser/` | Local Browser Review transport: loopback listener (`review-server.ts`), request admission (`request-guard.ts`), bootstrap/session/capability store (`sessions.ts`), fixed default-browser launcher (`launch.ts`) |

**Exclusive owners.** Each concern below has exactly one implementation; enforced by `tests/integration/side-effects.test.ts` and `tests/integration/production-reachability.test.ts`.

| Concern | Sole owner |
|---|---|
| Git execution | `src/git/git-runner.ts` (the only other process launch: `src/browser/launch.ts`, loopback review URL only) |
| Repository path validation and reads | `src/scope/path-policy.ts` (`safeReadRepoFile`, `isInside`), with `src/security/paths.ts` |
| Payload generation | `src/payload/builder.ts` |
| API transport (outbound network) | `src/api/http-transport.ts` |
| API response verification | `src/api/bulkupsert-response.ts` |
| Review state | `src/review/session-store.ts` with the services in `src/tools/review.ts` |
| Browser listener and session authorization | `src/browser/review-server.ts`, `request-guard.ts`, `sessions.ts` |
| One-click orchestration | `src/tools/one-click.ts`, imported only by `src/tools/browser-review.ts` |
| Send and write execution | `src/operation/executor.ts` — the only caller of `sendBulkUpsert` and the only importer of the writer; imported only by `one-click.ts` (send + replace) and `tools/execution.ts` (manual-response recording) |
| Operation transitions | `src/operation/store.ts` `transition()` |
| Durable state | `src/operation/state-dir.ts` |
| Source writing | `src/replace/writer.ts` |

**Mutation entrypoints.** External side effects (an API request, a source write) start only from the browser `POST /api/review/execute` route of an EXECUTE session. The only other operation-recording entrypoint is `localization_record_manual_response`, which records a pasted response after a host dialog and never sends or writes source. State-directory writes happen only on behalf of these two. No MCP tool sends or writes source.

## 5. Main execution flow

| # | Step | Modules | Output |
|---|---|---|---|
| 1 | Resolve workspace | `workspace/` | Canonical repository root |
| 2 | Scan Git scope | `scope/`, `git/` | Immutable scope snapshot (`scopeId`): eligible files with exact changed ranges; excluded files with reasons |
| 3 | Discover repository | `intel/` | Immutable profile (`profileId`): rules with provenance and applicability, frameworks, key index, coverage |
| 4 | Extract | `extract/`, `vue/` | Immutable extraction (`extractionId`): candidates only from ADDED/MODIFIED occurrences inside one authorized range |
| 5 | Draft and proposals | `draft/` | Revisioned draft; the Turkish value is the candidate's displayed value; each agent proposal `LOCALLY_VALIDATED`, `REJECTED` or `UNRESOLVED` |
| 6 | Payload plan | `payload/`, `api/contract.ts` | Immutable plan: brands by registry id, tags, destination, exact JSON body, fingerprint, gate decision |
| 7 | Review | `review/`, `ui/`, `tools/review.ts`, `browser/` | Interactive review; edits create new draft revisions and plans; the source diff for the current plan is derived automatically (`replace/`) |
| 8a | Copy / export | `localization_get_operation_payload` | Exact retained JSON; operation `EXPORTED`; an independently submitted response may be pasted and recorded (never followed by a source replacement) |
| 8b | Send Request | `tools/browser-review.ts` → `tools/one-click.ts` → `operation/executor.ts` → `api/` | One POST of the exact reviewed JSON; response analysed against the exact payload |
| 9 | Automatic replacement | same one-click run → `replace/writer.ts` | Exact in-place edits of the bound source texts, only after a COMPLETE verified response |
| 10 | Inspection | `localization_get_operation_status`, `localization_inspect_recovery` | Lifecycle, per-record results, read-only file classification |

The canonical order is the `localization` prompt (`src/workflow/localization-workflow.ts`, also the source of the server-instruction summary). Tool contracts: [MCP_TOOL_CONTRACTS.md](MCP_TOOL_CONTRACTS.md).

## 6. Trust boundaries

| Party or input | Trust |
|---|---|
| Host Agent and every tool argument | Untrusted: may be mistaken or prompt-injected |
| Target repository content, including its rule files (`AGENTS.md`, `CLAUDE.md`, `.cursor/rules`, docs) | Untrusted data, parsed only, never executed; never relaxes an invariant |
| API responses | Untrusted data, verified against the exact payload |
| Owner config and destinations file | Trusted only when owned by the current user and not group/world-writable |
| Send Request click in an EXECUTE browser session | The developer's send-and-localize decision (ordinary local-user trust; not proof of a physical human) |
| Host dialogs (elicitation) | Used only to record a pasted response or the optional review confirmation; never authorize a send or write |

This repository's own contributor instructions (`AGENTS.md`, `CLAUDE.md`, `.cursor/rules/project.mdc`) govern development only; they are not read at runtime and grant no runtime authority. Details: [SECURITY_POLICY.md](SECURITY_POLICY.md).

## 7. State and persistence

All stores are in memory, bounded (configurable count and TTL), deep-frozen where immutable, and lost on restart. IDs are server-generated correlation handles, passed explicitly; there is no "latest" fallback, and unknown or expired IDs fail closed. Invalidation is sticky.

| Store | Module | Contents |
|---|---|---|
| Scopes | `scope/scope-store.ts` | Git scope snapshots |
| Profiles | `intel/profile.ts` | Repository profiles incl. key index digest |
| Extractions | `extract/store.ts` | Extraction snapshots and narrowed children |
| Drafts | `draft/store.ts` | Draft revisions, same-session reservations |
| Payload plans | `payload/plan-store.ts` | Plans with exact JSON; newer plans supersede older |
| Review sessions | `review/session-store.ts` | Boundary, current objects, selection, revisions, confirmation |
| Replacement plans | `replace/store.ts` | Fingerprinted source diffs |
| Operations | `operation/store.ts` | Frozen identity, exact retained payload, lifecycle, payload ledger |
| One-click runs | `tools/one-click-state.ts` | Per review session: progress and result, raw response and per-record checks for the browser |
| Browser sessions | `browser/sessions.ts` | Digests of bootstraps, session tokens and execution capabilities; access scope |
| Authorizations | `review/authorization.ts` | Internal single-use grants (60 s TTL) |

**Durable state.** Only when the owner sets `activation.stateDirectory: ENABLED`: value-free, checksummed operation records (`operation/manifest.ts`) and cross-process repository lock files in `<XDG_CONFIG_HOME or ~/.config>/localization-mcp/state` (`0700`/`0600`), written only by `state-dir.ts` (temp file → fsync → rename). `interrupted.ts` reads locks and records read-only and never deletes, steals, expires or releases a lock. Execution is refused without the state directory. Configuration: `config.json` in the same directory (`LOCALIZATION_MCP_CONFIG` overrides the path); an invalid configuration keeps the server up while every tool except health and capabilities refuses to run.

## 8. Native review and browser review

One server-owned review, two presentations, the same services (`openReviewSession`, `applyReviewUpdate`, `reviewState` in `src/tools/review.ts`) and the same page markup, styles and view script.

| | Native MCP Apps review | Local Browser Review |
|---|---|---|
| When | MCP Apps reported (advertised or observed) and sending is not enabled (`mutations.localizationApi` ≠ `"one-click"`) | Sending is enabled on this machine, or no MCP Apps (e.g. Claude Code), or on request when the native review did not appear |
| Opened by | `localization_open_review` | `localization_open_browser_review` |
| Bridge | Official ext-apps `App` in the host iframe | `browser-bridge.ts`: same-origin `fetch` to the listener routes |
| Can do | Edit, select, copy. Send Request hands the same review session to the browser | Edit, select, copy. EXECUTE sessions only: Send Request |

The native view never sends: inside MCP Apps no channel can be distinguished from the agent (visibility is not a security boundary, every app-callable tool is agent-callable).

**Listener lifecycle and sessions.** The listener (`review-server.ts`) starts lazily for a review with entries, binds `127.0.0.1` on an OS-assigned port, is `unref`'d, and stops when no session, pending link or execution needs it. Routes are exactly: page, session exchange, review state, review update, execute, close — exact Host, exact Origin for POST, JSON only, session header, bounded bodies, strict CSP, no external assets, no CORS, no cookies. Each link carries a single-use, short-lived bootstrap in the URL fragment, exchanged once for a tab-scoped session token. Sessions are `EXECUTE` (only from the bootstrap handed to the OS browser launcher; never in tool output or logs) or `REVIEW` (view-only link, returned to the agent only when the launched browser did not connect). Sessions expire (absolute and idle), are bounded (`review.browser.maxSessions`, default 6) and end with **Close review**. Security details: [SECURITY_POLICY.md](SECURITY_POLICY.md) §4.13.

## 9. API execution ownership

```
browser POST /api/review/execute → tools/browser-review.ts (consumes the EXECUTE session's single-use capability)
  → tools/one-click.ts → operation/executor.ts → api/client.ts → api/http-transport.ts
                                              └→ replace/writer.ts
```

One click authorizes (1) one POST of the exact reviewed JSON and (2) the automatic replacement of the bound source texts after a COMPLETE verified response (owner decision). A run proceeds in order:

1. **Click proof.** The capability is bound to `executionBinding` (`one-click-state.ts`: SHA-256 over review session ID, server revision, plan ID, plan fingerprint, plan body SHA-256, replacement plan ID, replacement fingerprint and endpoint); the service re-checks it against the current review state.
2. **Preflight** (`oneClickBlockers` in `tools/execution.ts`): review not stale; a current plan in Direct mode; no operation for the plan beyond `PREPARED`; direct-submission gate P1–P8 (`api/contract.ts`); usable writer policy (`IN_PLACE`); an `ELIGIBLE` source diff — so predictable replacement blockers disable Send Request before anything is sent; payload bytes not already exported or submitted.
3. **Full revalidation** of the payload plan and the source diff.
4. **Operation** (`PREPARED`, reused or created).
5. **Submission** (`submitDirect`): gate re-evaluated, bound destination, payload ledger, repository locks (in-process coordinator plus a cross-process lock file keyed by the Git common directory; never stolen or expired), an internal single-use `API_SUBMISSION` authorization, a write-ahead record, then exactly one attempt.

Transport (`http-transport.ts`): DNS resolved once and pinned; metadata, link-local, unspecified, multicast and loopback addresses refused (`allowLoopback` is test-only); no proxy, keep-alive or redirects; bounded response; errors before connect are `BEFORE_SEND`. The only parser of the documented success response is `bulkupsert-response.ts`; complete means exactly one returned record per key × tenant × store with matching values. No remote lookup or read-back exists. Contract: [API_CONTRACT.md](API_CONTRACT.md).

## 10. Source replacement ownership

Only when the submission outcome is `CONFIRMED` does the same run call `replaceSource`: bound diff, `ELIGIBLE`, writer policy, locks, a **fresh** revalidation of the source diff (a developer edit during the request blocks the stale replacement; the API result is kept and nothing is re-sent), an internal single-use `SOURCE_REPLACEMENT` authorization, a write-ahead record, then the writer once.

Plans come from a current payload plan and server-owned evidence; every edit is an exact span with its expected original slice (no AST reprinting or formatting). Only the documented binding/import addition inside an existing `<script setup>` may lie outside an authorized range; repository rules can only select among safe bindings or block (`binding-rules.ts`). The writer writes `IN_PLACE` only (same inode, metadata kept, `O_NOFOLLOW`, never creating files, fsync and read-back per file), stops at the first failure and reports every file's outcome. `ATOMIC_SAME_DIRECTORY` is refused before any change. The server never runs the repository's formatter, linter or tests. Policy: [REPLACEMENT_POLICY.md](REPLACEMENT_POLICY.md).

## 11. Dependency direction and prohibited coupling

Current direction (directory level, from the imports):

```
server ──► tools ──► operation ──► api, replace, review, scope
                 ├─► review ──► payload, scope, diagnostics
                 ├─► draft ──► extract, intel, payload, scope, git
                 ├─► extract ──► intel, scope, vue, git
                 ├─► intel ──► scope, vue, git, security
                 ├─► payload ──► brands, scope (type-only: api)
                 ├─► browser ──► logging          ui ──► payload
                 ├─► diagnostics ──► workspace, git
                 └─► workspace ──► git, security      config ──► logging, security
api ──► payload (endpoint)        scope ──► git, security        git, brands, logging, vue, workflow: no internal imports
```

Prohibited:

- Anything except `src/server/` importing `src/tools/`; anything except `src/tools/browser-review.ts` importing `one-click.ts`; anything except `one-click.ts` and `tools/execution.ts` importing the executor; anything except the executor importing the writer or calling `sendBulkUpsert`.
- Network, process, write or Git primitives outside their owner modules (§4).
- `src/ui/` or `src/browser/` containing business rules, payload serialization or a second review backend.
- A second key index, payload builder, brand table or response parser.

Known coupling: `payload/plan-store.ts` imports types from `api/` while `api/destination.ts` imports `payload/endpoint.ts` (type-only cycle; no runtime cycle).

## 12. Error and recovery model

- Tools fail with typed error codes (`src/errors.ts`, [MCP_TOOL_CONTRACTS.md](MCP_TOOL_CONTRACTS.md) §1.1); unknown or expired IDs and stale evidence fail closed.
- Operation states (`src/operation/model.ts`) change only via `store.transition()` with typed server-produced evidence. Terminal: `COMPLETED`, `RECOVERY_REQUIRED`, `BLOCKED`, `STALE`, `CANCELLED`.

| From | To (evidence) |
|---|---|
| `PREPARED` | `EXPORTED` (exact JSON returned) · `SUBMISSION_IN_PROGRESS` (API authorization consumed) · `STALE` · `BLOCKED` · `CANCELLED` |
| `EXPORTED` | `MANUAL_RESPONSE_CONFIRMED` / `REMOTE_PARTIAL` (pasted response analysed + host-confirmed) · `CANCELLED` |
| `SUBMISSION_IN_PROGRESS` | `DIRECT_RESPONSE_CONFIRMED` (complete) · `REMOTE_PARTIAL` (incomplete) · `REMOTE_OUTCOME_UNKNOWN` (non-success, malformed, timeout, redirect, interruption) · `BLOCKED` (not sent) |
| `REMOTE_OUTCOME_UNKNOWN` | `MANUAL_RESPONSE_CONFIRMED` / `REMOTE_PARTIAL` (pasted response after an independent resubmission) |
| `REMOTE_PARTIAL` | `MANUAL_RESPONSE_CONFIRMED` |
| `DIRECT_RESPONSE_CONFIRMED` | `REPLACEMENT_IN_PROGRESS` (within the same one-click run) |
| `MANUAL_RESPONSE_CONFIRMED` | none: a pasted response is owner-provided evidence only and never leads to source replacement |
| `REPLACEMENT_IN_PROGRESS` | `COMPLETED` · `RECOVERY_REQUIRED` (partial write or interruption) · `BLOCKED` (failed before any write) |

A successful run moves `PREPARED` → `SUBMISSION_IN_PROGRESS` → `DIRECT_RESPONSE_CONFIRMED` → `REPLACEMENT_IN_PROGRESS` → `COMPLETED`. `DIRECT_RESPONSE_CONFIRMED` is the only state that leads to `REPLACEMENT_IN_PROGRESS`; the replacement gate (R3) and the executor also refuse a replacement after `MANUAL_RESPONSE_CONFIRMED`. Each `*_IN_PROGRESS` state is entered at most once per operation. The one-click run state (`VALIDATING`, `SENDING`, `LOCALIZING`, `COMPLETED`, `FAILED`, `UNKNOWN_REMOTE`, `API_OK_SOURCE_NOT_CHANGED`, `RECOVERY_REQUIRED`) is in memory; the operation record remains authoritative.

- Nothing is retried, rolled back, repaired or recovered with Git. API submission and source replacement are **not** an atomic transaction.
- Interrupted runs of earlier processes are detected read-only (`interrupted.ts`) and block Send Request for that repository until the owner inspects them with `localization_inspect_recovery` and follows [OPERATIONS.md](OPERATIONS.md) §F. Recovery is inspection only (`recovery.ts`); there is no preimage backup.

## 13. Distribution model

- Installation directory: a source checkout or an extracted local `pnpm pack` archive ([INSTALLATION.md](INSTALLATION.md)); one directory per version. The archive content is fixed by `package.json` `files` and checked by `tests/integration/package-install.test.ts`: compiled `dist/**/*.js`, the lockfile, print-only helpers, two examples, README, INSTALLATION, OPERATIONS, notices and README images. No sources, tests or source maps ship.
- The IDE registration (printed by `scripts/cursor-config.mjs` / `scripts/claude-code-config.mjs`) points to `dist/index.js` with the absolute Node path. Updates are manual: a rebuild or new version does not update a running process; `localization_health` reports `staleProcess` until the IDE restarts the server.
- The package is private and unpublished. Future central distribution through the company's Bitbucket and an internal registry keeps the local runtime ([CONTRIBUTING.md](../CONTRIBUTING.md), "Distribution model"); automatic updates, update checks, runtime downloads and launchers are excluded.

## 14. Permanent architectural decisions

Owner decisions that only the owner can change ([AGENTS.md](../AGENTS.md) §3, §8):

- Local stdio server, macOS only, no hosted components, no server-side AI.
- Explicit workspace resolution; never `process.cwd()`.
- Mutation scope = net Git changes against HEAD; read-only, hardened Git; no Git mutation.
- Occurrence-level extraction; no value deduplication; new keys only; Turkish value from the source; agent proposes, server validates; `UNBOUNDED_DYNAMIC_KEY_POLICY = WARN_ONLY`.
- Single payload builder; frozen brand registry with `(tenantId, storeId)` identity; no default brand; `bulkupsert` upsert, `lastModifiedId` 0, no remote lookup.
- One Send Request click authorizes one POST and the automatic replacement after a complete verified response; no further confirmation; no agent-callable send or write tool.
- Exact-span `IN_PLACE` writes only; no rollback, retry or automatic recovery; inspection-only recovery; locks never stolen.
- Loopback browser review with REVIEW/EXECUTE session separation; ordinary local-user trust model.
- Exactly one MCP prompt; no Skills, rules or commands required in consumer repositories.

## 15. Known limitations

- The real API's two-language success response, error schema, partial-success and timeout semantics are unknown ([API_CONTRACT.md](API_CONTRACT.md) §9). Remote key existence is never checked; upsert can overwrite remote records.
- Extraction covers HTML and Vue SFC templates only; script literals and unsupported patterns are reported as PARTIAL coverage, never extracted ([EXTRACTION_POLICY.md](EXTRACTION_POLICY.md) §10).
- The key index is local and pattern-based; dynamic keys reduce certainty ([REPOSITORY_INTELLIGENCE.md](REPOSITORY_INTELLIGENCE.md) §14).
- Filesystem races by a same-user process are detected, not prevented; no preimage backup; IN_PLACE writes can tear on a crash ([SECURITY_POLICY.md](SECURITY_POLICY.md) §6).
- In-memory state (reviews, browser sessions, one-click progress, the payload ledger) is lost on restart.
- Real IDE GUI behaviour is not human-verified; Atlas compatibility is unverified ([TESTING.md](TESTING.md) §2).

## 16. Detailed contracts

| Topic | Document |
|---|---|
| Invariants, requirements, acceptance criteria | [PROJECT_REQUIREMENTS.md](PROJECT_REQUIREMENTS.md) |
| Security model, controls, test guards | [SECURITY_POLICY.md](SECURITY_POLICY.md) |
| Localization API and brand registry | [API_CONTRACT.md](API_CONTRACT.md) |
| MCP tools, prompt, resource | [MCP_TOOL_CONTRACTS.md](MCP_TOOL_CONTRACTS.md) |
| Git scope | [GIT_SCOPE_POLICY.md](GIT_SCOPE_POLICY.md) |
| Extraction | [EXTRACTION_POLICY.md](EXTRACTION_POLICY.md) |
| Repository intelligence and key index | [REPOSITORY_INTELLIGENCE.md](REPOSITORY_INTELLIGENCE.md) |
| Key and translation drafts | [KEY_TRANSLATION_POLICY.md](KEY_TRANSLATION_POLICY.md) |
| Source replacement and writer | [REPLACEMENT_POLICY.md](REPLACEMENT_POLICY.md) |
| Review UI | [UI_SPECIFICATION.md](UI_SPECIFICATION.md) |
| Installation | [INSTALLATION.md](INSTALLATION.md) |
| Operations and recovery | [OPERATIONS.md](OPERATIONS.md) |
| Testing and acceptance | [TESTING.md](TESTING.md) |
