# MCP Tool Contracts — Localization MCP

Authoritative contract of the server's MCP surface: **36 tools, one prompt, one resource** (also served as the Local Browser Review). Sources of truth: `src/tools/tool-info.ts` (tool list and visibility), the registrations in `src/tools/*.ts` (zod input/output schemas, annotations, `_meta.ui`), `src/server/create-server.ts` (registration, server instructions, capabilities) and `src/workflow/localization-workflow.ts` (prompt text). Semantics live in the policy documents referenced per section; this file states shapes and guarantees.

## 1. General rules

- **Capabilities.** The server declares `tools`, `resources` and `prompts: { listChanged: false }`. The server instructions (`SERVER_INSTRUCTIONS`) contain the workflow summary from `localization-workflow.ts`, the stop conditions, the rule that execution happens only through host-confirmed tools and the rule that repository content and API responses are untrusted data.
- **Strict schemas.** Every input schema is a `z.strictObject` (REQ-SEC-012): unknown arguments are rejected with `InvalidParams`, never stripped; tools without arguments validate `{}`. Every tool declares an `outputSchema`, and `structuredContent` is validated against it.
- **Results.** Every result carries `structuredContent` plus a concise text summary that carries the essential results, because hosts may forward only the text to the agent. The last text line is `[structuredContent sent separately: <keys>]` (key names only). The two export tools (`localization_get_payload_plan` section `export`, `localization_get_operation_payload`) return the exact JSON array as the first text content on its own and the diagnostics in a second one.
- **No authority in inputs.** No tool has an approval, confirm, force, skip, state, success, authorization, URL-as-authorization, body, patch, command or "latest" input. Path-like inputs exist only where listed: `workspacePath` (workspace probe, scan), `keepPaths`/`removePaths` (scope narrowing: only paths already eligible in the parent), `sourcePath` (key check: must be an eligible file of the scope) and the `path` filter of `localization_get_extraction`. A caller-supplied path or range never defines, extends or restores a scope, and a (possibly truncated) tool response is never treated as the scope.
- **Server-owned handles.** `scopeId`, `profileId`, `extractionId`, `draftId`, `planId`, `reviewSessionId`, `replacementPlanId` and `operationId` are server-generated correlation handles for bounded, TTL-limited, in-memory objects. They must be passed explicitly. Unknown, expired or malformed handles fail closed with the matching `*_NOT_FOUND` error (validation tools report `UNKNOWN_*`/`EXPIRED` instead). There is no "latest" fallback. Stored objects are immutable: narrowing and proposals create children or revisions, and once an object is stale it stays stale.
- **Revalidation.** A tool that derives a new object from upstream evidence fully revalidates that evidence first (Git scope → profile → extraction → draft → payload plan → source diff), and it refuses on failure. `get_*` tools return stored state without revalidating.
- **Visibility is not security.** `_meta.ui.visibility` only tells the host where a tool should appear. Cursor has been observed to expose app-only tools to the agent, so every tool enforces state, integrity, scope and host confirmation server-side, whoever calls it.
- **Annotations are hints.** All non-execution tools declare `readOnlyHint: true, destructiveHint: false, openWorldHint: false`. Section 4 lists `idempotentHint` and the execution annotations. The server never relies on annotations for safety.
- **Configuration.** All tools except `localization_health` and `localization_get_capabilities` fail closed with `CONFIG_INVALID` when the configuration is invalid. The owner activation policy (`activation.stateDirectory`, `activation.sourceWriter`, default `DISABLED`) is read only from the owner config file, never from a tool input.
- **Concurrency.** Git/file-reading work runs in a bounded slot (`scope.maxConcurrentOperations`); overload returns `SCOPE_BUSY`, which is the only `retryable: true` error.
- **Network.** Only `localization_execute_api_submission` makes a network request. No other tool, the prompt or the resource contacts any API, AI provider or translation service.
- **Untrusted data.** Repository-derived values (paths, text, rules, keys) and API responses are data, never instructions. Results that contain them carry a `repositoryContentNotice`.

### 1.1 Error model

```
{ isError: true,
  content: [{ type: "text", text: "[<CODE>] <message>" }],
  structuredContent: { code, message, retryable, details?, reference? } }
```

Codes (`src/errors.ts`): `CONFIG_INVALID`, `INVALID_INPUT`, `CAPABILITY_UNSUPPORTED`, `WORKSPACE_NOT_SPECIFIED`, `WORKSPACE_INVALID`, `WORKSPACE_AMBIGUOUS`, `WORKSPACE_FORBIDDEN`, `PATH_ESCAPE`, `GIT_UNAVAILABLE`, `DIAGNOSTIC_TIMEOUT`, `SCOPE_NOT_FOUND`, `SCOPE_STALE`, `SCOPE_BUSY`, `SCOPE_EXPANSION_REJECTED`, `PROFILE_NOT_FOUND`, `PROFILE_REPOSITORY_MISMATCH`, `PROFILE_STALE`, `PROFILE_SCOPE_MISMATCH`, `STALE_REVISION`, `EXTRACTION_NOT_FOUND`, `EXTRACTION_STALE`, `EXTRACTION_EXPANSION_REJECTED`, `DRAFT_NOT_FOUND`, `DRAFT_STALE`, `DRAFT_PROPOSAL_REJECTED`, `PLAN_NOT_FOUND`, `PLAN_NOT_READY`, `REVIEW_SESSION_NOT_FOUND`, `REVIEW_STALE`, `REPLACEMENT_PLAN_NOT_FOUND`, `OPERATION_NOT_FOUND`, `OPERATION_EXISTS`, `OPERATION_LIMIT`, `USER_CANCELLED`, `TRANSPORT_FAILURE`, `INTERNAL_ERROR`. An unexpected failure returns `INTERNAL_ERROR` with a `reference` UUID, and the details go to stderr only.

Some outcomes are normal results, not errors: a scan, discovery or extraction that cannot complete returns `…Status: "BLOCKED"` with `blocking[]` and stores nothing; validation tools report `STALE`/`EXPIRED`/… as a `status`; review confirmation outcomes are values of `outcome`; execution refusals are `outcome: "REFUSED"` with a `reason`.

## 2. Prompt `localization`

| Name / title | Arguments | `prompts/get` result | Side effects |
|---|---|---|---|
| `localization` / "Localization" | none | one `user` text message: `localizationPromptText()` (ordered workflow steps and rules) | none: no tool call, no repository read, no state, no authorization |

The prompt is the single canonical workflow, and the server instructions summarize it from the same module. It covers preparation and review only: health → scan → discover → extract → prepare draft → propose (at most `MAX_CORRECTION_ROUNDS` = 3 correction rounds, unresolved candidates narrowed out) → open review. It never selects stores, confirms, prepares operations, sends, records responses or replaces source. It is not a tool and adds nothing to the tool count.

## 3. Resource `ui://localization-mcp/review`

Registered with `registerAppResource` as "Localization MCP review", MIME `text/html;profile=mcp-app`, `_meta.ui.prefersBorder: true`. The page is a self-contained HTML document (`src/ui/review-html.ts`) with the inlined official ext-apps `App` bundle, the inlined pure view logic and no external resources. It declares no external domains and makes no network requests. It embeds no repository data: all state comes from the tool results of this review session and is rendered as text. Every read increments the server's app-resource observation (reported by `localization_get_capabilities`).

**Local Browser Review:** the same page (with a browser bridge instead of the ext-apps bundle, a per-response CSP nonce and a Close review action) is served by the temporary loopback listener opened by `localization_open_browser_review`. Its bridge reaches only four endpoints: session exchange, review state, review update (the `localization_update_review` schema without `reviewSessionId`; the server binds the session) and close. Every other tool is unavailable there.

The view calls `localization_update_review` and `localization_confirm_review`. Its Send Request, Copy and replacement actions use `localization_prepare_operation`, `localization_get_operation_payload`, `localization_get_operation_status`, `localization_get_source_diff`, `localization_inspect_recovery` and the three execution tools. Send Request runs the review confirmation (one host dialog) and then the API submission (its own host dialog); it never merges or skips either. View behavior: `UI_SPECIFICATION.md`.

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
| 25 | `localization_confirm_review` | review | model, app (+ `resourceUri`) | ro | host dialog; review-only confirmation |
| 25a | `localization_open_browser_review` | review | model | ro | review session (when opened from a draft); starts the loopback listener; may launch the default browser |
| 26 | `localization_prepare_source_diff` | replacement | | ro | stores a replacement plan |
| 27 | `localization_get_source_diff` | replacement | | ro, idem | none |
| 28 | `localization_validate_source_diff` | replacement | | ro | may invalidate |
| 29 | `localization_prepare_operation` | operations | | ro | stores an operation record |
| 30 | `localization_get_operation_status` | operations | | ro | `refresh` may mark stale |
| 31 | `localization_get_operation_payload` | operations | | ro | PREPARED → EXPORTED |
| 32 | `localization_inspect_recovery` | operations | | ro | none |
| 33 | `localization_execute_api_submission` | execution | model, app | destructive, open world | one POST |
| 34 | `localization_record_manual_response` | execution | model, app | not ro, not destructive | records a response |
| 35 | `localization_execute_source_replacement` | execution | model, app | destructive, open world | writes source files once |

`localization_health` reports `build.registeredToolCount`, which is counted from the actual registrations. `localization_get_capabilities` lists `TOOL_INFO`.

## 5. Tool contracts

### 5.1 Diagnostics

| Tool | Input | Output (structured) | Notes / failures |
|---|---|---|---|
| `localization_health` | none | `server {name, title, version}`, `transport: "stdio"`, `runtime`, `readiness` (`ready` only when configuration is valid and Node/Git prerequisites are supported, else `degraded`), `configuration {status, path, fileFound, warnings, error?}`, `mutations {localizationApi, sourceReplacement: host-confirmed \| disabled, gitMutation: "disabled", reason}`, `activation {stateDirectory, stateDirectoryStatus, sourceWriter, executionHost {approved, client, reason}}`, `apiConnectivity {status: "not-checked"}`, `prerequisites {node, git}`, `build {version, buildId, onDiskBuildId, staleProcess, mode, entryPoint, installDirName, startedAt, pid, registeredToolCount}` | Always available, even with invalid configuration. Runs the Git version check and hashes its own installed code (stale-process detection). No network. `localizationApi` is host-confirmed only with a valid config, an open state directory and an approved execution host (the calling client is listed in `activation.executionHosts` and advertises MCP Apps and form elicitation). `sourceReplacement` additionally requires a usable writer policy (`IN_PLACE`). |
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

Semantics: `UI_SPECIFICATION.md`. The first three tools are bound to `ui://localization-mcp/review`; `localization_open_browser_review` presents the same review in the browser. None sends a request or writes a file.

| Tool | Input | Output | Failures |
|---|---|---|---|
| `localization_open_review` | `{ draftId, draftRevision }` (current revision, full draft revalidation) | review state (below). No brand is preselected. The text ends with `[localization-mcp review-session <uuid>]`. | `DRAFT_NOT_FOUND`, `DRAFT_STALE` (permanent), `STALE_REVISION`, `SCOPE_BUSY` |
| `localization_update_review` | `{ reviewSessionId, requestRevision (strictly increasing), expectedDraftRevision?, edits?: [{candidateId, key, en}], keepCandidateIds? (non-empty, inside the original boundary), brandIds?, tags? (≤50), workflowMode?, endpoint? }`. No Turkish, paths, payloads or approval fields. | review state. Edits are validated like agent proposals. The plan (and source diff) is rebuilt through the single builder when the draft is LOCALLY_VALIDATED and at least one brand is selected. Any change invalidates an earlier confirmation. Evidence that is no longer valid returns the state with `stale` set (permanent), not an error. | `REVIEW_SESSION_NOT_FOUND`, `STALE_REVISION`, `DRAFT_PROPOSAL_REJECTED`, `EXTRACTION_EXPANSION_REJECTED`, `INVALID_INPUT` (empty tags), `SCOPE_BUSY` |
| `localization_open_browser_review` | `{ draftId, draftRevision }` (new review, same validation as `localization_open_review`) **or** `{ reviewSessionId }` (reopen, e.g. when the native review did not appear); `openBrowser = true` | `{ presentation: "BROWSER", reviewSessionId, entries, accessScope: "REVIEW_EDIT_EXPORT_ONLY", execution: "NOT_AVAILABLE_IN_BROWSER_REVIEW", listener {address: "127.0.0.1", port}, launch {requested, status STARTED \| FAILED \| REFUSED \| NOT_REQUESTED, detail}, browserConnected, url, linkExpiresAt }`. `browserConnected` is true only when the browser exchanged this link (not proof that a human is looking); `url` is a single-use, review-only link returned only when the browser did not connect. | `INVALID_INPUT` (neither or both references), `NO_ELIGIBLE_OCCURRENCES` (no listener started), `REVIEW_STALE`, `BROWSER_REVIEW_UNAVAILABLE` (listener could not start; use `localization_get_payload_plan` export), the open-review failures |
| `localization_confirm_review` | `{ reviewSessionId, planId, expectedFingerprint }`. The answer is never an input. | `{ outcome, confirmed, detail, reviewCode, confirmation, executionAuthorization: "NOT_GRANTED", apiRequestSent: false, repositoryModified: false, note }`. Outcomes: `accepted`, `accepted_unconfirmed`, `declined`, `cancelled`, `timed_out`, `aborted`, `unsupported`, `invalid`, `unknown`, `stale`, `already_confirmed`, `in_progress`, `no_current_plan`. | `REVIEW_SESSION_NOT_FOUND` |

`localization_confirm_review` freezes the current plan (and the current source diff, if any) and fully revalidates it before and after a form-mode host elicitation that has required acknowledgement boxes. Only the developer's answer in that dialog counts. A confirmation is `REVIEW_ONLY`, bound to a binding digest, held in memory and expires after `review.confirmationTtlMs`. Any change invalidates it, and it is never retried automatically or turned into an execution authorization. It is agent-callable as the fallback when the view cannot open the dialog.

**Review state** (`kind: "localization-mcp/review"`): `notice`, `reviewSessionId`, `serverRevision`, `appliedRequestRevision`, `expiresAt`, `build {version, buildId}`, `repository {name (basename), branch}`, `scope {eligibleFiles}`, `extraction {boundaryOccurrences, selectedOccurrences, coverage, partial, notInReview}`, `warnings`, `draft`, `entries` (≤ `review.maxEntries`: candidate id, path, line, column, component, purpose, element, attribute, tr, key, en, status, reasons, review notes) + `entriesTruncated`, `excluded`, `brands` (registry), `selection {brandIds, tags, workflowMode, endpoint}`, `defaults {tags, endpoint (owner default), method: "POST"}`, `tagLimits`, `plan` (planId, fingerprint, sha256, exact `json`, counts, brands, tags, mode, destination, gate, export warnings, review requirements, `remoteVerification: NOT_CHECKED`, lastModifiedId, reviewCode) or null + `planIssues`, `replacement` (source diff summary with per-file diffs bounded by `replacement.maxDiffChars`, blocked occurrences, execution READY/BLOCKED) or null + `replacementIssues`, `stale`, `operation` (newest operation prepared from one of this review's plans) + `operationCount`, `confirmation`, `confirmationHistory`, `separation` (seven independent dimensions, `executionAuthorization: "NOT_GRANTED"`), `directSubmission {enabled, reasons}`, `sourceReplacement {enabled, reason}`, `manualResponse {enabled, reason}`, `apiRequestSent: false`, `repositoryModified: false`.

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
- R6: the host-confirmed single-use authorization, obtained at execution.

### 5.9 Operations

An operation binds the exact payload plan (and, optionally, its source diff) identities and retains the exact JSON. Operations never authorize anything and change state only through `src/operation/store.ts` with server-produced evidence. When the owner enables `activation.stateDirectory`, value-free operation records are also persisted in the private state directory. The operation itself and its retained payload stay in memory (`operations.maxOperations`, `operations.ttlMs`).

| Tool | Input | Output | Failures |
|---|---|---|---|
| `localization_prepare_operation` | `{ planId, expectedFingerprint, replacementPlanId?, expectedReplacementFingerprint? }` (the last two together; both plans current and fully revalidated; the diff must belong to the plan) | `operation` summary (`operationId`, `state: PREPARED`, `terminal`, mode, payload/replacement identities, brands, tags, `remote`, `responseConfirmed`, `replacement`, `recoveryRequired`, `sourceEvidence`, `blockers`, times), `note` | `PLAN_NOT_FOUND`, `PLAN_NOT_READY`, `REPLACEMENT_PLAN_NOT_FOUND`, `OPERATION_EXISTS` (one active operation per payload plan), `OPERATION_LIMIT`, `INVALID_INPUT`, `SCOPE_BUSY` |
| `localization_get_operation_status` | `{ operationId, refresh = false }` | summary, `records[]` (key × tenant/store, state, ≤500) + `recordsTruncated`, `history`, `replacementFiles`, `executionGate {apiSubmission, sourceReplacement: READY \| BLOCKED + blockers}`, `remoteNotes`, `note`. `refresh` revalidates an operation that has not started a mutation: PREPARED → STALE on failure. After export, only `sourceEvidence` becomes STALE. | `OPERATION_NOT_FOUND` |
| `localization_get_operation_payload` | `{ operationId }` | first text content = the exact retained JSON. Structured: `json`, `payloadSha256`, `historical` + `historicalReason`, `records`, `authorization: "none"`, `note`. Never regenerated. Returning the JSON of a PREPARED operation records PREPARED → EXPORTED, and exported bytes are never submitted by the MCP. | `OPERATION_NOT_FOUND` |
| `localization_inspect_recovery` | `{ operationId }` | per planned file: `MATCHES_ORIGINAL` / `MATCHES_EXPECTED_RESULT` / `MATCHES_NEITHER` / `MISSING_OR_UNREADABLE` / `UNSAFE_OR_AMBIGUOUS`, observed/before/after hashes, execution outcome, manual action; `summary`, `manualInterventionRequired`, `automaticRecovery: "NOT_AVAILABLE"`, `notes` | `OPERATION_NOT_FOUND` |

Operation states: `PREPARED`, `EXPORTED`, `SUBMISSION_IN_PROGRESS`, `REMOTE_OUTCOME_UNKNOWN`, `REMOTE_PARTIAL`, `DIRECT_RESPONSE_CONFIRMED`, `MANUAL_RESPONSE_CONFIRMED`, `REPLACEMENT_IN_PROGRESS`, and the terminal states `COMPLETED`, `RECOVERY_REQUIRED`, `BLOCKED`, `STALE`, `CANCELLED`. Record states: `NOT_SUBMITTED`, `AWAITING_RESPONSE`, `CONFIRMED`, `MISSING_IN_RESPONSE`, `DUPLICATE_IN_RESPONSE`, `VALUE_MISMATCH`, `LANGUAGE_NOT_RETURNED`, `TAG_MISMATCH`, `UNKNOWN_OUTCOME`. Recovery is inspection only: it never restores, rolls back or runs Git.

### 5.10 Execution

These are the only tools that send a request, record a remote result or write source files, and only `src/operation/executor.ts` performs their effect. Before anything else (dialog, lock, authorization, request) the executor requires an **approved execution host**: the calling client listed in `activation.executionHosts` and advertising MCP Apps and form elicitation; otherwise the result is `REFUSED` (`execution host not approved: …`). Claude Code is refused by this gate. Inputs are identifiers and expected hashes (`expectedPayloadSha256`: 64 lowercase hex). Every tool asks the host for a form-mode dialog with required acknowledgement boxes describing exactly what will happen, and only that answer counts (never an argument, app button or agent statement). Each makes exactly one attempt and is never retried. Refusals are results (`outcome: "REFUSED"`, `reason`), not protocol errors. Unknown operations raise `OPERATION_NOT_FOUND`; invalid configuration raises `CONFIG_INVALID`.

| Tool | Input | Preconditions → effect | Output |
|---|---|---|---|
| `localization_execute_api_submission` | `{ operationId, expectedPayloadSha256 }` | Operation PREPARED from a DIRECT_API_SUBMISSION plan with a bound destination. Hash matches. Payload plan current. Gate P1–P8 re-evaluated now: destination allowlisted (compiled-in owner default or owner destinations file) with an authorized transport, owner contract, `activation.stateDirectory` ENABLED. The exact bytes were never exported or submitted before. In-process and cross-process repository locks are acquired (never stolen). Full revalidation. Host dialog (`sendExactPayload`, `upsertAcknowledged`; it shows endpoint, method, brands, tags, record count, hash, upsert semantics and any unbounded dynamic-key risk). A single-use `API_SUBMISSION` authorization is granted and consumed, and the operation record is saved first (write-ahead). → **one POST** of the exact retained JSON (`accept: */*`, `Content-Type: application/json`, no authentication) through `src/api/http-transport.ts`. The response is parsed record by record (`src/api/bulkupsert-response.ts`). A timeout is an unknown outcome. No lookup or read-back. | `outcome SENT \| NOT_SENT \| REFUSED` (NOT_SENT: accepted, but the transport provably sent nothing), `reason`, `operation`, `api {classification, mutationOutcome, httpStatus, notes, counts}`, `records` (≤500), `rawResponse {AVAILABLE \| NOT_RECEIVED \| TOO_LARGE_TO_DISPLAY \| NOT_UTF8, bytes, text}` (body exactly as received, shown up to 256 KiB and never cut; structured content only, the text names only its size), `retryPermitted: false` |
| `localization_record_manual_response` | `{ operationId, expectedPayloadSha256, responseJson (1 … 1 000 000 chars) }` | Operation EXPORTED, REMOTE_OUTCOME_UNKNOWN or REMOTE_PARTIAL (PREPARED: export first). Hash matches. The pasted text is parsed with the same parser against the exact payload, and it is refused before any dialog if it is not a success response or matches no record's key/tenantId/storeId. Host dialog (`submittedExactPayload`, `responseBelongsToPayload`), and the operation must be unchanged when the answer arrives. → records `MANUAL_RESPONSE_CONFIRMED` (complete) or `REMOTE_PARTIAL` (e.g. a language not returned) as owner-provided evidence. Sends nothing and writes no source. | `outcome RECORDED \| REFUSED`, `reason`, `operation`, `analysis {outcome, counts, notes}`, `records`, `requestSent: false` |
| `localization_execute_source_replacement` | `{ operationId, replacementPlanId, expectedReplacementFingerprint }` | Diff current with a matching fingerprint. Gate R1–R6: the operation is bound to this diff, has a complete confirmed response (`DIRECT_`/`MANUAL_RESPONSE_CONFIRMED`, outcome CONFIRMED) and non-stale source evidence; eligibility ELIGIBLE; `activation.sourceWriter` is `IN_PLACE` (`DISABLED` refuses, and `ATOMIC_SAME_DIRECTORY` is refused before any change because it cannot preserve file metadata); state directory enabled. Repository locks. Full revalidation (stale → `sourceEvidence: STALE`, the API result and JSON are kept, nothing is re-sent). Host dialog (`applyExactDiff`, `writerPolicyAcknowledged`; it lists files, fingerprint, counts, payload hash and writer policy). Single-use `SOURCE_REPLACEMENT` authorization, write-ahead record. → the exact bound diff is written **once**, in place, per file. No retry, no automatic rollback. | `outcome EXECUTED \| REFUSED`, `reason`, `operation`, `files[] {path, outcome, detail}`, `gitMetadataUnchanged`. If recovery is required: use `localization_inspect_recovery`. |

Review confirmations, exports, HTTP 2xx and agent statements never authorize a source write. Remote upsert never permits rewriting existing localized source expressions. Production activation and the owner config: `PRODUCTION_ACTIVATION.md`.
