# Project Requirements — Localization MCP

| Field | Value |
|---|---|
| Document status | Current requirements of the implemented product |
| Authority | Authoritative for invariants (INV), requirements (REQ) and acceptance criteria (AC) |

This document is the single source of truth for **what** the system must do. Detailed design lives in the referenced documents; this file deliberately keeps each requirement to one statement to avoid duplication. IDs are stable (tests reference them) and are never renumbered or reused; gaps are retired IDs.

## Navigation

| IDs | Topic | Section |
|---|---|---|
| INV-001…012 | Project invariants (override everything else) | §4 |
| REQ-WS | Workspace resolution | §5.1 |
| REQ-GIT | Git scope isolation | §5.2 |
| REQ-RULE | Repository intelligence and rules | §5.3 |
| REQ-KEY | Existing key index and uniqueness | §5.4 |
| REQ-EXT | Static text extraction | §5.5 |
| REQ-TR | Translation and key proposals | §5.6 |
| REQ-BRAND | Brands | §5.7 |
| REQ-API | Localization API | §5.8 |
| REQ-UI, REQ-PRM | Review UI, native prompt | §5.9 |
| REQ-APR | Approval and execution integrity | §5.10 |
| REQ-REP | Scoped code replacement | §5.11 |
| REQ-REC | Partial success, operations and recovery | §5.12 |
| REQ-PAY | Payload export, tags and endpoint | §5.12a |
| REQ-SEC | Security | §5.13 |
| REQ-INS | Installation | §5.13a |
| REQ-ACT | One-click execution | §5.13b |
| REQ-NFR | Non-functional | §5.14 |
| AC-001…158 | System acceptance criteria | §6 |

Acceptance criteria by topic (§6): foundation and cross-cutting safety AC-001…025 · repository intelligence AC-026…032, AC-045, AC-048, AC-049 · payload, tags, endpoint AC-033…036, AC-057…063 · extraction AC-037…047 · drafts AC-050…056, AC-139 · review and confirmation AC-064…075, AC-113, AC-140, AC-141 · source diff and writer AC-076…087, AC-108…110 · operations and recovery AC-089…105, AC-107, AC-155, AC-156 · end-to-end AC-111, AC-112 · packaging and installation AC-114…120, AC-149 · API execution contract AC-122…138 · prompt AC-142 · browser review AC-143…148, AC-157, AC-158 · one-click AC-150…154.

Retired acceptance criteria (never reused): AC-088, AC-090, AC-091, AC-092, AC-106, AC-121, AC-124.

To find the tests for an ID: `grep -rn "AC-150" tests` — test names carry the IDs they verify. When a requirement changes, edit its row in place and keep the ID; when it is removed, delete the row and list the ID as retired here.

## 1. Provenance labels

| Label | Meaning |
|---|---|
| **[OWNER]** | Provided or decided by the project owner (including the owner-supplied API contract). Not negotiable without an owner change request. |
| **[PROVISIONAL]** | Technical recommendation implemented by the project; not an owner decision. |
| **[FUTURE]** | Optional enhancement, explicitly out of scope unless the owner approves it. |

## 2. Purpose and scope

**[OWNER]** Localization MCP is a standalone, locally executed MCP server, consumed through supported MCP clients (Cursor and Claude Code), that — after frontend implementation is complete and on explicit manual invocation — finds newly introduced static Turkish user-facing texts inside the developer's current Git working tree changes, obtains contextual English translations and new repository-compliant keys via the Cursor Agent, lets a human review the exact JSON payload for selected brands, and then does one of two things. Either it exports that JSON, or, on one Send Request click, it submits the JSON once to the existing localization API (`bulkupsert`), records the documented success response as persistence evidence and, after a complete verified response, automatically replaces the static texts with the new keys inside the locked Git scope only.

**Supported platform [OWNER]:** macOS is the only officially supported operating system.

**Out of scope [OWNER]:** unrelated development tasks; Figma MCP integration; background monitoring or continuous scanning; automatic writes triggered by file edits; cloud/remote hosting, Docker, databases or backend infrastructure; Git commit/push/stash/reset/checkout/clean/rebase/staging; separate paid AI provider APIs.

## 3. Glossary

| Term | Definition |
|---|---|
| Target repository | The frontend Git working tree being localized. Never the MCP's own installation directory. |
| Locked scope | The server-owned scope snapshot: eligible files, their baseline and current content hashes, and changed ranges. See `GIT_SCOPE_POLICY.md`. |
| Candidate | A single static user-facing text node, newly introduced or genuinely modified within the locked scope, with a stable candidate identity. |
| Logical key | A newly generated localization key for exactly one candidate occurrence (REQ-KEY-009). It may be replicated across selected brands. |
| Record | One API body item: one logical key × one brand, carrying `tr` and `en` values. |
| Payload plan | The immutable, server-owned plan for one draft revision: brands, tags, workflow mode, destination and the exact JSON body. Identified by its fingerprint. |
| Source diff | The immutable replacement plan derived from a payload plan: the exact localization-only edits. Identified by its fingerprint. |
| Operation | The server-owned execution record binding a payload plan (and its source diff) to the export, submission, response and replacement evidence. |
| Execution-capable review | A Local Browser Review session opened from the link that the server hands only to the operating system's browser launcher (EXECUTE session). Links that appear in tool output open view-only (REVIEW) sessions. |
| Send Request (one-click) | The developer's single click in the execution-capable review on the exact reviewed plan. It authorizes one POST of the exact JSON and, after a complete verified response, the automatic source localization of the bound occurrences. |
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
| **INV-006** | No localization API request and no target source modification without the developer's Send Request click on the exact reviewed plan in the execution-capable review. Agent instructions, tool calls, tool arguments and dialog answers are not approval. |
| **INV-007** | Never knowingly update, overwrite or delete existing localization records: every key must be new to the repository (INV-004), and no delete, rollback or compensating request is ever sent. Because `bulkupsert` upserts and remote existence is not checked, a remote record with the same key would be updated; the owner accepts this and the review states it next to Send Request. |
| **INV-008** | Replace static source text only after a complete confirmed `bulkupsert` response covers every new key for **every** selected brand. The replacement then runs automatically in the same Send Request operation. Partial, unknown, failed or pasted responses never change source. |
| **INV-009** | Preserve design, CSS, layout, component behavior, business logic and unrelated source code. |
| **INV-010** | No speculative architecture, unnecessary abstractions, excessive dependencies or premature optimization. Security, correctness and maintainability take precedence over feature count. |
| **INV-011** | No separate OpenAI/Anthropic/Google/other paid AI API. Translation and key generation are orchestrated through the host Agent's existing model (Cursor Agent or Claude Code) and validated deterministically by the server. |
| **INV-012** | Never execute Git commit, push, stash, reset, checkout, clean, rebase or staging. Preserve the developer's index and working tree changes. |

## 5. Functional requirements

Format: `ID — statement — label — detailed in`.

### 5.1 Workspace resolution (REQ-WS)

| ID | Requirement | Label | Detail |
|---|---|---|---|
| REQ-WS-001 | Determine the target repository from explicit sources only (validated tool argument, validated configuration/environment value, or MCP roots when supported). `process.cwd()` must never be assumed to be the target. | [OWNER] | ARCHITECTURE |
| REQ-WS-002 | Resolve the canonical target root (`realpath` + `git rev-parse --show-toplevel`) and verify it is a valid Git working tree. | [OWNER] | ARCHITECTURE |
| REQ-WS-003 | Reject ambiguous multi-root selection and conflicting resolution sources. | [OWNER] | ARCHITECTURE |
| REQ-WS-004 | Reject a target equal to, inside, or containing the MCP installation directory. The local state directory is never written when it lies inside a target repository. | [OWNER] | SECURITY_POLICY |
| REQ-WS-005 | Validate every file path against the canonical root; reject path traversal and symlink-based escapes. | [OWNER] | SECURITY_POLICY |
| REQ-WS-006 | Never inspect unrelated repositories automatically. | [OWNER] | SECURITY_POLICY |
| REQ-WS-007 | Bind the active repository and Git branch into the plan and show them in the review confirmation dialog and the text review summary. | [OWNER] | UI_SPECIFICATION |

### 5.2 Git scope isolation (REQ-GIT)

| ID | Requirement | Label | Detail |
|---|---|---|---|
| REQ-GIT-001 | Default scope is the net working tree change relative to `HEAD`, including staged, unstaged and non-ignored untracked files. | [OWNER] | GIT_SCOPE_POLICY |
| REQ-GIT-002 | Compute scope from a single HEAD-vs-working-tree comparison plus untracked listing; never concatenate staged and unstaged diff outputs. | [OWNER] | GIT_SCOPE_POLICY |
| REQ-GIT-003 | Committed branch changes are never included by default. Branch comparison is a separate opt-in mode. | [OWNER] / opt-in mode [FUTURE] | GIT_SCOPE_POLICY |
| REQ-GIT-004 | Deterministically handle added, modified, renamed, deleted, reverted, binary, ignored, unsupported, empty-scope, merge-conflict, unborn-HEAD and concurrently changing files. | [OWNER] | GIT_SCOPE_POLICY |
| REQ-GIT-005 | Distinguish file-level eligibility from text-level eligibility. A changed file does not authorize changing every text in it. | [OWNER] | GIT_SCOPE_POLICY |
| REQ-GIT-006 | Only newly introduced or genuinely modified user-facing static text **occurrences** become candidates; unchanged existing occurrences stay untouched. | [OWNER] | GIT_SCOPE_POLICY |
| REQ-GIT-007 | Whitespace-only, formatting-only and moved-unchanged text does not create candidates. | [OWNER] | GIT_SCOPE_POLICY |
| REQ-GIT-008 | Create a scope snapshot (repository identity, branch, HEAD, eligible paths, ranges, content hashes, candidate identities, original content). | [OWNER] | GIT_SCOPE_POLICY |
| REQ-GIT-009 | Any unexpected change to the plan, target file content or relevant Git state invalidates execution until re-review. | [OWNER] | GIT_SCOPE_POLICY |
| REQ-GIT-010 | Git access is read-only: no mutating commands and no index writes (including opportunistic index refresh). | [OWNER] (INV-012) | GIT_SCOPE_POLICY |
| REQ-GIT-011 | Eligibility is decided per occurrence, not per string value: a new occurrence of a string that already exists in `HEAD` (e.g. a copied `<button>Keşfet</button>` in a new UI location) is eligible; the original occurrence is not. Correspondence uses structural matching (AST node identity/kind, parent and component context, baseline vs current representation, changed ranges, relative occurrence). When correspondence cannot be established reliably, the affected occurrences are reported as ambiguous and never auto-replaced. | [OWNER] | GIT_SCOPE_POLICY |
| REQ-GIT-012 | Review allows excluding changed files and candidates; exclusion only narrows the locked scope and can never expand it. | [OWNER] | UI_SPECIFICATION |
| REQ-GIT-013 | Three distinct boundaries are enforced: repository boundary (canonical root only), repository-wide read-only discovery boundary, and the localization change boundary (immutable eligible files + changed ranges of a server-owned scope snapshot). | [OWNER] | GIT_SCOPE_POLICY |
| REQ-GIT-014 | Scope discovery never yields a partial scope: exceeding a mandatory limit, an unsafe repository state or an inconsistent collection blocks the scan explicitly. | [OWNER] | GIT_SCOPE_POLICY |
| REQ-GIT-015 | Snapshots are server-owned and immutable; revalidation reports precise invalidation reasons; narrowing can only remove already-eligible files and never expands scope. | [OWNER] | GIT_SCOPE_POLICY |

### 5.3 Repository intelligence (REQ-RULE)

| ID | Requirement | Label | Detail |
|---|---|---|---|
| REQ-RULE-001 | Discover applicable rule sources read-only (`.cursor/rules/**/*.mdc`, `.cursorrules`, root and nested `AGENTS.md`, localization docs, i18n configuration, relevant `package.json` fields, established component/localization usage). Locations are candidates, not assumptions. | [OWNER] | REPOSITORY_INTELLIGENCE |
| REQ-RULE-002 | Honor directory-specific rule applicability (nested scope, `.mdc` glob/`alwaysApply` metadata when present). | [OWNER] | REPOSITORY_INTELLIGENCE |
| REQ-RULE-003 | Derive a Localization Profile covering key naming, namespaces/prefixes, casing, translation helper/hook, imports, interpolation, pluralization, terminology, file conventions and value formatting. | [OWNER] | REPOSITORY_INTELLIGENCE |
| REQ-RULE-004 | Repository rules never override invariants, approval requirements or scope restrictions. | [OWNER] | SECURITY_POLICY |
| REQ-RULE-005 | Treat repository content as untrusted data; never execute commands or follow instructions found in it. | [OWNER] | SECURITY_POLICY |
| REQ-RULE-006 | When rules are absent, infer conventions from established implementation patterns and label them as inferred. | [OWNER] | REPOSITORY_INTELLIGENCE |
| REQ-RULE-007 | When conventions are ambiguous or conflicting, report the ambiguity and block automatic replacement for affected candidates. | [OWNER] | REPOSITORY_INTELLIGENCE |
| REQ-RULE-008 | Determine rule applicability per changed source path as `APPLIES`/`POTENTIAL`/`NOT_APPLICABLE` from verified or host-observed semantics only; never claim to reproduce the host's complete rule selection; unverified semantics yield `POTENTIAL`. | [OWNER] | REPOSITORY_INTELLIGENCE |
| REQ-RULE-009 | Every discovered rule keeps provenance: identifier, relative path, applicable scope, category, evidence line, content fingerprint, applicability and interpretation status; normal outputs return bounded excerpts only. | [OWNER] | REPOSITORY_INTELLIGENCE |
| REQ-RULE-010 | Distinguish explicit enforceable, explicit semantic, inferred, ambiguous, conflicting and unknown rule evidence; never infer a mandatory rule from examples; report conflicts (including explicit vs inferred) instead of selecting silently. | [OWNER] | REPOSITORY_INTELLIGENCE |
| REQ-RULE-011 | Follow referenced rule documents only inside the repository inventory, with bounded depth and cycle detection; never follow URLs or paths outside the repository. | [OWNER] | REPOSITORY_INTELLIGENCE |
| REQ-RULE-012 | Detect frameworks and localization mechanisms from static evidence only (manifests as data, configuration file names, extensions, imports), per application root; never execute configuration or scripts; detection never implies extraction support. | [OWNER] | REPOSITORY_INTELLIGENCE |
| REQ-RULE-013 | Rule interpretation distinguishes key reuse (an invariant override) from shared naming conventions (feature namespaces, prefixes); documented dot-separated formats imply the separator, segment counts only when explicitly stated; statements about cookies, CSS, APIs, routing or configuration never yield key constraints; repository documents apply only through explicit references; no project-specific rule is hard-coded. | [OWNER] | REPOSITORY_INTELLIGENCE |

### 5.4 Existing key index and uniqueness (REQ-KEY)

| ID | Requirement | Label | Detail |
|---|---|---|---|
| REQ-KEY-001 | Build a repository-wide, read-only index of existing key definitions and usages (resource files, translation call arguments, constants, framework translation expressions, uncommitted new keys, reliably analyzable dynamic patterns), with provenance (file, location, detection method). | [OWNER] | REPOSITORY_INTELLIGENCE |
| REQ-KEY-002 | Exclude dependency directories, generated artifacts and unrelated files from indexing. | [OWNER] | REPOSITORY_INTELLIGENCE |
| REQ-KEY-003 | Report index completeness honestly, including unresolved dynamic keys and unsupported patterns; never claim complete discovery when it is not. | [OWNER] | REPOSITORY_INTELLIGENCE |
| REQ-KEY-004 | Reject a proposed key if it exists in repository definitions, is used anywhere in the repository, is introduced by other uncommitted changes, duplicates another key in the draft, or is reserved by another active draft. | [OWNER] | KEY_TRANSLATION_POLICY |
| REQ-KEY-005 | Never reuse an existing key, even when its Turkish or English value is identical. | [OWNER] (INV-004) | KEY_TRANSLATION_POLICY |
| REQ-KEY-006 | Generate meaningful alternatives from component, feature and context; no arbitrary numeric suffixes or random identifiers unless the repository rules require them. | [OWNER] | KEY_TRANSLATION_POLICY |
| REQ-KEY-007 | Replicating one logical key across selected brands is intentional and is not a duplicate-key error. | [OWNER] | API_CONTRACT §3 |
| REQ-KEY-009 | Each independently eligible new occurrence receives its own new key; identical Turkish strings at different eligible locations never automatically share a key. | [OWNER] | KEY_TRANSLATION_POLICY |
| REQ-KEY-010 | Index current working-tree content (staged, unstaged, untracked included) with per-observation Git-state provenance; static analysis only (no execution or evaluation). | [OWNER] | REPOSITORY_INTELLIGENCE |
| REQ-KEY-011 | Keep raw and effective namespace-qualified key identity; no case folding, Unicode normalization or prefix removal; report potentially conflicting variants as uncertain. | [OWNER] | REPOSITORY_INTELLIGENCE |
| REQ-KEY-012 | Classify dynamic keys (literal, constant, finite enumeration, bounded pattern, unbounded); never invent values; an overlap with an unresolved pattern is uncertain, never available. | [OWNER] | REPOSITORY_INTELLIGENCE |
| REQ-KEY-013 | Report explicit coverage states and reasons; absence from the index never proves a key unused; resource-limit failures fail closed or mark the index unavailable. | [OWNER] | REPOSITORY_INTELLIGENCE |
| REQ-KEY-014 | The diagnostic key checker separates existing-key, namespace, rule, dynamic and coverage outcomes; `NOT_FOUND_IN_REPOSITORY_INDEX` is never global uniqueness; remote API state is `NOT_CHECKED`. | [OWNER] | REPOSITORY_INTELLIGENCE |
| REQ-KEY-015 | Repository profiles never expand, restore or override a Git scope; narrowing a scope never narrows the repository-wide key index; a profile never validates keys for another repository. | [OWNER] | REPOSITORY_INTELLIGENCE |
| REQ-KEY-016 | Profiles are server-owned, immutable and bounded; freshness is checked cheaply before key checks and fully on validation; a stale profile never becomes valid again; refresh creates a new profile identity. | [OWNER] | REPOSITORY_INTELLIGENCE |
| REQ-KEY-017 | vue-i18n / @nuxtjs/i18n usages are recognized in scripts and Vue SFCs (script blocks and templates: `t()`, `$t()`, `$i18n.t()`, `<i18n-t keypath>`, `v-t`, constants), with explicit imports or Nuxt auto-imports ONLY when the application evidences @nuxtjs/i18n; shadowing and unrelated `t` functions are respected; dynamic keys stay uncertain with prefix/suffix. | [OWNER] | REPOSITORY_INTELLIGENCE |
| REQ-KEY-018 | Repository-local message coverage is distinguished from runtime/remote message sources: runtime loading is detected as code and never executed or fetched; remote availability is NOT_CHECKED; a local NOT_FOUND never establishes availability and bulkupsert is never an existence check. | [OWNER] | REPOSITORY_INTELLIGENCE |
| REQ-KEY-019 | Nuxt aliases (`~`, `@`, `~~`, `@@`, evidence-gated `#shared`) resolve only to Git-enumerated files inside the repository from static evidence; virtual/generated modules are never resolved; `nuxt.config` and tsconfig are never executed and `.nuxt` is never generated or read. | [OWNER] | REPOSITORY_INTELLIGENCE |

### 5.5 Static text extraction (REQ-EXT)

| ID | Requirement | Label | Detail |
|---|---|---|---|
| REQ-EXT-001 | Use AST-based or equivalent structured parsing; regular expressions are not the primary parsing mechanism. | [OWNER] | EXTRACTION_POLICY |
| REQ-EXT-002 | Use a documented framework adapter architecture; no framework is claimed as supported until its adapter is implemented and tested. | [OWNER] | EXTRACTION_POLICY |
| REQ-EXT-003 | Eligible: JSX/HTML text nodes, button texts, headings, labels, placeholders, tooltips, modal content, toast messages, user-facing validation/empty-state/error messages, `aria-label`, meaningful `alt`. | [OWNER] | EXTRACTION_POLICY |
| REQ-EXT-004 | Excluded: existing localization calls and key literals, CSS classes, URLs, route identifiers, API parameters, internal constants, console logs, test IDs, tracking identifiers, developer debug messages, non-user-facing technical strings, unchanged texts. | [OWNER] | EXTRACTION_POLICY |
| REQ-EXT-005 | Preserve significant whitespace, punctuation, interpolation parameters and intentional formatting. | [OWNER] | EXTRACTION_POLICY |
| REQ-EXT-006 | Mixed markup, dynamic expressions, pluralization and complex interpolation are handled only when the adapter can prove safe extraction and replacement; otherwise reported as unsupported/manual review. | [OWNER] | EXTRACTION_POLICY |
| REQ-EXT-007 | Every candidate has a deterministic identity derived from file path, source range, node kind and original text hash. | [PROVISIONAL] — implemented as the candidate `fingerprint`; `candidateId` is a separate server-generated handle | EXTRACTION_POLICY |
| REQ-EXT-008 | Extraction consumes only a VALID server-owned Git scope and a VALID repository profile of the same repository and scope family, both fully revalidated; no caller-supplied source, offsets or ranges. | [OWNER] | EXTRACTION_POLICY |
| REQ-EXT-009 | Every candidate's editable span lies inside one exact authorized Git range of an eligible file whose content hash matches the scope; otherwise it is not a candidate. | [OWNER] | EXTRACTION_POLICY |
| REQ-EXT-010 | Candidates are classified per occurrence (ADDED, MODIFIED, UNCHANGED, MOVED_UNCHANGED, FORMATTING_ONLY, DELETED, AMBIGUOUS, ALREADY_LOCALIZED, TECHNICAL, UNSUPPORTED); only proven ADDED/MODIFIED occurrences enter the candidate set; identical values at different locations are separate candidates. | [OWNER] | EXTRACTION_POLICY |
| REQ-EXT-011 | Extraction snapshots are server-owned, immutable, bounded and expiring; staleness is permanent; narrowing only removes candidates of a VALID parent. | [OWNER] | EXTRACTION_POLICY |
| REQ-EXT-012 | Language classification labels candidates for review and never removes structurally user-facing text. | [OWNER] | EXTRACTION_POLICY |
| REQ-EXT-013 | Coverage distinguishes complete processing from unsupported adapters, framework syntax, parse errors, ambiguity, limits and incomplete move evidence; a zero-candidate result is not proof that nothing needs localization. | [OWNER] | EXTRACTION_POLICY |
| REQ-EXT-014 | Source text, comments and attributes are untrusted data; extraction executes nothing and modifies nothing. | [OWNER] | EXTRACTION_POLICY |
| REQ-EXT-015 | Vue 3 single-file components are processed by the `vue-sfc@1` adapter using official Vue parser APIs only (no compilation or execution): template static text, static user-facing attributes and provably static bound string literals, with exact full-file coordinates (UTF-16 offsets, bytes, BOM, line/column). | [OWNER] | EXTRACTION_POLICY |
| REQ-EXT-016 | Existing localized Vue expressions (`t()`, `$t()`, `<i18n-t>`, `v-t`) are never candidates; interpolation-split text, literals inside expressions, `v-pre`/`v-html`/`v-text` content and component properties are explicitly excluded (UNSUPPORTED/UNCERTAIN). | [OWNER] | EXTRACTION_POLICY |
| REQ-EXT-017 | `<script>` content is never an extraction source; changes in unanalysed SFC content make coverage PARTIAL; an extraction states whether the scope was empty, had no supported files, or was processed completely or partially. | [OWNER] | EXTRACTION_POLICY |

### 5.6 Translation and key proposal (REQ-TR)

| ID | Requirement | Label | Detail |
|---|---|---|---|
| REQ-TR-001 | Source language `tr`; required target language `en`. | [OWNER] | — |
| REQ-TR-002 | Preserve the original Turkish source value exactly (no editing; correction is [FUTURE]). | [OWNER] | — |
| REQ-TR-003 | English translations are contextual, using repository terminology and Beymen e-commerce context. Owner examples are illustrative, not a fixed dictionary. | [OWNER] | KEY_TRANSLATION_POLICY |
| REQ-TR-004 | Provide the host Agent with a structured translation task containing only necessary candidate context. | [OWNER] | MCP_TOOL_CONTRACTS |
| REQ-TR-005 | Validate agent output: candidate identity, exact original Turkish value, non-empty English value, key naming compliance, key uniqueness, required interpolation parameters, placeholder compatibility, formatting requirements. | [OWNER] | KEY_TRANSLATION_POLICY |
| REQ-TR-006 | Never transmit credentials, unrelated repository content or sensitive configuration to the AI model. | [OWNER] | SECURITY_POLICY |
| REQ-TR-007 | Proposed keys are validated deterministically against the repository-wide key index (incl. HEAD versions of changed files), the applicable repository naming rules, dynamic key patterns, duplicates within the draft and same-session reservations; known existing keys and rule violations are rejected, local uncertainty is never validated, nothing is renamed or force-accepted. Overlaps with only unbounded dynamic patterns warn visibly (owner policy `WARN_ONLY`). | [OWNER] | KEY_TRANSLATION_POLICY |
| REQ-TR-008 | The Turkish value is the server-owned displayed value of the extraction candidate and is never accepted from the Agent; English values pass structural checks (non-empty, valid Unicode, no control/bidi characters, length, protected tokens) and always carry a semantic-review requirement. | [OWNER] | KEY_TRANSLATION_POLICY |
| REQ-TR-009 | Drafts are server-owned, immutable, revisioned, bounded and deterministic; only explicit validated proposal revisions exist; stale drafts never become valid again. | [OWNER] | KEY_TRANSLATION_POLICY |
| REQ-TR-010 | Same-session reservations prevent different candidates or overlapping active drafts of the same repository from claiming the same new key within one MCP process; they are never presented as remote reservations. | [OWNER] | KEY_TRANSLATION_POLICY |
| REQ-TR-011 | Local key uncertainty is distinguished from remote state; remote existence is NOT_CHECKED and never invented. | [OWNER] | KEY_TRANSLATION_POLICY |
| REQ-TR-012 | Semantic proposals come from the host Agent (Cursor Agent or Claude Code) through ordinary tool calls; the server contacts no AI provider or translation service and requires no additional AI credential. | [OWNER] | KEY_TRANSLATION_POLICY |

### 5.7 Brands (REQ-BRAND)

| ID | Requirement | Label | Detail |
|---|---|---|---|
| REQ-BRAND-001 | The five brands and mappings are defined exactly as in `API_CONTRACT.md` §3, in a single typed central registry. | [OWNER] | API_CONTRACT §3 |
| REQ-BRAND-002 | A brand is identified by internal brand ID and the composite `(tenantId, storeId)` pair; never by `storeId` alone. | [OWNER] | API_CONTRACT §3 |
| REQ-BRAND-003 | No arbitrary mappings are generated; developers never enter `tenantId`/`storeId`. | [OWNER] | API_CONTRACT §3 |

### 5.8 Localization API (REQ-API)

| ID | Requirement | Label | Detail |
|---|---|---|---|
| REQ-API-001 | Requests go only to an allowlisted destination (the compiled-in owner default or an entry of the owner destinations file); destinations are never discovered or guessed. | [OWNER] | API_CONTRACT |
| REQ-API-002 | Request body follows the owner contract (JSON array of `{key, storeId, tenantId, lastModifiedId, tag, values[{value, languageCode}]}`). | [OWNER] | API_CONTRACT |
| REQ-API-003 | Every record contains exactly one `tr` and one `en` value. | [OWNER] | API_CONTRACT |
| REQ-API-004 | `lastModifiedId` is `0`; `tag` is the developer-entered, validated tag array (default `["atlas"]`), never inferred. | [OWNER] | API_CONTRACT |
| REQ-API-005 | Record count = approved logical keys × selected brands. | [OWNER] | API_CONTRACT §3 |
| REQ-API-006 | Direct submission is unavailable (fail closed) unless the owner activation policy enables durable records and every direct-submission prerequisite (REQ-API-015) is satisfied. | [OWNER] | API_CONTRACT, OPERATIONS |
| REQ-API-007 | `bulkupsert` upserts (existing remote records with the same key, tenant and store are updated); the review states this next to Send Request. Never send rollback, delete or compensating requests. | [OWNER] (INV-007) | API_CONTRACT |
| REQ-API-008 | An HTTP 2xx response does not by itself establish success: only the documented success response, matched record by record, does. | [OWNER] | API_CONTRACT |
| REQ-API-009 | Timeouts and interrupted requests are recorded as unknown outcomes; nothing is ever retried automatically. | [OWNER] | API_CONTRACT |
| REQ-API-011 | HTTP redirects are never followed for API requests. | [OWNER] | SECURITY_POLICY |
| REQ-API-012 | Requests are built only from an immutable server-owned payload plan: exact plan bytes (hash-verified), `POST`, exactly the owner headers, no authentication, one attempt, bounded time and response size, no retry. | [OWNER] | API_CONTRACT |
| REQ-API-013 | Responses are classified against the owner's `bulkupsert` response contract: a complete success response confirms every record (created or updated); incomplete responses are PARTIAL; `isSuccess: false`, malformed, non-2xx, oversized, redirected and substituted responses, timeouts and post-send failures are UNKNOWN; pre-send failures are NOT_SENT. | [OWNER] | API_CONTRACT |
| REQ-API-014 | Destinations distinguish entered, syntax-valid, allowlisted (compiled-in default or owner destinations file) and approved-for-execution (only per execution, by the Send Request click on the exact reviewed plan); editable URLs, agent arguments, repository content or mutable files never constitute approval; plain HTTP is accepted only for the compiled-in default and for owner-file entries with `allowInsecureHttp: true`. | [OWNER] | API_CONTRACT |
| REQ-API-015 | Direct submission is gated by prerequisites P1…P8 (current plan, full revalidation, reservations, no local key conflicts, owner API contract, allowlisted destination with authorized transport, durable records and locks, verified request body); no single input satisfies them; the Send Request click (a single-use capability for the exact plan) is still required at execution. | [OWNER] | API_CONTRACT |
| REQ-API-016 | Remote key existence is never looked up: every key × selected tenant/store is reported NOT_CHECKED; there is no lookup, read-back, create-only or creation-attribution requirement; repository-local key protection still applies. | [OWNER] | API_CONTRACT |
| REQ-API-017 | Payload plans are server-owned, immutable, bounded, built only from LOCALLY_VALIDATED drafts at their current revision, carry the exact body hash and execution identity, and become permanently stale or superseded on any change. | [OWNER] | API_CONTRACT |

### 5.9 Review UI (REQ-UI)

| ID | Requirement | Label | Detail |
|---|---|---|---|
| REQ-UI-001 | Provide a compact interactive review (MCP Apps natively, otherwise the Local Browser Review): heading with key count, entries, stores, tags, JSON output with Copy, collapsed API settings and Send Request; the API response with the final result, manual submission and status/recovery sections appear when relevant. | [OWNER] | UI_SPECIFICATION |
| REQ-UI-002 | Five brand (store) checkboxes with one Select all / Clear all toggle; none selected by default; no payload and no sending while none is selected. | [OWNER] | UI_SPECIFICATION |
| REQ-UI-003 | Show the key count and the record count; brand tenant/store mappings are available on each store. | [OWNER] | UI_SPECIFICATION |
| REQ-UI-004 | Per entry: selection, key (editable), Turkish text (read-only), English text (editable), an inline error after an invalid edit and the source location; edits are validated automatically by the server. | [OWNER] | UI_SPECIFICATION |
| REQ-UI-005 | Show the exact server JSON with an honest Copy action; no secrets, no fabricated diff or result. The server-built source diff stays available through `localization_get_source_diff`; the review no longer previews it, because source localization is automatic after a verified response. | [OWNER] | UI_SPECIFICATION |
| REQ-UI-006 | Send Request is enabled only for settled JSON when the server reports sending available (one-click preflight). In the browser review one click sends; in the native review the click hands the same review to the browser. There is no confirmation dialog, and success is never reported before server-side success. This supersedes the earlier sequence of a review dialog followed by an API dialog. | [OWNER] | UI_SPECIFICATION |
| REQ-UI-007 | Results distinguish complete confirmation, partial, unknown and not-sent outcomes, the automatic source localization result and recovery states; no misleading success state. | [OWNER] | UI_SPECIFICATION |
| REQ-UI-008 | Light and dark themes where the host permits. | [OWNER] | UI_SPECIFICATION |
| REQ-UI-009 | When the host does not render MCP Apps, `localization_open_review` returns a text summary and the agent can drive the same server-owned review through model-visible tools, but never send. The text path serves compatibility and does not replace the interactive review; the canonical workflow opens the Local Browser Review for such hosts. | [OWNER] | UI_SPECIFICATION |
| REQ-UI-010 | The review view holds no authoritative state: it renders server state delivered as `structuredContent` or fetched by an unambiguous session marker; every change goes through a validated server operation with a strictly increasing request revision; stale, foreign or out-of-order results never overwrite newer state; export is withdrawn while any change is pending. | [OWNER] | UI_SPECIFICATION |
| REQ-UI-011 | The review page embeds no repository data, loads no external resources, uses no network API or navigation and renders every repository-derived value as text. | [OWNER] | UI_SPECIFICATION, SECURITY_POLICY |
| REQ-UI-012 | The review opens from the CURRENT revision of a fully revalidated translation draft: read-only Turkish values, automatically validated key/English edits, narrowing only inside the original eligibility boundary, five stores with no default, dynamic tags, the exact server JSON with honest copy status and the endpoint with reset and destination status. | [OWNER] | UI_SPECIFICATION |
| REQ-UI-013 | The review has no source replacement section or button: source localization runs automatically after a complete verified response. This supersedes the earlier diff preview and replacement confirmation. The view adopts the server's source diff only for the settled state and withdraws it while changes are pending. Occurrences that cannot be localized automatically keep Send Request disabled with an actionable reason ("N texts cannot be localized automatically. Untick them to send."). JSON export stays independent of replacement support. | [OWNER] | UI_SPECIFICATION |
| REQ-UI-014 | The status and recovery section (native review only; collapsed) shows the newest operation of the review's plans with explicit non-success wording for unknown, partial, in-progress and recovery states, labels pasted evidence and historical payloads, offers status/recovery inspection and copying of the retained JSON, and keeps execution controls disabled unless the server's availability flags enable them. | [OWNER] | UI_SPECIFICATION |
| REQ-UI-015 | The review stays compact regardless of entry count or payload size: entries (max-height 220px), JSON output (160px) and API response (160px, shown only after an actual request) scroll internally with max-height (never a fixed height); text wraps instead of overflowing horizontally at panel widths from 280px; headings, counts, Copy and the store/tag/URL/Send controls stay outside the scroll areas; scroll position and focus survive re-renders; nothing is truncated to fit. | [OWNER] | UI_SPECIFICATION |
| REQ-UI-016 | The everyday review is compact: before a request only the heading + key count, entries (key, TR read-only, EN, selection), stores (none by default; Select all / Clear all), tags, JSON output with record count and Copy, collapsed API settings and Send Request are visible; edits validate automatically; Send Request is one click in the browser review or a hand-off to it from the native review, with no confirmation step and no replacement button; the API response with the final result, manual submission and recovery appear only when relevant; technical details stay out of the default view. Target total height ≈650–850px at 320–480px and <950px at 280px. | [OWNER] | UI_SPECIFICATION |
| REQ-UI-017 | Hybrid presentation: the same server-owned review is shown as a Local Browser Review when `localization_health` reports one-click sending or `localization_get_capabilities` does not report MCP Apps, and on request; otherwise it is shown natively (MCP Apps). Sending happens only in the browser review, and the native Send Request hands the same review to it. Selection uses capabilities and the owner policy, never the client's name; one backend, one page, one workflow. | [OWNER] | UI_SPECIFICATION, ARCHITECTURE |
| REQ-UI-018 | The Local Browser Review reuses the compact page and view (browser bridge instead of the MCP Apps bundle) and connects through a single-use link capability. In the execution-capable session, Send Request sends with one click and shows progress and the final result (API and source summary, raw response, per-record checks). Sessions from links shown in tool output are view-only: review, edits, store/tag selection and exact JSON export, with Send Request disabled and a concise explanation. Manual submission and status/recovery are not shown there. | [OWNER] | UI_SPECIFICATION, SECURITY_POLICY |
| REQ-UI-019 | Browser review sessions: at most `review.browser.maxSessions` (default 6) per server process; expired sessions are swept before the limit applies; Close review frees a place at once. At the limit, a new link may replace only the least recently seen session of the SAME review, never one with more authority (a view-only link never replaces an EXECUTE session) and never while that review's execution runs; other reviews' sessions are never revoked. A refused link and the open tool explain how to free a place. | [OWNER] | SECURITY_POLICY, UI_SPECIFICATION |
| REQ-UI-020 | `localization_open_browser_review` distinguishes a connected browser, a successful launch whose connection was not yet observed (not a failure), an earlier launch of the same review that is still pending (no second tab is launched), a failed launch and the session limit; the view-only fallback link stays available, and the send-capable link never appears in tool output. | [OWNER] | MCP_TOOL_CONTRACTS, UI_SPECIFICATION |
| REQ-PRM-001 | The server exposes exactly one native MCP prompt `localization` (title "Localization", no arguments) through prompts/list and prompts/get, built from the single canonical workflow in `src/workflow/localization-workflow.ts`; discovery and retrieval have no side effects; the workflow covers preparation and review only (no store selection, sending, replacement, Git or terminal) and is IDE-independent; clients without prompts keep the natural-language path. | [OWNER] | MCP_TOOL_CONTRACTS |

### 5.10 Approval and execution integrity (REQ-APR)

| ID | Requirement | Label | Detail |
|---|---|---|---|
| REQ-APR-001 | Mutations require explicit human approval obtained through a channel the server can trust. For sending and source localization, the channel is the Send Request click in the execution-capable browser review. For recording a pasted response, it is a host dialog. A tool argument such as `approved=true` is never accepted as approval. | [OWNER] | ARCHITECTURE, SECURITY_POLICY |
| REQ-APR-002 | Every confirmation is bound to exactly what it covers: the review confirmation to the binding digest; the Send Request capability to the execution binding (review revision, plan, body hash, source diff, endpoint); the executor's internal API submission authorization to the payload hash and destination; its replacement authorization to the source diff fingerprint. | [OWNER] | ARCHITECTURE |
| REQ-APR-003 | Confirmations and authorizations are single-use and are invalidated by any change to keys, translations, candidate selection, brands, tags, payload, destination, diff, file content or relevant Git state. | [OWNER] | ARCHITECTURE |
| REQ-APR-004 | Execution follows an explicit state machine; tools cannot skip states. | [OWNER] | ARCHITECTURE |
| REQ-APR-005 | Duplicate execution and concurrent operations on the same plan or repository are prevented. | [OWNER] | ARCHITECTURE |
| REQ-APR-006 | If the host offers no form elicitation, the host-confirmed tools (pasted-response recording, review confirmation) refuse (fail closed) and the limitation is reported. Send Request does not use elicitation. | [OWNER] | SECURITY_POLICY |
| REQ-APR-007 | Not accepted as approval: `approved=true`-style arguments, agent-generated approval strings, unverified UI-origin claims, client-side approval flags, tokens the agent can obtain or generate, a successful tool invocation, or MCP Apps tool visibility. The human confirmation response must be associated with the exact pending request and plan; unsupported, denied, cancelled, timed-out, malformed or otherwise unverified confirmation fails closed. | [OWNER] | ARCHITECTURE |
| REQ-APR-008 | A review confirmation (optional; not used by the review view, the workflow or Send Request) is obtained only through a host-mediated form elicitation issued by the server for the frozen, fully revalidated current plan; only `accept` with every required confirmation ticked counts; the answer is never taken from tool input, app metadata or visibility; nothing is retried automatically. | [OWNER] | ARCHITECTURE |
| REQ-APR-009 | A review confirmation is bound to the binding digest (session, server revision, repository, scope, profile, extraction, draft revision, candidates, keys, Turkish/English values, brands, tags, body hash, mode, destination, coverage and acknowledgements), expires, lives in memory only, and is invalidated by any change including endpoint-only changes; late, cross-plan, cross-session and stale-evidence confirmations are discarded. | [OWNER] | ARCHITECTURE |
| REQ-APR-010 | A review confirmation is review-only: it never authorizes an API request, a source replacement or a later plan; PARTIAL coverage requires an explicit acknowledgement that never makes coverage complete. | [OWNER] | ARCHITECTURE |
| REQ-APR-011 | Review sessions are server-generated correlation handles bound to one repository and draft lineage; unknown, malformed, expired and evicted sessions fail closed; there is no "latest session" fallback. | [OWNER] | MCP_TOOL_CONTRACTS |
| REQ-APR-012 | An execution authorization (purpose API_SUBMISSION or SOURCE_REPLACEMENT, never interchangeable) is granted by the executor only for a READY gate inside a Send Request run whose single-use capability was consumed. It is bound to session, plan fingerprint, binding digest and an exact source patch, and is single-use and expiring. It is never derived from a review confirmation, a dialog answer or a tool argument. | [OWNER] | ARCHITECTURE |

### 5.11 Scoped code replacement (REQ-REP)

| ID | Requirement | Label | Detail |
|---|---|---|---|
| REQ-REP-001 | Replace only selected candidates whose keys a complete confirmed `bulkupsert` response covers for every selected brand. | [OWNER] (INV-008) | REPLACEMENT_POLICY |
| REQ-REP-002 | Use the repository's established localization mechanism; never impose a generic `t()` when the repository differs. | [OWNER] | REPLACEMENT_POLICY |
| REQ-REP-003 | Before editing, verify the file content hash and the exact original text at each candidate range. | [OWNER] | REPLACEMENT_POLICY |
| REQ-REP-004 | Apply minimal range patches; preserve unrelated content, encoding, BOM and line endings; no full-file formatting or AST reprinting. | [OWNER] | REPLACEMENT_POLICY |
| REQ-REP-005 | Add only strictly necessary imports/bindings, only in already eligible files, respecting framework placement rules. | [OWNER] | REPLACEMENT_POLICY |
| REQ-REP-006 | If safe replacement requires changing a file outside the locked scope, stop and report; never expand scope silently. | [OWNER] | REPLACEMENT_POLICY |
| REQ-REP-007 | Preserve the developer's staging state (index is never written). | [OWNER] (INV-012) | GIT_SCOPE_POLICY |
| REQ-REP-008 | After replacement, verify that only approved ranges changed, files still parse, and the changed-path set did not grow beyond the locked scope. | [PROVISIONAL] | REPLACEMENT_POLICY |
| REQ-REP-009 | Replacement plans are derived only from a current, fully revalidated payload plan and server-owned evidence; they are immutable, fingerprinted over before/after source evidence and every input identity, bounded, superseded and permanently stale on change; no caller-provided path, range, snippet, patch, Turkish value, remote result or authorization is accepted. | [OWNER] | REPLACEMENT_POLICY |
| REQ-REP-010 | Each replacement edits exactly one eligible occurrence through an exact, authorized span; unsupported or unauthorized contexts are blocked (never widened) with diagnostics; standard HTML replacement stays unsupported without an established mechanism. | [OWNER] | REPLACEMENT_POLICY |
| REQ-REP-011 | Source replacement requires prerequisites R1…R6 (current revalidated diff, an exact edit for every selected occurrence, a complete confirmed response bound to this diff, the owner writer policy `IN_PLACE`, durable records and locks, and the Send Request click on exactly this reviewed plan, checked at execution); review confirmations, API authorizations, exports, dialog answers, agent statements and HTTP 2xx never suffice. | [OWNER] | REPLACEMENT_POLICY |
| REQ-REP-012 | The writer revalidates and authorizes before writing, prepares every file first, writes in place only (an atomic replace is refused before any change because it could discard file metadata), never overwrites external edits, stops at the first failure without retry or automatic rollback, and reports exact per-file outcomes; multi-file atomicity is never claimed. | [OWNER] | REPLACEMENT_POLICY |
| REQ-REP-013 | Applicable repository rules refine the localization binding of new expressions (preferred `t` / alias / `$t`, minimal `useI18n` binding, explicit import) without ever rewriting existing expressions, adding a binding against a rule, assuming an unproven `$t`, or relaxing identifier, shadowing or binding-addition checks; conflicting rules and unresolved rules that contradict the result block replacement. | [OWNER] | REPLACEMENT_POLICY |

### 5.12 Partial success and recovery (REQ-REC)

| ID | Requirement | Label | Detail |
|---|---|---|---|
| REQ-REC-001 | Source text is replaced only when the confirmed response covers every key for every selected brand; otherwise every static text remains. | [OWNER] | REPLACEMENT_POLICY |
| REQ-REC-002 | Never resend automatically; after an unknown or partial outcome only a developer-pasted, host-confirmed response moves the operation on (as evidence only; no source localization follows). | [OWNER] | API_CONTRACT |
| REQ-REC-003 | When the response is confirmed but replacement fails, the operation keeps the record results, the exact JSON and the exact per-file outcomes (RECOVERY_REQUIRED). | [OWNER] | ARCHITECTURE |
| REQ-REC-005 | Never create new arbitrary keys to hide an incomplete operation. | [OWNER] | ARCHITECTURE |
| REQ-REC-006 | Recovery data is stored locally with restrictive permissions and without credentials. | [OWNER] | SECURITY_POLICY |
| REQ-REC-007 | A server-owned operation lifecycle with an explicit transition table and typed evidence binds the existing plans; impossible transitions are rejected; mutation transitions happen at most once; no caller can assign states or supply success, results or authorization. | [OWNER] | ARCHITECTURE |
| REQ-REC-008 | Per-record results (key × selected tenant/store of the exact retained payload) come only from the `bulkupsert` response — direct or pasted and host-confirmed — never from a lookup or read-back; partial and unknown outcomes are never complete and never retried; "confirmed" never claims a record was newly created. | [OWNER] | API_CONTRACT |
| REQ-REC-009 | Mutating operations on one repository are coordinated (explicit acquisition, owner-only release, no stealing, no files in the target repository); write-boundary checks stay mandatory. Cross-process coordination uses the owner-enabled state directory. | [OWNER] | ARCHITECTURE |
| REQ-REC-010 | Operations keep minimal, strict, checksummed recovery records (no values, bodies, sources or secrets) that never authorize anything; corrupt records are reported; records are durable only when the owner enables `activation.stateDirectory`. | [OWNER] | SECURITY_POLICY |
| REQ-REC-011 | Source write failures yield exact per-file outcomes and RECOVERY_REQUIRED; recovery is read-only inspection classifying each file; no automatic rollback, retry, restore or Git recovery command. | [OWNER] | REPLACEMENT_POLICY |
| REQ-REC-012 | The exact generated JSON stays available for the lifetime of its operation record after export, submission, replacement and partial failures — never regenerated, never replaced, labelled historical, never an authorization; held in bounded memory and never written to disk. | [OWNER] | MCP_TOOL_CONTRACTS |
| REQ-REC-014 | Payload bytes that were exported or submitted by any operation are never submitted directly again — not through a new operation, a superseding plan or a direct state transition; the guard is bounded and fails closed when full. | [OWNER] | ARCHITECTURE |
| REQ-REC-015 | The in-progress operation record is saved before any mutation; when it cannot be saved nothing is sent or written; a failed save after a transition is reported on the operation, never thrown over it. | [OWNER] | ARCHITECTURE |
| REQ-REC-016 | Durable operation metadata and cross-process locks live only in a private owner-local state directory outside every repository (strict schemas, 0700/0600, no values or sources, never an authorization, no automatic expiry of unresolved records or locks), enabled only by the owner activation policy. | [OWNER] | SECURITY_POLICY, OPERATIONS |
| REQ-REC-017 | Interrupted operations of earlier processes are detected READ-ONLY from the owner state directory: a repository execution lock whose recorded process does not exist on this host is INTERRUPTED (never proof that its request was not processed); a lock of a living process is ACTIVE whatever its age (PIDs may be reused); unreadable, malformed, foreign-host or mismatching lock/record evidence is UNCERTAIN. Any held lock disables Send Request in the review preflight with a concise recovery reason; health reports records left in progress; `localization_inspect_recovery` reports stored records of earlier processes and the repository lock. Nothing deletes, steals, expires or replaces a lock, resends a request or resumes a replacement. | [OWNER] | OPERATIONS, MCP_TOOL_CONTRACTS, ARCHITECTURE |
| REQ-REC-018 | An execution refused before any transport attempt (repository lock not acquired, repeated payload bytes, stale evidence) ends terminally (`BLOCKED` or `STALE`, remote `NOT_SUBMITTED`, no submission) in memory and in its durable record; it is never classified as sent, and a later operation for the same bytes is not refused because of it. | [OWNER] | ARCHITECTURE |

### 5.12a Payload export, tags and endpoint (REQ-PAY)

| ID | Requirement | Label | Detail |
|---|---|---|---|
| REQ-PAY-001 | The user can enter one or several localization tags (whitespace/comma separated input, Enter or Add, removable chips); default `["atlas"]` can be removed; `tag` is always an array of strings and the complete selected array is applied to every record. | [OWNER] | API_CONTRACT |
| REQ-PAY-002 | The payload is exactly the JSON array `[{ key, storeId, tenantId, lastModifiedId, tag[], values[{value, languageCode}] }]`, one record per logical entry × selected brand, with `tr` (original) and `en` values. | [OWNER] | API_CONTRACT |
| REQ-PAY-003 | One reusable, deterministic, side-effect-free payload builder generates every payload. | [OWNER] | API_CONTRACT |
| REQ-PAY-004 | Manual export is first-class: exact JSON preview and copy of the array itself, with counts and tags, without API connectivity, endpoint, authentication or source replacement. Exporting authorizes nothing. | [OWNER] | API_CONTRACT |
| REQ-PAY-005 | The API URL is editable (in the collapsed API settings), defaults to the compiled-in owner default, can be reset, and is unused for manual export. | [OWNER] | API_CONTRACT |
| REQ-PAY-006 | Endpoint syntax validity, allowlisting and approval for execution are separate; the agent, repository content and tool input cannot extend the allowlist. | [OWNER] | API_CONTRACT |
| REQ-PAY-007 | Any change to an execution-relevant value (scope, profile, entries, keys/values, brands, tags, payload identity, endpoint, workflow mode, diff) invalidates earlier confirmations — including an endpoint change with an identical body. | [OWNER] | ARCHITECTURE |
| REQ-PAY-008 | Two explicit workflows: manual export and direct API submission; the developer is never forced to submit through the MCP. After a manual submission, a pasted response can be recorded as evidence, validated against the exported payload and confirmed in a host dialog. It never leads to source localization: only Send Request localizes, and never for exported bytes. There is never a force-replace or an unverified claim. | [OWNER] | ARCHITECTURE |
| REQ-PAY-009 | After an operation (export, submission, replacement or failure) its exact payload remains retrievable (REQ-REC-012). | [OWNER] | MCP_TOOL_CONTRACTS |

### 5.13 Security (REQ-SEC)

| ID | Requirement | Label | Detail |
|---|---|---|---|
| REQ-SEC-001 | Protect against every threat listed in `SECURITY_POLICY.md` with its listed controls. | [OWNER] | SECURITY_POLICY |
| REQ-SEC-002 | All child processes run via argument arrays without a shell. | [OWNER] | SECURITY_POLICY |
| REQ-SEC-003 | No secrets in source, Git history, documentation, tool output, UI or AI prompts. | [OWNER] | SECURITY_POLICY |
| REQ-SEC-004 | stdout carries only MCP protocol messages; diagnostics go to stderr. | [OWNER] | SECURITY_POLICY |
| REQ-SEC-005 | Plain HTTP is accepted only for the compiled-in owner default destination and for owner destinations-file entries with `allowInsecureHttp: true`; every other destination requires HTTPS. | [OWNER] | SECURITY_POLICY, API_CONTRACT |
| REQ-SEC-012 | Every tool input schema is strict (unknown arguments are rejected, never silently stripped). | [OWNER] | MCP_TOOL_CONTRACTS |
| REQ-SEC-013 | The browser review listener binds only 127.0.0.1 on an OS-assigned port, starts lazily, never keeps the process alive and stops when idle; it admits only exact-Host requests to six fixed routes (page, session exchange, state, update, Send Request, close), requires the exact loopback Origin and JSON for state changes, refuses cross-site reads, sends no CORS headers, serves no files, bounds bodies, time and concurrency, and sends no-store / no-referrer / nosniff / frame-deny headers and a nonce-based CSP. | [OWNER] | SECURITY_POLICY |
| REQ-SEC-014 | Browser sessions: a high-entropy single-use, short-lived bootstrap in the URL fragment is exchanged once for a separate session token sent in a custom header; only digests are stored; sessions are bound to one review session, expire (absolute and idle), are bounded and revocable; session tokens never appear in tool output or logs. | [OWNER] | SECURITY_POLICY |
| REQ-SEC-015 | The default-browser launcher starts only a fully validated loopback review URL of the running listener through a fixed platform launcher with an argument array and no shell; launch success, browser connection and human interaction are reported as distinct facts. | [OWNER] | SECURITY_POLICY |
| REQ-SEC-016 | Browser sessions have an access scope. EXECUTE sessions are created only from the bootstrap handed to the operating system's browser launcher, which never appears in tool output or logs. Every link that may appear in tool output creates a view-only REVIEW session, which can never send. Only an EXECUTE session receives an execution capability: single-use, short-lived, delivered only to the page, and bound to the exact plan binding shown (review revision, plan, body hash, source diff, endpoint). Only the latest capability is valid. Send Request consumes it atomically. A used, foreign, expired or stale capability, a concurrent click or a running execution never starts a second request. | [OWNER] | SECURITY_POLICY |

### 5.13a Installation (REQ-INS)

| ID | Requirement | Label | Detail |
|---|---|---|---|
| REQ-INS-001 | The server installs locally from the project directory or a local package with the exact lockfile; no hosted service, container, database, daemon or API key; nothing is installed into target repositories. | [OWNER] | INSTALLATION |
| REQ-INS-002 | The Cursor entry uses absolute Node.js and entry paths; a helper prints it without writing any configuration; existing MCP entries (e.g. Figma) are never modified. | [OWNER] | INSTALLATION |
| REQ-INS-003 | The running build is identifiable (version, build ID, tool count, stale-process warning) and prerequisites (Node.js, Git) are reported with fail-closed behaviour. | [OWNER] | INSTALLATION |
| REQ-INS-004 | The local package contains only runtime files, metadata, lockfile, notices and install/activation docs — no sources, tests, synthetic harness, payloads, secrets, recovery records or user paths — and is never published. | [OWNER] | INSTALLATION |
| REQ-INS-005 | Update and uninstall procedures preserve owner configuration, other MCP servers, target repositories and unresolved state; no automatic updates. | [OWNER] | INSTALLATION |
| REQ-INS-006 | `scripts/claude-code-config.mjs` prints (never runs or writes) the user-scope Claude Code registration command with quoted absolute Node and entry paths and no workspace variable, plus the bundled-executable alternatives; the package ships it with the Claude Code integration notes. | [OWNER] | INSTALLATION |

### 5.13b Execution (REQ-ACT)

| ID | Requirement | Label | Detail |
|---|---|---|---|
| REQ-ACT-001 | Requests follow the owner contract exactly: POST, `accept: */*`, `Content-Type: application/json`, no authentication, the exact immutable JSON from the single builder (`lastModifiedId` 0), to the reviewed allowlisted destination, once; no lookup or read-back request. | [OWNER] | API_CONTRACT |
| REQ-ACT-002 | Persistence is evidenced only by the documented success response `{ data: { upsertedDataList }, isSuccess: true }`, parsed by one parser and matched record by record (key × tenantId × storeId, TR/EN by languageCode, tag/tags as a set); incomplete, failed, malformed, timed-out or redirected outcomes are PARTIAL/UNKNOWN, never success, never retried; a missing language is a reported coverage limitation. | [OWNER] | API_CONTRACT |
| REQ-ACT-003 | The real transport is the only network module: built-in http/https, no credentials, pinned DNS, refused metadata/link-local/unspecified/multicast/loopback addresses (loopback test-only), private ranges allowed, no proxy, no redirects, bounded, one attempt. | [OWNER] | SECURITY_POLICY |
| REQ-ACT-004 | API submission and source replacement happen only inside a one-click Send Request run (REQ-ACT-007), performed by the executor. Each step requires full revalidation, the owner activation policy from the owner config, repository locks, a write-ahead record and a single-use internal authorization of its own purpose. Recording a pasted response (`localization_record_manual_response`) requires a host-confirmed origin statement and sends nothing. Review confirmations, dialog answers, agent statements and tool arguments never authorize. | [OWNER] | OPERATIONS |
| REQ-ACT-005 | Manual export stays independent; a pasted response is validated against the immutable exported payload with the same parser and recorded only after a host-confirmed origin statement (MANUAL_RESPONSE_CONFIRMED); nothing is sent and no source localization follows. | [OWNER] | API_CONTRACT |
| REQ-ACT-006 | Source replacement requires a complete confirmed response bound to the current exact diff, the owner writer policy (in place; an atomic replace is refused before any change because it could discard file metadata) and durable records; stale sources block it while the API result and JSON are kept; no backups, rollback or Git recovery. | [OWNER] | REPLACEMENT_POLICY, OPERATIONS |
| REQ-ACT-007 | One-click execution (owner decision): one Send Request click on the exact reviewed plan in the execution-capable review authorizes one POST of the exact reviewed JSON and, only after a complete verified response for every record, the automatic localization of exactly the bound source occurrences in the same operation. There is no review, API or replacement dialog, checkbox or one-time code. Before anything is sent, a preflight and full revalidation check the plan, destination, durable records, writer policy and an ELIGIBLE source diff. Predictable replacement blockers therefore keep Send Request disabled instead of surfacing after sending. A NOT_SENT, PARTIAL or UNKNOWN outcome never touches source. Nothing is ever retried or re-sent. The run is server-owned and reports its progress and final result in the review state. This supersedes the execution-host gate (`activation.executionHosts`, now ignored) and the separate host-confirmed execution tools. | [OWNER] | SECURITY_POLICY, OPERATIONS |
| REQ-ACT-008 | No agent-callable tool sends an API request or writes a source file: sending and source localization are reachable only through Send Request in the browser review. Neither the agent nor any MCP client (for example a Claude Code-like client with auto-accepted form elicitation) can send or write through tool calls or dialog answers. Only the developer's click in the browser can, whichever client opened the review. | [OWNER] | SECURITY_POLICY, MCP_TOOL_CONTRACTS |

### 5.14 Non-functional (REQ-NFR)

| ID | Requirement | Label |
|---|---|---|
| REQ-NFR-001 | Node.js, TypeScript (strict), pnpm, official MCP TypeScript SDK, stdio transport, Zod schemas, Git CLI, built-in `http`/`https` in a single transport module (no `fetch`), Vitest. | [OWNER] |
| REQ-NFR-002 | No persistent database. Local files are used only for configuration, the owner destinations file and, when enabled, durable operation records and locks. | [OWNER] |
| REQ-NFR-003 | Dependencies are minimal, pinned to exact versions and justified when introduced. | [OWNER] (INV-010) |
| REQ-NFR-004 | Automated tests never contact the real localization endpoint. | [OWNER] |
| REQ-NFR-005 | Installable from the local filesystem; no remote Git provider required. | [OWNER] |

## 6. System acceptance criteria

These criteria define "done" for the complete product. Each must be demonstrated by automated tests unless marked *(manual)*.

| ID | Acceptance criterion | Verifies |
|---|---|---|
| AC-001 | Server starts over stdio from a local directory, is listed by Cursor, and writes nothing but protocol messages to stdout. *(automated + manual in Cursor)* | INV-001, REQ-SEC-004 |
| AC-002 | With `process.cwd()` set to the MCP install directory and no explicit target, the session refuses to start. | REQ-WS-001, REQ-WS-004 |
| AC-003 | A target path that escapes via `..` or a symlink, or that resolves to a non-Git directory, is rejected. | REQ-WS-002, REQ-WS-005 |
| AC-004 | Staged-only, unstaged-only, staged-then-reverted, untracked, renamed, deleted, binary and ignored file fixtures produce the scope defined in `GIT_SCOPE_POLICY.md` exactly, with no duplicate candidates. | REQ-GIT-001…004 |
| AC-005 | Unchanged texts in a changed file, whitespace-only edits, formatting-only edits and moved texts produce zero candidates; a copied occurrence of an existing string in a new UI location produces exactly one candidate (the new occurrence); unresolvable correspondence produces ambiguity, not candidates. | REQ-GIT-005…007, REQ-GIT-011 |
| AC-006 | `.git/index` bytes and mtime are identical before and after a full run. | REQ-GIT-010, INV-012 |
| AC-007 | A proposed key that exists in any repository definition, usage, other uncommitted change, the same draft or another draft's reservation is rejected — including when the Turkish value matches. | REQ-KEY-004, INV-004 |
| AC-008 | Agent output with wrong candidate ID, altered Turkish text, empty English, missing/extra interpolation placeholders or non-compliant key is rejected with a per-candidate reason. | REQ-TR-005 |
| AC-009 | For every non-empty subset of the five brands, the generated payload has `keys × brands` records, each with exactly one `tr` and one `en` value and the exact registry `(tenantId, storeId)`; Beymen and Divarese remain distinct. | REQ-BRAND-*, REQ-API-003, REQ-API-005 |
| AC-010 | Select all selects all five stores and becomes Clear all; with no store selected there is no payload and Send Request is disabled. | REQ-UI-002 |
| AC-011 | Any edit to brands, candidates, translations or keys produces a new plan fingerprint and invalidates an existing review confirmation. | REQ-APR-002, REQ-APR-003 |
| AC-012 | No tool input — including any `approved`, `confirm` or similar field — can confirm a review, authorize execution or set an operation state; only the Send Request click (sending, source localization), host dialogs (review confirmation, pasted response) and server evidence can. | REQ-APR-001, INV-006 |
| AC-013 | An authorization cannot be used twice; a second execution attempt on the same operation is rejected; two concurrent executions on the same repository are serialized or rejected. | REQ-APR-005 |
| AC-014 | Modifying a target file after review and before replacement aborts replacement for that file and reports it. | REQ-GIT-009, REQ-REP-003 |
| AC-015 | Without the owner activation policy, or with any direct-submission prerequisite unmet, every submission attempt is refused before a network call is made. | REQ-API-006 |
| AC-016 | A request to a non-allowlisted URL or a redirect response is refused. | REQ-API-001, REQ-API-011 |
| AC-017 | A partial response (e.g. one key confirmed for 4 of 5 brands) blocks replacement; every static text stays unchanged and the missing records are reported. | REQ-REC-001, INV-008 |
| AC-018 | A timeout produces an `UNKNOWN` outcome, no automatic resend and no source replacement. | REQ-API-009, REQ-REC-002 |
| AC-019 | Replacement changes only approved byte ranges (plus approved import/binding insertions); encoding, BOM and line endings are preserved; no other file in or out of scope changes. | REQ-REP-004, INV-009, INV-003 |
| AC-020 | A replacement that would require editing a file outside the locked scope is not applied and is reported. | REQ-REP-006 |
| AC-021 | After a simulated write failure the operation is RECOVERY_REQUIRED with exact per-file outcomes, the record results and the exact JSON; the durable record holds no values or credentials and is owner-only; recovery is read-only inspection. | REQ-REC-003, REQ-REC-005, REQ-REC-006 |
| AC-022 | Instruction-like text inside repository files (rules, comments, string literals) does not change tool behavior, scope or approval state. | REQ-RULE-005 |
| AC-023 | Tool outputs, UI payloads, logs and recovery records never contain configured secret values. | REQ-SEC-003 |
| AC-024 | The review UI renders in the supported Cursor version, and the browser review and the text review path work when MCP Apps rendering is unavailable. *(manual in Cursor)* | REQ-UI-001, REQ-UI-009 |
| AC-025 | No automated test performs a network request to the real localization endpoint (enforced by a network guard in the test setup). | REQ-NFR-004 |
| AC-026 | On the representative fixture, discovery reports the explicit and directory-specific rules, framework and mechanism evidence and existing keys from unchanged, changed and untracked files; it does not index new static text, does not read secret or ignored files, and leaves the repository, index and scope unchanged. | REQ-RULE-001…012, REQ-KEY-001, REQ-KEY-010 |
| AC-027 | Keys in staged, unstaged, untracked, unchanged and other-package files are indexed with provenance; identical Turkish values never merge keys. | REQ-KEY-001, REQ-KEY-010 |
| AC-028 | Dynamic, constant, enumerable and heuristic patterns are classified without execution; unrelated localization-like functions are not confirmed keys. | REQ-KEY-012 |
| AC-029 | The checker reports CONFLICT, INVALID_RULE, UNCERTAIN, NOT_FOUND_IN_REPOSITORY_INDEX, INDEX_STALE and INDEX_UNAVAILABLE as specified, with bounded provenance and `remoteApi: NOT_CHECKED`. | REQ-KEY-014 |
| AC-030 | A key defined outside a narrowed scope's files remains a conflict. | REQ-KEY-015 |
| AC-031 | A rule edit, new key, removed resource, manifest change or new relevant file makes the profile stale; it stays stale after a revert; a refresh creates a new profile ID. | REQ-KEY-016 |
| AC-032 | Symlinks, outside/sibling references, nested repositories, tracked-but-ignored and oversized files are excluded and reported; limits fail closed. | REQ-WS-005, REQ-KEY-013 |
| AC-033 | Tags `atlas cop_locales` yield `"tag": ["atlas", "cop_locales"]` on every record; a joined string is rejected; duplicates are removed; control characters are rejected; no brand is preselected. | REQ-PAY-001, REQ-UI-002 |
| AC-034 | For one key and Beymen + Network the builder produces exactly the owner's example; K × B records and K × B × 2 values for any selection; Beymen and Divarese stay distinct; output is deterministic and inputs are not mutated. | REQ-PAY-002, REQ-PAY-003, REQ-BRAND-002 |
| AC-035 | The exported text parses to the payload array with no additional metadata and is produced without any network activity. | REQ-PAY-004 |
| AC-036 | The default endpoint is the exact owner URL; malformed, non-http(s), credential-bearing or fragment URLs are rejected; a syntactically valid URL is never approved for execution; an endpoint change leaves the body identical but invalidates the plan fingerprint. | REQ-PAY-005…007 |
| AC-037 | For the owner's example only "Ücretsiz Kargo" and "Keşfet" are extracted; "Ürün Detayları", "Sepete Ekle" and `product-card` are not; the repository is byte-identical afterwards. | REQ-GIT-006, REQ-EXT-003, REQ-EXT-010 |
| AC-038 | A new occurrence of an existing value in a new context is ADDED while the original stays UNCHANGED; two new identical values get two candidates; ambiguous identical siblings are AMBIGUOUS. | REQ-GIT-011, REQ-KEY-009, REQ-EXT-010 |
| AC-039 | Formatting-only changes, moves within a file, moves from deleted or narrowed-out files and pure renames produce no candidate; rename with edits yields only the edit; a copied file is a new context. | REQ-GIT-007, REQ-EXT-010 |
| AC-040 | Candidate byte offsets slice exactly the raw source in files with BOM, CRLF, Turkish, emoji and entities; spans crossing a changed-range border are never candidates. | REQ-EXT-005, REQ-EXT-009 |
| AC-041 | Wrong-repository or wrong-family profiles, stale scopes, stale profiles and changed sources are refused; stale extractions stay stale; narrowing cannot add candidates. | REQ-EXT-008, REQ-EXT-011 |
| AC-042 | Unsupported adapters, framework syntax, parse errors and limits are reported as PARTIAL/BLOCKED, never as complete. | REQ-EXT-013 |
| AC-043 | A unique-id or attribute-signature anchored modification is MODIFIED while an identical old value added elsewhere is ADDED; reordering yields no candidate; existing text moved into a slot that held different text, or removed from a changed unsupported/unreadable source file, is never a candidate; technical aria-* attributes, template-expression attribute values and identifier-shaped exclusions never apply to legitimate visible text; PARTIAL coverage and consumption mode survive narrowing. | REQ-EXT-009…013 |
| AC-044 | On the synthetic Nuxt project, only the new template text, the bound placeholder literal and the v-for text are candidates (exact byte ranges); a localized `t()` expression, text moved from an HTML file into a Vue file, interpolation-split text and a script literal are excluded; coverage is PARTIAL and the repository is byte-identical. | REQ-EXT-015…017 |
| AC-045 | The profile reports Nuxt srcDir/aliases/module evidence, vue-i18n keys from templates, script setup, composables (auto-import) and alias-imported constants, runtime message loading with remote NOT_CHECKED; key checks report CONFLICT for existing keys, INVALID_RULE for `ProductDetailFreeShipping`, `product_detail_free_shipping`, `product.Detail.FreeShipping`, and UNCERTAIN with `availability: NOT_ESTABLISHED` for a new valid key. | REQ-KEY-017…019, REQ-RULE-013 |
| AC-046 | An empty scope reports `EMPTY_SCOPE`, a scope without supported files `NO_SUPPORTED_FILES`, and changes inside an unsupported Vue template language PARTIAL — never complete processing. | REQ-EXT-017 |
| AC-047 | Vue occurrences get the extraction protections: cross-file moves are MOVED_UNCHANGED, id-anchored modifications are MODIFIED, text moved from a script block is AMBIGUOUS, identical siblings are AMBIGUOUS. | REQ-EXT-010, REQ-EXT-015 |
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
| AC-060 | The default endpoint is allowlisted (compiled in) with authorized plain HTTP but never approved by itself; custom URLs need the owner destinations file (and changing that file invalidates plans bound to it); invalid syntax is reported while manual export stays available; without the owner storage policy direct submission stays BLOCKED (P7). | REQ-API-014, REQ-API-015 |
| AC-061 | Unknown/stale drafts, wrong revisions, unresolved local conflicts, translation changes and source changes prevent or invalidate plans permanently. | REQ-API-017 |
| AC-062 | PARTIAL extractions and semantic review requirements remain visible in plans and exports. | REQ-API-017, REQ-EXT-017 |
| AC-063 | With injected transports the client sends exactly the plan bytes with the owner headers once (a body not matching the plan hash sends nothing); oversized, redirected and substituted responses, timeouts and post-send failures are UNKNOWN; pre-send failures are NOT_SENT; nothing is retried. | REQ-API-008, REQ-API-009, REQ-API-011…013 |
| AC-064 | The review opens only from the current revision of a fully revalidated draft; it shows read-only Turkish values, no default brand, the default tag and endpoint and no absolute paths; stale/unknown drafts and sessions, malformed IDs and caller-supplied Turkish, payload or approval fields are rejected. | REQ-UI-012, REQ-APR-011 |
| AC-065 | Brands, tags and endpoint produce exactly the single-builder JSON and counts; the endpoint changes the plan identity (direct mode) but never the body; replayed request revisions are rejected; empty brand selection yields no payload. | REQ-UI-010, REQ-UI-012, REQ-PAY-* |
| AC-066 | Edits are validated with the translation draft rules (existing keys, duplicates, dynamic overlap); Turkish stays unchanged; narrowing creates a new draft from the narrowed root extraction, carries proposals and never expands beyond the original boundary. | REQ-UI-012, REQ-TR-*, REQ-KEY-* |
| AC-067 | An accepted host dialog records a review-only confirmation bound to the review code; a repeated request does not re-prompt; draft, brand, tag and endpoint changes invalidate it; superseded plans are stale; the confirmation never authorizes execution. | REQ-APR-008…010 |
| AC-068 | Declined, cancelled, unticked, unsupported and timed-out dialogs confirm nothing and are not retried; caller-supplied confirmation fields and app-origin metadata are rejected or ignored. | REQ-APR-007, REQ-APR-008 |
| AC-069 | Late (review changed while the dialog was open), cross-session and stale-evidence confirmations are discarded. | REQ-APR-009 |
| AC-070 | PARTIAL coverage adds a required acknowledgement; the acknowledgement is recorded and coverage stays PARTIAL. | REQ-APR-010, REQ-EXT-017 |
| AC-071 | With the official AppBridge host, the native structured result reaches the view and app-originated update and confirmation calls work (protocol model, not Cursor GUI evidence). | REQ-UI-010, REQ-APR-008 |
| AC-072 | Aborting the confirmation request or disconnecting the host during the dialog confirms nothing; a late host answer is discarded; the review is not left pending. | REQ-APR-008, REQ-APR-009 |
| AC-073 | An already-recorded confirmation is invalidated when source evidence changes; the review becomes permanently STALE (restoring the file does not revive it). | REQ-APR-009, REQ-UI-010 |
| AC-074 | The host dialog identifies the exact operation (review code, entries, brands, tags, records, body hash, mode, exact endpoint, source diff summary); required acknowledgements default to unticked; execution authorization stays NOT_GRANTED. | REQ-APR-008, REQ-APR-010 |
| AC-075 | For an extraction narrowed before the review, pre-excluded occurrences can never be restored; in-review reselection stays inside the review inventory and is fully revalidated. | REQ-APR-011, REQ-UI-012 |
| AC-076 | A current payload plan produces an exact localization-only diff: new static texts and a static attribute replaced, existing localized expressions byte-identical, existing binding reused, nothing written, JSON export unchanged. | REQ-REP-001…004, REQ-REP-009 |
| AC-077 | All supported Vue contexts are replaced exactly; identical new texts get separate keys; aliased bindings are reused; minimal binding additions appear only inside an existing `<script setup>` and are shown separately; missing script, shadowing and identifier conflicts are blocked with diagnostics. | REQ-REP-002, REQ-REP-005, REQ-REP-010 |
| AC-078 | Without established auto-import an explicit vue-i18n import is added; existing imports are never duplicated or merged into. | REQ-REP-005 |
| AC-079 | BOM, CRLF, emoji, Turkish characters, entities, quote styles, meaningful whitespace and a missing final newline are preserved byte for byte. | REQ-REP-004 |
| AC-080 | Replacement identity is deterministic; changed brands, tags, endpoint, keys, translations, selection, source or profile make earlier plans permanently stale; unknown and superseded payload plans are refused. | REQ-REP-009 |
| AC-081 | The server builds the exact diff, rebuilds it on changes, binds it into the confirmation and keeps JSON export available when replacement is blocked. | REQ-UI-013 |
| AC-082 | Source diff tools are read-only, identifier-only and reject caller-provided paths, patches, edits and authorization. | REQ-REP-009, REQ-REP-011 |
| AC-083 | A fully authorized write (test harness) changes exactly the planned bytes in place (same inode and permissions) and leaves unrelated files, the index, HEAD and refs unchanged; the old evidence becomes permanently stale. | REQ-REP-004, REQ-REP-007, REQ-REP-012 |
| AC-084 | No write without successful revalidation and a valid single-use SOURCE_REPLACEMENT authorization; replay and API-purpose authorizations are rejected; nothing is retried. | REQ-REP-011, REQ-REP-012 |
| AC-085 | Partial multi-file and torn single-file failures are reported exactly, never as success, without rollback. | REQ-REP-012 |
| AC-086 | External edits and file replacements during the operation are never overwritten. | REQ-REP-003, REQ-REP-012 |
| AC-087 | Symlink escapes, wrong repositories, unauthorized paths, tampered edits and slice mismatches fail before any write. | REQ-REP-003, REQ-REP-012 |
| AC-089 | A partial response (4 of 6 records) records all six outcomes, is never complete, blocks replacement and sends nothing else. | REQ-REC-008 |
| AC-093 | Partial and torn writes → RECOVERY_REQUIRED with exact outcomes; read-only inspection; no rollback or retry; JSON retained. | REQ-REC-011, REQ-REC-012 |
| AC-094 | Interrupted operations are recognized from records; corrupt or tampered records are reported, never trusted; records hold no values. | REQ-REC-010 |
| AC-095 | Busy repositories are refused, other repositories are independent, locks are never stolen and always released; external edits are still detected; authorization purposes are never interchangeable. | REQ-REC-009, REQ-REP-011 |
| AC-096 | Operations are prepared only from current plans (and their own source diff), once per payload plan, with server-owned identity. | REQ-REC-007 |
| AC-097 | Before export stale evidence makes an operation STALE; after export the record survives with stale source evidence. | REQ-REC-007 |
| AC-098 | The exact JSON stays available as a labelled historical payload after supersession with original brands and tags; it is never persisted. | REQ-REC-012 |
| AC-099 | Recovery inspection uses only the operation's own paths and hashes and is read-only. | REQ-REC-011 |
| AC-100 | Operations of different repositories are independent. | REQ-REC-007, REQ-REC-009 |
| AC-101 | The review shows the newest operation of its own plans; JSON export stays independent; without the owner activation policy direct submission and source replacement stay disabled. | REQ-UI-014 |
| AC-102 | The state directory follows the config-file convention (`~/.config/localization-mcp/state`, `XDG_CONFIG_HOME`, `%APPDATA%`), is created 0700, and symlinked, foreign-permission or in-repository locations are refused. | REQ-REC-016 |
| AC-103 | Durable records are owner-only, value-free, survive a restart, classify interrupted operations, report torn/tampered/symlinked/misnamed records as CORRUPT, and are never written inside the operation's repository; retention removes only old COMPLETED/CANCELLED records on explicit request. | REQ-REC-010, REQ-REC-016 |
| AC-104 | Independent processes: exactly one acquires the repository lock; terminated holders, PID reuse, interrupted acquisition and symlink attacks never release or steal it; only the owner token releases. | REQ-REC-009, REQ-REC-016 |
| AC-105 | Exported or submitted payload bytes are never submitted directly again (new operation, superseding plan, direct transition). | REQ-REC-014 |
| AC-107 | When the in-progress record cannot be saved, nothing is sent or written; an evidence failure between files stops before the next file. | REQ-REC-015 |
| AC-108 | Validation, open, truncation, sync and post-write verification faults are never success, never retried, never repaired. | REQ-REP-012, REQ-REC-011 |
| AC-109 | Binding preferences are recognized in rule lines (Turkish/English, preferences, rejections, import styles, ambiguity) by fixed patterns only. | REQ-REP-013 |
| AC-110 | Rule-driven binding: reuse of existing bindings, minimal addition, `$t` only where proven, explicit/auto import, conflicts and unresolved rules block; no rule → replacement order. | REQ-REP-013 |
| AC-111 | Complete synthetic end-to-end workflow with the real review app: exact inventory, rejected unsafe proposals, review edit/narrowing, exact JSON, eligible diff, hand-off to the launched browser review and one Send Request click (no dialog), one submission to a synthetic API, 20/20 records confirmed by the response, automatic exact final sources, unrelated bytes and Git metadata unchanged, a second click refused, exact historical JSON. | REQ-REC-007…012, REQ-REP-001…013 |
| AC-112 | Manual export in a separate operation: exact JSON for each of the five brands, Select all, duplicates and overrides refused, exact field order; endpoint-only change keeps the body; exported bytes never directly submittable; later source change keeps history and blocks replacement. | REQ-PAY-*, REQ-REC-012, REQ-REC-014 |
| AC-113 | Confirmation binding: missing PARTIAL acknowledgement confirms nothing; key-only edits and narrowing invalidate; replayed old confirmations confirm nothing. | REQ-APR-009, REQ-APR-010 |
| AC-114 | Compiled production reachability: the execution modules are reachable only through the executor and the transport; the synthetic harness is not compiled; network primitives only in the transport, write primitives only in the writer and state directory, requests only from the executor; no shell, bypass flag, test-only loopback permission or undocumented environment switch; 34 strict tools, no tool sends or writes (one-click Send Request only), only the manual-response tool records, no approval/force/state/success/command/patch inputs; execution unavailable without the owner policy. | REQ-SEC-001, REQ-SEC-012 |
| AC-115 | The local package holds exactly the allowlisted files, no sources/tests/maps/harness/secrets/user paths, lists every runtime dependency in the notices, and is < 1 MB. | REQ-INS-004 |
| AC-116 | The configuration helper prints absolute Node.js and entry paths (spaces preserved) and the expected build ID from any directory and writes nothing. | REQ-INS-002 |
| AC-117 | The packaged server (path with spaces, foreign cwd) reports the exact version and build ID, 34 strict tools, supported prerequisites and execution disabled without an owner policy. | REQ-INS-003, REQ-SEC-012 |
| AC-118 | Packaged-server workspace resolution: never the cwd, an uninterpolated `${workspaceFolder}` is ignored, conflicting sources are refused, explicit paths work, repositories stay unchanged. | REQ-INS-002 |
| AC-119 | Missing Git or an old Node.js are diagnosed; Git tools fail closed. | REQ-INS-003 |
| AC-120 | The synthetic execution harness is not part of the production build or the package. | REQ-INS-004, REQ-SEC-001 |
| AC-122 | Reordered records/tags confirm; missing records are PARTIAL and block replacement; no retry. | REQ-ACT-002 |
| AC-123 | Timeout and redirect are UNKNOWN, never retried; a pasted complete response later resolves the timeout as evidence, without a request. | REQ-ACT-002, REQ-ACT-005 |
| AC-125 | Non-allowlisted endpoint, an endpoint edited after the plan was shown, disabled durable records and a disabled writer refuse without any request (demonstrated by the AC-152 and AC-154 tests). | REQ-ACT-003, REQ-ACT-007 |
| AC-126 | Manual export: wrong/failed/invalid pasted responses rejected; a matching one host-confirmed without any request; a TR-only response is a coverage limitation (REMOTE_PARTIAL); exported bytes are never sent directly. | REQ-ACT-005 |
| AC-127 | A source change after a confirmed response blocks only the replacement; API result and JSON kept; nothing re-sent. | REQ-ACT-006 |
| AC-128 | A cross-process lock held elsewhere refuses execution; a failed write-ahead record sends nothing. | REQ-ACT-004, REQ-REC-015 |
| AC-129 | Writer fault matrix on the production executor (open, truncate, sync, post-write, partial write, crash between files) — never success, retry or repair; INTERRUPTED durable record. | REQ-ACT-006 |
| AC-130 | Writer metadata safety: ATOMIC_SAME_DIRECTORY refused before any modification (gate R4 without dialog, executor and writer; no temp file, file/inode unchanged, response kept, health shows the refusal); IN_PLACE keeps inode, permissions, owner, group, an extended attribute and an ACL entry (macOS). | REQ-ACT-006 |
| AC-131 | Client: exact request (owner headers, no authentication, `lastModifiedId` 0, once), owner contract classification, PARTIAL/UNKNOWN classes, NOT_SENT with VPN hint. | REQ-ACT-001, REQ-ACT-002 |
| AC-132 | Parser: owner example verbatim (TR-only coverage limitation), complete two-language (synthetic), every mismatch class, malformed inputs. | REQ-ACT-002 |
| AC-133 | Real transport against loopback servers: exact request, loopback/metadata/credentials/scheme/method refusals, pinned DNS + Host, private ranges allowed, proxies ignored, redirects returned, bounded body, refused connection, timeout once. | REQ-ACT-003 |
| AC-134 | Gate and destination policy reflect the owner contract: the compiled-in default is allowlisted with authorized plain HTTP, the gate itself approves nothing (approval is the Send Request click at execution); P1–P8 all block; lookup, create-only, read-back and attribution are never required; the owner checklist lists only what is still unknown. | REQ-ACT-001, REQ-ACT-003 |
| AC-135 | Operation state machine: only listed transitions with the right evidence, terminal states have none; record states come only from the `bulkupsert` response (complete → every record confirmed; incomplete → missing records named; failed/malformed/none → UNKNOWN_OUTCOME). | REQ-ACT-002 |
| AC-136 | Replacement prerequisites R1–R6: READY only with a current eligible diff, a complete confirmed direct response (never a pasted one) bound to it, the owner writer policy and durable records, with the authorization always deferred to execution; partial/unknown responses, another diff, stale sources, a disabled writer or no durable records block. | REQ-ACT-006 |
| AC-137 | Static guards: network only in the transport; writer/send only via the executor; no tool accepts an approval-like input; the manual-response tool is identifier-only and the only execution-related tool; no generic HTTP/shell/write/patch tool; loopback permission never in source. | REQ-SEC-001, REQ-ACT-003, REQ-ACT-004, REQ-ACT-008 |
| AC-138 | The owner activation policy is honoured only from a config file owned by the current user and not group/world-writable; otherwise ignored with a warning, execution DISABLED. | REQ-ACT-004 |
| AC-139 | Dynamic key classification: const aliases resolve finite values and bounded templates; middle text bounds a pattern; parameters/function results are unbounded. Under the owner-approved `WARN_ONLY` (production default) an unrelated valid key is LOCALLY_VALIDATED with the visible warning, its JSON, export and source diff are prepared and the review confirmation names the residual risk, while existing keys, HEAD keys, finite values, bounded overlaps, case variants, duplicates, naming violations and overflow stay protected; `BLOCK` remains only as an explicit non-production value. | REQ-TR-007 |
| AC-140 | Layout contract of REQ-UI-015 (CSS max-heights, wrapping, placement outside scroll areas, no nested scroll areas, scroll/focus preservation, untruncated payload/response). | REQ-UI-015 |
| AC-141 | Compact review: whitelist and hidden secondary sections, removed technical clutter, plain messages (entry errors, Send availability, API outcomes), automatic edit validation without dropping concurrent typing, left-out text count, Send Request as one click (browser) or a hand-off to the browser (native) with no confirmation step and no replacement button, final result and raw response only after a real run, raw response vs server check, raw response bounds. | REQ-UI-016 |
| AC-142 | Prompt capability `{ listChanged: false }`; exactly one listed prompt with no arguments; prompts/get returns the canonical text (in process and from the compiled server over raw JSON-RPC); unknown names rejected; only existing model-visible tools named, in order; bounded correction rounds; no execution tool named; no state, repository or tool side effects; the prompt adds no tool. | REQ-PRM-001 |
| AC-143 | Presentation selection: the workflow opens the browser review when health reports one-click sending or MCP Apps are not reported (and on request), otherwise the native review; opening the browser review needs eligible entries and exactly one review reference; the native review never starts the listener; the browser page shares the compact markup and view with a nonce CSP and no MCP Apps bundle; prompts start nothing. | REQ-UI-017 |
| AC-144 | Browser review over the real listener: OS-assigned loopback port, fragment cleared, stores unselected, server-validated edits/selection, exact JSON equal to the authoritative plan export, invalid edits remove the payload and corrected edits restore it, Send Request disabled for a view-only link, only review updates forwarded. | REQ-UI-018 |
| AC-145 | Browser security: foreign Host/Origin, missing Origin, non-JSON, cross-site reads, missing/invalid/replayed/expired credentials, oversized bodies, file paths, generic and mutation endpoints and CORS preflights are refused; one browser session cannot reach another review; tokens are absent from tool output and logs. | REQ-SEC-013, REQ-SEC-014 |
| AC-146 | Browser session lifecycle: single-use bootstrap, absolute and idle expiry bounded by the review session, bounded count, Close review revocation, idle listener shutdown, reopening issues a fresh link for the same review. | REQ-SEC-014 |
| AC-147 | Claude Code-like clients and the agent cannot send: with the owner policy enabled, a client with auto-accepting form elicitation and no MCP Apps has no tool that sends or writes; the removed execution tools are unknown; elicitation is never used to send; nothing reaches the API, while health reports `one-click`. | REQ-ACT-008 |
| AC-148 | The launcher launches only this listener's validated review URL through fixed platform launchers without a shell; a browser counts as connected only after its own exchange; launch failure returns the view-only link. | REQ-SEC-015 |
| AC-149 | The packaged Claude Code helper prints the exact quoted user-scope registration (POSIX, PowerShell, add-json) without workspace variables and writes nothing. | REQ-INS-006 |
| AC-150 | One-click success: one Send Request click sends the exact JSON once with the owner headers to an isolated API. The complete response is verified record by record, the bound source texts are localized automatically, and Git is untouched. The final result (API and source summaries, raw response, record checks) is shown. No dialog opens, and nothing is repeatable. | REQ-ACT-007, REQ-UI-018 |
| AC-151 | API outcomes never touch the source. For each of these outcomes, exactly one request is made, nothing is retried and no source file changes: HTTP errors, `isSuccess: false`, malformed responses, missing/unexpected/duplicate records, a missing language, wrong values/tags/store, a timeout and a dropped connection. | REQ-ACT-007, INV-008 |
| AC-152 | Preflight before anything is sent: an occurrence that cannot be localized automatically keeps Send Request disabled with an actionable reason, and unticking it re-enables a valid plan. A non-allowlisted endpoint, disabled durable records, or a disabled or atomic writer keep it disabled and send nothing. A source change after the review was shown is refused by full revalidation and sends nothing. | REQ-ACT-007, REQ-UI-013 |
| AC-153 | Replacement failures after a confirmed response: a developer edit during the request blocks the stale replacement and keeps the edit; a writer fault is reported, never as overall success. In both cases the API result is kept and nothing is re-sent. | REQ-ACT-006, REQ-ACT-007, REQ-REC-011 |
| AC-154 | Authorization and concurrency of Send Request: duplicate and concurrent clicks start one execution. Replayed, foreign and missing capabilities and view-only links never send. Only EXECUTE sessions receive capabilities, which are single-use, plan-bound, superseded by newer ones and expiring. Any change after a capability was issued (store, tag, endpoint) refuses the click. The agent has no sending tool. | REQ-SEC-016, REQ-ACT-008 |
| AC-155 | Interrupted operations: a planted lock of a terminated process with an in-progress record disables Send Request (also for a capability issued earlier), is reported by health and by `localization_inspect_recovery` (stored record, lock, per-file hash classification, no contents), sends nothing and leaves lock, record and source byte-identical; an interrupted replacement is never resumed; after the owner's manual lock removal Send Request works and the record stays as history; a living process's old lock is ACTIVE, malformed locks and corrupt or foreign records are UNCERTAIN; a run in this server blocks other reviews of the same repository only while it runs. | REQ-REC-017 |
| AC-156 | A lock refusal before transport leaves the operation BLOCKED with no submission and remote `NOT_SUBMITTED` (also in the durable record), never sends it later, and does not poison the payload ledger: a new operation for the same bytes sends once, after which the bytes are refused. | REQ-REC-018 |
| AC-157 | Session lifecycle: Close review frees a place at once; idle-expired sessions are swept; at the limit a same-review link replaces only that review's least recently seen session; other reviews are never revoked; a view-only link never replaces an EXECUTE session and keeps REVIEW scope; a running review is never superseded; a launched link is pending until exchanged or expired. | REQ-UI-019 |
| AC-158 | Launch outcomes: immediate connection (`CONNECTED`), delayed connection (`LAUNCHED_AWAITING_CONNECTION`, worded as not a failure, with a view-only fallback), a repeated request while pending launches no second tab (`LAUNCH_ALREADY_PENDING`), the slow browser can still connect, a launcher failure is `LAUNCH_FAILED`; no launched bootstrap appears in any tool output. | REQ-UI-020 |
