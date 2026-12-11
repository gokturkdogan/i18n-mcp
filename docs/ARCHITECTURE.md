# Architecture — Localization MCP

| Field | Value |
|---|---|
| Scope | Current architecture of the server (version 0.12.0) |
| Requirements | `PROJECT_REQUIREMENTS.md` (INV/REQ/AC IDs) |
| Detailed policies | `GIT_SCOPE_POLICY.md`, `REPOSITORY_INTELLIGENCE.md`, `EXTRACTION_POLICY.md`, `KEY_TRANSLATION_POLICY.md`, `API_CONTRACT.md`, `REPLACEMENT_POLICY.md`, `SECURITY_POLICY.md`, `BRAND_REGISTRY.md` |
| Interfaces | `MCP_TOOL_CONTRACTS.md` (tools), `UI_SPECIFICATION.md` (review view) |

## 1. What it is

A local Node.js MCP server that Cursor starts over stdio. It finds newly added or modified static user-facing text (HTML and Vue SFC) in the developer's current Git changes, lets the Cursor Agent propose keys and English values, validates everything deterministically, shows an interactive review, and — only after one Send Request click in the server-launched browser review — sends the `bulkupsert` request once and, after a complete verified response, replaces the source text automatically.

macOS is the only officially supported operating system; Windows and Linux are out of scope (existing fail-closed behavior there is kept, not claimed as support).

Architectural drivers:

1. **Deterministic server, generative agent.** The agent proposes keys and English; the server never contacts an AI or translation service and trusts nothing the agent says (INV-011).
2. **Server-owned evidence.** Every step consumes immutable, fingerprinted server objects by ID (scope → profile → extraction → draft → plan → operation). Callers never supply paths, ranges, payloads, states or approvals.
3. **Read widely, write narrowly.** Repository-wide reads for rules and keys; writes only inside the exact authorized ranges of a Git scope snapshot (INV-003).
4. **Human authorization comes from a channel the agent cannot call.** Sending and source replacement start only from a Send Request click in a browser session the server launched itself, consuming a single-use capability bound to the exact reviewed plan; no MCP tool sends or writes. Tool arguments, agent statements, host dialogs and MCP Apps visibility never authorize a send or write (INV-006…008).
5. **Fail closed.** If a safety condition cannot be established, refuse and report.

## 2. System context

```
 Developer ──(chat / native review)──► Cursor (Agent + MCP client)
     │                                      │ stdio
     │ review + Send Request                ▼
     └──► Default browser ──HTTP──► ┌──────────────────────────────────────────┐
          (launched by the server)  │ Localization MCP (one process per session)│
                     127.0.0.1 only │  loopback review listener; in-memory      │
                                    │  stores; private state dir (records+locks)│
                                    └──────┬───────────────┬───────────────┬────┘
              read-only allowlisted git    │  in-place     │               │ one HTTP POST per
              + guarded file reads         │  writes, exact│               │ Send Request click
                                           ▼  ranges only  ▼               ▼
                                  Target repository (Git working tree)    Localization API
```

Trust boundaries (`SECURITY_POLICY.md`): the agent, repository content, rule documents and API responses are untrusted data; the developer's send-and-localize decision is the Send Request click in a server-launched browser session (a pasted manual response is confirmed in a host dialog); the API is an external system whose error semantics are partly unknown (`API_CONTRACT.md`).

## 3. Module map

Plain TypeScript modules with narrow function interfaces; no DI framework, plugin loader or event bus (INV-010).

| Directory | Responsibility |
|---|---|
| `src/index.ts` | stdio entry: logger, config load, Node prerequisite check, server start/shutdown |
| `src/server/` | `create-server.ts`: builds all stores, opens the state directory if the owner enabled it, registers tools, the prompt and the review resource; server instructions |
| `src/config/` | Strict config schema (unknown keys rejected) and loader; owner activation policy |
| `src/logging/` | Structured single-line JSON logger on stderr with secret redaction (stdout is the MCP protocol) |
| `src/diagnostics/` | Capability report (`advertised`/`observed`, never `verified`), connection observations, host elicitation helper, Node/Git prerequisite checks |
| `src/workspace/` | Target repository resolution and validation |
| `src/security/` | Path string checks (control characters) |
| `src/git/` | `git-runner.ts`: the only process spawner — hardened, read-only, allowlisted Git |
| `src/scope/` | Git state parsing, file eligibility and safe reads (path guard), decoding/hashing, line ranges, scope engine, scope snapshots and narrowing |
| `src/intel/` | Git-enumerated inventory, rule discovery, framework/Nuxt detection, existing key index, key check, repository profile |
| `src/vue/` | Vue SFC parsing (`@vue/compiler-dom` `parse` only) |
| `src/extract/` | Extraction engine, HTML adapter (parse5), Vue adapter (`vue-sfc@1`), occurrence matching, extraction snapshots |
| `src/draft/` | Translation drafts: candidate evidence, deterministic proposal validation, revisioned store with same-session key reservations |
| `src/brands/` | Frozen brand registry (single definition) |
| `src/payload/` | The single `bulkupsert` builder, tag model, endpoint model (owner default endpoint constant), plan fingerprint, payload plan store |
| `src/api/` | Contract evidence and gate P1–P8, destination policy, client (injected transport, one attempt), success-response parser, remote dimension (`NOT_CHECKED`), `http-transport.ts` (the only network module) |
| `src/review/` | Review sessions, optional review-only confirmation (binding digest, host dialog), single-use internal execution authorizations |
| `src/replace/` | Vue binding resolution, exact edit planner, rule-driven binding policy, replacement plan store, gate R1–R6, `writer.ts` (the only repository write module) |
| `src/operation/` | Operation model/transition table, store and payload ledger, lifecycle helpers, recovery manifests, private state directory, coordinator (in-process locks), executor, recovery inspection |
| `src/workflow/`, `src/prompts/` | Canonical workflow text and the single MCP prompt `localization` |
| `src/ui/` | The shared compact review page: MCP Apps variant (official App bundle) and Local Browser Review variant (`browser-bridge.ts`) |
| `src/browser/` | Local Browser Review transport: loopback listener (`review-server.ts`), request admission (`request-guard.ts`), bootstrap/session/execution-capability store (`sessions.ts`), fixed default-browser launcher (`launch.ts`) |
| `src/tools/` | MCP tool registration (one file per area); `tool-info.ts` lists the 34 tools. Also the one-click execution service (`one-click.ts`, `one-click-state.ts`) and the browser review adapter (`browser-review.ts`) |

## 4. MCP surface

- **34 tools** (`src/tools/tool-info.ts`); contracts in `MCP_TOOL_CONTRACTS.md`. Every input schema is strict; no tool accepts an approval flag, state, success claim, path, range, URL, body or command. **No tool sends an API request or writes a source file**: both happen only through Send Request in the browser review (§6).

| Area | Tools |
|---|---|
| Diagnostics | `localization_health`, `localization_get_capabilities`, `localization_probe_workspace` |
| Git scope | `localization_scan_git_scope`, `_get_git_scope`, `_validate_git_scope`, `_narrow_git_scope` |
| Repository intelligence | `localization_discover_repository`, `_get_repository_profile`, `_check_existing_keys`, `_validate_repository_profile` |
| Extraction | `localization_extract_static_texts`, `_get_extraction`, `_validate_extraction`, `_narrow_extraction` |
| Drafts | `localization_prepare_translation_draft`, `_propose_translations`, `_get_translation_draft`, `_validate_translation_draft` |
| Payload plans | `localization_prepare_payload_plan`, `_get_payload_plan`, `_validate_payload_plan` |
| Review | `localization_open_review` (model+app), `localization_update_review` (app), `localization_confirm_review` (model+app; optional, review-only, not part of the normal flow or UI), `localization_open_browser_review` (model+app) |
| Source diff | `localization_prepare_source_diff`, `_get_source_diff`, `_validate_source_diff` |
| Operations | `localization_prepare_operation`, `_get_operation_status`, `_get_operation_payload`, `_inspect_recovery` |
| Manual response | `localization_record_manual_response` (model+app; host dialog; records a pasted response only — sends nothing, writes nothing) |

Superseded by the owner's one-click decision: `localization_execute_api_submission` and `localization_execute_source_replacement` were removed.

- **One prompt** `localization` (no arguments), built from `src/workflow/localization-workflow.ts`, which is also the source of the workflow summary in the server instructions. `prompts/list`/`prompts/get` are side-effect free; the prompt covers preparation and review only.
- **One MCP Apps resource** `ui://localization-mcp/review` and the same page as a Local Browser Review (see §7).
- **Health** reports server identity, build identity (`buildId` = first 12 hex chars of SHA-256 over the loaded code tree, plus a `staleProcess` warning when the build on disk differs), Node/Git prerequisites, configuration status, registered tool count and the owner activation policy. `mutations.localizationApi` and `mutations.sourceReplacement` are `"one-click"` when the configuration is valid, the state directory is open and the writer policy is usable (`IN_PLACE`), otherwise `"disabled"`.
- **Capabilities**: `advertised` = the client declared it; `observed` = protocol evidence on this connection (MCP Apps: reads of the review resource; roots: a `roots/list` result). The server never reports `verified`.
- Tool visibility (`_meta.ui.visibility`) is never a security boundary: app-callable tools are agent-callable, so every tool enforces state, integrity and scope itself, and no tool can send or write.

## 5. End-to-end lifecycle

| # | Step | Tools / modules | Output |
|---|---|---|---|
| 1 | Resolve workspace | `workspace-probe.ts` | Canonical repository root |
| 2 | Scan Git scope | `scope/` + `git-runner.ts` | Immutable scope snapshot (`scopeId`): eligible files with exact changed ranges; excluded files with reasons |
| 3 | Discover repository | `intel/` | Immutable profile (`profileId`): rules with provenance/applicability, frameworks, key index, coverage |
| 4 | Extract | `extract/` | Immutable extraction (`extractionId`): candidates only from ADDED/MODIFIED occurrences inside one authorized range |
| 5 | Draft | `draft/` | Revisioned draft; Turkish value is the candidate's displayed value |
| 6 | Proposals | Agent → `localization_propose_translations` | Each entry `LOCALLY_VALIDATED`, `REJECTED` or `UNRESOLVED` (`KEY_TRANSLATION_POLICY.md`) |
| 7 | Payload plan | `payload/` | Immutable plan from a `LOCALLY_VALIDATED` draft: brands by registry id, tags, mode, destination, exact JSON body, fingerprint, gate decision |
| 8 | Review | `review/`, `ui/`, `tools/review.ts` | Interactive review; edits create new draft revisions/plans; the review derives the source diff for its current plan automatically |
| 9a | Manual export | `localization_get_operation_payload` | Exact retained JSON; operation `EXPORTED`; the developer submits it independently and may paste the response (`localization_record_manual_response`, host-confirmed; records only, never followed by a source replacement) |
| 9b | Send Request (one click) | browser review → `tools/one-click.ts` → `operation/executor.ts` | One POST of the exact reviewed JSON; response analysed against the exact payload |
| 10 | Automatic replacement | same one-click run | Exact in-place edits of the bound source texts, only after a COMPLETE verified response |
| 11 | Inspection | `localization_get_operation_status`, `localization_inspect_recovery` | Lifecycle, per-record results, read-only file classification |

Key properties along the chain:

- **Workspace** (`src/workspace/workspace-probe.ts`): sources are the `workspacePath` argument, `LOCALIZATION_MCP_WORKSPACE`, and MCP roots. Explicit sources must be valid (no silent fallback) and agree; an explicit repository must be one of the host's roots when roots are available; several roots require an explicit choice. `process.cwd()` is never a source. Optional `workspace.allowedRoots` narrows further.
- **Scope**: exact UTF-16 ranges into decoded text (BOM excluded); excluded files (incl. `RANGES_UNRESOLVED`, `AMBIGUOUS_RENAME`) are never targets; narrowing only removes (`GIT_SCOPE_POLICY.md`).
- **Profile**: files enumerated from Git, parsed as data only (TypeScript parser, JSON, restricted frontmatter), never executed. Key recognition: i18next family, next-intl, ngx-translate, vue-i18n (incl. evidence-gated Nuxt auto-imports). Dynamic keys become patterns; `NOT_FOUND_IN_REPOSITORY_INDEX` is never global uniqueness; `UNCERTAIN` counts as unavailable. Profiles never alter a scope (`REPOSITORY_INTELLIGENCE.md`).
- **Extraction**: never deduplicates by value; uncertainty is never a candidate; script blocks are never extraction sources; existing localized expressions are never candidates (`EXTRACTION_POLICY.md`).
- **Validation**: reuses the profile's `checkKey` (no second key index), HEAD-version key evidence, duplicates and same-session reservations; unbounded dynamic-pattern overlaps warn (`WARN_ONLY`), everything else listed in `KEY_TRANSLATION_POLICY.md` blocks. Nothing is renamed, suffixed or force-accepted.
- **Payload**: `src/payload/builder.ts` is the only generator — one record per entry × brand, brands in registry order, `lastModifiedId` 0, keys/values/tags never rewritten. Any execution-relevant change, including only the endpoint, changes the fingerprint (`plan-identity.ts`). The fingerprint identifies; it never authorizes.
- **Destinations** (`src/api/destination.ts`, `src/payload/endpoint.ts`): entered ≠ syntax-valid ≠ allowlisted ≠ approved. Allowlisted means the owner default endpoint (compiled-in constant in `src/payload/endpoint.ts`) or an entry of the owner-controlled `authorized-destinations.json` in the user config directory (owner-owned, not group/world-writable, strict schema). Approval exists only per execution: the Send Request click, whose binding includes the endpoint. Endpoint handling outside the transport is syntax-only.

## 6. Execution

### 6.1 Path and preconditions

```
browser POST /api/review/execute → src/tools/browser-review.ts (consumes the click capability)
  → src/tools/one-click.ts → src/operation/executor.ts → src/api/client.ts → src/api/http-transport.ts
                                                     └→ src/replace/writer.ts
```

The owner decided that **one Send Request click authorizes both** (1) one POST of the exact reviewed JSON and (2) the automatic replacement of the bound source texts after a COMPLETE verified success response. There is no review-confirmation dialog, API dialog, replacement dialog or button, code or checkbox on this path. Superseded by the owner's one-click decision: the host-dialog execution tools were removed, and the execution-host gate no longer exists (`activation.executionHosts` is still accepted in the config but ignored with a warning).

`executor.ts` is the only caller of `sendBulkUpsert` and the only importer of the writer. Its importers are `tools/one-click.ts` (send + replacement) and `tools/execution.ts` (manual-response recording only); `one-click.ts` is imported only by `tools/browser-review.ts` (enforced by `tests/integration/production-reachability.test.ts` and `side-effects.test.ts`). A one-click run (`startOneClick` → `execute`) proceeds in order:

1. **Click proof** — the browser route accepts only an EXECUTE browser session (§7.1) that consumes its single-use execution capability; the capability is bound to `executionBinding` (`one-click-state.ts`: SHA-256 over review session ID, server revision, plan ID, plan fingerprint, plan body SHA-256, replacement plan ID, replacement fingerprint and endpoint). The service re-checks that binding against the current review state.
2. **Preflight before anything is sent** (`oneClickBlockers` in `tools/execution.ts`): review not stale; a current plan in Direct mode; no operation for the plan beyond `PREPARED`; direct-submission gate P1–P8 (`src/api/contract.ts`: current plan, evidence, reservations, no local conflicts, owner contract, allowlisted destination and authorized transport, durable records, verified body); a usable writer policy (`IN_PLACE`); a source diff that exists and is `ELIGIBLE` — so predictable replacement blockers disable Send Request instead of surfacing after sending; payload bytes not already exported or submitted.
3. **Full revalidation** of the payload plan and the source diff.
4. **Operation** — the existing `PREPARED` operation bound to the same diff is reused, otherwise one is created (`createOperationRecord`).
5. **API submission** (`submitDirect`): gate blockers re-evaluated, destination equal to the operation's bound destination, payload ledger, repository locks (in-process coordinator plus a cross-process lock file in the state directory, keyed by the Git common directory; never stolen or expired), revalidation, an internal single-use `API_SUBMISSION` authorization granted and consumed immediately (`src/review/authorization.ts`; the executor's confirmation step returns accepted because the click already authorized it), a write-ahead record, then exactly one attempt.
6. **Source replacement** (`replaceSource`), only when the outcome is `CONFIRMED`: bound diff, `ELIGIBLE`, writer policy, locks, a **fresh** revalidation of the source diff (a developer edit during the request blocks the stale replacement; the API result is kept and nothing is re-sent), an internal single-use `SOURCE_REPLACEMENT` authorization, a write-ahead record, then the `IN_PLACE` writer once.

Owner policy: `activation.stateDirectory` and `activation.sourceWriter` in the owner config (both default `DISABLED`; honoured only when the config file is owned by the current user and not group/world-writable; never a tool input). Nothing is retried, rolled back or recovered with Git.

**Run model.** The run is server-owned: it continues when the browser tab closes and is never restarted automatically. Progress and result are kept in memory per review session (`one-click-state.ts`) with statuses `VALIDATING`, `SENDING`, `LOCALIZING`, `COMPLETED`, `FAILED`, `UNKNOWN_REMOTE`, `API_OK_SOURCE_NOT_CHANGED`, `RECOVERY_REQUIRED`, exposed in the review state field `execution` (no secrets, no values). The raw response and per-record checks are delivered only to the browser page. While a run is active, review updates are refused (`EXECUTION_IN_PROGRESS`), a second click is refused, and the listener is not stopped. The operation record remains authoritative.

### 6.2 API submission

- Owner contract (`API_CONTRACT.md`): POST, headers `accept: */*` and `Content-Type: application/json` only, no authentication, upsert semantics, `lastModifiedId` 0. Plain HTTP only for the owner default endpoint or a destinations-file entry with `allowInsecureHttp: true`.
- `http-transport.ts` (built-in `http`/`https`): DNS resolved once and pinned; metadata, link-local, unspecified, multicast and loopback addresses refused (`allowLoopback` is test-only, never set in `src/`); no proxy, no keep-alive, no redirects, bounded response, one attempt. Errors before connect are `BEFORE_SEND` (provably nothing sent).
- `src/api/bulkupsert-response.ts` is the only parser of the documented success response `{ data: { upsertedDataList }, isSuccess: true }`. Complete = exactly one returned record per key × tenant × store with matching values; anything else is `INCOMPLETE`, `NOT_SUCCESS` or `MALFORMED`, never success. No remote lookup or read-back exists; remote key verification is always `NOT_CHECKED`.

### 6.3 Source replacement

`REPLACEMENT_POLICY.md` is authoritative. Plans come from a current payload plan and server-owned evidence; every edit is an exact span with its expected original slice, assembled from original slices (no AST reprinting or formatting). Only the binding/import addition inside an existing `<script setup>` may lie outside an authorized range. Repository rules can only select among safe bindings or block (`binding-rules.ts`). The writer writes `IN_PLACE` only (same inode, metadata kept), with `O_NOFOLLOW`, never creating files, fsync and read-back verification per file; it stops at the first failure and reports every file's outcome. `ATOMIC_SAME_DIRECTORY` is refused before any change. The server never runs the repository's formatter, linter or tests.

### 6.4 Operation states

States (`src/operation/model.ts`); changes only via `store.transition()` with typed server-produced evidence. Terminal: `COMPLETED`, `RECOVERY_REQUIRED`, `BLOCKED`, `STALE`, `CANCELLED`.

| From | To (evidence) |
|---|---|
| `PREPARED` | `EXPORTED` (exact JSON returned) · `SUBMISSION_IN_PROGRESS` (API authorization consumed) · `STALE` · `BLOCKED` · `CANCELLED` |
| `EXPORTED` | `MANUAL_RESPONSE_CONFIRMED` / `REMOTE_PARTIAL` (pasted response analysed + host-confirmed) · `CANCELLED` |
| `SUBMISSION_IN_PROGRESS` | `DIRECT_RESPONSE_CONFIRMED` (complete) · `REMOTE_PARTIAL` (incomplete) · `REMOTE_OUTCOME_UNKNOWN` (non-success, malformed, timeout, redirect, interruption) · `BLOCKED` (not sent) |
| `REMOTE_OUTCOME_UNKNOWN` | `MANUAL_RESPONSE_CONFIRMED` / `REMOTE_PARTIAL` (pasted response after an independent resubmission) |
| `REMOTE_PARTIAL` | `MANUAL_RESPONSE_CONFIRMED` |
| `DIRECT_RESPONSE_CONFIRMED` | `REPLACEMENT_IN_PROGRESS` (replacement authorization consumed, within the same one-click run) |
| `REPLACEMENT_IN_PROGRESS` | `COMPLETED` · `RECOVERY_REQUIRED` (partial write or interruption) · `BLOCKED` (failed before any write) |

A one-click run moves `PREPARED` → `SUBMISSION_IN_PROGRESS` → `DIRECT_RESPONSE_CONFIRMED` → `REPLACEMENT_IN_PROGRESS` → `COMPLETED` on success. The transition table (`model.ts`) still permits `MANUAL_RESPONSE_CONFIRMED` → `REPLACEMENT_IN_PROGRESS`, but nothing starts it: there is no path that replaces source after a pasted response. `EXPORTED` never leads to a direct submission and never becomes `STALE`. Each `*_IN_PROGRESS` state is entered at most once per operation. Stale source evidence after a confirmed response blocks only the replacement; the API result and JSON are kept. Per-record results use `RECORD_STATES` (e.g. `CONFIRMED`, `MISSING_IN_RESPONSE`, `VALUE_MISMATCH`, `LANGUAGE_NOT_RETURNED`).

Recovery is inspection only (`src/operation/recovery.ts`): files are classified from fresh evidence through the path guard; there is no preimage backup and no restore.

## 7. Review view

- Resource `ui://localization-mcp/review`, built by `src/ui/review-html.ts` from `review-view.ts` (browser script), `review-logic.ts` (pure, unit-tested reducer) and `page-shared.ts` (inlined official ext-apps `App` bundle loader, base stylesheet, shared helpers). Tested functions are inlined via `Function.prototype.toString()`, so the tested code is the code the page runs. No external resources, no network requests; all repository- and response-derived values are rendered as text.
- State is server-owned (`src/review/session-store.ts`): the view sends validated changes with strictly increasing request revisions (never Turkish values, paths, payloads or approval fields); stale or out-of-order results are rejected. Narrowing stays inside the original candidate boundary.
- Compact layout: keys/TR/EN, stores, tags, JSON + Copy, collapsed API settings, Send Request. Edits are validated automatically; no JSON is exportable while an edit is unvalidated. Copy is clipboard only.
- **Send Request** is one action. In the browser review (EXECUTE session) one click posts the single-use capability for the plan on screen; the server sends the exact JSON once and, after a complete verified response, localizes the source texts automatically (§6.1). The page then shows the server-owned progress and result (`execution`), the raw response and per-record checks. Send Request is disabled, with a reason, whenever a preflight blocker exists (e.g. an occurrence that cannot be replaced: untick it to send the rest).
- **Review confirmation** (`localization_confirm_review`, `src/review/confirmation.ts`) still exists as an optional, review-only tool; it is not part of the normal flow or the UI. It fully revalidates and freezes the current plan, computes a binding digest (review code = first 8 hex chars) and asks the host for a form elicitation. It never grants execution (`executionAuthorization: NOT_GRANTED`), is invalidated by any change (including endpoint-only), expires (`review.confirmationTtlMs`) and is never retried automatically.

### 7.1 Hybrid presentation

The same server-owned review is presented in one of two ways; both use the same services in `src/tools/review.ts` (`openReviewSession`, `applyReviewUpdate`, `reviewState`) and the same page markup, styles and view script.

| | Native MCP Apps review | Local Browser Review |
|---|---|---|
| When | MCP Apps reported (advertised or observed) and health does not report sending as `"one-click"` | Health reports `mutations.localizationApi: "one-click"` (sending enabled on this machine), or no MCP Apps (e.g. Claude Code in any IDE or the terminal), or on request when the native review did not appear |
| Opened by | `localization_open_review` | `localization_open_browser_review` (`draftId` + `draftRevision`, or `reviewSessionId` to reopen) |
| Bridge | Official ext-apps `App` (host iframe) | `browser-bridge.ts`: same-origin `fetch` to five narrow endpoints |
| Can do | Edit, select, copy. Send Request hands the same review session to the browser (`localization_open_browser_review { reviewSessionId }`); the developer clicks Send Request there | Edit keys/English, select stores/tags, copy the exact JSON. EXECUTE sessions only: Send Request (send + automatic replacement). Never records pasted responses |

Selection uses capabilities and the health policy, never the client's name. The canonical workflow chooses the presentation; prompt retrieval starts nothing.

**Why the native review does not send.** A channel the agent cannot imitate cannot be established inside MCP Apps: visibility is not a security boundary, every app-callable tool is agent-callable, and the one-click path uses no dialogs. The native view therefore only hands off to the browser.

**Browser lifecycle.** The listener starts lazily (only for a review with entries), binds `127.0.0.1` on an OS-assigned port, is `unref`'d, and stops when no browser session or pending link needs it and no execution is running. Each link carries a single-use, short-lived bootstrap capability in the URL fragment. The page removes the fragment immediately and exchanges the bootstrap once for a session token kept in `sessionStorage` (origin- and tab-scoped) and sent in a custom header. Sessions have scope `EXECUTE` (created only from the bootstrap passed solely to the OS browser launcher; never in tool output or logs) or `REVIEW` (view-only link, returned to the agent only when the launched browser did not connect). Sessions are bound to one review session, expire (absolute and idle; `review.browser.*`), are bounded in number (`review.browser.maxSessions`, default 6; an expired session is swept before the limit applies; at the limit a new link of the SAME review replaces that review's least recently seen session — never another review's, never an execution-capable one by a view-only link, never while that review's execution runs) and end with **Close review**. The open tool reports `browserOpen` (connected, launched but not yet connected, already pending — never launched twice —, launch failed, session limit). Everything is in memory and disappears with the process. Security details: `SECURITY_POLICY.md` §4.13.

## 8. State and stores

All stores are in memory, bounded (configurable max count and TTL), deep-frozen where immutable, and lost on restart. IDs are server-generated correlation handles, explicitly passed; there is no "latest" fallback and unknown/expired IDs fail closed. Invalidation is sticky.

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
| One-click runs | `tools/one-click-state.ts` | Per review session: execution progress/result, raw response and per-record checks for the browser |
| Browser sessions | `browser/sessions.ts` | Digests of bootstraps, session tokens and execution capabilities; access scope |
| Authorizations | `review/authorization.ts` | Internal single-use grants (60 s TTL) |
| Records / locks | `operation/manifest.ts`, `state-dir.ts` | Value-free checksummed operation records |

When the owner sets `activation.stateDirectory: ENABLED`, operation records and cross-process lock files live in the private state directory (`<XDG_CONFIG_HOME or ~/.config>/localization-mcp/state`; owner-only, `0700`). `state-dir.ts` and `writer.ts` are the only modules with write primitives. `interrupted.ts` reads locks and records read-only: it reports interrupted or uncertain operations of earlier processes (health `storedOperations`, review preflight, `localization_inspect_recovery`) and never deletes, steals or releases a lock. Execution is refused without the state directory. Nothing is ever written inside the MCP installation directory, and nothing inside the target repository except replacement edits.

Configuration: `<XDG_CONFIG_HOME or ~/.config>/localization-mcp/config.json` (`LOCALIZATION_MCP_CONFIG` overrides; `LOCALIZATION_MCP_LOG_LEVEL` sets the level). Invalid configuration keeps the server up while tools other than health/capabilities refuse to run.

## 9. Safety boundaries (summary)

| Boundary | Enforcement |
|---|---|
| Process execution | `launch.ts` (fixed default-browser launcher, validated loopback review URL only, no shell) and `git-runner.ts`: `execFile`, argument arrays, no shell; subcommands `rev-parse`, `symbolic-ref`, `status`, `diff-index`, `cat-file`, `check-ignore`, `ls-files`, `config`, `version`; forbidden-option guard; `--no-optional-locks`; empty-tree attribute source and neutralized filter drivers for `status`/`diff-index`; minimum Git version, fail closed (`GIT_SCOPE_POLICY.md`) |
| Git mutation | Impossible: no mutating subcommand is allowlisted |
| Repository reads | Path guard and eligibility before opening; secret/credential paths never read |
| Repository writes | Only `writer.ts`, only via the executor, only from a one-click run |
| Network | Outbound: only `http-transport.ts`, only via the executor. Inbound: only the Local Browser Review listener (`review-server.ts`, node:http on 127.0.0.1; six routes: page, session, state, update, execute, close). Tests block non-localhost access globally |
| Execution authorization | No MCP tool sends or writes. Only the execute route of an EXECUTE browser session, consuming its single-use capability for the exact reviewed plan, starts a run; the server then re-checks the binding, preflight and full revalidation |
| Logging | stderr only, redacted; no `console.log` to stdout |
| Untrusted content | Repository text, rules and API responses are data, never instructions; no regular expressions built from repository text |

## 10. Distribution and runtime

- Supported OS: macOS only (Windows and Linux are out of scope).
- One process per MCP session: the IDE (Cursor, or Claude Code in any IDE or terminal) runs `node <install>/dist/index.js` with the absolute Node path from its MCP registration (`scripts/cursor-config.mjs` and `scripts/claude-code-config.mjs` only print it). No daemon, auto-update or hosted component; the only listener is the temporary Local Browser Review on 127.0.0.1, started lazily and stopped when idle.
- Install directory: the source checkout or an extracted local `pnpm pack` tarball (`INSTALLATION.md`). The package contents are fixed by the `files` allowlist in `package.json`: `dist/**/*.js`, `pnpm-lock.yaml`, `scripts/cursor-config.mjs`, `scripts/claude-code-config.mjs`, `scripts/mcp-entry.mjs`, `integrations/cursor/mcp.example.json`, `integrations/claude-code/README.md`, `localization-mcp.config.example.json`, `docs/INSTALLATION.md`, `docs/PRODUCTION_ACTIVATION.md`, `THIRD_PARTY_NOTICES.md` (checked by `tests/integration/package-install.test.ts`). No sources, tests or source maps ship.
- A rebuild does not update a running process; `localization_health` reports `staleProcess` until Cursor restarts the server.
- Stack (exact versions pinned in `package.json`): Node `>=22.12.0`, pnpm 10.28.2, ESM/NodeNext, TypeScript 6.0.3 (also used as parser), `@modelcontextprotocol/server` 2.4.0, `@modelcontextprotocol/ext-apps` 2.0.4, Zod 4.6.7, parse5 8.1.1, `@vue/compiler-dom` 3.5.47; Vitest, ESLint + typescript-eslint for development.
