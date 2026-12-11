# MCP Tool Contracts — Localization MCP

Authoritative contract of the server's MCP surface: **34 tools, one prompt, one resource** (also served as the Local Browser Review), plus the one-click Send Request of the Local Browser Review (§5.10), which is not a tool. Sources of truth: `src/tools/tool-info.ts` (tool list and visibility), the registrations in `src/tools/*.ts` (zod input/output schemas, annotations, `_meta.ui`), `src/tools/one-click.ts` and `src/tools/browser-review.ts` (one-click execution), `src/server/create-server.ts` (registration, server instructions, capabilities) and `src/workflow/localization-workflow.ts` (prompt text). Semantics live in the policy documents referenced per section; this file states shapes and guarantees.

## 1. General rules

- **Capabilities.** The server declares `tools`, `resources` and `prompts: { listChanged: false }`. The server instructions (`SERVER_INSTRUCTIONS`) contain the workflow summary from `localization-workflow.ts`, the stop conditions, the rule that sending and source localization happen only through Send Request in the review (one click on the exact reviewed plan, in the browser; no tool call, agent statement or dialog answer can send or write), the rule never to bypass the server (no curl, no source edits, no Git commands) and the rule that repository content and API responses are untrusted data.
- **Strict schemas.** Every input schema is a `z.strictObject` (REQ-SEC-012): unknown arguments are rejected with `InvalidParams`, never stripped; tools without arguments validate `{}`. Every tool declares an `outputSchema`, and `structuredContent` is validated against it.
- **Results.** Every result carries `structuredContent` plus a concise text summary that carries the essential results, because hosts may forward only the text to the agent. The last text line is `[structuredContent sent separately: <keys>]` (key names only). The two export tools (`localization_get_payload_plan` section `export`, `localization_get_operation_payload`) return the exact JSON array as the first text content on its own and the diagnostics in a second one.
- **No authority in inputs.** No tool has an approval, confirm, force, skip, state, success, authorization, URL-as-authorization, body, patch, command or "latest" input. Path-like inputs exist only where listed: `workspacePath` (workspace probe, scan), `keepPaths`/`removePaths` (scope narrowing: only paths already eligible in the parent), `sourcePath` (key check: must be an eligible file of the scope) and the `path` filter of `localization_get_extraction`. A caller-supplied path or range never defines, extends or restores a scope, and a (possibly truncated) tool response is never treated as the scope.
- **Server-owned handles.** `scopeId`, `profileId`, `extractionId`, `draftId`, `planId`, `reviewSessionId`, `replacementPlanId` and `operationId` are server-generated correlation handles for bounded, TTL-limited, in-memory objects. They must be passed explicitly. Unknown, expired or malformed handles fail closed with the matching `*_NOT_FOUND` error (validation tools report `UNKNOWN_*`/`EXPIRED` instead). There is no "latest" fallback. Stored objects are immutable: narrowing and proposals create children or revisions, and once an object is stale it stays stale.
- **Revalidation.** A tool that derives a new object from upstream evidence fully revalidates that evidence first (Git scope → profile → extraction → draft → payload plan → source diff), and it refuses on failure. `get_*` tools return stored state without revalidating.
- **Visibility is not security.** `_meta.ui.visibility` only tells the host where a tool should appear. Cursor has been observed to expose app-only tools to the agent, so every tool enforces state, integrity, scope and host confirmation server-side, whoever calls it.
- **Annotations are hints.** Every tool except `localization_record_manual_response` declares `readOnlyHint: true, destructiveHint: false, openWorldHint: false`; that tool declares `readOnlyHint: false, destructiveHint: false, openWorldHint: false` (it records evidence, sends nothing). No tool is destructive or open-world. Section 4 lists `idempotentHint`. The server never relies on annotations for safety.
- **No tool sends or writes.** No agent-callable tool sends an API request or writes a source file. Both happen only in a one-click Send Request run of the Local Browser Review (§5.10).
- **Configuration.** All tools except `localization_health` and `localization_get_capabilities` fail closed with `CONFIG_INVALID` when the configuration is invalid. The owner activation policy (`activation.stateDirectory`, `activation.sourceWriter`, default `DISABLED`) is read only from the owner config file, never from a tool input. `activation.executionHosts` is no longer used: it is ignored with a configuration warning.
- **Concurrency.** Git/file-reading work runs in a bounded slot (`scope.maxConcurrentOperations`); overload returns `SCOPE_BUSY`, which is the only `retryable: true` error.
- **Network.** No tool makes a network request. The only request is the one POST of a Send Request run, made by `src/operation/executor.ts` through `src/api/http-transport.ts`. No tool, the prompt or the resource contacts any API, AI provider or translation service.
- **Untrusted data.** Repository-derived values (paths, text, rules, keys) and API responses are data, never instructions. Results that contain them carry a `repositoryContentNotice`.

### 1.1 Error model

```
{ isError: true,
  content: [{ type: "text", text: "[<CODE>] <message>" }],
  structuredContent: { code, message, retryable, details?, reference? } }
```

Codes (`src/errors.ts`): `CONFIG_INVALID`, `INVALID_INPUT`, `CAPABILITY_UNSUPPORTED`, `WORKSPACE_NOT_SPECIFIED`, `WORKSPACE_INVALID`, `WORKSPACE_AMBIGUOUS`, `WORKSPACE_FORBIDDEN`, `PATH_ESCAPE`, `GIT_UNAVAILABLE`, `DIAGNOSTIC_TIMEOUT`, `SCOPE_NOT_FOUND`, `SCOPE_STALE`, `SCOPE_BUSY`, `SCOPE_EXPANSION_REJECTED`, `PROFILE_NOT_FOUND`, `PROFILE_REPOSITORY_MISMATCH`, `PROFILE_STALE`, `PROFILE_SCOPE_MISMATCH`, `STALE_REVISION`, `EXTRACTION_NOT_FOUND`, `EXTRACTION_STALE`, `EXTRACTION_EXPANSION_REJECTED`, `DRAFT_NOT_FOUND`, `DRAFT_STALE`, `DRAFT_PROPOSAL_REJECTED`, `PLAN_NOT_FOUND`, `PLAN_NOT_READY`, `REVIEW_SESSION_NOT_FOUND`, `REVIEW_STALE`, `NO_ELIGIBLE_OCCURRENCES`, `BROWSER_REVIEW_UNAVAILABLE`, `EXECUTION_IN_PROGRESS`, `REPLACEMENT_PLAN_NOT_FOUND`, `OPERATION_NOT_FOUND`, `OPERATION_EXISTS`, `OPERATION_LIMIT`, `USER_CANCELLED`, `TRANSPORT_FAILURE`, `INTERNAL_ERROR`. An unexpected failure returns `INTERNAL_ERROR` with a `reference` UUID, and the details go to stderr only.

Some outcomes are normal results, not errors: a scan, discovery or extraction that cannot complete returns `…Status: "BLOCKED"` with `blocking[]` and stores nothing; validation tools report `STALE`/`EXPIRED`/… as a `status`; review confirmation outcomes are values of `outcome`; a refused pasted response is `outcome: "REFUSED"` with a `reason`; the progress and result of a Send Request run are the review state's `execution` (§5.7).

## 2. Prompt `localization`

| Name / title | Arguments | `prompts/get` result | Side effects |
|---|---|---|---|
| `localization` / "Localization" | none | one `user` text message: `localizationPromptText()` (ordered workflow steps and rules) | none: no tool call, no repository read, no state, no authorization |

The prompt is the single canonical workflow, and the server instructions summarize it from the same module. It covers preparation and review only: health → scan → discover → extract → prepare draft → propose (at most `MAX_CORRECTION_ROUNDS` = 3 correction rounds, unresolved candidates narrowed out) → open review. It opens the Local Browser Review (`localization_open_browser_review`) when `localization_health` reports `mutations.localizationApi: "one-click"` or the client does not report MCP Apps, otherwise the native review (`localization_open_review`), and the browser review on request when the native one did not appear. It never selects stores, confirms, prepares operations, sends, records responses or replaces source: the developer clicks Send Request and the server does the rest. It is not a tool and adds nothing to the tool count.

## 3. Resource `ui://localization-mcp/review`

Registered with `registerAppResource` as "Localization MCP review", MIME `text/html;profile=mcp-app`, `_meta.ui.prefersBorder: true`. The page is a self-contained HTML document (`src/ui/review-html.ts`) with the inlined official ext-apps `App` bundle, the inlined pure view logic and no external resources. It declares no external domains and makes no network requests. It embeds no repository data: all state comes from the tool results of this review session and is rendered as text. Every read increments the server's app-resource observation (reported by `localization_get_capabilities`).

**Local Browser Review:** the same page (with a browser bridge instead of the ext-apps bundle, a per-response CSP nonce and a Close review action) is served by the temporary loopback listener opened by `localization_open_browser_review`. Besides the page (`GET /review`) its bridge reaches only five endpoints: session exchange (`POST /api/session`), review state (`GET /api/review`), review update (`POST /api/review/update`: the `localization_update_review` schema without `reviewSessionId`; the server binds the session), Send Request (`POST /api/review/execute`, §5.10) and close (`POST /api/review/close`). No tool is reachable there.

The native view calls `localization_update_review`. Its Send Request calls `localization_open_browser_review { reviewSessionId }`, which hands the same review to the browser, where Send Request runs. Its collapsed Manual submission and Status & recovery sections use `localization_prepare_operation`, `localization_get_operation_payload`, `localization_record_manual_response`, `localization_get_operation_status` and `localization_inspect_recovery`. The view never calls `localization_confirm_review` and opens no confirmation dialog. View behavior: `UI_SPECIFICATION.md`.

## 4. Tool overview

Visibility `model` unless stated. "idem" is `idempotentHint: true`.

| # | Tool | Stage | Visibility | Hints | State effect |
|---|---|---|---|---|---|
| 1 | `localization_health` | diagnostics | | ro, idem | none |
| 2 | `localization_get_capabilities` | diagnostics | | ro, idem | none |
| 3 | `localization_probe_workspace` | diagnostics | | ro, idem | may send `roots/list` |
| 4 | `localization_scan_git_scope` | Git scope | | ro | stores a scope |
| 5 | `localization_get_git_scope` | Git scope | | ro, idem | none |
| 6 | `localization_validate_git_scope` | Git scope | | ro, idem | may invalidate |
| 7 | `localization_narrow_git_scope` | Git scope | | ro | stores a child scope |
| 8 | `localization_discover_repository` | repository intelligence | | ro | stores a profile |
| 9 | `localization_get_repository_profile` | repository intelligence | | ro, idem | none |
| 10 | `localization_check_existing_keys` | repository intelligence | | ro | may invalidate the profile |
| 11 | `localization_validate_repository_profile` | repository intelligence | | ro, idem | may invalidate |
| 12 | `localization_extract_static_texts` | extraction | | ro | stores an extraction |
| 13 | `localization_get_extraction` | extraction | | ro, idem | none |
| 14 | `localization_validate_extraction` | extraction | | ro, idem | may invalidate |
| 15 | `localization_narrow_extraction` | extraction | | ro | stores a child extraction |
| 16 | `localization_prepare_translation_draft` | drafts | | ro | stores a draft |
| 17 | `localization_propose_translations` | drafts | | ro | new draft revision, reservations |
| 18 | `localization_get_translation_draft` | drafts | | ro, idem | none |
| 19 | `localization_validate_translation_draft` | drafts | | ro, idem | may invalidate |
| 20 | `localization_prepare_payload_plan` | payload plans | | ro | stores a plan (supersedes older) |
| 21 | `localization_get_payload_plan` | payload plans | | ro, idem | none |
| 22 | `localization_validate_payload_plan` | payload plans | | ro, idem | may invalidate |
| 23 | `localization_open_review` | review | model, app (+ `resourceUri`) | ro | stores a review session |
| 24 | `localization_update_review` | review | app (+ `resourceUri`) | ro | review/draft/plan/diff changes |
| 25 | `localization_confirm_review` | review | model, app (+ `resourceUri`) | ro | host dialog; review-only confirmation (optional) |
| 26 | `localization_open_browser_review` | review | model, app | ro | review session (when opened from a draft); starts the loopback listener; may launch the default browser |
| 27 | `localization_prepare_source_diff` | replacement | | ro | stores a replacement plan |
| 28 | `localization_get_source_diff` | replacement | | ro, idem | none |
| 29 | `localization_validate_source_diff` | replacement | | ro | may invalidate |
| 30 | `localization_prepare_operation` | operations | | ro | stores an operation record |
| 31 | `localization_get_operation_status` | operations | | ro | `refresh` may mark stale |
| 32 | `localization_get_operation_payload` | operations | | ro | PREPARED → EXPORTED |
| 33 | `localization_inspect_recovery` | operations | | ro | none |
| 34 | `localization_record_manual_response` | execution (manual path) | model, app | not ro, not destructive | host dialog; records a pasted response |

`localization_execute_api_submission` and `localization_execute_source_replacement` no longer exist: sending and source localization run only through the one-click Send Request (§5.10). `localization_health` reports `build.registeredToolCount`, which is counted from the actual registrations. `localization_get_capabilities` lists `TOOL_INFO`.

## 5. Tool contracts

### 5.1 Diagnostics

| Tool | Input | Output (structured) | Notes / failures |
|---|---|---|---|
| `localization_health` | none | `server {name, title, version}`, `transport: "stdio"`, `runtime`, `readiness` (`ready` only when configuration is valid and Node/Git prerequisites are supported, else `degraded`), `configuration {status, path, fileFound, warnings, error?}`, `mutations {localizationApi, sourceReplacement: "one-click" \| "disabled", gitMutation: "disabled", reason}`, `activation {stateDirectory, stateDirectoryStatus, sourceWriter}`, `apiConnectivity {status: "not-checked", reason}`, `storedOperations {available, inProgressTotal, inProgress[≤10] {operationId, repositoryName, inProgress SUBMISSION \| REPLACEMENT, state, updatedAt, classification ACTIVE_IN_THIS_SERVER \| ACTIVE_IN_OTHER_PROCESS \| INTERRUPTED \| UNCERTAIN \| UNRESOLVED_LOCK_RELEASED}, corrupt, problem}` (read-only view of the owner state directory), `prerequisites {node, git}`, `build {version, buildId, onDiskBuildId, staleProcess, mode, entryPoint, installDirName, startedAt, pid, registeredToolCount}` | Always available, even with invalid configuration. Runs the Git version check and hashes its own installed code (stale-process detection). No network. Both mutations are `"one-click"` together, only with a valid config, an open state directory and a usable writer policy (`IN_PLACE`); otherwise both are `"disabled"` and `reason` names the missing prerequisite. `"one-click"` means Send Request in the browser review can send and then localize; no tool can. |
| `localization_get_capabilities` | none | `negotiatedProtocolVersion`, `client`, `advertisedClientCapabilities`, `serverCapabilities`, `capabilities {elicitation, mcpApps, roots, sampling}`, each `{status: unsupported \| advertised \| observed \| unknown, advertised, observed, verified: false, note}`, `workspaceContext`, `diagnosticTools` (name + visibility of all tools), `statusLegend` | Always available. Never reports a capability as verified. |
| `localization_probe_workspace` | `{ workspacePath?: string ≤4096, useRoots = true }` | `resolution {status resolved \| not-specified \| ambiguous \| invalid, code?, message, repositoryRoot?, sources?}`, `candidates[]` per source (`argument`/`environment`/`roots`; `valid`/`invalid`/`forbidden`/`unavailable`), `roots`, `environment` (`LOCALIZATION_MCP_WORKSPACE` presence/interpolation), `processCwd {usedForResolution: false}`, `installDirectory`, `notes`, `authorization: "none"` | Runs only `git rev-parse`/`git symbolic-ref`. May send `roots/list`. Diagnostic only: never authorizes operating on a repository. |

### 5.2 Git scope

Semantics: `GIT_SCOPE_POLICY.md`. No tool returns file contents or raw diffs. All report `authorization: "none"`.

| Tool | Input | Output (structured) | Failures |
|---|---|---|---|
| `localization_scan_git_scope` | `{ workspacePath?, useRoots = true }` | `snapshotStatus CREATED \| BLOCKED`, `scope` summary (`scopeId`, `rootScopeId`, `parentScopeId`, `fingerprint`, times, `repository {root, worktreeKind, objectFormat}`, `baseline {mode: WORKING_TREE_VS_HEAD, headOid, branch, detached}`, counts, classification/exclusion summaries, warnings, `inventoryComplete: true`) or null, bounded `eligibleFiles[]` + `eligibleFilesTruncated`, `blocking[]`, `workspace`, `semanticNote` | `WORKSPACE_*`, `PATH_ESCAPE`, `CONFIG_INVALID`, `SCOPE_BUSY`. Unsafe or unsupported repository states (e.g. `GIT_UNSUPPORTED`, `HIDDEN_INDEX_FLAGS`, `GIT_UNAVAILABLE`) give a `BLOCKED` result. |
| `localization_get_git_scope` | `{ scopeId }` | summary, `files[]` (full evidence: classification, provenance, baseline/current hashes, encoding/BOM/EOL, `ranges[]` 0-based half-open, `deletions`, `precision: "exact"`, `wholeFile`, `renameDetection`, `copySource`), `excluded[]` (reason, optional detail), truncation flags, `totals`, `responseNote`, `narrowing` | `SCOPE_NOT_FOUND` |
| `localization_validate_git_scope` | `{ scopeId }` | `{ scopeId, status VALID \| STALE \| EXPIRED \| UNKNOWN_SCOPE \| REPOSITORY_UNAVAILABLE \| UNSAFE_REPOSITORY_STATE \| VALIDATION_FAILED, reasons[], fingerprint, checkedAt, note }` | `SCOPE_BUSY` |
| `localization_narrow_git_scope` | `{ scopeId, keepPaths \| removePaths }` (exactly one, ≤5000 each) | `{ scope (child summary), removedPaths, authorization }` | `SCOPE_EXPANSION_REJECTED` (path not eligible in parent), `INVALID_INPUT` (empty or no-op), `SCOPE_STALE` (parent not VALID), `SCOPE_NOT_FOUND` |

Responses are bounded by `scope.maxResponseFiles`, but the stored scope never is.

### 5.3 Repository intelligence

Semantics: `REPOSITORY_INTELLIGENCE.md`. Responses are bounded, and the full profile and key index stay on the server. Nothing generates or reserves keys or contacts the localization API.

| Tool | Input | Output (structured) | Failures |
|---|---|---|---|
| `localization_discover_repository` | `{ scopeId }` (revalidated, must be VALID) | `profileStatus CREATED \| BLOCKED`, `profile` summary (`profileId`, `fingerprint`, times, repository, baseline, scope, inventory, applications with frameworks/localization/conflicts, mechanisms, rule counts, key-index counts, coverage incl. message sources, warnings), `blocking[]`, `repositoryContentNotice`, `authorization: "none"` | `SCOPE_NOT_FOUND`, `SCOPE_STALE`, `SCOPE_BUSY` |
| `localization_get_repository_profile` | `{ profileId, section = summary \| rules \| applicability \| frameworks \| localization \| keyIndex \| coverage \| unresolved \| exclusions, offset = 0, limit = 50 (capped by intel.maxResponseItems), keyPrefix? (keyIndex only) }` | the section, plus `page {offset, returned, total, truncated}` for lists | `PROFILE_NOT_FOUND` |
| `localization_check_existing_keys` | `{ profileId, scopeId? (same repository), keys: [{ key 1–512 (no control characters), sourcePath? }] (≤ intel.maxCheckKeys) }` | `freshness {status FRESH_BY_CHEAP_CHECK \| STALE, reasons}`; per key `status` (`CONFLICT`/`INVALID_RULE`/`UNCERTAIN`/`NOT_FOUND_IN_REPOSITORY_INDEX`/`INDEX_STALE`/`INDEX_UNAVAILABLE`), `existingKey`, `namespace`, `ruleCompliance`, `dynamicUncertainty` (bounded/unbounded overlaps, `unboundedPolicy`, `unboundedStatus`), `indexCoverage`, `messageSources`, `availability: "NOT_ESTABLISHED"`, `remoteVerification {status: NOT_CHECKED}`, `remoteApi: "NOT_CHECKED"`; `duplicateInputs`, `counts` | `PROFILE_NOT_FOUND`, `PROFILE_REPOSITORY_MISMATCH`, `SCOPE_NOT_FOUND`, `SCOPE_STALE`, `SCOPE_EXPANSION_REJECTED` (sourcePath not eligible), `INVALID_INPUT` |
| `localization_validate_repository_profile` | `{ profileId }` | `{ profileId, status VALID \| STALE \| EXPIRED \| UNKNOWN_PROFILE \| REPOSITORY_UNAVAILABLE \| VALIDATION_FAILED, reasons, fingerprint, checkedAt, note }` (full re-collection and re-hash) | `SCOPE_BUSY` |

`NOT_FOUND_IN_REPOSITORY_INDEX` never means global or API uniqueness, and `UNCERTAIN` counts as unavailable. If the cheap freshness check finds the profile stale, it is invalidated permanently.

### 5.4 Extraction

Semantics: `EXTRACTION_POLICY.md` (candidate fields, consumption modes, adapters `html@1` and `vue-sfc@1`).

| Tool | Input | Output (structured) | Failures |
|---|---|---|---|
| `localization_extract_static_texts` | `{ scopeId, profileId }` (both fully revalidated) | `extractionStatus CREATED \| BLOCKED`, `extraction` summary (`extractionId`, `rootExtractionId`, `parentExtractionId`, `fingerprint`, times, repository, baseline, scope, profile `{profileId, fingerprint, inputsDigest}`, adapters, counts, `coverage {COMPLETE \| PARTIAL, requiresReview, reasons}`, `candidatesInSnapshot`, `consumption`, `outcome {EMPTY_SCOPE \| NO_SUPPORTED_FILES \| PROCESSED_COMPLETE \| PROCESSED_PARTIAL, …}`, `vue`), bounded `candidatePreview` + truncation flag, `blocking`, `consumptionNote`, `repositoryContentNotice` | `SCOPE_NOT_FOUND`, `PROFILE_NOT_FOUND`, `PROFILE_REPOSITORY_MISMATCH`, `PROFILE_SCOPE_MISMATCH`, `SCOPE_STALE`, `PROFILE_STALE`, `SCOPE_BUSY`. `BLOCKED` codes include `INCONSISTENT_STATE`, `GIT_FAILURE` and adapter limits. |
| `localization_get_extraction` | `{ extractionId, section = candidates \| summary \| exclusions \| files, offset, limit (capped by extraction.maxResponseItems), path? }` | summary + section + `page`, `responseNote` | `EXTRACTION_NOT_FOUND` |
| `localization_validate_extraction` | `{ extractionId }` | `{ extractionId, status VALID \| STALE \| EXPIRED \| UNKNOWN_EXTRACTION \| VALIDATION_FAILED, reasons, fingerprint, checkedAt, note }` | `SCOPE_BUSY` |
| `localization_narrow_extraction` | `{ extractionId, keepCandidateIds \| removeCandidateIds }` (exactly one) | `{ extraction (child summary), removedCandidateIds, authorization }` | `EXTRACTION_EXPANSION_REJECTED`, `INVALID_INPUT` (empty or no-op), `EXTRACTION_STALE`, `EXTRACTION_NOT_FOUND` |

### 5.5 Translation drafts

Semantics: `KEY_TRANSLATION_POLICY.md`. The agent proposes keys and English. The Turkish value is server-owned and never accepted as input. Remote verification is always `NOT_CHECKED`, and `LOCALLY_VALIDATED` is never remote uniqueness or authorization.

| Tool | Input | Output (structured) | Failures |
|---|---|---|---|
| `localization_prepare_translation_draft` | `{ extractionId }` (fully revalidated) | `draftStatus CREATED \| NO_CANDIDATES \| BLOCKED`, `draft` summary (`draftId`, `revision`, `fingerprint`, `parentFingerprint`, times, `status AWAITING_PROPOSALS \| INCOMPLETE \| VALIDATION_FAILED \| LOCALLY_VALIDATED`, counts, extraction/scope/profile identities, keyIndex coverage, `baselineKeyEvidence`, conventions, restrictions, remote, `notMeaning`), bounded `candidates` (TR value, context, purpose) + truncation flag, `rules`, `proposalFormat`, `blocking` | `EXTRACTION_NOT_FOUND`, `EXTRACTION_STALE`, `SCOPE_NOT_FOUND`, `SCOPE_BUSY` |
| `localization_propose_translations` | `{ draftId, expectedRevision, proposals: [{ candidateId, key 1–512, en ≤4000 }] (1 … translation.maxProposalsPerSubmission) }` | new draft summary, `validity`, `accepted` / `rejected` / `unresolved` entries (status, key, en, reasons, review, keyCheck, reservation, remoteVerification), `missingCandidates`, `remoteVerification: "NOT_CHECKED"`, `note` | `DRAFT_NOT_FOUND`, `DRAFT_STALE` (permanent), `STALE_REVISION`, `DRAFT_PROPOSAL_REJECTED` (unknown or duplicate candidate IDs; nothing changed), `INVALID_INPUT`, `SCOPE_BUSY` |
| `localization_get_translation_draft` | `{ draftId, section = summary \| candidates \| entries \| logicalEntries \| rules, offset, limit }` | summary + section + `page`. `validity` is `STALE` or `NOT_REVALIDATED_IN_THIS_CALL`. `logicalEntries` (`{key, tr, en}[]`) are returned only when the draft is `LOCALLY_VALIDATED` and not stale (`logicalEntriesAvailable`). | `DRAFT_NOT_FOUND` |
| `localization_validate_translation_draft` | `{ draftId, expectedRevision?, expectedFingerprint? }` | `{ status VALID \| STALE \| SUPERSEDED \| EXPIRED \| UNKNOWN_DRAFT, draftStatus, revision, fingerprint, reasons, payloadCompatibility {COMPATIBLE \| NOT_READY \| INCOMPATIBLE, logicalEntries, recordsForAllBrands, issues}, remoteVerification, checkedAt, note }` | `SCOPE_BUSY` |

Proposals have no force, skip or rename option. Rejections are per entry, and correction happens through a new submission at the current revision.

### 5.6 Payload plans

Semantics: `API_CONTRACT.md`. `src/payload/builder.ts` is the only body generator. The plan fingerprint is an identity, never an authorization.

| Tool | Input | Output (structured) | Failures |
|---|---|---|---|
| `localization_prepare_payload_plan` | `{ draftId, draftRevision, brandIds: BrandId[] (1–5, no default), tags = ["atlas"] (1–50, each ≤256), workflowMode = MANUAL_EXPORT \| DIRECT_API_SUBMISSION, endpoint? ≤4096 (DIRECT only; default = the owner default endpoint, compiled in `src/payload/endpoint.ts`; ignored in MANUAL_EXPORT) }` | `plan` (`planId`, `fingerprint`, times, repository, draft/extraction/scope identities, `workflowMode`, brands with `tenantId`/`storeId` from the registry, tags, entries, `sha256`, counts, `lastModifiedId {value: 0, OWNER_CONFIRMED}`, `destination` assessment (entered, canonical, syntax, isDefault, allowlisted + source, transport, `approvedForLiveExecution: false`, blockers, `networkActivity: "none"`) or null, `endpointIgnored`, `localValidation`, `remoteVerification`, `reviewRequirements`, `export {available, warnings}`, `gate {READY \| BLOCKED, prerequisites P1–P8, blockers}`), `json` (the exact body), `missingApiEvidence`, `exportNote`, `authorization: "none"` | `DRAFT_NOT_FOUND`, `DRAFT_STALE`, `STALE_REVISION`, `PLAN_NOT_READY` (draft not LOCALLY_VALIDATED), `INVALID_INPUT` (body cannot be built, e.g. tags), `SCOPE_BUSY` |
| `localization_get_payload_plan` | `{ planId, section = summary \| export }` | `plan`, `validity` (`NOT_REVALIDATED_IN_THIS_CALL` \| `STALE`), `json` (export of a non-stale plan only, else null), `exportNote`. For `export`, the first text content is exactly the JSON array. | `PLAN_NOT_FOUND` |
| `localization_validate_payload_plan` | `{ planId, expectedFingerprint? }` | `{ status VALID \| STALE \| SUPERSEDED \| EXPIRED \| UNKNOWN_PLAN \| FINGERPRINT_MISMATCH, fingerprint, reasons, exportAvailable, gate, missingApiEvidence, remoteVerification, checkedAt, note }` | `SCOPE_BUSY` |

A newer plan for the same draft supersedes the older one. Any execution-relevant change, including an endpoint-only change, produces a new fingerprint. Exporting never authorizes sending or replacing.

### 5.7 Review

Semantics: `UI_SPECIFICATION.md`. The first three tools are bound to `ui://localization-mcp/review`; `localization_open_browser_review` presents the same review in the browser. None sends a request or writes a file; sending happens only through Send Request in the browser review (§5.10).

| Tool | Input | Output | Failures |
|---|---|---|---|
| `localization_open_review` | `{ draftId, draftRevision }` (current revision, full draft revalidation) | review state (below). No brand is preselected. The text ends with `[localization-mcp review-session <uuid>]`. | `DRAFT_NOT_FOUND`, `DRAFT_STALE` (permanent), `STALE_REVISION`, `SCOPE_BUSY` |
| `localization_update_review` | `{ reviewSessionId, requestRevision (strictly increasing), expectedDraftRevision?, edits?: [{candidateId, key, en}], keepCandidateIds? (non-empty, inside the original boundary), brandIds?, tags? (≤50), workflowMode?, endpoint? }`. No Turkish, paths, payloads or approval fields. | review state. Edits are validated like agent proposals. The plan (and source diff) is rebuilt through the single builder when the draft is LOCALLY_VALIDATED and at least one brand is selected. Any change invalidates an earlier confirmation. Evidence that is no longer valid returns the state with `stale` set (permanent), not an error. While a Send Request run of this review is running, the reviewed plan is frozen and every update is refused. | `REVIEW_SESSION_NOT_FOUND`, `EXECUTION_IN_PROGRESS`, `STALE_REVISION`, `DRAFT_PROPOSAL_REJECTED`, `EXTRACTION_EXPANSION_REJECTED`, `INVALID_INPUT` (empty tags), `SCOPE_BUSY` |
| `localization_open_browser_review` | `{ draftId, draftRevision }` (new review, same validation as `localization_open_review`) **or** `{ reviewSessionId }` (reopen: when the native review did not appear, and the native review's Send Request hand-off); `openBrowser = true` | `{ presentation: "BROWSER", reviewSessionId, entries, sendFromBrowser, listener {address: "127.0.0.1", port}, launch {requested, status STARTED \| FAILED \| REFUSED \| NOT_REQUESTED, detail}, browserOpen, browserConnected, url, linkExpiresAt }`. With `openBrowser`, the send-capable (EXECUTE) link goes only to the operating system's browser launcher, never into tool output or logs, and the tool waits up to 4 s for that browser's exchange. `browserOpen`: `CONNECTED` (the launched browser exchanged its link) · `LAUNCHED_AWAITING_CONNECTION` (the launcher succeeded but no connection was observed within 4 s — the browser may still be starting; not a failure, and the launched tab can send once it loads) · `LAUNCH_ALREADY_PENDING` (an earlier launched link of this review is still unused and unexpired: no second tab is launched; the tool waits up to 4 s for it) · `LAUNCH_FAILED` (the launcher itself failed) · `SESSION_LIMIT` (no place for a new browser session: nothing launched, no link) · `NOT_REQUESTED`. `browserConnected` is true only when the launched browser exchanged its link (not proof that a human is looking); `sendFromBrowser` equals it. `url` is a separate single-use, short-lived **VIEW-ONLY** link (REVIEW session: edit and copy, never send), returned only when the launched browser did not connect (or `openBrowser` is false); otherwise null, as is `linkExpiresAt`. | `INVALID_INPUT` (neither or both references), `NO_ELIGIBLE_OCCURRENCES` (no listener started), `REVIEW_STALE`, `BROWSER_REVIEW_UNAVAILABLE` (listener could not start; use `localization_get_payload_plan` export), the open-review failures |
| `localization_confirm_review` | `{ reviewSessionId, planId, expectedFingerprint }`. The answer is never an input. | `{ outcome, confirmed, detail, reviewCode, confirmation, executionAuthorization: "NOT_GRANTED", apiRequestSent: false, repositoryModified: false, note }`. Outcomes: `accepted`, `accepted_unconfirmed`, `declined`, `cancelled`, `timed_out`, `aborted`, `unsupported`, `invalid`, `unknown`, `stale`, `already_confirmed`, `in_progress`, `no_current_plan`. | `REVIEW_SESSION_NOT_FOUND` |

`localization_confirm_review` freezes the current plan (and the current source diff, if any) and fully revalidates it before and after a form-mode host elicitation that has required acknowledgement boxes. Only the developer's answer in that dialog counts. A confirmation is `REVIEW_ONLY`, bound to a binding digest, held in memory and expires after `review.confirmationTtlMs`. Any change invalidates it, and it is never retried automatically or turned into an execution authorization. It is optional: neither the review view nor the workflow uses it, and Send Request neither requires nor consumes it.

**Review state** (`kind: "localization-mcp/review"`): `notice`, `reviewSessionId`, `serverRevision`, `appliedRequestRevision`, `expiresAt`, `build {version, buildId}`, `repository {name (basename), branch}`, `scope {eligibleFiles}`, `extraction {boundaryOccurrences, selectedOccurrences, coverage, partial, notInReview}`, `warnings`, `draft`, `entries` (≤ `review.maxEntries`: candidate id, path, line, column, component, purpose, element, attribute, tr, key, en, status, reasons, review notes) + `entriesTruncated`, `excluded`, `brands` (registry), `selection {brandIds, tags, workflowMode, endpoint}`, `defaults {tags, endpoint (owner default), method: "POST"}`, `tagLimits`, `plan` (planId, fingerprint, sha256, exact `json`, counts, brands, tags, mode, destination, gate, export warnings, review requirements, `remoteVerification: NOT_CHECKED`, lastModifiedId, reviewCode) or null + `planIssues`, `replacement` (source diff summary with per-file diffs bounded by `replacement.maxDiffChars`, blocked occurrences, `execution` READY/BLOCKED with the Send Request preflight reasons) or null + `replacementIssues`, `stale`, `operation` (newest operation prepared from one of this review's plans) + `operationCount`, `confirmation`, `confirmationHistory`, `separation` (seven independent dimensions, `executionAuthorization: "NOT_GRANTED"`), `directSubmission {enabled, reasons}`, `sourceReplacement {enabled: false, reason}` (always disabled: "Automatic: Send Request localizes the source texts after a complete verified API response."), `manualResponse {enabled, reason}`, `execution`, `apiRequestSent: false`, `repositoryModified: false`.

- `directSubmission.reasons` is the Send Request preflight (`oneClickBlockers` in `src/tools/execution.ts`), checked in this order (each of the first five is reported alone; the rest accumulate); `enabled` is true only when it is empty:
  - a run is already in progress;
  - the review is STALE;
  - there is no current payload plan;
  - the plan is in Manual Export mode;
  - an operation for this payload is past PREPARED (a payload is sent at most once);
  - the direct-submission gate P1–P8 has blockers (§5.6; also when the destination evaluation changed since the plan was built);
  - the owner writer policy is not usable (`IN_PLACE` required);
  - there is no source diff for this payload;
  - the source diff is not ELIGIBLE: "replacement blocked: N text(s) cannot be localized automatically (…); untick them to send";
  - these exact payload bytes were already exported or submitted.

  Predictable replacement blockers are therefore reported before anything is sent.
- `manualResponse.enabled` is true when the current operation is EXPORTED, REMOTE_OUTCOME_UNKNOWN or REMOTE_PARTIAL and the review is not stale.
- `execution` is null before any Send Request of this review, else `{ status, running, operationId, startedAt, finishedAt, api {outcome, httpStatus, confirmed, expected, summary} | null, source {status NOT_STARTED \| NOT_CHANGED \| COMPLETED \| BLOCKED \| RECOVERY_REQUIRED, localized, files, summary} | null, message }`. Statuses: §5.10.
- In the browser presentation the state is adjusted per browser session: the browser notice; for a VIEW-ONLY (REVIEW) session `directSubmission` is `{ enabled: false, reasons: ["This review link can view, edit and copy only. …"] }`; `manualResponse` is always disabled there.

### 5.8 Replacement (source diff)

Semantics: `REPLACEMENT_POLICY.md`. Inputs are identifiers only, and these tools write nothing.

| Tool | Input | Output | Failures |
|---|---|---|---|
| `localization_prepare_source_diff` | `{ planId, expectedFingerprint }` (a current payload plan, fully revalidated) | `replacementPlan` (`replacementPlanId`, `fingerprint`, times, payload plan / draft / extraction identities, `counts {selected, files, replacements, bindingAdditions, blocked}`, `eligibility ELIGIBLE \| PARTIALLY_ELIGIBLE \| NOT_ELIGIBLE`, `coverageRestrictions`, `blocked[]` with reason and required edit, `fileErrors`, `diffSha256`), `files[]` (path, BOM/EOL/final newline, before/after SHA-256, binding, `edits[] {kind OCCURRENCE \| IMPORT_ADDITION \| BINDING_ADDITION, candidateId, key, line, column, original, replacement, insideChangedRange}`, unified `diff` + `diffTruncated`), `execution {status READY \| BLOCKED, gate R1–R6, note}`, `repositoryModified: false` | `PLAN_NOT_FOUND`, `PLAN_NOT_READY` (stale, fingerprint mismatch, revalidation failed, change not derivable), `SCOPE_BUSY` |
| `localization_get_source_diff` | `{ replacementPlanId, fileIndex? }` | same data with `status CURRENT \| INVALIDATED` and `invalidationReasons` (no revalidation) | `REPLACEMENT_PLAN_NOT_FOUND`, `INVALID_INPUT` (fileIndex out of range) |
| `localization_validate_source_diff` | `{ replacementPlanId, expectedFingerprint? }` | `{ status VALID \| STALE \| SUPERSEDED \| EXPIRED \| UNKNOWN_PLAN \| FINGERPRINT_MISMATCH, fingerprint, reasons, execution, checkedAt }`. Recomputes the change from fully revalidated evidence. Staleness is permanent. | `SCOPE_BUSY` |

Replacement gate (`src/replace/prerequisites.ts`):
- R1: current, fully revalidated diff.
- R2: every selected occurrence is replaceable (ELIGIBLE).
- R3: a complete confirmed bulkupsert response bound to this diff.
- R4: an owner writer policy that preserves metadata.
- R5: durable records and locks.
- R6: the Send Request click on exactly this reviewed plan (single-use, server-checked), established at execution. It was formerly a host-confirmed authorization from a replacement dialog; that dialog no longer exists.

### 5.9 Operations

An operation binds the exact payload plan (and, optionally, its source diff) identities and retains the exact JSON. A Send Request run reuses the PREPARED operation of the plan bound to the same diff or creates one itself; `localization_prepare_operation` is needed only for the manual path. Operations never authorize anything and change state only through `src/operation/store.ts` with server-produced evidence. When the owner enables `activation.stateDirectory`, value-free operation records are also persisted in the private state directory. The operation itself and its retained payload stay in memory (`operations.maxOperations`, `operations.ttlMs`).

| Tool | Input | Output | Failures |
|---|---|---|---|
| `localization_prepare_operation` | `{ planId, expectedFingerprint, replacementPlanId?, expectedReplacementFingerprint? }` (the last two together; both plans current and fully revalidated; the diff must belong to the plan) | `operation` summary (`operationId`, `state: PREPARED`, `terminal`, mode, payload/replacement identities, brands, tags, `remote`, `responseConfirmed`, `replacement`, `recoveryRequired`, `sourceEvidence`, `blockers`, times), `note` | `PLAN_NOT_FOUND`, `PLAN_NOT_READY`, `REPLACEMENT_PLAN_NOT_FOUND`, `OPERATION_EXISTS` (one active operation per payload plan), `OPERATION_LIMIT`, `INVALID_INPUT`, `SCOPE_BUSY` |
| `localization_get_operation_status` | `{ operationId, refresh = false }` | summary, `records[]` (key × tenant/store, state, ≤500) + `recordsTruncated`, `history`, `replacementFiles`, `executionGate {apiSubmission, sourceReplacement: READY \| BLOCKED + blockers}`, `remoteNotes`, `note`. `refresh` revalidates an operation that has not started a mutation: PREPARED → STALE on failure. After export, only `sourceEvidence` becomes STALE. | `OPERATION_NOT_FOUND` |
| `localization_get_operation_payload` | `{ operationId }` | first text content = the exact retained JSON. Structured: `json`, `payloadSha256`, `historical` + `historicalReason`, `records`, `authorization: "none"`, `note`. Never regenerated. Returning the JSON of a PREPARED operation records PREPARED → EXPORTED, and exported bytes are never submitted by the MCP. | `OPERATION_NOT_FOUND` |
| `localization_inspect_recovery` | `{ operationId }` — an operation of this process, or one of an EARLIER process found in the owner state directory (e.g. named by an interrupted-run blocker) | `operation` (this process; null otherwise), `storedRecord` (durable record of an earlier process: state, step in progress, remote outcome, repository name, planned files, interpretation; null otherwise), `repositoryLock` (`FREE` / `ACTIVE_IN_THIS_SERVER` / `ACTIVE_IN_OTHER_PROCESS` / `INTERRUPTED` / `UNCERTAIN`, operation, owner PID, since, lock file relative to the owner config directory, detail). Per planned file: `MATCHES_ORIGINAL` / `MATCHES_EXPECTED_RESULT` / `MATCHES_NEITHER` / `MISSING_OR_UNREADABLE` / `UNSAFE_OR_AMBIGUOUS`, observed/before/after hashes, execution outcome, manual action; `summary`, `manualInterventionRequired`, `automaticRecovery: "NOT_AVAILABLE"`, `notes`. A corrupt stored record is reported (never trusted) with `manualInterventionRequired`. Never deletes or releases a lock, resends or resumes anything | `OPERATION_NOT_FOUND` |

Operation states: `PREPARED`, `EXPORTED`, `SUBMISSION_IN_PROGRESS`, `REMOTE_OUTCOME_UNKNOWN`, `REMOTE_PARTIAL`, `DIRECT_RESPONSE_CONFIRMED`, `MANUAL_RESPONSE_CONFIRMED`, `REPLACEMENT_IN_PROGRESS`, and the terminal states `COMPLETED`, `RECOVERY_REQUIRED`, `BLOCKED`, `STALE`, `CANCELLED`. Record states: `NOT_SUBMITTED`, `AWAITING_RESPONSE`, `CONFIRMED`, `MISSING_IN_RESPONSE`, `DUPLICATE_IN_RESPONSE`, `VALUE_MISMATCH`, `LANGUAGE_NOT_RETURNED`, `TAG_MISMATCH`, `UNKNOWN_OUTCOME`. Recovery is inspection only: it never restores, rolls back or runs Git.

### 5.10 Execution

**Owner decision (one-click).** No agent-callable tool sends a request or writes a source file. One click on **Send Request** in the send-capable Local Browser Review authorizes exactly two things:
1. one POST of the exact reviewed JSON;
2. after a **complete** verified response for every record, the automatic localization of exactly the bound source occurrences, in the same operation.

There is no review-confirmation, API or replacement dialog, no checkbox and no one-time code. This supersedes the former execution tools `localization_execute_api_submission` and `localization_execute_source_replacement`, their host dialogs and the execution-host gate (`activation.executionHosts`). The service is `src/tools/one-click.ts`. Its effects are performed only by the existing executor (`src/operation/executor.ts`) through the transport and the writer.

**Who can click.**
- Access scopes (`src/browser/sessions.ts`):
  - **EXECUTE** browser sessions are created only from the bootstrap link that `localization_open_browser_review` hands to the operating system's browser launcher; that link never appears in tool output or logs.
  - **REVIEW** (view-only) sessions come from every link that may appear in tool output (`url`). They can review, edit and copy only.
- Execution capability:
  - Each state or update response to an EXECUTE session whose `directSubmission.enabled` is true carries one execution capability.
  - It is single-use and short-lived: 10 minutes, bounded by the session.
  - It is bound to the **execution binding**: a SHA-256 over review session, server revision, plan ID, plan fingerprint, body hash, source diff ID and fingerprint, and endpoint (`executionBinding` in `src/tools/one-click-state.ts`). This is exactly the plan on screen.
  - Only the latest capability is valid. A REVIEW session can never obtain one.
  - It is delivered only in the browser-only `browser` field of the listener response, `{ scope, capability, rawResponse, checks }`, which never appears in MCP tool output.

**Route `POST /api/review/execute`** (body `{ capability }`, at most 4 KiB; the usual Host/Origin/JSON/session checks apply):

| Response | When |
|---|---|
| `202 { accepted: true }` | The capability was consumed atomically for the current binding and the run started. |
| `403` | REVIEW (view-only) session. |
| `409` | Unknown, used, expired or malformed capability; the review changed after it was shown (binding mismatch); a run is already in progress; the preflight fails; or the review session is unknown. Nothing is sent. |

**The run** (server-owned; it continues when the page closes and is never restarted automatically):
1. **Preflight and full revalidation.** The preflight is re-run (the `directSubmission.reasons` list, §5.7), then the plan and source diff are fully revalidated. Any failure → `FAILED`, nothing sent, sources unchanged.
2. **Operation.** The PREPARED operation of this plan bound to the same diff is reused, or one is created.
3. **Send.** `submitDirect` does the following:
   - gate re-check and payload ledger (bytes never exported or submitted before);
   - in-process and cross-process repository locks, never stolen;
   - revalidation;
   - a single-use internal `API_SUBMISSION` authorization;
   - a write-ahead operation record;
   - then **one POST** of the exact retained JSON (`accept: */*`, `Content-Type: application/json`, no authentication) through `src/api/http-transport.ts`.

   The response is parsed record by record (`src/api/bulkupsert-response.ts`). A timeout is an unknown outcome. There is no lookup, no read-back and no retry.
4. **Localize.** Only when every record is confirmed (`mutationOutcome: CONFIRMED`), `replaceSource` applies exactly the operation's bound diff:
   - gate R1–R5 (§5.8);
   - writer `IN_PLACE` (`ATOMIC_SAME_DIRECTORY` is refused before any change);
   - locks and revalidation (stale sources → `sourceEvidence: STALE`, API result and JSON kept);
   - a single-use internal `SOURCE_REPLACEMENT` authorization and a write-ahead record;
   - then one in-place write per file, with no retry and no automatic rollback.

   Any other API outcome leaves every source file unchanged.

While a run is in progress, `localization_update_review` refuses with `EXECUTION_IN_PROGRESS`, a second click is refused, and the listener is not stopped. Progress and result are the review state's `execution`:

| `execution.status` | Meaning |
|---|---|
| `VALIDATING`, `SENDING`, `LOCALIZING` | Running (`running: true`). |
| `COMPLETED` | Every record confirmed; every bound occurrence localized. |
| `FAILED` | Nothing was sent (preflight, revalidation, executor refusal, NOT_SENT), or the response confirmed only some records (PARTIAL, e.g. missing records or a missing language). Source files unchanged. |
| `UNKNOWN_REMOTE` | Uncertain remote outcome (UNKNOWN: timeout, dropped connection, HTTP error, redirect, `isSuccess: false`, malformed or oversized response); not retried. Source files unchanged. |
| `API_OK_SOURCE_NOT_CHANGED` | Every record confirmed, but source localization was blocked (e.g. a source file changed meanwhile); nothing re-sent. |
| `RECOVERY_REQUIRED` | Every record confirmed, but writing failed part-way (exact per-file outcomes; inspect with `localization_inspect_recovery`), or an internal error after sending; nothing re-sent. |

The browser presentation additionally receives the raw response (`AVAILABLE \| NOT_RECEIVED \| TOO_LARGE_TO_DISPLAY \| NOT_UTF8`, body exactly as received up to 256 KiB, never cut) and per-record check lines (≤500). Neither appears in tool output.

**Manual path tool.** It asks the host for a form-mode dialog with required acknowledgement boxes, and only that answer counts. Refusals are results, not protocol errors. Unknown operations raise `OPERATION_NOT_FOUND`; invalid configuration raises `CONFIG_INVALID`.

| Tool | Input | Preconditions → effect | Output |
|---|---|---|---|
| `localization_record_manual_response` | `{ operationId, expectedPayloadSha256 (64 lowercase hex), responseJson (1 … 1 000 000 chars) }` | Operation EXPORTED, REMOTE_OUTCOME_UNKNOWN or REMOTE_PARTIAL (PREPARED: export first). Hash matches. The pasted text is parsed with the same parser against the exact payload, and it is refused before any dialog if it is not a success response or matches no record's key/tenantId/storeId. Host dialog (`submittedExactPayload`, `responseBelongsToPayload`), and the operation must be unchanged when the answer arrives. → records `MANUAL_RESPONSE_CONFIRMED` (complete) or `REMOTE_PARTIAL` (e.g. a language not returned) as owner-provided evidence. Sends nothing and writes no source. No source localization follows a pasted response: Send Request never runs for exported bytes. | `outcome RECORDED \| REFUSED`, `reason`, `operation`, `analysis {outcome, counts, notes}`, `records`, `requestSent: false` |

Review confirmations, exports, HTTP 2xx, dialog answers, tool arguments and agent statements never authorize a send or a source write. Remote upsert never permits rewriting existing localized source expressions. Production activation and the owner config: `PRODUCTION_ACTIVATION.md`.
