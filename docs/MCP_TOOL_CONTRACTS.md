# MCP Tool Contracts — Localization MCP

| Field | Value |
|---|---|
| Document status | PHASE 00 draft — **[PROVISIONAL]** tool surface, pending owner approval and PHASE 01 host verification |
| Last updated | 2026-12-09 (PHASE 09 operation tools) |

## 0. Implemented diagnostic tools (PHASE 01, corrected in PHASE 01.1) — all read-only

These are the **only** tools the server exposes. None has a side effect on any repository, Git index or remote system; none accepts an approval input. Every tool declares an `outputSchema`; every result carries validated `structuredContent` plus a concise text summary whose last line is `[structuredContent sent separately: <keys>]` (keys only, no values) (FIX-003). Errors use the §5 model with codes from `src/errors.ts` (`CONFIG_INVALID`, `INVALID_INPUT`, `CAPABILITY_UNSUPPORTED`, `WORKSPACE_NOT_SPECIFIED`, `WORKSPACE_INVALID`, `WORKSPACE_AMBIGUOUS`, `WORKSPACE_FORBIDDEN`, `PATH_ESCAPE`, `GIT_UNAVAILABLE`, `DIAGNOSTIC_TIMEOUT`, `PROBE_SESSION_NOT_FOUND`, `USER_CANCELLED`, `TRANSPORT_FAILURE`, `INTERNAL_ERROR`). Unexpected errors return `INTERNAL_ERROR` with a reference ID; details go to stderr only.

Observed host behavior (Cursor 3.31.11): the Cursor Agent receives the text summary, not `structuredContent`; app-only visibility was not enforced (`CURSOR_COMPATIBILITY.md`). Neither affects any security property.

| Tool | Visibility | Input | Output (structured) | Side effects | Prerequisites / failure |
|---|---|---|---|---|---|
| `localization_health` | model | none | identity (version 0.1.1), `transport`, runtime, `phase` (`PHASE 01.1`), `readiness`, configuration status, `mutations` (all `"disabled"`), `apiConnectivity: { status: "not-checked" }`, `build: { version, phase, buildId, onDiskBuildId, staleProcess, mode, entryPoint, installDirName, startedAt, pid, registeredToolCount }` (ADR-032) | reads its own code files to hash them; no network | always available |
| `localization_get_capabilities` | model | none | protocol, client, advertised capabilities, evidence per capability (`unsupported`/`advertised`/`observed`/`unknown`, `verified: false`), workspace context, tool list | none | always available |
| `localization_probe_workspace` | model | `{ workspacePath?: absolute string, useRoots?: boolean = true }` | resolution + per-source candidates (`valid`/`invalid`/`forbidden`/`unavailable`), roots, env interpolation status, notes, `processCwd.usedForResolution: false`, `authorization: "none"` | `git rev-parse` / `git symbolic-ref` only; may send `roots/list` | `CONFIG_INVALID` |
| `localization_probe_approval` | model | none | `{ probeId, outcome, confirmValue, detail, authorization: "none", mutationPathExists: false, note }`; outcomes `accepted` (accept + `confirmDiagnostic=true` only), `accepted_unconfirmed`, `declined`, `cancelled`, `timed_out`, `aborted`, `unsupported`, `invalid`, `unknown` | one form `elicitation/create` if advertised; cancelled with the tool call | `CONFIG_INVALID`; never authorization |
| `localization_probe_app` | model + app (`_meta.ui.resourceUri`) | none | probe state: `kind`, `diagnosticOnly`, `notice`, **`probeSessionId`** (server-generated UUID v4, 15 min), `expiresAt`, `brands`, `syntheticTranslation`. Text includes `[localization-mcp probe-session <id>]` | creates one in-memory probe session | `CONFIG_INVALID` |
| `localization_probe_app_state` | **app only** | `{ probeSessionId }` | same probe state for **that** session only | none | unknown/expired/malformed ID → `PROBE_SESSION_NOT_FOUND` (fail closed); no "latest session" lookup |
| `localization_probe_app_action` | **app only** | `{ probeSessionId, selectedBrandIds: BrandId[] (unique, ≤5), requestConfirmation?: boolean = false }` | echo with `probeSessionId`, selected brands (composite tenant/store), counts, synthetic payload (`tr`+`en`, provisional `lastModifiedId: 1`, `tag: ["atlas"]`), optional confirmation outcome, `apiRequestSent: false`, `repositoryModified: false`, `callerOrigin: "unverified…"` | optional elicitation | invalid/duplicate brands, missing or unknown session → error |

Resource: `ui://localization-mcp/compatibility-probe` (`text/html;profile=mcp-app`). The page embeds no brand or translation data; it obtains state natively from the `localization_probe_app` result or via `localization_probe_app_state`, and reports which mechanism worked (ADR-028).

## 0a. Implemented Git scope tools (PHASE 02) — read-only

All four are model-visible, annotated read-only/non-destructive, declare input and output schemas, return `structuredContent` plus a concise text summary, never return file contents or raw diffs, never accept caller-built snapshots or ranges, and always report `authorization: "none"`. Semantics: `GIT_SCOPE_POLICY.md`.

| Tool | Input | Output (structured) | Side effects | Failures |
|---|---|---|---|---|
| `localization_scan_git_scope` | `{ workspacePath?: absolute path, useRoots?: boolean = true }` | `snapshotStatus` `CREATED`/`BLOCKED`; scope summary (`scopeId`, `rootScopeId`, `parentScopeId`, `fingerprint`, `createdAt`, `expiresAt`, repository, baseline `{mode, headOid, branch, detached}`, counts, classification and exclusion summaries, warnings); eligible file list (bounded, `eligibleFilesTruncated`); `blocking[]`; workspace `{repositoryRoot, sources, rootsStatus}`; `semanticNote` | Read-only Git + file reads; stores one immutable snapshot in memory | `WORKSPACE_*`, `PATH_ESCAPE`, `GIT_UNAVAILABLE`, `CONFIG_INVALID`, `SCOPE_BUSY`; blocked states are a `BLOCKED` result, not an error |
| `localization_get_git_scope` | `{ scopeId }` | summary + `files[]` (full per-file evidence incl. ranges, bounded by `maxResponseFiles` with `filesTruncated`) + `excluded[]` + `narrowing` | none | `SCOPE_NOT_FOUND` (unknown/expired/malformed) |
| `localization_validate_git_scope` | `{ scopeId }` | `{ scopeId, status, reasons[], fingerprint, checkedAt, note }` — status `VALID`/`STALE`/`EXPIRED`/`UNKNOWN_SCOPE`/`REPOSITORY_UNAVAILABLE`/`UNSAFE_REPOSITORY_STATE`/`VALIDATION_FAILED` | Read-only re-collection; never updates the snapshot | `SCOPE_BUSY` |
| `localization_narrow_git_scope` | `{ scopeId, keepPaths? \| removePaths? }` (exactly one) | `{ scope (child summary), removedPaths, authorization }` | Stores one child snapshot | `SCOPE_EXPANSION_REJECTED`, `SCOPE_STALE`, `SCOPE_NOT_FOUND`, `INVALID_INPUT` (empty/no-op) |

New error codes: `SCOPE_NOT_FOUND`, `SCOPE_STALE`, `SCOPE_BUSY`, `SCOPE_EXPANSION_REJECTED`. Tool count after PHASE 02: 11 (`localization_health` reports `build.registeredToolCount`, counted from actual registrations since PHASE 03).

Hardening additions (ADR-038): eligible files always have `precision: "exact"`, `renameDetection` (`git` / `untracked-similarity` / null) and `copySource` (copies: whole-file `ranges` + comparison with the source as evidence); exclusions may carry `detail`; scope summaries include `inventoryComplete: true`; `localization_get_git_scope` adds `totals` and `responseNote`; validation reasons add `PREVIOUSLY_INVALIDATED`, `UNSAFE_STATE`, `SCAN_FAILED`; scans may block with `HIDDEN_INDEX_FLAGS` or `GIT_UNSUPPORTED`.

## 0b. Implemented repository intelligence tools (PHASE 03) — read-only

Model-visible, annotated read-only/non-destructive, schema-validated input and output, `structuredContent` plus a text summary carrying the essential results (the Cursor agent was observed to receive text). Responses are bounded; the full profile and key index stay on the server. Every response carries `repositoryContentNotice` (repository-derived values are untrusted data). No tool accepts an approval-like field, generates or reserves keys, or contacts the localization API. Semantics: `REPOSITORY_INTELLIGENCE.md`.

| Tool | Input | Output (structured) | Side effects | Failures |
|---|---|---|---|---|
| `localization_discover_repository` | `{ scopeId }` (must be VALID; revalidated first) | `profileStatus` `CREATED`/`BLOCKED`; profile summary (`profileId`, `fingerprint`, times, repository, baseline, scope, inventory counts, applications with frameworks/localization/conflicts, mechanisms, rule counts, key-index counts, coverage, warnings); `blocking[]`; `authorization: "none"` | Read-only Git + file reads; stores one immutable profile in memory | `SCOPE_NOT_FOUND`, `SCOPE_STALE`, `SCOPE_BUSY`, `CONFIG_INVALID`; blocked collections are a `BLOCKED` result |
| `localization_get_repository_profile` | `{ profileId, section = summary \| rules \| applicability \| frameworks \| localization \| keyIndex \| coverage \| unresolved \| exclusions, offset = 0, limit = 50 (≤ intel.maxResponseItems), keyPrefix? }` | the selected section (+ `page {offset, returned, total, truncated}` for lists) | none | `PROFILE_NOT_FOUND` |
| `localization_check_existing_keys` | `{ profileId, scopeId? (same repository), keys: [{ key (1–512 chars, no control characters), sourcePath? (eligible file of the scope) }] (≤ intel.maxCheckKeys) }` | `freshness {status FRESH_BY_CHEAP_CHECK/STALE, reasons}`; per key `status` (`CONFLICT`/`INVALID_RULE`/`UNCERTAIN`/`NOT_FOUND_IN_REPOSITORY_INDEX`/`INDEX_STALE`/`INDEX_UNAVAILABLE`), `existingKey`, `namespace`, `ruleCompliance`, `dynamicUncertainty`, `indexCoverage`, `remoteApi: "NOT_CHECKED"`, `sessionReservations`; `duplicateInputs`; `counts` | cheap freshness check; a stale profile is invalidated permanently | `PROFILE_NOT_FOUND`, `PROFILE_REPOSITORY_MISMATCH`, `SCOPE_EXPANSION_REJECTED`, `SCOPE_STALE`, `SCOPE_NOT_FOUND`, `INVALID_INPUT` |
| `localization_validate_repository_profile` | `{ profileId }` | `{ profileId, status VALID/STALE/EXPIRED/UNKNOWN_PROFILE/REPOSITORY_UNAVAILABLE/VALIDATION_FAILED, reasons[], fingerprint, checkedAt, note }` | full re-collection and re-hash; never refreshes the profile | `SCOPE_BUSY` |

New error codes: `PROFILE_NOT_FOUND`, `PROFILE_REPOSITORY_MISMATCH`. Tool count after PHASE 03: 15.

**PHASE 04.1 extensions (no new tools, ADR-056…060):** profile `coverage` gains `messageSources { repositoryLocal INDEXED/NONE_FOUND, runtimeLoading NOT_DETECTED/DETECTED_NOT_INDEXED, remoteApiChecked: false, remote: "NOT_CHECKED" }` and counts `vueFiles`, `runtimeMessageLoaders`; section `frameworks` gains `nuxt[]` (root, configPath, config facts, nuxtMajor, srcDir + provenance, i18nModule `{declared, registered YES/NO/UNKNOWN}`, autoImports `{useI18n, reason}`, aliases `[{alias, target, status, reason}]`) and `extractionSupport` lists the adapters; section `localization` gains `runtimeMessages { count, loaders[{path, line, method}] }`; mechanism `vue-i18n`/`nuxt-i18n` support is `KEY_RECOGNITION_PARTIAL`; key-index detections add `template-call`, `component-keypath`, `template-directive`; new coverage reasons `UNSUPPORTED_SFC_CONTENT`, `SFC_I18N_CUSTOM_BLOCKS`, `UNRESOLVED_ALIAS_IMPORTS`, `RUNTIME_MESSAGE_LOADING`; rule constraint kind `SEGMENT_COUNT`. Key-check results gain `messageSources` and `availability: "NOT_ESTABLISHED"` (always) and the reason `RUNTIME_MESSAGES_NOT_INDEXED`. Text summaries report Nuxt facts, message sources and availability.

## 0c. Synthetic payload export demo (PHASE 03.1) — diagnostic, read-only

Resource `ui://localization-mcp/payload-export-demo` (`text/html;profile=mcp-app`), built like the compatibility probe (inlined official `App` bundle, inlined unit-tested pure functions, no embedded data, no external resources, no network). Synthetic entries only (`diagnosticDiscoverKey` Keşfet/Discover, `diagnosticFreeShippingKey` Ücretsiz Kargo/Free Shipping).

| Tool | Visibility | Input | Output (structured) | Notes |
|---|---|---|---|---|
| `localization_open_payload_demo` | model + app | `{ selectedBrandIds?: BrandId[], tags?: string[] }` (optional, text-mode export for hosts without MCP Apps) | session state (`demoSessionId`, brands, synthetic entries, defaults `{tags: ["atlas"], endpoint, workflowMode: MANUAL_EXPORT}`, limits, build) + `preview` (null unless brands were given) | Text contains the notice, the JSON (if requested) and a server-written session marker. No brand preselected in the view. |
| `localization_payload_demo_update` | **app only** | `{ demoSessionId, revision (strictly increasing), selectedBrandIds, selectedEntryKeys (synthetic only), tags, endpoint (text, ≤4096), workflowMode }` | `preview { ready, json, sha256, payload, counts, issues, tagErrors, validity }`, `endpoint { syntax, isDefault, locallyAllowlisted, approvedForLiveExecution: false, liveExecutionBlockers, networkActivity: "none" }`, `plan { fingerprint, approvalImpact: NO_PRIOR_PLAN/UNCHANGED/INVALIDATED, boundValues }`, `directSubmission { enabled: false, reasons }`, `apiRequestSent: false`, `repositoryModified: false`, session | `STALE_REVISION` for non-increasing revisions; `PROBE_SESSION_NOT_FOUND` for unknown/expired/malformed sessions; `INVALID_INPUT` for non-synthetic entries. |

New error code: `STALE_REVISION`. There is no generic HTTP/request tool and no submission tool. Tool count after PHASE 03.1: 17.

## 0d. Static text extraction tools (PHASE 04) — read-only

Model-visible, read-only/non-destructive, validated input/output, `structuredContent` plus a text summary listing the candidates (the Cursor agent was observed to receive text); every response carries a repository-content notice and `authorization: "none"` where applicable. Semantics: `EXTRACTION_POLICY.md`.

| Tool | Input | Output (structured) | Failures |
|---|---|---|---|
| `localization_extract_static_texts` | `{ scopeId, profileId }` | `extractionStatus` CREATED/BLOCKED; summary (`extractionId`, `rootExtractionId`, `parentExtractionId`, `fingerprint`, times, repository, baseline, scope, profile `{profileId, fingerprint, inputsDigest}`, adapters, counts, coverage `{status COMPLETE/PARTIAL, requiresReview, reasons}`, `candidatesInSnapshot`, warnings); `candidatePreview` (≤ 50, flagged when truncated); `blocking`; `consumptionNote` | `SCOPE_NOT_FOUND`, `PROFILE_NOT_FOUND`, `PROFILE_REPOSITORY_MISMATCH`, `PROFILE_SCOPE_MISMATCH`, `SCOPE_STALE`, `PROFILE_STALE`, `SCOPE_BUSY`; BLOCKED codes `STALE_SOURCE`, `LIMIT_EXCEEDED`, `INCONSISTENT_STATE`, `GIT_FAILURE` |
| `localization_get_extraction` | `{ extractionId, section = candidates \| summary \| exclusions \| files, offset, limit (≤ extraction.maxResponseItems), path? }` | summary + the section (+ `page`) | `EXTRACTION_NOT_FOUND` |
| `localization_validate_extraction` | `{ extractionId }` | `{ extractionId, status VALID/STALE/EXPIRED/UNKNOWN_EXTRACTION/VALIDATION_FAILED, reasons, fingerprint, checkedAt, note }` | `SCOPE_BUSY` |
| `localization_narrow_extraction` | `{ extractionId, keepCandidateIds \| removeCandidateIds }` | `{ extraction (child summary), removedCandidateIds, authorization }` | `EXTRACTION_EXPANSION_REJECTED`, `EXTRACTION_STALE`, `EXTRACTION_NOT_FOUND`, `INVALID_INPUT` |

**PHASE 04.1 extensions (no new tools):** adapters `html@1` and `vue-sfc@1`; summaries gain `outcome { status EMPTY_SCOPE/NO_SUPPORTED_FILES/PROCESSED_PARTIAL/PROCESSED_COMPLETE, eligibleFiles, supportedFiles, processedFiles, detail }` and `vue` (aggregate: files, templatesProcessed, templatesUnsupported, scriptBlocksProcessed, localizedExpressions, unverifiedTranslationCalls, dynamicExpressions, scriptLiteralsNotExtracted, unsupportedSyntax) or null; `files[]` entries gain `vue` (per-file report) or null; `replacementContext.kind` adds `vue-text`, `vue-attribute-value`, `vue-bound-string-literal`, `quote` may be `` ` `` and `outerQuote` is added; coverage reason `UNSUPPORTED_SFC_CONTENT`; extraction schema version 2. Text summaries state the outcome and the Vue processing line.

Candidate fields: `EXTRACTION_POLICY.md` §9. Summaries include `consumption { mode COMPLETE_FOR_SUPPORTED_FILES / PARTIAL_REQUIRES_EXPLICIT_ACKNOWLEDGEMENT, candidatesOnly: true, rules }` (§11), inherited by narrowed extractions. New error codes: `PROFILE_STALE`, `PROFILE_SCOPE_MISMATCH`, `EXTRACTION_NOT_FOUND`, `EXTRACTION_STALE`, `EXTRACTION_EXPANSION_REJECTED`. Tool count: **21**.

## 0e. Translation & key drafting tools (PHASE 05) — read-only

Model-visible, read-only/non-destructive, strict validated inputs, validated `structuredContent` plus a text summary written for the Cursor Agent (task, candidates with context, rules, per-candidate results). Semantics: `KEY_TRANSLATION_POLICY.md`. Every result states remote verification `NOT_CHECKED`; none authorizes anything (`authorization: "none"` where applicable).

| Tool | Input | Output (structured) | Failures |
|---|---|---|---|
| `localization_prepare_translation_draft` | `{ extractionId }` | `draftStatus` CREATED / NO_CANDIDATES / BLOCKED; draft summary (`draftId`, `revision`, `fingerprint`, `parentFingerprint`, times, `status`, `counts`, repository, baseline, extraction `{id, rootId, fingerprint, coverage, consumptionMode, outcome}`, scope, profile, keyIndex `{coverage, reasons, messageSources}`, `baselineKeyEvidence`, conventions, restrictions `{partialExtraction, acknowledgementRequired, rules}`, remote, `notMeaning`); `candidates` (≤ translation.maxResponseItems) with `candidatesTruncated`; `rules`; `proposalFormat`; `blocking` | `EXTRACTION_NOT_FOUND`, `EXTRACTION_STALE`, `SCOPE_NOT_FOUND`, `SCOPE_BUSY`; BLOCKED codes `STALE_SOURCE`, `GIT_FAILURE`, `SOURCE_CHANGED`/`PROFILE_*` |
| `localization_propose_translations` | `{ draftId, expectedRevision, proposals: [{ candidateId, key (1–512), en (≤ 4000) }] (1…translation.maxProposalsPerSubmission) }` — strict: no other field | new draft summary, `validity` VALID/STALE, `accepted` / `rejected` / `unresolved` entries of this submission (status, key, en, reasons, review, keyCheck, reservation, remoteVerification), `missingCandidates`, `remoteVerification: NOT_CHECKED`, `note` | `DRAFT_NOT_FOUND`, `DRAFT_STALE`, `STALE_REVISION`, `DRAFT_PROPOSAL_REJECTED` (unknown/duplicate candidate IDs; nothing changed), `INVALID_INPUT`, `SCOPE_BUSY` |
| `localization_get_translation_draft` | `{ draftId, section = summary \| candidates \| entries \| logicalEntries \| rules, offset, limit }` | summary + section (+ `page`); `logicalEntries` (`{ key, tr, en }[]`) only when every candidate is LOCALLY_VALIDATED and the draft is not stale (`logicalEntriesAvailable`); `validity` STALE or NOT_REVALIDATED_IN_THIS_CALL | `DRAFT_NOT_FOUND` |
| `localization_validate_translation_draft` | `{ draftId, expectedRevision?, expectedFingerprint? }` | `{ status VALID/STALE/SUPERSEDED/EXPIRED/UNKNOWN_DRAFT, draftStatus, revision, fingerprint, reasons, payloadCompatibility {status COMPATIBLE/NOT_READY/INCOMPATIBLE, logicalEntries, recordsForAllBrands, issues}, remoteVerification, checkedAt, note }` | `SCOPE_BUSY` |

New error codes: `DRAFT_NOT_FOUND`, `DRAFT_STALE`, `DRAFT_PROPOSAL_REJECTED`. PHASE 03 key-check results gain `remoteVerification { status: NOT_CHECKED, reasons }` (ADR-061); runtime message loading no longer appears as a local coverage reason. Config section `translation.*` (`maxDrafts` 8, `ttlMs` 30 min, `maxReservations` 5000, `maxProposalsPerSubmission` 200, `maxResponseItems` 200). Tool count: **25**.

## 0f. Payload plan tools (PHASE 06) — read-only

Model-visible, read-only/non-destructive, strict inputs, validated `structuredContent`, concise text. Semantics: `API_CONTRACT.md` §6.2, §8–§11. No execution tool, no network access.

| Tool | Input | Output | Failures |
|---|---|---|---|
| `localization_prepare_payload_plan` | `{ draftId, draftRevision, brandIds: BrandId[] (1–5, no default), tags = ["atlas"], workflowMode = MANUAL_EXPORT \| DIRECT_API_SUBMISSION, endpoint? (assessed for DIRECT; default = owner endpoint; ignored in MANUAL_EXPORT) }` | `plan` (planId, fingerprint, times, repository, draft, extraction, scope, mode, brands with tenant/store, tags, entries, sha256, counts, `lastModifiedId {value 1, PROVISIONAL_UNVERIFIED}`, destination assessment or null, endpointIgnored, localValidation, remoteVerification `NOT_CHECKED`, reviewRequirements, export {available, warnings}, gate {BLOCKED, prerequisites P1…P9, blockers}); `json` (exact body); `missingApiEvidence`; `exportNote`; `authorization: "none"` | `DRAFT_NOT_FOUND`, `DRAFT_STALE`, `STALE_REVISION`, `PLAN_NOT_READY` (draft not LOCALLY_VALIDATED), `INVALID_INPUT` (tags/brands), `SCOPE_BUSY` |
| `localization_get_payload_plan` | `{ planId, section = summary \| export }` | summary + validity; **export**: the first text content is exactly the JSON array, diagnostics follow in a second text content; `json` null when stale | `PLAN_NOT_FOUND` |
| `localization_validate_payload_plan` | `{ planId, expectedFingerprint? }` | `{ status VALID / STALE / SUPERSEDED / EXPIRED / UNKNOWN_PLAN / FINGERPRINT_MISMATCH, fingerprint, reasons, exportAvailable, gate, missingApiEvidence, remoteVerification, checkedAt, note }` | `SCOPE_BUSY` |

New error codes: `PLAN_NOT_FOUND`, `PLAN_NOT_READY`. Config `payloadPlans.*` (`maxPlans` 8, `ttlMs` 30 min). Tool count: **28**.

## 0g. Interactive review tools (PHASE 07) — read-only for the repository and the API

Strict inputs, validated `structuredContent`, concise text; all bound to `ui://localization-mcp/review`. No tool sends a request, writes a file or runs a Git mutation. Semantics: `UI_SPECIFICATION.md` §2a, `ARCHITECTURE.md` §6.5a.

| Tool | Visibility | Input | Output | Failures |
|---|---|---|---|---|
| `localization_open_review` | model, app | `{ draftId, draftRevision }` (current revision; full draft revalidation first) | review state (below); text ends with `[localization-mcp review-session <uuid>]` | `DRAFT_NOT_FOUND`, `DRAFT_STALE` (permanent), `STALE_REVISION`, `SCOPE_BUSY` |
| `localization_update_review` | app (not a security boundary) | `{ reviewSessionId, requestRevision (strictly increasing), expectedDraftRevision?, edits?: [{candidateId, key, en}], keepCandidateIds? (⊆ original boundary, non-empty), brandIds? (registry ids), tags?, workflowMode?, endpoint? }` — no Turkish, paths, payloads or approval fields | review state | `REVIEW_SESSION_NOT_FOUND` (unknown/expired/malformed), `STALE_REVISION`, `DRAFT_PROPOSAL_REJECTED` (unknown/duplicate edit ids), `EXTRACTION_EXPANSION_REJECTED`, `INVALID_INPUT` (empty tags), `REVIEW_STALE` (evidence no longer valid; draft invalidated permanently), `SCOPE_BUSY` |
| `localization_confirm_review` | model, app | `{ reviewSessionId, planId, expectedFingerprint }` — the answer is never an input | `{ outcome, confirmed, detail, reviewCode, confirmation, executionAuthorization: "NOT_GRANTED", apiRequestSent: false, repositoryModified: false, note }`; outcomes `accepted`, `accepted_unconfirmed`, `declined`, `cancelled`, `timed_out`, `aborted`, `unsupported`, `invalid`, `unknown`, `stale`, `already_confirmed`, `in_progress`, `no_current_plan` | `REVIEW_SESSION_NOT_FOUND` |

Review state (`kind: "localization-mcp/review"`): `reviewSessionId`, `serverRevision`, `appliedRequestRevision`, `expiresAt`, `build`, `repository {name (basename), branch}`, `scope {eligibleFiles}`, `extraction {boundaryOccurrences, selectedOccurrences, coverage, partial}`, `warnings`, `draft`, `entries` (≤ `review.maxEntries`; candidate id, path, line, column, component, purpose, element, attribute, tr, key, en, status, reasons, review notes), `entriesTruncated`, `excluded`, `brands`, `selection`, `defaults {tags, endpoint, method POST}`, `tagLimits`, `plan` (planId, fingerprint, sha256, exact `json`, counts, brands, tags, mode, destination levels, gate BLOCKED, export warnings, review requirements, remote NOT_CHECKED, lastModifiedId, reviewCode) or null with `planIssues`, `confirmation`, `confirmationHistory`, `separation` (seven dimensions), `directSubmission {enabled: false, reasons}`, `sourceReplacement {enabled: false}`, `apiRequestSent: false`, `repositoryModified: false`.

Plans built by the review are ordinary PHASE 06 plans (single builder, same fingerprint); a later `localization_prepare_payload_plan` for the same draft supersedes the review's plan and the review rebuilds its own on the next update. New error codes: `REVIEW_SESSION_NOT_FOUND`, `REVIEW_STALE`. Config `review.*` (`maxSessions` 8, `ttlMs` 60 min, `confirmationTtlMs` 15 min, `maxEntries` 200); the dialog timeout reuses `diagnostics.elicitationTimeoutMs`. Tool count: **31**.

## 0h. Source diff (replacement plan) tools (PHASE 08) — read-only; production replacement DISABLED

Model-visible, strict inputs (identifiers only), validated `structuredContent`, concise text. Semantics: `REPLACEMENT_POLICY.md`. Names avoid `replace`/`apply`/`write` (static tool-name guard).

| Tool | Input | Output | Failures |
|---|---|---|---|
| `localization_prepare_source_diff` | `{ planId, expectedFingerprint }` (a current payload plan; full revalidation first) | `replacementPlan` (replacementPlanId, fingerprint, times, payloadPlan, draft, extraction, counts {selected, files, replacements, bindingAdditions, blocked}, eligibility, coverageRestrictions, blocked[{candidateId, path, line, column, reason, detail, requiredEdit}], fileErrors, diffSha256); `files[]` (path, BOM/EOL/finalNewline, before/after SHA-256, binding {name, source}, replacements, additions, edits[{kind, candidateId, key, context, line, column, original, replacement, insideChangedRange}], diff, diffTruncated); `execution {status: "DISABLED", gate (R1…R7, BLOCKED), note}`; `repositoryModified: false` | `PLAN_NOT_FOUND`, `PLAN_NOT_READY` (stale/superseded/fingerprint mismatch/revalidation failed), `SCOPE_BUSY` |
| `localization_get_source_diff` | `{ replacementPlanId, fileIndex? }` | the same plan data, `status CURRENT / INVALIDATED`, invalidation reasons (no revalidation) | `REPLACEMENT_PLAN_NOT_FOUND`, `INVALID_INPUT` |
| `localization_validate_source_diff` | `{ replacementPlanId, expectedFingerprint? }` | `{ status VALID / STALE / SUPERSEDED / EXPIRED / UNKNOWN_PLAN / FINGERPRINT_MISMATCH, fingerprint, reasons, execution, checkedAt }` — recomputes the plan from fully revalidated evidence; stale is permanent | `SCOPE_BUSY` |

PHASE 08 review additions (§0g): the review state gains `replacement` (section H data, bounded by `replacement.maxDiffChars`), `replacementIssues` and `stale {reasons}`; confirmations gain `replacementFingerprint`. New error code: `REPLACEMENT_PLAN_NOT_FOUND`. Config `replacement.*` (`maxPlans` 8, `ttlMs` 30 min, `maxDiffChars` 200 000). Tool count: **34**.

## 0i. Localization operation tools (PHASE 09) — records only; nothing sent, written or authorized

Model-visible plain tools (the review page calls the read-only ones through the host; Cursor behavior unverified), strict identifier-only inputs, validated `structuredContent`. Semantics: `ARCHITECTURE.md` §7a, `API_CONTRACT.md` §12, `REPLACEMENT_POLICY.md` §13.

| Tool | Input | Output | Failures |
|---|---|---|---|
| `localization_prepare_operation` | `{ planId, expectedFingerprint, replacementPlanId?, expectedReplacementFingerprint? }` (current plans, fully revalidated; the replacement plan must belong to the payload plan) | `operation` (summary: state PREPARED, evidence class, mode, payload/replacement identities, brands, tags, remote counts, replacement status, blockers, times), note | `PLAN_NOT_FOUND`, `PLAN_NOT_READY`, `REPLACEMENT_PLAN_NOT_FOUND`, `OPERATION_EXISTS` (one active operation per payload plan), `OPERATION_LIMIT`, `INVALID_INPUT`, `SCOPE_BUSY` |
| `localization_get_operation_status` | `{ operationId, refresh = false }` | summary, per-record verification (≤ 500), history, per-file replacement outcomes, execution gate (BLOCKED), remote notes. `refresh` revalidates operations that started no mutation: PREPARED → STALE on failure; after export only `sourceEvidence: STALE`; remote verification UNSUPPORTED (BLK-002) | `OPERATION_NOT_FOUND` |
| `localization_get_operation_payload` | `{ operationId }` | first text content = the exact retained JSON; `json`, `payloadSha256`, `historical` + reason, `authorization: "none"`. PREPARED → EXPORTED | `OPERATION_NOT_FOUND` |
| `localization_inspect_recovery` | `{ operationId }` | per planned file: `MATCHES_ORIGINAL` / `MATCHES_EXPECTED_RESULT` / `MATCHES_NEITHER` / `MISSING_OR_UNREADABLE` / `UNSAFE_OR_AMBIGUOUS`, observed hash, execution outcome, manual action; `automaticRecovery: "NOT_AVAILABLE"` | `OPERATION_NOT_FOUND` |

Review additions: `operation` (newest operation prepared from one of the review's own payload plans) and `operationCount`. New error codes: `OPERATION_NOT_FOUND`, `OPERATION_EXISTS`, `OPERATION_LIMIT`. Config `operations.*` (`maxOperations` 16, `ttlMs` 24 h; never evicts non-terminal operations). Tool count: **38**.

## 0j. PHASE 10 — no new tools; strict inputs everywhere

The 38-tool surface is unchanged. Every tool's input schema is now strict (`additionalProperties: false`, AC-114): the 21 PHASE 01–04 tools that previously stripped unknown arguments (or declared none) reject them with `InvalidParams`; calls without arguments still validate as `{}`. Path-like inputs exist only where documented (`workspacePath`/`useRoots` of the scan and workspace probe, `keepPaths`/`removePaths` of scope narrowing, the `path` filter of `localization_get_extraction`).

## 0k. PHASE 11 — no new tools

`localization_health` additionally returns `prerequisites` (`node`: version, minimum, SUPPORTED/UNSUPPORTED; `git`: version, minimum verified, SUPPORTED/UNSUPPORTED/UNAVAILABLE, detail); `readiness` is `degraded` when a prerequisite fails. The tool surface stays at 38 strict tools.

## 0l. Activation — three execution tools (41 total, ADR-092)

| Tool | Input | Effect | Output |
|---|---|---|---|
| `localization_execute_api_submission` | `{ operationId, expectedPayloadSha256 }` | Host dialog → one POST of the exact retained JSON to the operation's bound allowlisted endpoint | `outcome` SENT / NOT_SENT (accepted, but the transport provably sent nothing, e.g. VPN down) / REFUSED, `reason`, operation summary, `api` {classification, mutationOutcome, httpStatus, notes, counts}, per-record states, `rawResponse` {status AVAILABLE/NOT_RECEIVED/TOO_LARGE_TO_DISPLAY/NOT_UTF8, bytes, text} (the body exactly as received, ≤ 256 KiB shown, never cut; structured content only — the text content names only its size), `retryPermitted: false` |
| `localization_record_manual_response` | `{ operationId, expectedPayloadSha256, responseJson ≤ 1 MB }` | Parses the pasted response against the exact payload; host dialog confirms its origin; records MANUAL_RESPONSE_CONFIRMED / REMOTE_PARTIAL (e.g. a TR-only response = coverage limitation); refused before the dialog if invalid, not a success, or no returned record matches any key/tenantId/storeId; sends nothing | `outcome` RECORDED/REFUSED, `analysis`, records, `requestSent: false` |
| `localization_execute_source_replacement` | `{ operationId, replacementPlanId, expectedReplacementFingerprint }` | Host dialog → the exact bound diff written once with the owner writer policy | `outcome` EXECUTED/REFUSED, per-file outcomes, `gitMetadataUnchanged` |

Refusals are normal results (`outcome: REFUSED` + reason), not protocol errors. `localization_get_operation_status.executionGate` now reports `{ apiSubmission, sourceReplacement }` each READY/BLOCKED; `localization_health` reports `mutations` (`host-confirmed` / `disabled`) and `activation`.

The sections below describe the **future** localization tool surface (PHASE 08+), unchanged in direction; PHASE 05/06/07 implemented the translation-task, payload and review parts as the tools above (§3.4 is superseded by §0g).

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

### Compact review additions (PHASE 12.1)
- Review state `extraction.notInReview`: occurrences of the root extraction left out of the review before it opened (null when unknown); the view shows "N detected texts could not be localized and are not included".
- `localization_execute_api_submission.rawResponse` (above). The API dialog also names the dynamic-key residual risk when it applies (OD-059).
- No tool was added or removed (41).

### Native prompt (PHASE 12.2, ADR-098)
| Prompt | Arguments | prompts/get result | Side effects |
|---|---|---|---|
| `localization` (title "Localization") | none | one `user` message: the canonical workflow text (`localizationPromptText()` in `src/workflow/localization-workflow.ts`) | none (no tool, no repository read, no state, no authorization) |

Server capability: `prompts: { listChanged: false }`. The prompt is not a tool (still 41 tools).
