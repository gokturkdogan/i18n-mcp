# MCP Tool Contracts — Localization MCP

| Field | Value |
|---|---|
| Document status | PHASE 00 draft — **[PROVISIONAL]** tool surface, pending owner approval and PHASE 01 host verification |
| Last updated | 2026-12-03 |

## 0. Implemented in PHASE 01 — diagnostic tools (all read-only)

These are the **only** tools the server exposes today. None has a side effect on any repository, Git index or remote system; none accepts an approval input. All return `content` (text) plus `structuredContent`; errors use the §5 error model with codes from `src/errors.ts` (`CONFIG_INVALID`, `INVALID_INPUT`, `CAPABILITY_UNSUPPORTED`, `WORKSPACE_NOT_SPECIFIED`, `WORKSPACE_INVALID`, `WORKSPACE_AMBIGUOUS`, `WORKSPACE_FORBIDDEN`, `PATH_ESCAPE`, `GIT_UNAVAILABLE`, `DIAGNOSTIC_TIMEOUT`, `USER_CANCELLED`, `TRANSPORT_FAILURE`, `INTERNAL_ERROR`). Unexpected errors return `INTERNAL_ERROR` with a reference ID; details go to stderr only.

| Tool | Visibility | Input | Output (structured) | Side effects | Prerequisites / failure |
|---|---|---|---|---|---|
| `localization_health` | model | none | server identity, `transport: "stdio"`, runtime, `phase`, `readiness` (`ready`/`degraded`), configuration status, `mutations` (all `"disabled"`), `apiConnectivity: { status: "not-checked" }` — validated by `outputSchema` | none; no network | always available, also with invalid config |
| `localization_get_capabilities` | model | none | negotiated protocol version, client info, advertised client capabilities, per-capability evidence (`unsupported`/`advertised`/`observed`/`unknown`, `verified: false`) for elicitation, MCP Apps, roots, sampling; workspace context; tool list | none | always available |
| `localization_probe_workspace` | model | `{ workspacePath?: string (absolute), useRoots?: boolean = true }` | resolution (`resolved`/`not-specified`/`ambiguous`/`invalid` + code), per-candidate validation (source, canonical path, repository root, nested, symlink, branch, HEAD state), roots status, env interpolation status, `processCwd.usedForResolution: false` | runs `git rev-parse`/`git symbolic-ref` only (`--no-optional-locks`); may send `roots/list` to the client | `CONFIG_INVALID` if config invalid |
| `localization_probe_approval` | model | none | `{ probeId, outcome: accepted\|declined\|cancelled\|timed_out\|unsupported\|invalid\|unknown, confirmValue, detail, authorization: "none", mutationPathExists: false }` | sends one form `elicitation/create` if advertised | `CONFIG_INVALID`; result is never authorization |
| `localization_probe_app` | model + app (`_meta.ui.resourceUri = ui://localization-mcp/compatibility-probe`) | none | `{ kind: "localization-mcp/app-probe", diagnosticOnly, notice, brands, syntheticTranslation }` | none (host may then read the UI resource) | `CONFIG_INVALID` |
| `localization_probe_app_action` | **app only** (`visibility: ["app"]`) | `{ selectedBrandIds: BrandId[] (unique, ≤5), requestConfirmation?: boolean = false }` | echo with selected brands (composite tenant/store), counts, synthetic payload, optional confirmation outcome, `apiRequestSent: false`, `repositoryModified: false`, `callerOrigin: "unverified…"` | optional elicitation | invalid brand IDs/duplicates rejected; `CONFIG_INVALID` |

Resource: `ui://localization-mcp/compatibility-probe` (`text/html;profile=mcp-app`, `_meta.ui.prefersBorder: true`, no CSP domains declared ⇒ host default restrictive CSP).

The sections below describe the **future** localization tool surface (PHASE 05+), unchanged in direction.

## 1. Design principles

- **Session-oriented, narrow surface.** Tools operate on a server-side session whose state machine (`ARCHITECTURE.md` §7) decides what is allowed. No tool can skip a state.
- **No low-level mutation tools.** There is no "write file", "call API", "apply patch" or "set state" tool. The only mutating entry points are the execution tools, and they obtain approval themselves from the trusted channel (`ARCHITECTURE.md` §6).
- **No approval inputs.** No model-visible tool has an `approved`, `confirm`, `force` or equivalent parameter.
- **Every result has a meaningful text `content`** (MCP Apps fallback requirement) plus `structuredContent` validated by an output schema.
- **Capability-dependent registration.** The execution tool variant is chosen at startup from host capabilities and the `ui.mode` config override (`apps` | `text` | `auto`, default `auto`), because a host may advertise MCP Apps yet fail to render (see `ARCHITECTURE.md` §2).
- Tool names use the `localization_` prefix (model-visible) and `review_` prefix (app-only).

## 2. Tool overview

| Tool | Visibility | Side effects | Annotations (hints) |
|---|---|---|---|
| `localization_start_session` | model | Reads target repo; writes session journal in local state dir | readOnly (target), non-destructive |
| `localization_get_translation_task` | model | None (state transition only) | readOnly, idempotent |
| `localization_submit_translations` | model | Reserves keys in local state dir | non-destructive |
| `localization_open_review` | model (+ UI resource) | None | readOnly, idempotent |
| `localization_get_status` | model | None | readOnly, idempotent |
| `localization_cancel_session` | model | Releases reservations; session → `INVALIDATED` | non-destructive |
| `localization_execute_with_confirmation` | model — **registered only in text mode** | Elicitation dialogs; then API write + source replacement | destructive, openWorld |
| `localization_recover` | model | Reads; after a new elicitation approval, completes pending replacements | destructive, openWorld |
| `review_get_state` | app only | None | readOnly |
| `review_update_plan` | app only | Rebuilds plan; invalidates prior approval | non-destructive |
| `review_approve_and_execute` | app only — **registered only in apps mode** | Elicitation confirmation; then API write + source replacement | destructive, openWorld |

Hints are informational for the host; the server never relies on them for safety.

The PHASE 01 diagnostic tools actually implemented are specified in §0 below; they replace the placeholder `localization_server_info` name used in PHASE 00. Whether they remain in the final surface is decided in PHASE 11.

## 3. Model-visible tools

### 3.1 `localization_start_session`

| Aspect | Contract |
|---|---|
| Purpose | Resolve and validate the target repository, lock the Git scope, build the Localization Profile and Existing Key Index, extract candidates. |
| Input | `{ repositoryPath?: string /* absolute */ }` |
| Prerequisites | Valid configuration. No other session in a mutating state for the same repository. |
| Output | `{ sessionId, state: "ANALYZED" \| "COMPLETED", repository: { name, root, branch, headOid }, scope: { fileCount, eligibleFileCount, excludedFiles[] }, profile: { sources[], keyPattern?, translationAccess?, ambiguities[], confidence }, keyIndex: { resolvedKeys, dynamicPatterns, unresolvedDynamicUsages, completeness: "complete" \| "partial" }, candidates: { eligible, manualReview, excluded } }` |
| Side effects | Read-only on target repository. Creates session journal in local state dir. |
| State | `CREATED → SCOPE_LOCKED → ANALYZED` (or `COMPLETED` if zero candidates). |
| Failures | `WORKSPACE_NOT_SPECIFIED`, `WORKSPACE_AMBIGUOUS`, `WORKSPACE_INVALID`, `WORKSPACE_FORBIDDEN` (MCP install/state dir), `PATH_ESCAPE`, `GIT_NO_HEAD`, `GIT_OPERATION_IN_PROGRESS`, `GIT_UNMERGED`, `CONFIG_INVALID`, `REPOSITORY_BUSY`. |

### 3.2 `localization_get_translation_task`

| Aspect | Contract |
|---|---|
| Input | `{ sessionId }` |
| Prerequisites | State `ANALYZED` or `TRANSLATION_PENDING`. |
| Output | `{ instructions, untrustedContext: { ruleExcerpts[], styleExampleKeys[] /* must not be reused */ }, constraints: { keyPattern?, maxKeyLength, languages: { source: "tr", target: "en" } }, candidates: [{ candidateId, tr, nodeKind, component?, relPath, line, contextSnippet, placeholders[] }] }` |
| Side effects | None. State → `TRANSLATION_PENDING`. |
| Failures | `SESSION_NOT_FOUND`, `INVALID_STATE`. |

Only candidates with status `eligible` are included; `manual-review` and `excluded` candidates are not sent for translation.

### 3.3 `localization_submit_translations`

| Aspect | Contract |
|---|---|
| Input | `{ sessionId, items: [{ candidateId, en, key }] }` (partial submissions allowed) |
| Prerequisites | State `TRANSLATION_PENDING` or `VALIDATED`. |
| Output | `{ accepted: [{ candidateId, key }], rejected: [{ candidateId, reasons: ReasonCode[] , detail }], pending: candidateId[], state }` |
| Validation | `ARCHITECTURE.md` §4.6 step 3 (REQ-TR-005, REQ-KEY-004…006). |
| Side effects | Accepted keys reserved in local state (cross-session uniqueness). Replacing an accepted item releases the old reservation. |
| State | → `VALIDATED` when every eligible candidate is accepted (or excluded by the developer later in review). |
| Failures | `SESSION_NOT_FOUND`, `INVALID_STATE`, `SCHEMA_INVALID`. |
| Reason codes | `UNKNOWN_CANDIDATE`, `EN_EMPTY`, `EN_INVALID_CHARS`, `EN_TOO_LONG`, `PLACEHOLDER_MISMATCH`, `KEY_PATTERN_VIOLATION`, `KEY_TOO_LONG`, `KEY_EXISTS_IN_REPOSITORY`, `KEY_MATCHES_DYNAMIC_PATTERN`, `KEY_DUPLICATE_IN_PLAN`, `KEY_RESERVED_BY_OTHER_SESSION`, `KEY_EXISTS_REMOTE`, `KEY_ARBITRARY_SUFFIX`. |

### 3.4 `localization_open_review`

| Aspect | Contract |
|---|---|
| Input | `{ sessionId }` |
| Prerequisites | State `VALIDATED` or `REVIEW_READY`. |
| Output | Apps mode: `_meta.ui.resourceUri = "ui://localization-mcp/review"` plus a text summary. Text mode: full Markdown review (repository context, candidates table, payload JSON for the currently selected brands, unified diff, validation status). |
| Side effects | None. Builds a plan with zero brands selected (not executable until brands are chosen). |
| Failures | `SESSION_NOT_FOUND`, `INVALID_STATE`. |

### 3.5 `localization_execute_with_confirmation` (text mode only)

| Aspect | Contract |
|---|---|
| Purpose | Fallback approval + execution when MCP Apps are unavailable. |
| Input | `{ sessionId }` — **no brand, approval or plan fields.** |
| Flow | (1) Elicitation form: five brand booleans (default false) + per-candidate exclusion when the count is within a form-size limit (provisional 20; above it, exclusions are not offered in fallback and the developer must use apps mode or reduce scope). (2) Server builds the plan. (3) Elicitation confirmation showing repository, branch, API target, brands with `(tenantId, storeId)`, key count, record count, value count, changed files, plan code and the exact JSON body; required boolean. If the body exceeds the dialog size limit (provisional 8 KiB) the tool refuses with `PLAN_TOO_LARGE_FOR_TEXT_MODE`. (4) On accept: execution (same pipeline as §4.3). |
| Prerequisites | State `VALIDATED`/`REVIEW_READY`; client supports elicitation; API mode permitted (mock, or live with all prerequisites). |
| Output | Final execution report (`UI_SPECIFICATION.md` §3.8 content). |
| Failures | `ELICITATION_UNSUPPORTED` (→ mutations disabled), `PLAN_TOO_LARGE_FOR_TEXT_MODE`, `APPROVAL_DECLINED`, `APPROVAL_TIMEOUT`, `NO_BRAND_SELECTED`, `PLAN_INVALIDATED`, `SCOPE_CHANGED`, `LIVE_WRITES_DISABLED`, `REPOSITORY_BUSY`, plus execution outcomes. |

Note: in fallback mode the human sees the full diff and payload only in the chat output of `localization_open_review`; the confirmation dialog shows the summary and plan code, which must match the plan code printed with the review. This is weaker than apps mode and is why OD-003 asks the owner to accept it explicitly.

### 3.6 `localization_get_status`

`{ sessionId? }` → current state, plan code, per-record and per-file results, recovery manifest references. Read-only. Without `sessionId`, lists the sessions known for the resolved repository.

### 3.7 `localization_cancel_session`

`{ sessionId }` → allowed in any pre-`APPROVED` state; releases key reservations; state `INVALIDATED`. Rejected during or after submission (`INVALID_STATE`).

### 3.8 `localization_recover`

| Aspect | Contract |
|---|---|
| Input | `{ repositoryPath?: string, manifestId?: string }` |
| Flow | Load manifest(s) for the canonical repository → re-verify remote records (requires verification mechanism; otherwise report `VERIFICATION_UNAVAILABLE`) → re-verify file pre-image hashes and scope → build recovery plan limited to the original plan's verified keys → trusted approval (elicitation, plus UI when in apps mode) → apply → update manifest. |
| Never | Sends new create requests for records not proven absent; creates new keys; deletes or overwrites remote records. |
| Failures | `MANIFEST_NOT_FOUND`, `REPOSITORY_MISMATCH`, `VERIFICATION_UNAVAILABLE`, `PREIMAGE_MISMATCH` (file changed since — that patch is abandoned and reported for manual handling), `APPROVAL_DECLINED`. |

## 4. App-only tools (`_meta.ui.visibility: ["app"]`)

The server treats app-only tools as **untrusted callers** too (the server cannot distinguish caller origin — `ARCHITECTURE.md` §2), which is why execution still requires the elicitation confirmation. Visibility is not authorization (COR-004). The `approvalChallenge` below is only a staleness/anti-accident check binding the view to the current plan; it is **not** an approval factor, because an agent able to call app-only tools could read it.

### 4.1 `review_get_state`

`{ sessionId }` → full review model: repository context, brand registry, candidates with statuses, current plan (payload, diff, counts, plan hash/code), validation checks, `approvalChallenge` for the current plan hash.

### 4.2 `review_update_plan`

| Aspect | Contract |
|---|---|
| Input | `{ sessionId, basePlanHash, changes: { brands?: BrandId[], exclude?: candidateId[], include?: candidateId[], edits?: [{ candidateId, en?, key? }] } }` |
| Behavior | Rejects if `basePlanHash` ≠ current (stale view). Re-validates edited `en`/`key` exactly like §3.3. Rebuilds plan; new plan hash; new challenge; any previous approval invalidated. |
| Output | Same shape as `review_get_state`. |

### 4.3 `review_approve_and_execute` (apps mode only)

| Aspect | Contract |
|---|---|
| Input | `{ sessionId, planHash, approvalChallenge }` |
| Checks | Plan hash is current; challenge matches and unused; all mandatory validations pass; ≥1 brand; scope revalidation passes; repository lock acquired; API mode permitted. |
| Flow | Elicitation confirmation (same content as §3.5 step 3) → `APPROVED` → consume approval → `API_SUBMITTING` → verify → `REPLACING` → terminal state. Progress notifications per stage. |
| Output | Final execution report. The UI shows success only from this server result. |
| Failures | As §3.5 plus `STALE_PLAN`, `CHALLENGE_INVALID`, `VALIDATION_FAILED`. |

## 5. Common error model

```
{ isError: true, content: [{ type: "text", text: "<human-readable, no secrets>" }],
  structuredContent: { code: ErrorCode, message, details?, state?, retryable: boolean } }
```

`retryable` is never `true` for mutation outcomes that are unknown; those direct the user to `localization_recover`.

## 6. Resources and prompts

- Resource `ui://localization-mcp/review` (`text/html;profile=mcp-app`) — single-file review app, CSP: no external domains, `connect-src 'none'`.
- No MCP prompts are planned initially. A prompt such as "Localize my current changes" may be added in PHASE 11 for discoverability [FUTURE, optional].
