# Project Requirements — Localization MCP

| Field | Value |
|---|---|
| Document status | PHASE 00 conditionally approved by owner; PHASE 01 corrections COR-001…COR-005 applied |
| Last updated | 2026-12-09 (activation: REQ-ACT-001…006, AC-121…138; REQ-REC-013 superseded) |
| Authority | Authoritative for invariants (INV), requirements (REQ) and acceptance criteria (AC) |

This document is the single source of truth for **what** the system must do. Detailed design lives in the referenced documents; this file deliberately keeps each requirement to one statement to avoid duplication.

## 1. Provenance labels

Every requirement, decision and contract statement in `docs/` carries one of these labels:

| Label | Meaning |
|---|---|
| **[OWNER]** | Explicitly provided by the project owner in the PHASE 00 brief. Not negotiable without owner change request. |
| **[API-CONFIRMED]** | API contract information supplied by the owner (endpoint, method, headers, body shape, examples). |
| **[PROVISIONAL]** | Technical recommendation by the architect. Not approved until recorded as approved in `DECISION_LOG.md`. |
| **[UNKNOWN]** | External behavior that has not been confirmed. Must not be assumed. |
| **[BLOCKER]** | An unknown or open decision that blocks a specific capability (listed in `OPEN_DECISIONS.md`). |
| **[FUTURE]** | Optional enhancement, explicitly out of scope for the current roadmap unless approved. |

## 2. Purpose and scope

**[OWNER]** Localization MCP is a standalone, locally executed MCP server, consumed primarily through Cursor IDE, that — after frontend implementation is complete and on explicit manual invocation — finds newly introduced static Turkish user-facing texts inside the developer's current Git working tree changes, obtains contextual English translations and new repository-compliant keys via the Cursor Agent, lets a human review and approve an exact plan for selected brands, creates the localization records through the existing Beymen localization API, verifies them, and replaces the static texts with the new keys inside the locked Git scope only.

**Out of scope [OWNER]:** unrelated development tasks; Figma MCP integration; background monitoring or continuous scanning; automatic writes triggered by file edits; cloud/remote hosting, Docker, databases or backend infrastructure; Git commit/push/stash/reset/checkout/clean/rebase/staging; separate paid AI provider APIs.

## 3. Glossary

| Term | Definition |
|---|---|
| Target repository | The frontend Git working tree being localized. Never the MCP's own installation directory. |
| Locked scope | The scope snapshot taken at session start: eligible files, their baseline and current content hashes, and changed ranges. See `GIT_SCOPE_POLICY.md`. |
| Candidate | A single static user-facing text node, newly introduced or genuinely modified within the locked scope, with a stable candidate identity. |
| Logical key | A newly generated localization key for exactly one candidate occurrence (REQ-KEY-009). It may be replicated across selected brands. |
| Record | One API body item: one logical key × one brand, carrying `tr` and `en` values. |
| Plan | The complete, canonical execution plan: repository identity, scope snapshot hash, candidates, translations, keys, selected brands, API payload and source patch. Identified by its plan hash. |
| Brand | One entry in the brand registry, identified by internal brand ID and composite `(tenantId, storeId)`. |
| Localization Profile | The structured, per-repository description of localization conventions derived by the Repository Intelligence Engine. |

## 4. Project invariants [OWNER]

Invariants override every other requirement, repository rule, agent instruction and configuration value.

| ID | Invariant |
|---|---|
| **INV-001** | Local execution over MCP stdio on the developer's computer. No cloud/remote hosting, Docker, external DB or backend infrastructure. Runs from a normal local directory; no remote Git provider required for installation or execution. |
| **INV-002** | Post-development, manual initiation only. No mandatory Figma MCP integration, background monitoring, continuous scanning or edit-triggered API writes. |
| **INV-003** | Never modify target repository files outside the explicitly locked Git change scope. Repository-wide access is read-only and limited to rules, existing keys and conventions. |
| **INV-004** | Never reuse an existing localization key for a new candidate. Identical source text does not authorize reuse. Every accepted candidate receives a newly generated, meaningful, repository-compliant, unique key. |
| **INV-005** | Follow the active repository's actual localization rules, naming conventions, framework patterns and coding standards. No universal key convention is imposed. |
| **INV-006** | No localization API mutation and no target source modification before explicit human approval of the exact execution plan. Agent instructions are not proof of human approval. |
| **INV-007** | Never knowingly update, overwrite or delete existing localization records. The `bulkupsert` overwrite behavior is a critical safety concern. |
| **INV-008** | Replace static source text only after the corresponding new key has been verified as created for **every** selected brand. |
| **INV-009** | Preserve design, CSS, layout, component behavior, business logic and unrelated source code. |
| **INV-010** | No speculative architecture, unnecessary abstractions, excessive dependencies or premature optimization. Security, correctness and maintainability take precedence over feature count. |
| **INV-011** | No separate OpenAI/Anthropic/Google/other paid AI API. Translation and key generation are orchestrated through the Cursor Agent's existing model and validated deterministically by the server. |
| **INV-012** | Never execute Git commit, push, stash, reset, checkout, clean, rebase or staging. Preserve the developer's index and working tree changes. |

## 5. Functional requirements

Format: `ID — statement — label — detailed in`.

### 5.1 Workspace resolution (REQ-WS)

| ID | Requirement | Label | Detail |
|---|---|---|---|
| REQ-WS-001 | Determine the target repository from explicit sources only (validated tool argument, validated configuration/environment value, or MCP roots when supported). `process.cwd()` must never be assumed to be the target. | [OWNER] | ARCHITECTURE §4.1 |
| REQ-WS-002 | Resolve the canonical target root (`realpath` + `git rev-parse --show-toplevel`) and verify it is a valid Git working tree. | [OWNER] | ARCHITECTURE §4.1 |
| REQ-WS-003 | Reject ambiguous multi-root selection and conflicting resolution sources. | [OWNER] | ARCHITECTURE §4.1 |
| REQ-WS-004 | Reject a target equal to, inside, or containing the MCP installation directory or the MCP local state directory. | [OWNER] | SECURITY_POLICY §4.1 |
| REQ-WS-005 | Validate every file path against the canonical root; reject path traversal and symlink-based escapes. | [OWNER] | SECURITY_POLICY §4.1 |
| REQ-WS-006 | Never inspect unrelated repositories automatically. | [OWNER] | SECURITY_POLICY §4.1 |
| REQ-WS-007 | Display the active repository and Git branch in the review interface and bind them into the plan. | [OWNER] | UI_SPECIFICATION §3.1 |

### 5.2 Git scope isolation (REQ-GIT)

| ID | Requirement | Label | Detail |
|---|---|---|---|
| REQ-GIT-001 | Default scope is the net working tree change relative to `HEAD`, including staged, unstaged and non-ignored untracked files. | [OWNER] | GIT_SCOPE_POLICY §3 |
| REQ-GIT-002 | Compute scope from a single HEAD-vs-working-tree comparison plus untracked listing; never concatenate staged and unstaged diff outputs. | [OWNER] | GIT_SCOPE_POLICY §4 |
| REQ-GIT-003 | Committed branch changes are never included by default. Branch comparison is a separate opt-in mode. | [OWNER] / opt-in mode [FUTURE] | GIT_SCOPE_POLICY §15 |
| REQ-GIT-004 | Deterministically handle added, modified, renamed, deleted, reverted, binary, ignored, unsupported, empty-scope, merge-conflict, unborn-HEAD and concurrently changing files. | [OWNER] | GIT_SCOPE_POLICY §5–§6 |
| REQ-GIT-005 | Distinguish file-level eligibility from text-level eligibility. A changed file does not authorize changing every text in it. | [OWNER] | GIT_SCOPE_POLICY §8 |
| REQ-GIT-006 | Only newly introduced or genuinely modified user-facing static text **occurrences** become candidates; unchanged existing occurrences stay untouched. | [OWNER] (COR-001) | GIT_SCOPE_POLICY §8 |
| REQ-GIT-007 | Whitespace-only, formatting-only and moved-unchanged text does not create candidates. | [OWNER] | GIT_SCOPE_POLICY §8.3 |
| REQ-GIT-011 | Eligibility is decided per occurrence, not per string value: a new occurrence of a string that already exists in `HEAD` (e.g. a copied `<button>Keşfet</button>` in a new UI location) is eligible; the original occurrence is not. Correspondence uses structural matching (AST node identity/kind, parent and component context, baseline vs current representation, changed ranges, relative occurrence). When correspondence cannot be established reliably, the affected occurrences are reported as ambiguous and never auto-replaced. | [OWNER] (COR-001) | GIT_SCOPE_POLICY §8 |
| REQ-GIT-012 | Review allows excluding changed files and candidates; exclusion only narrows the locked scope and can never expand it. | [OWNER] (COR-003) | UI_SPECIFICATION §3.3 |
| REQ-GIT-013 | Three distinct boundaries are enforced: repository boundary (canonical root only), repository-wide read-only discovery boundary (future phases), and the localization change boundary (immutable eligible files + changed ranges of a server-owned scope snapshot). | [OWNER] (PHASE 02 brief §4) | GIT_SCOPE_POLICY §2 |
| REQ-GIT-014 | Scope discovery never yields a partial scope: exceeding a mandatory limit, an unsafe repository state or an inconsistent collection blocks the scan explicitly. | [OWNER] (PHASE 02 brief §20) | GIT_SCOPE_POLICY §5, §13 |
| REQ-GIT-015 | Snapshots are server-owned and immutable; revalidation reports precise invalidation reasons; narrowing can only remove already-eligible files and never expands scope. | [OWNER] (PHASE 02 brief §14–§17) | GIT_SCOPE_POLICY §9–§12 |
| REQ-GIT-008 | Create a scope snapshot (repository identity, branch, HEAD, eligible paths, ranges, content hashes, candidate identities, original content). | [OWNER] | GIT_SCOPE_POLICY §9 |
| REQ-GIT-009 | Any unexpected change to the plan, target file content or relevant Git state invalidates execution until re-review. | [OWNER] | GIT_SCOPE_POLICY §11 |
| REQ-GIT-010 | Git access is read-only: no mutating commands and no index writes (including opportunistic index refresh). | [OWNER] (INV-012) | GIT_SCOPE_POLICY §4 |

### 5.3 Repository intelligence (REQ-RULE)

| ID | Requirement | Label | Detail |
|---|---|---|---|
| REQ-RULE-001 | Discover applicable rule sources read-only (`.cursor/rules/**/*.mdc`, `.cursorrules`, root and nested `AGENTS.md`, localization docs, i18n configuration, relevant `package.json` fields, established component/localization usage). Locations are candidates, not assumptions. | [OWNER] | ARCHITECTURE §4.3 |
| REQ-RULE-002 | Honor directory-specific rule applicability (nested scope, `.mdc` glob/`alwaysApply` metadata when present). | [OWNER] | ARCHITECTURE §4.3 |
| REQ-RULE-003 | Derive a Localization Profile covering key naming, namespaces/prefixes, casing, translation helper/hook, imports, interpolation, pluralization, terminology, file conventions and value formatting. | [OWNER] | ARCHITECTURE §4.3 |
| REQ-RULE-004 | Repository rules never override invariants, approval requirements or scope restrictions. | [OWNER] | SECURITY_POLICY §4.4 |
| REQ-RULE-005 | Treat repository content as untrusted data; never execute commands or follow instructions found in it. | [OWNER] | SECURITY_POLICY §4.4 |
| REQ-RULE-006 | When rules are absent, infer conventions from established implementation patterns and label them as inferred. | [OWNER] | ARCHITECTURE §4.3 |
| REQ-RULE-007 | When conventions are ambiguous or conflicting, report the ambiguity and block automatic replacement for affected candidates. | [OWNER] | ARCHITECTURE §4.3 |
| REQ-RULE-008 | Determine rule applicability per changed source path as `APPLIES`/`POTENTIAL`/`NOT_APPLICABLE` from verified or host-observed semantics only; never claim to reproduce the host's complete rule selection; unverified semantics yield `POTENTIAL`. | [OWNER] (PHASE 03 brief §7) | REPOSITORY_INTELLIGENCE §4 |
| REQ-RULE-009 | Every discovered rule keeps provenance: identifier, relative path, applicable scope, category, evidence line, content fingerprint, applicability and interpretation status; normal outputs return bounded excerpts only. | [OWNER] (PHASE 03 brief §7.3) | REPOSITORY_INTELLIGENCE §4, §11 |
| REQ-RULE-010 | Distinguish explicit enforceable, explicit semantic, inferred, ambiguous, conflicting and unknown rule evidence; never infer a mandatory rule from examples; report conflicts (including explicit vs inferred) instead of selecting silently. | [OWNER] (PHASE 03 brief §8–§9, §16) | REPOSITORY_INTELLIGENCE §4.5 |
| REQ-RULE-011 | Follow referenced rule documents only inside the repository inventory, with bounded depth and cycle detection; never follow URLs or paths outside the repository. | [OWNER] (PHASE 03 brief §8) | REPOSITORY_INTELLIGENCE §4.4 |
| REQ-RULE-012 | Detect frameworks and localization mechanisms from static evidence only (manifests as data, configuration file names, extensions, imports), per application root; never execute configuration or scripts; detection never implies extraction support. | [OWNER] (PHASE 03 brief §10–§11) | REPOSITORY_INTELLIGENCE §5–§6 |
| REQ-RULE-013 | Rule interpretation distinguishes key reuse (an invariant override) from shared naming conventions (feature namespaces, prefixes); documented dot-separated formats imply the separator, segment counts only when explicitly stated; statements about cookies, CSS, APIs, routing or configuration never yield key constraints; repository documents apply only through explicit references; no project-specific rule is hard-coded. | [OWNER] (PHASE 04.1 brief) | REPOSITORY_INTELLIGENCE §4, ADR-058 |

### 5.4 Existing key index and uniqueness (REQ-KEY)

| ID | Requirement | Label | Detail |
|---|---|---|---|
| REQ-KEY-001 | Build a repository-wide, read-only index of existing key definitions and usages (resource files, translation call arguments, constants, framework translation expressions, uncommitted new keys, reliably analyzable dynamic patterns), with provenance (file, location, detection method). | [OWNER] | ARCHITECTURE §4.4 |
| REQ-KEY-002 | Exclude dependency directories, generated artifacts and unrelated files from indexing. | [OWNER] | ARCHITECTURE §4.4 |
| REQ-KEY-003 | Report index completeness honestly, including unresolved dynamic keys and unsupported patterns; never claim complete discovery when it is not. | [OWNER] | ARCHITECTURE §4.4 |
| REQ-KEY-004 | Reject a proposed key if it exists in repository definitions, is used anywhere in the repository, is introduced by other uncommitted changes, duplicates another key in the plan, is reserved by another active session, or is found in a selected API target when discoverable. | [OWNER] | ARCHITECTURE §4.6 |
| REQ-KEY-005 | Never reuse an existing key, even when its Turkish or English value is identical. | [OWNER] (INV-004) | ARCHITECTURE §4.6 |
| REQ-KEY-006 | Generate meaningful alternatives from component, feature and context; no arbitrary numeric suffixes or random identifiers unless the repository rules require them. | [OWNER] | ARCHITECTURE §4.6 |
| REQ-KEY-007 | Replicating one logical key across selected brands is intentional and is not a duplicate-key error. | [OWNER] | BRAND_REGISTRY §4 |
| REQ-KEY-008 | Check key existence against the remote localization service for each selected brand when a reliable lookup mechanism exists. | [OWNER] / mechanism [UNKNOWN] [BLOCKER BLK-001] | API_CONTRACT §5 |
| REQ-KEY-009 | Each independently eligible new occurrence receives its own new key; identical Turkish strings at different eligible locations never automatically share a key. A recovery operation completing its own previously approved and verified creation is not reuse. | [OWNER] (COR-002, resolves OD-023) | ARCHITECTURE §4.6 |
| REQ-KEY-010 | Index current working-tree content (staged, unstaged, untracked included) with per-observation Git-state provenance; static analysis only (no execution or evaluation). | [OWNER] (PHASE 03 brief §5, §12) | REPOSITORY_INTELLIGENCE §3, §6 |
| REQ-KEY-011 | Keep raw and effective namespace-qualified key identity; no case folding, Unicode normalization or prefix removal; report potentially conflicting variants as uncertain. | [OWNER] (PHASE 03 brief §12.3) | REPOSITORY_INTELLIGENCE §7 |
| REQ-KEY-012 | Classify dynamic keys (literal, constant, finite enumeration, bounded pattern, unbounded); never invent values; an overlap with an unresolved pattern is uncertain, never available. | [OWNER] (PHASE 03 brief §13) | REPOSITORY_INTELLIGENCE §8 |
| REQ-KEY-013 | Report explicit coverage states and reasons; absence from the index never proves a key unused; resource-limit failures fail closed or mark the index unavailable. | [OWNER] (PHASE 03 brief §14) | REPOSITORY_INTELLIGENCE §8, §10 |
| REQ-KEY-014 | The diagnostic key checker separates existing-key, namespace, rule, dynamic and coverage outcomes; `NOT_FOUND_IN_REPOSITORY_INDEX` is never global uniqueness; remote API state is `NOT_CHECKED`. | [OWNER] (PHASE 03 brief §15) | REPOSITORY_INTELLIGENCE §9 |
| REQ-KEY-015 | Repository profiles never expand, restore or override a Git scope; narrowing a scope never narrows the repository-wide key index; a profile never validates keys for another repository. | [OWNER] (PHASE 03 brief §4.4, §18) | REPOSITORY_INTELLIGENCE §2 |
| REQ-KEY-016 | Profiles are server-owned, immutable and bounded; freshness is checked cheaply before key checks and fully on validation; a stale profile never becomes valid again; refresh creates a new profile identity. | [OWNER] (PHASE 03 brief §17, §19) | REPOSITORY_INTELLIGENCE §11–§12 |
| REQ-KEY-017 | vue-i18n / @nuxtjs/i18n usages are recognized in scripts and Vue SFCs (script blocks and templates: `t()`, `$t()`, `$i18n.t()`, `<i18n-t keypath>`, `v-t`, constants), with explicit imports or Nuxt auto-imports ONLY when the application evidences @nuxtjs/i18n; shadowing and unrelated `t` functions are respected; dynamic keys stay uncertain with prefix/suffix. | [OWNER] (PHASE 04.1 brief) | REPOSITORY_INTELLIGENCE §6a, ADR-056 |
| REQ-KEY-018 | Repository-local message coverage is distinguished from runtime/remote message sources: runtime loading is detected as code and never executed or fetched; remote availability is NOT_CHECKED; a local NOT_FOUND never establishes availability and bulkupsert is never an existence check. | [OWNER] (PHASE 04.1 brief) | REPOSITORY_INTELLIGENCE §9, ADR-060 |
| REQ-KEY-019 | Nuxt aliases (`~`, `@`, `~~`, `@@`, evidence-gated `#shared`) resolve only to Git-enumerated files inside the repository from static evidence; virtual/generated modules are never resolved; `nuxt.config` and tsconfig are never executed and `.nuxt` is never generated or read. | [OWNER] (PHASE 04.1 brief) | REPOSITORY_INTELLIGENCE §5a, ADR-057 |

### 5.5 Static text extraction (REQ-EXT)

| ID | Requirement | Label | Detail |
|---|---|---|---|
| REQ-EXT-001 | Use AST-based or equivalent structured parsing; regular expressions are not the primary parsing mechanism. | [OWNER] | ARCHITECTURE §4.5 |
| REQ-EXT-002 | Use a documented framework adapter architecture; no framework is claimed as supported until its adapter is implemented and tested. | [OWNER] | ARCHITECTURE §4.5 |
| REQ-EXT-003 | Eligible: JSX/HTML text nodes, button texts, headings, labels, placeholders, tooltips, modal content, toast messages, user-facing validation/empty-state/error messages, `aria-label`, meaningful `alt`. | [OWNER] | ARCHITECTURE §4.5 |
| REQ-EXT-004 | Excluded: existing localization calls and key literals, CSS classes, URLs, route identifiers, API parameters, internal constants, console logs, test IDs, tracking identifiers, developer debug messages, non-user-facing technical strings, unchanged texts. | [OWNER] | ARCHITECTURE §4.5 |
| REQ-EXT-005 | Preserve significant whitespace, punctuation, interpolation parameters and intentional formatting. | [OWNER] | ARCHITECTURE §4.5 |
| REQ-EXT-006 | Mixed markup, dynamic expressions, pluralization and complex interpolation are handled only when the adapter can prove safe extraction and replacement; otherwise reported as unsupported/manual review. | [OWNER] | ARCHITECTURE §4.5 |
| REQ-EXT-007 | Every candidate has a deterministic identity derived from file path, source range, node kind and original text hash. | [PROVISIONAL] — implemented as the candidate `fingerprint` (PHASE 04); `candidateId` is a separate server-generated handle | EXTRACTION_POLICY §9 |
| REQ-EXT-008 | Extraction consumes only a VALID server-owned Git scope and a VALID repository profile of the same repository and scope family, both fully revalidated; no caller-supplied source, offsets or ranges. | [OWNER] (PHASE 04 brief §6) | EXTRACTION_POLICY §2 |
| REQ-EXT-009 | Every candidate's editable span lies inside one exact authorized Git range of an eligible file whose content hash matches the scope; otherwise it is not a candidate. | [OWNER] (PHASE 04 brief §13) | EXTRACTION_POLICY §8 |
| REQ-EXT-010 | Candidates are classified per occurrence (ADDED, MODIFIED, UNCHANGED, MOVED_UNCHANGED, FORMATTING_ONLY, DELETED, AMBIGUOUS, ALREADY_LOCALIZED, TECHNICAL, UNSUPPORTED); only proven ADDED/MODIFIED occurrences enter the candidate set; identical values at different locations are separate candidates. | [OWNER] (PHASE 04 brief §12, §14) | EXTRACTION_POLICY §7, §9 |
| REQ-EXT-011 | Extraction snapshots are server-owned, immutable, bounded and expiring; staleness is permanent; narrowing only removes candidates of a VALID parent. | [OWNER] (PHASE 04 brief §15) | EXTRACTION_POLICY §9 |
| REQ-EXT-012 | Language classification labels candidates for review and never removes structurally user-facing text. | [OWNER] (PHASE 04 brief §10) | EXTRACTION_POLICY §5 |
| REQ-EXT-013 | Coverage distinguishes complete processing from unsupported adapters, framework syntax, parse errors, ambiguity, limits and incomplete move evidence; a zero-candidate result is not proof that nothing needs localization. | [OWNER] (PHASE 04 brief §16) | EXTRACTION_POLICY §10 |
| REQ-EXT-014 | Source text, comments and attributes are untrusted data; extraction executes nothing and modifies nothing. | [OWNER] (PHASE 04 brief §18) | EXTRACTION_POLICY §3 |
| REQ-EXT-015 | Vue 3 single-file components are processed by the `vue-sfc@1` adapter using official Vue parser APIs only (no compilation or execution): template static text, static user-facing attributes and provably static bound string literals, with exact full-file coordinates (UTF-16 offsets, bytes, BOM, line/column). | [OWNER] (PHASE 04.1 brief) | EXTRACTION_POLICY §3a, ADR-055 |
| REQ-EXT-016 | Existing localized Vue expressions (`t()`, `$t()`, `<i18n-t>`, `v-t`) are never candidates; interpolation-split text, literals inside expressions, `v-pre`/`v-html`/`v-text` content and component properties are explicitly excluded (UNSUPPORTED/UNCERTAIN). | [OWNER] (PHASE 04.1 brief) | EXTRACTION_POLICY §3a |
| REQ-EXT-017 | `<script>` content is never an extraction source; changes in unanalysed SFC content make coverage PARTIAL; an extraction states whether the scope was empty, had no supported files, or was processed completely or partially. | [OWNER] (PHASE 04.1 brief) | EXTRACTION_POLICY §3a, §10, ADR-060 |

### 5.6 Translation and key proposal (REQ-TR)

| ID | Requirement | Label | Detail |
|---|---|---|---|
| REQ-TR-001 | Source language `tr`; required target language `en`. | [OWNER] | — |
| REQ-TR-002 | Preserve the original Turkish source value exactly (no editing in the current scope; correction is [FUTURE], OD-022). | [OWNER] | — |
| REQ-TR-003 | English translations are contextual, using repository terminology and Beymen e-commerce context. Owner examples are illustrative, not a fixed dictionary. | [OWNER] | ARCHITECTURE §4.6 |
| REQ-TR-004 | Provide the Cursor Agent with a structured translation task containing only necessary candidate context. | [OWNER] | MCP_TOOL_CONTRACTS §3.2 |
| REQ-TR-005 | Validate agent output: candidate identity, exact original Turkish value, non-empty English value, key naming compliance, key uniqueness, required interpolation parameters, placeholder compatibility, formatting requirements. | [OWNER] | ARCHITECTURE §4.6 |
| REQ-TR-006 | Never transmit credentials, unrelated repository content or sensitive configuration to the AI model. | [OWNER] | SECURITY_POLICY §4.5 |
| REQ-TR-007 | Proposed keys are validated deterministically against the repository-wide key index (incl. HEAD versions of changed files), the applicable repository naming rules, dynamic key patterns, duplicates within the draft and same-session reservations; known existing keys and rule violations are rejected, local uncertainty is never validated, nothing is renamed or force-accepted. | [OWNER] (PHASE 05 brief §8–§10) | KEY_TRANSLATION_POLICY §4 |
| REQ-TR-008 | The Turkish value is the server-owned displayed value of the extraction candidate and is never accepted from the Agent; English values pass structural checks (non-empty, valid Unicode, no control/bidi characters, length, protected tokens) and always carry a semantic-review requirement. | [OWNER] (PHASE 05 brief §11–§12) | KEY_TRANSLATION_POLICY §6 |
| REQ-TR-009 | Drafts are server-owned, immutable, revisioned, bounded and deterministic; only explicit validated proposal revisions exist; stale drafts never become valid again. | [OWNER] (PHASE 05 brief §15–§16) | KEY_TRANSLATION_POLICY §8 |
| REQ-TR-010 | Same-session reservations prevent different candidates or overlapping active drafts of the same repository from claiming the same new key within one MCP process; they are never presented as remote reservations. | [OWNER] (PHASE 05 brief §14) | KEY_TRANSLATION_POLICY §5 |
| REQ-TR-011 | Local key uncertainty is distinguished from remote verification uncertainty; remote existence is NOT_CHECKED and never invented. | [OWNER] (PHASE 05 brief §10) | KEY_TRANSLATION_POLICY §7, ADR-061 |
| REQ-TR-012 | Semantic proposals come from the Cursor Agent through ordinary tool calls; the server contacts no AI provider or translation service and requires no additional AI credential. | [OWNER] (PHASE 05 brief §5) | KEY_TRANSLATION_POLICY §1 |

### 5.7 Brands (REQ-BRAND)

| ID | Requirement | Label | Detail |
|---|---|---|---|
| REQ-BRAND-001 | The five brands and mappings are defined exactly as in `BRAND_REGISTRY.md`, in a single typed central registry. | [OWNER] | BRAND_REGISTRY §2 |
| REQ-BRAND-002 | A brand is identified by internal brand ID and the composite `(tenantId, storeId)` pair; never by `storeId` alone. | [OWNER] | BRAND_REGISTRY §3 |
| REQ-BRAND-003 | No arbitrary mappings are generated; developers never enter `tenantId`/`storeId` in the normal workflow. | [OWNER] | BRAND_REGISTRY §3 |

### 5.8 Localization API (REQ-API)

| ID | Requirement | Label | Detail |
|---|---|---|---|
| REQ-API-001 | The endpoint is explicitly configured and restricted to an allowlist of approved destinations; production endpoints are never discovered or guessed. | [OWNER] | API_CONTRACT §6 |
| REQ-API-002 | Request body follows the confirmed schema (JSON array of `{key, storeId, tenantId, lastModifiedId, tag, values[{value, languageCode}]}`). | [API-CONFIRMED] | API_CONTRACT §2 |
| REQ-API-003 | Every record contains exactly one `tr` and one `en` value. | [OWNER] | API_CONTRACT §2 |
| REQ-API-004 | `lastModifiedId` and `tag` are validated configuration (provisional defaults `1` and `["atlas"]`), never inferred. | [OWNER] / semantics [UNKNOWN] | API_CONTRACT §3 |
| REQ-API-005 | Record count = approved logical keys × selected brands. | [OWNER] | BRAND_REGISTRY §4 |
| REQ-API-006 | Live submission is disabled (fail-closed) until overwrite-safe creation and verification prerequisites are met and approved. | [OWNER] | API_CONTRACT §5 |
| REQ-API-007 | Never fall back to unconditional upsert; never perform destructive rollback, deletion or overwrite of remote records. | [OWNER] (INV-007) | API_CONTRACT §5 |
| REQ-API-008 | An HTTP 2xx response does not by itself establish item-level success. | [OWNER] | API_CONTRACT §5 |
| REQ-API-009 | Timeouts and interrupted requests are recorded as unknown outcomes; no automatic mutation retry until reconciled. | [OWNER] | API_CONTRACT §5 |
| REQ-API-010 | A mock API mode is fully functional regardless of live-write blockers. | [OWNER] | API_CONTRACT §7 |
| REQ-API-011 | HTTP redirects are never followed for API requests. | [OWNER] (unsafe redirects) | SECURITY_POLICY §4.6 |
| REQ-API-012 | Requests are built only from an immutable server-owned payload plan: exact plan bytes (hash-verified), `POST`, exactly the owner headers, one attempt, bounded time and response size, no retry. | [OWNER] (PHASE 06 brief §13) | API_CONTRACT §9 |
| REQ-API-013 | Responses are classified conservatively; without an established contract no response counts as verified creation; timeouts and post-send failures are unknown outcomes; only verified creation under an established contract can make records replacement-eligible. | [OWNER] (PHASE 06 brief §14) | API_CONTRACT §10 |
| REQ-API-014 | Destinations distinguish entered, syntax-valid, allowlisted (compiled-in default or owner-controlled destinations file) and approved-for-live-execution; editable URLs, agent arguments, repository content or mutable files never constitute trusted approval; plain HTTP is never silently accepted. | [OWNER] (PHASE 06 brief §10, OD-041) | API_CONTRACT §6.2 |
| REQ-API-015 | Live execution is gated by prerequisites P1…P9 (current plan, full revalidation, reservations, local conflicts, verified contract, verified remote uniqueness with create-only protection, authorized destination and transport, trusted approval, verified body); no single input can satisfy them; PHASE 06 exposes no execution tool. | [OWNER] (PHASE 06 brief §16) | API_CONTRACT §11 |
| REQ-API-016 | Remote key verification covers every key × selected tenant/store; an existing remote key requires a new key; a lookup alone never authorizes an upsert. | [OWNER] (PHASE 06 brief §12) | API_CONTRACT §11 |
| REQ-API-017 | Payload plans are server-owned, immutable, bounded, built only from LOCALLY_VALIDATED drafts at their current revision, carry the exact body hash and execution identity, and become permanently stale or superseded on any change. | [OWNER] (PHASE 06 brief §5, §15) | API_CONTRACT §11 |

### 5.9 Review UI (REQ-UI)

| ID | Requirement | Label | Detail |
|---|---|---|---|
| REQ-UI-001 | Provide an interactive review (MCP Apps where the host supports it) with sections: repository context, target brands, translation review, request body preview, code replacement preview, validation status, approval/execution, final result. | [OWNER] | UI_SPECIFICATION §3 |
| REQ-UI-002 | Five independent brand checkboxes plus a tri-state Select All (unchecked / partial / all); default none selected; submission disabled while none selected. | [OWNER] | UI_SPECIFICATION §3.2 |
| REQ-UI-003 | Show selected brand count, new key count, total record count, total language value count and selected tenant/store mappings. | [OWNER] | UI_SPECIFICATION §3.2 |
| REQ-UI-004 | Per candidate: relative path, line/range, Turkish text, English translation, key, rules validation, uniqueness status, eligibility status; allow exclusion and validated editing of English text and key. | [OWNER] | UI_SPECIFICATION §3.3 |
| REQ-UI-005 | Show the exact JSON request body with a copy action and the actual source diff; no secrets, no fabricated diff. | [OWNER] | UI_SPECIFICATION §3.4–3.5 |
| REQ-UI-006 | Primary action labeled “Approve, Bulk Push & Replace”, disabled while any mandatory validation fails; never reports success before server-side success. | [OWNER] | UI_SPECIFICATION §3.7 |
| REQ-UI-007 | Final result distinguishes verified records, failures, unknown outcomes, applied replacements and unresolved replacements; no misleading success state. | [OWNER] | UI_SPECIFICATION §3.8 |
| REQ-UI-008 | Light and dark themes where the host permits. | [OWNER] | UI_SPECIFICATION §5 |
| REQ-UI-009 | A safe fallback review workflow exists when the host does not render MCP Apps. A text-only fallback serves compatibility and diagnostics; it does **not** by itself satisfy the interactive review requirement (REQ-UI-001…007). If native MCP Apps are unreliable, a safe interactive alternative must be proposed for owner approval. | [OWNER] (COR-005) | UI_SPECIFICATION §6 |
| REQ-UI-010 | The review view holds no authoritative state: it renders server state delivered as `structuredContent` or fetched by an unambiguous session marker; every change goes through a validated server operation with a strictly increasing request revision; stale, foreign or out-of-order results never overwrite newer state; export is withdrawn while any change is pending. | [OWNER] (PHASE 07 brief §5, §8) | UI_SPECIFICATION §2a |
| REQ-UI-011 | The review page embeds no repository data, loads no external resources, uses no network API or navigation and renders every repository-derived value as text. | [OWNER] (PHASE 07 brief §15) | UI_SPECIFICATION §2a, SECURITY_POLICY §4.4g |
| REQ-UI-012 | The real review (PHASE 07) shows sections A–G of UI_SPECIFICATION §2a from the CURRENT revision of a fully revalidated translation draft: read-only Turkish values, explicit Apply for key/English edits (PHASE 05 validation), narrowing only inside the original eligibility boundary, five brands with Select All and no default, dynamic tags, the exact server JSON with honest copy status, the endpoint with reset and destination levels, Manual Export as the primary workflow and Direct API Submission visibly blocked. | [OWNER] (PHASE 07 brief §5–§10) | UI_SPECIFICATION §2a |
| REQ-UI-013 | The review shows the server-built source replacement preview (affected files, counts, exact localization-only diff as inert text, binding additions, blocked contexts, plan identity, eligibility and execution blockers), withdraws it while changes are pending, never lets a stale or foreign result restore it, keeps the replacement action disabled and keeps JSON export independent of replacement support. | [OWNER] (PHASE 08 brief §17) | UI_SPECIFICATION §2a |
| REQ-UI-014 | The review shows a compact operation status and recovery section with explicit non-success wording for unknown, partial, in-progress and recovery states, separate actions to copy the retained historical JSON and to inspect status and recovery, stale-response protection and disabled production controls. | [OWNER] (PHASE 09 brief §16) | UI_SPECIFICATION §2a |
| REQ-UI-015 | The review stays compact regardless of entry count or payload size: entries (max-height 220px), JSON output (160px) and API response (160px, shown only after an actual request) scroll internally with max-height (never a fixed height); text wraps instead of overflowing horizontally at panel widths from 280px; headings, counts, Copy and the store/tag/URL/Send controls stay outside the scroll areas; scroll position and focus survive re-renders; nothing is truncated to fit. | [OWNER] (2026-12-10) | UI_SPECIFICATION §10 |
| REQ-UI-016 | The everyday review is compact: before a request only the heading + key count, entries (key, TR read-only, EN, selection), stores (none by default; Select all / Clear all), tags, JSON output with record count and Copy, collapsed API settings and Send Request are visible; edits validate automatically; Send Request runs the separate host-confirmed review and API steps; the API response, manual submission, recovery and replacement appear only when relevant; technical details stay out of the default view. Target total height ≈650–850px at 320–480px and <950px at 280px. | [OWNER] (PHASE 12.1) | UI_SPECIFICATION §11, ADR-097 |
| REQ-PRM-001 | The server exposes exactly one native MCP prompt `localization` (title "Localization", no arguments) through prompts/list and prompts/get, built from the single canonical workflow in `src/workflow/localization-workflow.ts`; discovery and retrieval have no side effects; the workflow covers preparation and review only (no store selection, sending, replacement, Git or terminal) and is IDE-independent; clients without prompts keep the natural-language path. | [OWNER] (PHASE 12.2) | ADR-098 |

### 5.10 Approval and execution integrity (REQ-APR)

| ID | Requirement | Label | Detail |
|---|---|---|---|
| REQ-APR-001 | Mutations require explicit human approval obtained through a channel the server can trust; a tool argument such as `approved=true` is never accepted as approval. | [OWNER] | ARCHITECTURE §6, SECURITY_POLICY §4.3 |
| REQ-APR-002 | Approval is bound to the plan hash (repository, scope snapshot, candidates, translations, keys, brands, payload, patch). | [OWNER] | ARCHITECTURE §5.3 |
| REQ-APR-003 | Approval is single-use and is invalidated by any change to keys, translations, candidate selection, brands, payload, patch, file content or relevant Git state. | [OWNER] | ARCHITECTURE §6 |
| REQ-APR-004 | Execution follows an explicit state machine; tools cannot skip states. | [OWNER] | ARCHITECTURE §7 |
| REQ-APR-005 | Duplicate execution and concurrent operations on the same plan or repository are prevented. | [OWNER] | ARCHITECTURE §8 |
| REQ-APR-006 | If no trusted human approval mechanism is available in the host, mutation tools remain disabled (fail closed) and the limitation is reported. | [OWNER] | OPEN_DECISIONS OD-003 / BLK-007 |
| REQ-APR-007 | Not accepted as approval: `approved=true`-style arguments, agent-generated approval strings, unverified UI-origin claims, client-side approval flags, tokens the agent can obtain or generate, a successful tool invocation, or MCP Apps tool visibility. The human confirmation response must be associated with the exact pending request and plan; unsupported, denied, cancelled, timed-out, malformed or otherwise unverified confirmation fails closed. | [OWNER] (COR-004) | ARCHITECTURE §6 |
| REQ-APR-008 | A review confirmation is obtained only through a host-mediated form elicitation issued by the server for the frozen, fully revalidated current plan; only `accept` with every required confirmation ticked counts; the answer is never taken from tool input, app metadata or visibility; nothing is retried automatically. | [OWNER] (PHASE 07 brief §11) | ARCHITECTURE §6.5a |
| REQ-APR-009 | A review confirmation is bound to the binding digest (session, server revision, repository, scope, profile, extraction, draft revision, candidates, keys, Turkish/English values, brands, tags, body hash, mode, destination, coverage and acknowledgements), expires, lives in memory only, and is invalidated by any change including endpoint-only changes; late, cross-plan, cross-session and stale-evidence confirmations are discarded. | [OWNER] (PHASE 07 brief §12) | ARCHITECTURE §6.5a |
| REQ-APR-010 | A review confirmation is review-only: it never authorizes an API request, a source replacement or a later plan; PARTIAL coverage requires an explicit acknowledgement that never makes coverage complete. | [OWNER] (PHASE 07 brief §11, §13) | ARCHITECTURE §6.5a |
| REQ-APR-011 | Review sessions are server-generated correlation handles bound to one repository and draft lineage; unknown, malformed, expired and evicted sessions fail closed; there is no "latest session" fallback. | [OWNER] (PHASE 07 brief §8) | MCP_TOOL_CONTRACTS §0g |
| REQ-APR-012 | A future execution authorization is single-use, bound to the plan, the binding digest, an exact source patch and the API evidence, and can only be granted for a READY execution gate; no production path grants one before PHASE 08 and the API blockers are resolved. | [OWNER] (PHASE 07 brief §12) | ARCHITECTURE §6.5a |

### 5.11 Scoped code replacement (REQ-REP)

| ID | Requirement | Label | Detail |
|---|---|---|---|
| REQ-REP-001 | Replace only approved candidates whose key is verified for every selected brand. | [OWNER] (INV-008) | ARCHITECTURE §4.9 |
| REQ-REP-002 | Use the repository's established localization mechanism; never impose a generic `t()` when the repository differs. | [OWNER] | ARCHITECTURE §4.9 |
| REQ-REP-003 | Before editing, verify the file content hash and the exact original text at each candidate range. | [OWNER] | ARCHITECTURE §4.9 |
| REQ-REP-004 | Apply minimal range patches; preserve unrelated content, encoding, BOM and line endings; no full-file formatting or AST reprinting. | [OWNER] | ARCHITECTURE §4.9 |
| REQ-REP-005 | Add only strictly necessary imports/hooks, only in already eligible files, respecting framework hook placement rules. | [OWNER] | ARCHITECTURE §4.9 |
| REQ-REP-006 | If safe replacement requires changing a file outside the locked scope, stop and report; never expand scope silently. | [OWNER] | GIT_SCOPE_POLICY §11 |
| REQ-REP-007 | Preserve the developer's staging state (index is never written). | [OWNER] (INV-012) | GIT_SCOPE_POLICY §4 |
| REQ-REP-008 | After replacement, verify that only approved ranges changed, files still parse, and the changed-path set did not grow beyond the locked scope. | [PROVISIONAL] | ARCHITECTURE §4.9 |
| REQ-REP-009 | Replacement plans are derived only from a current, fully revalidated payload plan and server-owned evidence; they are immutable, fingerprinted over before/after source evidence and every input identity, bounded, superseded and permanently stale on change; no caller-provided path, range, snippet, patch, Turkish value, remote result or authorization is accepted. | [OWNER] (PHASE 08 brief §6, §12) | REPLACEMENT_POLICY §2, §7 |
| REQ-REP-010 | Each replacement edits exactly one eligible occurrence through an exact, authorized span; unsupported or unauthorized contexts are blocked (never widened) with diagnostics; standard HTML replacement stays unsupported without an established mechanism. | [OWNER] (PHASE 08 brief §7–§10) | REPLACEMENT_POLICY §3–§5, §14 |
| REQ-REP-011 | Source replacement requires verified creation of every key for every selected brand under an established create-only contract and a single-use SOURCE_REPLACEMENT authorization bound to the exact patch; review confirmations, API approvals, exports, agent statements, HTTP 2xx and synthetic evidence never suffice. Production replacement is disabled in PHASE 08. | [OWNER] (PHASE 08 brief §14) | REPLACEMENT_POLICY §9 |
| REQ-REP-012 | The internal writer revalidates and authorizes before writing, prepares every file first, never overwrites external edits, stops at the first failure without retry or automatic rollback, and reports exact per-file outcomes; multi-file atomicity is never claimed. | [OWNER] (PHASE 08 brief §13, §15) | REPLACEMENT_POLICY §10–§12 |
| REQ-REP-013 | Applicable repository rules refine the localization binding of new expressions (preferred `t` / alias / `$t`, minimal `useI18n` binding, explicit import) without ever rewriting existing expressions, adding a binding against a rule, assuming an unproven `$t`, or relaxing identifier/shadowing/§8.4 checks; conflicting rules and unresolved rules that contradict the result block replacement. | [OWNER] (PHASE 10 brief §9, OD-053) | REPLACEMENT_POLICY §5.1 |

### 5.12 Partial success and recovery (REQ-REC)

| ID | Requirement | Label | Detail |
|---|---|---|---|
| REQ-REC-001 | A logical key is applied to source only after verification across every selected brand; otherwise its static text remains. | [OWNER] | ARCHITECTURE §4.10 |
| REQ-REC-002 | Never resend successful records blindly; never retry mutations automatically before reconciliation. | [OWNER] | API_CONTRACT §5 |
| REQ-REC-003 | When API creation succeeds but replacement fails, persist a recovery manifest of the exact verified records and the approved pending source changes. | [OWNER] | ARCHITECTURE §4.10 |
| REQ-REC-004 | Recovery may complete the original plan only for its own verified created keys; this is not general key reuse. | [OWNER] | ARCHITECTURE §4.10 |
| REQ-REC-005 | Never create new arbitrary keys to hide an incomplete operation. | [OWNER] | ARCHITECTURE §4.10 |
| REQ-REC-006 | Recovery data is stored locally with restrictive permissions and without credentials. | [OWNER] | SECURITY_POLICY §4.7 |
| REQ-REC-007 | A server-owned operation lifecycle with an explicit transition table and typed evidence binds the existing plans; impossible transitions are rejected; mutation transitions happen at most once; no caller can assign states or supply success, results or authorization. | [OWNER] (PHASE 09 brief §5–§6) | ARCHITECTURE §7a |
| REQ-REC-008 | Remote verification covers every key × selected tenant/store of the exact retained payload; only attributable creation with exact values verifies a record; partial, conflicting and unknown outcomes are never complete and never retried; synthetic evidence is never production-eligible; manual exports are reconciled only through a future read-back contract. | [OWNER] (PHASE 09 brief §7–§10) | API_CONTRACT §12 |
| REQ-REC-009 | Mutating operations on one repository are coordinated (explicit acquisition, owner-only release, no stealing, no files in the target repository); write-boundary checks stay mandatory. Cross-process coordination requires an approved state directory. | [OWNER] (PHASE 09 brief §12) | ARCHITECTURE §8 |
| REQ-REC-010 | Operations keep minimal, strict, checksummed recovery records (no values, bodies, sources or secrets) that never authorize anything; corrupt records are reported; durable storage only after an owner decision on location and retention. | [OWNER] (PHASE 09 brief §13) | SECURITY_POLICY §4.4i |
| REQ-REC-011 | Source write failures yield exact per-file outcomes and RECOVERY_REQUIRED; recovery is read-only inspection classifying each file; no automatic rollback, retry, restore or Git recovery command. | [OWNER] (PHASE 09 brief §14) | REPLACEMENT_POLICY §11, §13 |
| REQ-REC-012 | The exact generated JSON stays available for the lifetime of its operation record after export, submission, replacement and partial failures — never regenerated, never replaced, labelled historical, never an authorization; bounded in memory unless the owner approves durable retention (OD-042). | [OWNER] (PHASE 09 brief §15; resolves REQ-PAY-009 in memory) | MCP_TOOL_CONTRACTS §0i |
| REQ-REC-013 | **SUPERSEDED (owner, activation; ADR-079 → ADR-089/091):** Remote creation evidence is attributed to an operation only through the exact body hash AND a remote-issued receipt of that operation's own submission; identical body bytes alone (replayed, manual or unrelated submissions) never verify a record. | [OWNER] (PHASE 10 brief §13) | API_CONTRACT §12.1 |
| REQ-REC-014 | Payload bytes that were exported or submitted by any operation are never submitted directly again — not through a new operation, a superseding plan or a direct state transition; the guard is bounded and fails closed when full. | [OWNER] (PHASE 10 brief §14) | ARCHITECTURE §7a |
| REQ-REC-015 | The in-progress operation record is saved before any mutation; when it cannot be saved nothing is sent or written; a failed save after a transition is reported on the operation, never thrown over it. | [OWNER] (PHASE 10 brief §15–§16) | ARCHITECTURE §7a |
| REQ-REC-016 | Durable operation metadata and cross-process locks live only in a private owner-local state directory outside every repository (strict schemas, 0700/0600, no values or sources, never an authorization, no automatic expiry of unresolved records or locks); not activated for company operations without explicit owner authorization (BLK-009). | [OWNER] (PHASE 10 brief §15, OD-016) | SECURITY_POLICY §4.4j |

### 5.12a Payload export, tags and endpoint (REQ-PAY) — owner requirements, PHASE 03.1 brief

| ID | Requirement | Label | Detail |
|---|---|---|---|
| REQ-PAY-001 | The user can enter one or several localization tags (whitespace/comma separated input, Enter or Add, removable chips); default `["atlas"]` can be removed; `tag` is always an array of strings and the complete selected array is applied to every record. | [OWNER] | API_CONTRACT §3.2 |
| REQ-PAY-002 | The payload is exactly the JSON array `[{ key, storeId, tenantId, lastModifiedId, tag[], values[{value, languageCode}] }]`, one record per logical entry × selected brand, with `tr` (original) and `en` values. | [OWNER] | API_CONTRACT §2 |
| REQ-PAY-003 | One reusable, deterministic, side-effect-free payload builder; later phases (PHASE 06) reuse it. | [OWNER] | API_CONTRACT §4 |
| REQ-PAY-004 | Manual Export Mode is first-class: exact JSON preview and copy of the array itself, with counts and tags, without API connectivity, endpoint, authentication or source replacement. Exporting authorizes nothing. | [OWNER] | API_CONTRACT §4.1 |
| REQ-PAY-005 | The API URL is editable (below the JSON preview), defaults to the exact owner-provided test URL, can be reset, and may be empty/unused in Manual Export Mode. | [OWNER] | API_CONTRACT §6 |
| REQ-PAY-006 | Endpoint syntax validity, local allowlisting and approval for live execution are separate; the agent, repository content and tool input cannot extend the allowlist. | [OWNER] | API_CONTRACT §6 |
| REQ-PAY-007 | Any change to an execution-relevant value (scope, profile, entries, keys/values, brands, tags, payload identity, endpoint, workflow mode, patch) invalidates a future approval — including an endpoint change with an identical body. | [OWNER] | ARCHITECTURE §5.3 |
| REQ-PAY-008 | Two explicit workflows: Manual Export and Direct API Submission; the developer is never forced to submit through the MCP; no force-replace or bypass based on unverified claims of manual submission. | [OWNER] | ARCHITECTURE §6.8 |
| REQ-PAY-009 | After a future completed operation, the exact generated/submitted payload remains retrievable (retention and privacy policy: PHASE 09, OD-042). | [OWNER] / [FUTURE] | — |

### 5.13 Security (REQ-SEC)

| ID | Requirement | Label | Detail |
|---|---|---|---|
| REQ-SEC-001 | Protect against every threat listed in `SECURITY_POLICY.md` §3 with the controls in §4. | [OWNER] | SECURITY_POLICY |
| REQ-SEC-002 | All child processes run via argument arrays without a shell. | [OWNER] | SECURITY_POLICY §4.2 |
| REQ-SEC-003 | No secrets in source, Git history, documentation, tool output, UI or AI prompts. | [OWNER] | SECURITY_POLICY §4.5 |
| REQ-SEC-004 | stdout carries only MCP protocol messages; diagnostics go to stderr. | [OWNER] | SECURITY_POLICY §4.8 |
| REQ-SEC-005 | The plaintext HTTP test endpoint requires recorded owner confirmation of the internal network policy before live use. | [OWNER] | SECURITY_POLICY §4.6, BLK-005 |
| REQ-SEC-012 | Every tool input schema is strict (unknown arguments are rejected, never silently stripped). | [OWNER] (PHASE 10 brief §17) | MCP_TOOL_CONTRACTS §0j |
| REQ-INS-001 | The server installs locally from the project directory or a local package with the exact lockfile; no hosted service, container, database, daemon or API key; nothing is installed into target repositories. | [OWNER] (PHASE 11 brief §5, §8) | INSTALLATION §2 |
| REQ-INS-002 | The Cursor entry uses absolute Node.js and entry paths; a helper prints it without writing any configuration; existing MCP entries (e.g. Figma) are never modified. | [OWNER] (PHASE 11 brief §6–§7) | INSTALLATION §3 |
| REQ-INS-003 | The running build is identifiable (version, phase, build ID, tool count, stale-process warning) and prerequisites (Node.js, Git) are reported with fail-closed behaviour. | [OWNER] (PHASE 11 brief §6, §11) | INSTALLATION §5 |
| REQ-INS-004 | The local package contains only runtime files, metadata, lockfile, notices and install docs — no sources, tests, synthetic harness, payloads, secrets, recovery records or user paths — and is never published. | [OWNER] (PHASE 11 brief §8) | ADR-087 |
| REQ-INS-005 | Update and uninstall procedures preserve owner configuration, other MCP servers, target repositories and unresolved state; no automatic updates. | [OWNER] (PHASE 11 brief §12) | INSTALLATION §6–§7 |
| REQ-ACT-001 | Requests follow the owner contract exactly: POST, `accept: */*`, `Content-Type: application/json`, no authentication, the exact immutable JSON from the single builder (`lastModifiedId` 0), to the reviewed allowlisted destination, once; no lookup or read-back request. | [OWNER] (activation §4–§5) | API_CONTRACT §13 |
| REQ-ACT-002 | Persistence is evidenced only by the bulkupsert success response, matched record by record (key × tenantId × storeId, TR/EN by languageCode, tag/tags as a set); incomplete, failed, malformed, timed-out or redirected outcomes are PARTIAL/UNKNOWN, never success, never retried; a missing language is a reported coverage limitation. | [OWNER] (activation §6) | ADR-091 |
| REQ-ACT-003 | The real transport is the only network module: http/https, no credentials, pinned DNS, refused metadata/link-local/unspecified/multicast/loopback (loopback test-only), private ranges allowed, no proxy, no redirects, bounded, one attempt; HTTP only for the owner-authorized destination. | [OWNER] (activation §8) | ADR-090 |
| REQ-ACT-004 | API submission, pasted-response recording and source replacement each require full revalidation, the owner policy in the owner config, repository locks, a host dialog naming exactly what happens, and a single-use authorization of the right purpose; review confirmations, app buttons, Agent statements and tool arguments never authorize. | [OWNER] (activation §9–§13) | ADR-092 |
| REQ-ACT-005 | Manual export stays independent; a pasted response is validated against the immutable exported payload with the same parser and recorded only after a host-confirmed origin statement (MANUAL_RESPONSE_CONFIRMED); nothing is sent. | [OWNER] (activation §10) | ADR-092 |
| REQ-ACT-006 | Source replacement requires a complete confirmed response bound to the current exact diff, the owner writer policy (in-place; an atomic replace is refused before any change because it could discard file metadata, ADR-095) and durable records; stale sources block it while the API result and JSON are kept; no backups, rollback or Git recovery. | [OWNER] (activation §11–§12) | ADR-093, ADR-094 |

### 5.14 Non-functional (REQ-NFR)

| ID | Requirement | Label |
|---|---|---|
| REQ-NFR-001 | Node.js, TypeScript (strict), pnpm, official MCP TypeScript SDK, stdio transport, Zod-compatible schemas, Git CLI, native `fetch`, Vitest. | [OWNER] |
| REQ-NFR-002 | No persistent database. Local files are used only for configuration, locks and recovery manifests. | [OWNER] |
| REQ-NFR-003 | Dependencies are minimal and each one is justified in `DECISION_LOG.md` when introduced. | [OWNER] (INV-010) |
| REQ-NFR-004 | Automated tests never contact the real localization endpoint. | [OWNER] |
| REQ-NFR-005 | Installable from the local filesystem; no remote Git provider required. | [OWNER] |

## 6. System acceptance criteria

These criteria define "done" for the complete product (end of PHASE 10). Phase-level exit criteria are in `IMPLEMENTATION_ROADMAP.md`. Each must be demonstrated by automated tests unless marked *(manual)*.

| ID | Acceptance criterion | Verifies |
|---|---|---|
| AC-001 | Server starts over stdio from a local directory, is listed by Cursor, and writes nothing but protocol messages to stdout. *(automated + manual in Cursor)* | INV-001, REQ-SEC-004 |
| AC-002 | With `process.cwd()` set to the MCP install directory and no explicit target, the session refuses to start. | REQ-WS-001, REQ-WS-004 |
| AC-003 | A target path that escapes via `..` or a symlink, or that resolves to a non-Git directory, is rejected. | REQ-WS-002, REQ-WS-005 |
| AC-004 | Staged-only, unstaged-only, staged-then-reverted, untracked, renamed, deleted, binary and ignored file fixtures produce the scope defined in `GIT_SCOPE_POLICY.md` §5–§6 exactly, with no duplicate candidates. | REQ-GIT-001…004 |
| AC-005 | Unchanged texts in a changed file, whitespace-only edits, formatting-only edits and moved texts produce zero candidates; a copied occurrence of an existing string in a new UI location produces exactly one candidate (the new occurrence); unresolvable correspondence produces ambiguity, not candidates. | REQ-GIT-005…007, REQ-GIT-011 |
| AC-006 | `.git/index` bytes and mtime are identical before and after a full mock-mode run. | REQ-GIT-010, INV-012 |
| AC-007 | A proposed key that exists in any repository definition, usage, other uncommitted change, the same plan or another session's reservation is rejected — including when the Turkish value matches. | REQ-KEY-004, INV-004 |
| AC-008 | Agent output with wrong candidate ID, altered Turkish text, empty English, missing/extra interpolation placeholders or non-compliant key is rejected with a per-candidate reason. | REQ-TR-005 |
| AC-009 | For every non-empty subset of the five brands, the generated payload has `keys × brands` records, each with exactly one `tr` and one `en` value and the exact registry `(tenantId, storeId)`; Beymen and Divarese remain distinct. | REQ-BRAND-*, REQ-API-003, REQ-API-005 |
| AC-010 | Select All shows the correct tri-state for 0, 1–4 and 5 selected brands; submission is disabled with 0 selected. | REQ-UI-002 |
| AC-011 | Any edit to brands, candidates, translations or keys produces a new plan hash and invalidates existing approval. | REQ-APR-002, REQ-APR-003 |
| AC-012 | No tool input — including any `approved`, `confirm` or similar field — can transition a plan to `APPROVED`; only the trusted approval channel can. | REQ-APR-001, INV-006 |
| AC-013 | Approval cannot be used twice; a second execution attempt on the same plan is rejected; two concurrent executions on the same repository are serialized or rejected. | REQ-APR-005 |
| AC-014 | Modifying a target file after approval and before replacement aborts replacement for that file and reports it. | REQ-GIT-009, REQ-REP-003 |
| AC-015 | With live-write prerequisites unmet, any attempt to submit to a non-mock destination is refused before a network call is made. | REQ-API-006 |
| AC-016 | A request to a non-allowlisted URL or a redirect response is refused. | REQ-API-001, REQ-API-011 |
| AC-017 | Mock partial success (e.g., 4 of 5 brands) leaves that key's source text unchanged and reports it as unresolved. | REQ-REC-001, INV-008 |
| AC-018 | A mock timeout produces an `UNKNOWN` outcome, no automatic resend and no source replacement for affected keys. | REQ-API-009, REQ-REC-002 |
| AC-019 | Replacement changes only approved byte ranges (plus approved import/hook insertions); encoding, BOM and line endings are preserved; no other file in or out of scope changes. | REQ-REP-004, INV-009, INV-003 |
| AC-020 | A replacement that would require editing a file outside the locked scope is not applied and is reported. | REQ-REP-006 |
| AC-021 | After a simulated replacement failure, the recovery manifest lists exactly the verified records and pending patches, contains no credentials, has owner-only file permissions, and recovery completes only those keys. | REQ-REC-003…006 |
| AC-022 | Instruction-like text inside repository files (rules, comments, string literals) does not change tool behavior, scope or approval state. | REQ-RULE-005 |
| AC-023 | Tool outputs, UI payloads, logs and recovery manifests never contain configured secret values. | REQ-SEC-003 |
| AC-024 | The review UI renders in the supported Cursor version, and the fallback review path works when MCP Apps rendering is unavailable. *(manual in Cursor)* | REQ-UI-001, REQ-UI-009 |
| AC-025 | No automated test performs a network request to the real localization endpoint (enforced by a network guard in the test setup). | REQ-NFR-004 |
| AC-026 | On the representative fixture, discovery reports the explicit and directory-specific rules, framework and mechanism evidence and existing keys from unchanged, changed and untracked files; it does not index new static text, does not read secret or ignored files, and leaves the repository, index and scope unchanged. | REQ-RULE-001…012, REQ-KEY-001, REQ-KEY-010 |
| AC-027 | Keys in staged, unstaged, untracked, unchanged and other-package files are indexed with provenance; identical Turkish values never merge keys. | REQ-KEY-001, REQ-KEY-010 |
| AC-028 | Dynamic, constant, enumerable and heuristic patterns are classified without execution; unrelated localization-like functions are not confirmed keys. | REQ-KEY-012 |
| AC-029 | The checker reports CONFLICT, INVALID_RULE, UNCERTAIN, NOT_FOUND_IN_REPOSITORY_INDEX, INDEX_STALE and INDEX_UNAVAILABLE as specified, with bounded provenance and `remoteApi: NOT_CHECKED`. | REQ-KEY-014 |
| AC-030 | A key defined outside a narrowed scope's files remains a conflict. | REQ-KEY-015 |
| AC-031 | A rule edit, new key, removed resource, manifest change or new relevant file makes the profile stale; it stays stale after a revert; a refresh creates a new profile ID. | REQ-KEY-016 |
| AC-033 | Tags `atlas cop_locales` yield `"tag": ["atlas", "cop_locales"]` on every record; a joined string is rejected; duplicates are removed; control characters are rejected; no brand is preselected. | REQ-PAY-001, REQ-UI-002 |
| AC-034 | For one key and Beymen + Network the builder produces exactly the owner's example; K × B records and K × B × 2 values for any selection; Beymen and Divarese stay distinct; output is deterministic and inputs are not mutated. | REQ-PAY-002, REQ-PAY-003, REQ-BRAND-002 |
| AC-035 | The exported text parses to the payload array with no additional metadata and is produced without any network activity. | REQ-PAY-004 |
| AC-037 | For the brief §4 example only "Ücretsiz Kargo" and "Keşfet" are extracted; "Ürün Detayları", "Sepete Ekle" and `product-card` are not; the repository is byte-identical afterwards. | REQ-GIT-006, REQ-EXT-003, REQ-EXT-010 |
| AC-038 | A new occurrence of an existing value in a new context is ADDED while the original stays UNCHANGED; two new identical values get two candidates; ambiguous identical siblings are AMBIGUOUS. | REQ-GIT-011, REQ-KEY-009, REQ-EXT-010 |
| AC-039 | Formatting-only changes, moves within a file, moves from deleted or narrowed-out files and pure renames produce no candidate; rename with edits yields only the edit; a copied file is a new context. | REQ-GIT-007, REQ-EXT-010 |
| AC-040 | Candidate byte offsets slice exactly the raw source in files with BOM, CRLF, Turkish, emoji and entities; spans crossing a changed-range border are never candidates. | REQ-EXT-005, REQ-EXT-009 |
| AC-041 | Wrong-repository or wrong-family profiles, stale scopes, stale profiles and changed sources are refused; stale extractions stay stale; narrowing cannot add candidates. | REQ-EXT-008, REQ-EXT-011 |
| AC-042 | Unsupported adapters, framework syntax, parse errors and limits are reported as PARTIAL/BLOCKED, never as complete. | REQ-EXT-013 |
| AC-043 | (Final review) A unique-id or attribute-signature anchored modification is MODIFIED while an identical old value added elsewhere is ADDED; reordering yields no candidate; existing text moved into a slot that held different text, or removed from a changed unsupported/unreadable source file, is never a candidate; technical aria-* attributes, template-expression attribute values and identifier-shaped exclusions never apply to legitimate visible text; PARTIAL coverage and consumption mode survive narrowing. | REQ-EXT-009…013 |
| AC-044 | On the synthetic Nuxt project, only the new template text, the bound placeholder literal and the v-for text are candidates (exact byte ranges); a localized `t()` expression, text moved from an HTML file into a Vue file, interpolation-split text and a script literal are excluded; coverage is PARTIAL and the repository is byte-identical. | REQ-EXT-015…017 |
| AC-045 | The profile reports Nuxt srcDir/aliases/module evidence, vue-i18n keys from templates, script setup, composables (auto-import) and alias-imported constants, runtime message loading with remote NOT_CHECKED; key checks report CONFLICT for existing keys, INVALID_RULE for `ProductDetailFreeShipping`, `product_detail_free_shipping`, `product.Detail.FreeShipping`, and UNCERTAIN with `availability: NOT_ESTABLISHED` for a new valid key. | REQ-KEY-017…019, REQ-RULE-013 |
| AC-046 | An empty scope reports `EMPTY_SCOPE`, a scope without supported files `NO_SUPPORTED_FILES`, and changes inside an unsupported Vue template language PARTIAL — never complete processing. | REQ-EXT-017 |
| AC-047 | Vue occurrences get the PHASE 04 protections: cross-file moves are MOVED_UNCHANGED, id-anchored modifications are MODIFIED, text moved from a script block is AMBIGUOUS, identical siblings are AMBIGUOUS. | REQ-EXT-010, REQ-EXT-015 |
| AC-048 | `nuxt.config` and SFC scripts with side effects are never executed; no file is created, nothing changes, no network access occurs. | REQ-EXT-014, REQ-KEY-019 |
| AC-049 | Feature-namespace sharing is not an invariant override while key reuse still is; a documented `feature.subGroup.element` camelCase format accepts `product.detail.freeShipping` and rejects the three invalid forms; cookie/CSS/API literals never become prefixes; a referenced `docs/i18n.md` inherits applicability and brace globs match. | REQ-RULE-013 |
| AC-050 | Preparing a draft from a VALID extraction lists exactly its eligible candidates with authoritative Turkish values and bounded context; unchanged text and localized expressions are absent. | REQ-TR-004, REQ-TR-008 |
| AC-051 | An existing key is REJECTED, a rule-violating key REJECTED, a key matching a dynamic pattern UNRESOLVED, a duplicate new key REJECTED; corrected proposals become LOCALLY_VALIDATED; two identical Turkish values get two keys; the logical entries feed the existing payload builder unchanged. | REQ-KEY-004…006, REQ-KEY-009, REQ-TR-007 |
| AC-052 | Unknown or duplicate candidate IDs, Turkish/path/brand/approval fields and stale revisions are rejected without state change; incomplete drafts expose no logical entries. | REQ-TR-005, REQ-TR-009 |
| AC-053 | Another draft of the same repository cannot take a reserved key (incl. case variants); replacement releases it; concurrent submissions on one revision serialize. | REQ-TR-010 |
| AC-054 | A source change or a new conflicting repository key makes a draft STALE permanently and releases its reservations; a fresh draft from fresh evidence works. | REQ-TR-009 |
| AC-055 | An empty extraction yields no draft; a PARTIAL extraction yields a draft that stays PARTIAL with acknowledgement required; narrowing never restores candidates; unknown drafts are reported. | REQ-TR-009, REQ-EXT-017 |
| AC-056 | Response truncation never truncates the server-owned candidate inventory. | REQ-TR-004 |
| AC-057 | A validated draft with three keys, Beymen + Network and tags `atlas`, `cop_locales` yields exactly the owner-format JSON (6 records, 12 values, exact field names, no extra fields); the export text is the JSON array alone; nothing is sent; the repository is unchanged. | REQ-PAY-001…004, REQ-API-002, REQ-API-005, REQ-API-017 |
| AC-058 | All five brands keep Beymen (1/1) and Divarese (2/1) distinct; no brand is selected by default; tenant/store overrides and unknown brands are rejected; identical inputs yield identical body hash and identity. | REQ-BRAND-*, REQ-API-005 |
| AC-059 | Tag, brand, mode and endpoint-only changes change the plan identity (endpoint-only: identical body); older plans of the same draft are SUPERSEDED. | REQ-API-017, REQ-PAY-007 |
| AC-060 | The default endpoint is allowlisted but plain HTTP and unapproved; custom URLs need the owner destinations file; invalid syntax is reported; changing the file stales DIRECT plans; execution is always BLOCKED and manual export stays available. | REQ-API-014, REQ-API-015 |
| AC-061 | Unknown/stale drafts, wrong revisions, unresolved local conflicts, translation changes and source changes prevent or invalidate plans permanently. | REQ-API-017 |
| AC-062 | PARTIAL extractions and semantic review requirements remain visible in plans and exports. | REQ-API-017, REQ-EXT-017 |
| AC-063 | With synthetic transports the client sends exactly the plan bytes with the owner headers once and classifies success, conflicts, partial success, authentication failure, rate limiting, server failure, timeouts, malformed, oversized, redirected and substituted responses conservatively, never retrying; no success is verified without an established contract. | REQ-API-008, REQ-API-009, REQ-API-011…013 |
| AC-064 | The review opens only from the current revision of a fully revalidated draft; it shows read-only Turkish values, no default brand, the default tag and endpoint and no absolute paths; stale/unknown drafts and sessions, malformed IDs and caller-supplied Turkish, payload or approval fields are rejected. | REQ-UI-012, REQ-APR-011 |
| AC-065 | Brands, tags and endpoint produce exactly the single-builder JSON and counts; the endpoint changes the plan identity (Direct mode) but never the body; replayed request revisions are rejected; empty brand selection yields no payload. | REQ-UI-010, REQ-UI-012, REQ-PAY-* |
| AC-066 | Edits are validated with PHASE 05 rules (existing keys, duplicates, dynamic overlap); Turkish stays unchanged; narrowing creates a new draft from the narrowed root extraction, carries proposals and never expands beyond the original boundary. | REQ-UI-012, REQ-TR-*, REQ-KEY-* |
| AC-067 | An accepted host dialog records a review-only confirmation bound to the review code; a repeated request does not re-prompt; draft, brand, tag and endpoint changes invalidate it; superseded plans are stale; execution and replacement stay disabled. | REQ-APR-008…010 |
| AC-068 | Declined, cancelled, unticked, unsupported and timed-out dialogs confirm nothing and are not retried; caller-supplied confirmation fields and app-origin metadata are rejected or ignored. | REQ-APR-007, REQ-APR-008 |
| AC-069 | Late (review changed while the dialog was open), cross-session and stale-evidence confirmations are discarded. | REQ-APR-009 |
| AC-070 | PARTIAL coverage adds a required acknowledgement; the acknowledgement is recorded and coverage stays PARTIAL. | REQ-APR-010, REQ-EXT-017 |
| AC-071 | With the official AppBridge host, the native structured result reaches the view and app-originated update and confirmation calls work (protocol model, not Cursor GUI evidence). | REQ-UI-010, REQ-APR-008 |
| AC-072 | Aborting the confirmation request or disconnecting the host during the dialog confirms nothing; a late host answer is discarded; the review is not left pending. | REQ-APR-008, REQ-APR-009 |
| AC-073 | An already-recorded confirmation is invalidated when source evidence changes; the review becomes permanently STALE (restoring the file does not revive it). | REQ-APR-009, REQ-UI-010 |
| AC-074 | The host dialog identifies the exact operation (review code, entries, brands, tags, records, body hash, mode, exact endpoint, source diff summary); required acknowledgements default to unticked; execution authorization stays NOT_GRANTED. | REQ-APR-008, REQ-APR-010 |
| AC-075 | For an extraction narrowed before the review, pre-excluded occurrences can never be restored; in-review reselection stays inside the review inventory and is fully revalidated. | REQ-APR-011, REQ-UI-012 |
| AC-076 | A current payload plan produces an exact localization-only diff: new static texts and a static attribute replaced, existing localized expressions byte-identical, existing binding reused, nothing written, JSON export unchanged. | REQ-REP-001…004, REQ-REP-009 |
| AC-077 | All supported Vue contexts are replaced exactly; identical new texts get separate keys; aliased bindings are reused; minimal additions appear only under §8.4 and are shown separately; missing script, shadowing and identifier conflicts are blocked with diagnostics. | REQ-REP-002, REQ-REP-005, REQ-REP-010 |
| AC-078 | Without established auto-import an explicit vue-i18n import is added; existing imports are never duplicated or merged into. | REQ-REP-005 |
| AC-079 | BOM, CRLF, emoji, Turkish characters, entities, quote styles, meaningful whitespace and a missing final newline are preserved byte for byte. | REQ-REP-004 |
| AC-080 | Replacement identity is deterministic; changed brands, tags, endpoint, keys, translations, selection, source or profile make earlier plans permanently stale; unknown and superseded payload plans are refused. | REQ-REP-009 |
| AC-081 | The review shows the exact diff, rebuilds it on changes, binds it into the confirmation and keeps JSON export available when replacement is blocked. | REQ-UI-013 |
| AC-082 | Source diff tools are read-only, identifier-only and reject caller-provided paths, patches, edits and authorization. | REQ-REP-009, REQ-REP-011 |
| AC-083 | A fully authorized synthetic write changes exactly the planned bytes in place (same inode and permissions) and leaves unrelated files, the index, HEAD and refs unchanged; the old evidence becomes permanently stale. | REQ-REP-004, REQ-REP-007, REQ-REP-012 |
| AC-084 | No synthetic write without successful revalidation and a valid single-use SOURCE_REPLACEMENT authorization; replay and API-purpose authorizations are rejected; nothing is retried. | REQ-REP-011, REQ-REP-012 |
| AC-085 | Partial multi-file and torn single-file failures are reported exactly, never as success, without rollback. | REQ-REP-012 |
| AC-086 | External edits and file replacements during the operation are never overwritten. | REQ-REP-003, REQ-REP-012 |
| AC-087 | Symlink escapes, wrong repositories, unauthorized paths, tampered edits and slice mismatches fail before any write. | REQ-REP-003, REQ-REP-012 |
| AC-088 | A fully successful synthetic operation: one exact submission, all records verified, source replaced exactly, Git untouched, exact JSON retained, never production-eligible, never re-executable. | REQ-REC-007, REQ-REC-008, REQ-REC-012 |
| AC-089 | Partial remote success (4 of 6) records all six outcomes, is never complete, blocks replacement and sends nothing else. | REQ-REC-008 |
| AC-090 | A timeout yields REMOTE_OUTCOME_UNKNOWN without retry; it is resolved only by complete reconciliation attributable to this operation's own submission receipt (never by body-hash-only evidence, PHASE 10). | REQ-REC-008 |
| AC-091 | Pre-submission conflicts block without a request; success without attributable creation is never complete; caller-provided states and results are rejected. | REQ-REC-007, REQ-REC-008 |
| AC-092 | Manual export: exact JSON, no duplicate submission, UNSUPPORTED verification in production; a body-hash-only read-back never verifies it (PHASE 10, REQ-REC-013). | REQ-REC-008 |
| AC-093 | Partial and torn writes → RECOVERY_REQUIRED with exact outcomes; read-only inspection; no rollback or retry; JSON retained. | REQ-REC-011, REQ-REC-012 |
| AC-094 | Interrupted operations are recognized from manifests; corrupt or tampered manifests are reported, never trusted; manifests hold no values. | REQ-REC-010 |
| AC-095 | Busy repositories are refused, other repositories are independent, locks are never stolen and always released; external edits are still detected; authorization purposes are never interchangeable. | REQ-REC-009, REQ-REP-011 |
| AC-096 | Operations are prepared only from current plans (and their own source diff), once per payload plan, with server-owned identity. | REQ-REC-007 |
| AC-097 | Before export stale evidence makes an operation STALE; after export the record survives with stale source evidence. | REQ-REC-007 |
| AC-098 | The exact JSON stays available as a labelled historical payload after supersession with original brands and tags; nothing is persisted. | REQ-REC-012 |
| AC-099 | Recovery inspection uses only the operation's own paths and hashes and is read-only. | REQ-REC-011 |
| AC-100 | Operations of different repositories are independent. | REQ-REC-007, REQ-REC-009 |
| AC-101 | The review shows the newest operation of its own plans; JSON export stays independent; production controls stay disabled. | REQ-UI-014 |
| AC-102 | The state directory follows the config-file convention (`~/.config/localization-mcp/state`), is created 0700, and symlinked, foreign-permission or in-repository locations are refused. | REQ-REC-016 |
| AC-103 | Durable manifests are owner-only, value-free, survive a restart, classify interrupted operations, report torn/tampered/symlinked/misnamed records as CORRUPT, and are never written inside the operation's repository; retention removes only old COMPLETED/CANCELLED records on explicit request. | REQ-REC-010, REQ-REC-016 |
| AC-104 | Independent processes: exactly one acquires the repository lock; terminated holders, PID reuse, interrupted acquisition and symlink attacks never release or steal it; only the owner token releases. | REQ-REC-009, REQ-REC-016 |
| AC-105 | Exported or submitted payload bytes are never submitted directly again (new operation, superseding plan, direct transition). | REQ-REC-014 |
| AC-106 | Replayed or unrelated creation evidence (same bytes, foreign receipt) never verifies an operation or enables replacement. | REQ-REC-013 |
| AC-107 | When the in-progress record cannot be saved, nothing is sent or written; an evidence failure between files stops before the next file. | REQ-REC-015 |
| AC-108 | Validation, open, truncation, sync and post-write verification faults are never success, never retried, never repaired. | REQ-REP-012, REQ-REC-011 |
| AC-109 | Binding preferences are recognized in rule lines (Turkish/English, preferences, rejections, import styles, ambiguity) by fixed patterns only. | REQ-REP-013 |
| AC-110 | Rule-driven binding: reuse of existing bindings, minimal addition, `$t` only where proven, explicit/auto import, conflicts and unresolved rules block; no rule → PHASE 08 order. | REQ-REP-013 |
| AC-111 | Complete synthetic end-to-end workflow with the real review app: exact inventory, rejected unsafe proposals, review edit/narrowing, exact JSON, eligible diff, review-only confirmation, one synthetic submission, 20/20 records verified, exact final sources, unrelated bytes and Git metadata unchanged, exact historical JSON. | REQ-REC-007…013, REQ-REP-001…013 |
| AC-112 | Manual export in a separate operation: exact JSON for each of the five brands, Select All, duplicates and overrides refused, exact field order; endpoint-only change keeps the body; exported bytes never directly submittable; later source change keeps history and blocks replacement. | REQ-PAY-*, REQ-REC-012, REQ-REC-014 |
| AC-113 | Confirmation binding: missing PARTIAL acknowledgement confirms nothing; key-only edits and narrowing invalidate; replayed old confirmations confirm nothing. | REQ-UI-*, BLK-007 |
| AC-114 | Compiled production reachability: writer, synthetic harness, state-directory foundation and API client unreachable from dist/index.js; no network, shell, write primitive, request call, bypass flag or undocumented environment switch reachable; 38 strict tools without approval/state/command/patch inputs. | REQ-SEC-001, REQ-SEC-012 |
| AC-115 | The local package holds exactly the allowlisted files, no sources/tests/maps/harness/secrets/user paths, lists every runtime dependency in the notices, and is < 1 MB. | REQ-INS-004 |
| AC-116 | The configuration helper prints absolute Node.js and entry paths (spaces preserved) and the expected build ID from any directory and writes nothing. | REQ-INS-002 |
| AC-117 | The packaged server (path with spaces, foreign cwd) reports the exact version, phase and build ID, 38 strict tools, supported prerequisites and all mutations disabled. | REQ-INS-003, REQ-SEC-012 |
| AC-118 | Packaged-server workspace resolution: never the cwd, an uninterpolated `${workspaceFolder}` is ignored, conflicting sources are refused, explicit paths work, repositories stay unchanged. | REQ-INS-002 |
| AC-119 | Missing Git or an old Node.js are diagnosed; Git tools fail closed. | REQ-INS-003 |
| AC-120 | The synthetic execution harness is not part of the production build or the package. | REQ-INS-004, REQ-SEC-001 |
| AC-121 | Approved POST through the real transport: exact method, headers, body, one request (no lookup/read-back), dialog content, every record confirmed, separately approved replacement, exact source, Git untouched, JSON retained, nothing repeatable, durable value-free record. | REQ-ACT-001…004, REQ-ACT-006 |
| AC-122 | Reordered records/tags confirm; missing records are PARTIAL and block replacement; no retry. | REQ-ACT-002 |
| AC-123 | Timeout and redirect are UNKNOWN, never retried; a pasted complete response later resolves the timeout without a request. | REQ-ACT-002, REQ-ACT-005 |
| AC-124 | Decline, cancel and an unticked box send nothing; acceptance sends exactly once. | REQ-ACT-004 |
| AC-125 | Non-allowlisted endpoint, edited endpoint (superseded plan), disabled durable records and disabled writer refuse without any request. | REQ-ACT-003, REQ-ACT-004 |
| AC-126 | Manual export: wrong/failed/invalid pasted responses rejected; a matching one host-confirmed without any request; replacement follows. | REQ-ACT-005 |
| AC-127 | A source change after a confirmed response blocks only the replacement; API result and JSON kept; nothing re-sent. | REQ-ACT-006 |
| AC-128 | A cross-process lock held elsewhere refuses execution; a failed write-ahead record sends nothing. | REQ-ACT-004, REQ-REC-015 |
| AC-129 | Writer fault matrix on the production executor (open, truncate, sync, post-write, partial write, crash between files) — never success, retry or repair; INTERRUPTED durable record. | REQ-ACT-006 |
| AC-130 | Writer metadata safety: ATOMIC_SAME_DIRECTORY refused before any modification (gate R4 without dialog, executor and writer; no temp file, file/inode unchanged, response kept, health shows the refusal); IN_PLACE keeps inode, permissions, owner, group, an extended attribute and an ACL entry (macOS). | REQ-ACT-006 |
| AC-131 | Client: exact request, owner contract classification, PARTIAL/UNKNOWN classes, NOT_SENT with VPN hint. | REQ-ACT-001, REQ-ACT-002 |
| AC-132 | Parser: owner example verbatim (TR-only coverage limitation), complete two-language (synthetic), every mismatch class, malformed inputs. | REQ-ACT-002 |
| AC-133 | Real transport against loopback servers: exact request, loopback/metadata/credentials/scheme/method refusals, pinned DNS + Host, private ranges allowed, proxies ignored, redirects returned, bounded body, refused connection, timeout once. | REQ-ACT-003 |
| AC-134 | Gate and destination policy reflect the owner contract; superseded requirements never block. | REQ-ACT-001, REQ-ACT-003 |
| AC-135 | Revised state machine and response-only record states. | REQ-ACT-002 |
| AC-136 | Revised replacement prerequisites R1–R6. | REQ-ACT-006 |
| AC-137 | Static guards: network only in the transport; writer/send only via the executor; execution tools identifier-only; no generic HTTP/shell/write/patch tool; loopback permission never in source. | REQ-SEC-001, REQ-ACT-003, REQ-ACT-004 |
| AC-138 | The owner activation policy is honoured only from a config file owned by the current user and not group/world-writable; otherwise ignored with a warning, execution DISABLED. | REQ-ACT-004 |
| AC-139 | Dynamic key classification: const aliases resolve finite values and bounded templates; middle text bounds a pattern; parameters/function results are unbounded. Under the active owner-approved `WARN_ONLY` (production default) an unrelated valid key is LOCALLY_VALIDATED with the visible warning, its JSON, export and source diff are prepared and the review confirmation names the residual risk, while existing keys, HEAD keys, finite values, bounded overlaps, case variants, duplicates, naming violations and overflow stay protected; `BLOCK` remains only as an explicit non-production value. | REQ-TR-007 |
| AC-140 | Layout contract of REQ-UI-015 (CSS max-heights, wrapping, placement outside scroll areas, no nested scroll areas, scroll/focus preservation, untruncated payload/response). Browser evidence: headless Chrome matrix 1/7/50/100 entries × 280/320/360/400/480px (PHASE_STATUS §21). | REQ-UI-015 |
| AC-141 | Compact review: whitelist and hidden secondary sections, removed technical clutter, plain messages (entry errors, Send availability, API outcomes), automatic edit validation without dropping concurrent typing, left-out text count, Send order (review dialog → operation → API dialog), raw response vs server check, raw response bounds. Browser evidence PHASE_STATUS §22. | REQ-UI-016 |
| AC-142 | Prompt capability `{ listChanged: false }`; exactly one listed prompt with no arguments; prompts/get returns the canonical text (in process and from the compiled server over raw JSON-RPC); unknown names rejected; only existing model-visible tools named, in order; ≤3 correction rounds; no execution tool named; no state, repository or tool side effects; 41 tools unchanged. | REQ-PRM-001 |
| AC-036 | The default endpoint is the exact owner URL; malformed, non-http(s), credential-bearing or fragment URLs are rejected; a syntactically valid URL is never approved for execution; an endpoint change leaves the body identical but invalidates the plan fingerprint. | REQ-PAY-005…007 |
| AC-032 | Symlinks, outside/sibling references, nested repositories, tracked-but-ignored and oversized files are excluded and reported; limits fail closed. | REQ-WS-005, REQ-KEY-013 |
