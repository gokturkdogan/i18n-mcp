# Key & Translation Drafting Policy — Localization MCP

| Field | Value |
|---|---|
| Document status | Implemented in PHASE 05 (automated evidence on synthetic fixtures); owner review pending |
| Last updated | 2026-12-08 |
| Requirements | REQ-KEY-004…007, REQ-KEY-009, REQ-TR-001…012, AC-050…AC-056 |
| Decisions | ADR-061…ADR-065; open: OD-049, OD-050, BLK-001/002 (remote uniqueness), BLK-008d (Atlas verification, deferred by the owner) |

Authoritative semantics of PHASE 05: turning a VALID server-owned extraction into **provisional, locally validated** `{ key, tr, en }` entries. Tool shapes: `MCP_TOOL_CONTRACTS.md` §0e. Extraction: `EXTRACTION_POLICY.md`; key index and rules: `REPOSITORY_INTELLIGENCE.md`; payload: `API_CONTRACT.md` / `src/payload/builder.ts`.

## 1. Division of responsibility (ADR-062)

| Concern | Owner |
|---|---|
| Meaningful key names, feature namespace choice, natural English translation in UI context | **Cursor Agent** (the user's normal Cursor model, through ordinary tool calls). No MCP sampling, no AI-provider API, no API key, no translation service. The MCP server never contacts an AI provider. |
| Candidate identity and inventory, authoritative Turkish value, repository identity, Git scope, rules, existing-key conflicts, dynamic-key uncertainty, duplicates, same-session reservations, draft validity, payload compatibility | **MCP server** (deterministic) |
| Linguistic quality, semantic naming fit, partial-coverage acknowledgement, approval | **Human reviewer** (PHASE 07); never the Agent, never a tool argument |

The Agent is never the authority for source eligibility, key availability or authorization. Using the Cursor Agent means candidate context is processed by whatever model provider the user configured in Cursor; the MCP does not claim otherwise.

## 2. Workflow

1. `localization_prepare_translation_draft { extractionId }` — full revalidation of the extraction (incl. Git scope and repository profile, input re-hashing); the draft inventory is exactly the extraction's candidates (narrowed extractions: the kept subset). No candidates ⇒ `NO_CANDIDATES`, no draft, nothing fabricated.
2. The Agent proposes `{ candidateId, key, en }` per candidate.
3. `localization_propose_translations { draftId, expectedRevision, proposals }` — validated against freshly revalidated evidence; a new immutable revision with per-candidate results.
4. Corrections are resubmitted the same way until every candidate is `LOCALLY_VALIDATED`.
5. `localization_get_translation_draft { section: logicalEntries }` returns the `{ key, tr, en }` list only for a fully `LOCALLY_VALIDATED`, non-stale draft.
6. `localization_validate_translation_draft` revalidates everything and checks payload-builder compatibility.

## 3. Candidate context contract (bounded, untrusted data)

Per candidate: candidateId, authoritative `tr`, source evidence (raw, decoded, displayed value, entity flag, preformatted flag, baseline value, exact range, source hash), language label, `trReview` flags, and context: component (file name), path hints (non-generic directories), application root and frameworks, UI purpose derived from element/attribute (e.g. "button label", "input placeholder", "accessible label"), ancestry, a sanitized ≤ 240-character excerpt of the candidate's source line, ≤ 20 existing keys used in the same directory (naming hints that must never be reused), and the applicable rules. Draft level: applicable rules with constraints and ≤ 10 semantic statements each, observational conventions (top-level segments, segment styles), key-index coverage, message sources, restrictions. No whole files, no whole key index, no file-reading tool. Responses list at most `translation.maxResponseItems` candidates; the server-owned inventory is never truncated (`candidatesTruncated`, paginated `get`).

## 4. Key validation (deterministic; REQ-KEY-004…006, REQ-TR-007)

Order: structural checks → duplicates and reservations → repository checker (PHASE 03 `checkKey`, unchanged, with the candidate path as `sourcePath`) → HEAD-version key evidence.

| Result | Reason codes |
|---|---|
| **REJECTED** (never reserved) | `KEY_EMPTY`, `KEY_SURROUNDING_WHITESPACE`, `KEY_CONTROL_CHARACTER`, `KEY_TOO_LONG` (payload builder), `KEY_CONTAINS_WHITESPACE`, `KEY_NOT_HUMAN_READABLE` (generic numbered segments such as `key1`/`text123`, ≥ 6-digit runs, long hex, UUIDs), `EXISTING_KEY_CONFLICT` (definition, usage or localization constant anywhere in the repository index — other component, other application, unchanged file, outside the narrowed scope, staged/untracked source; the Turkish/English value is irrelevant), `KEY_PATH_COLLISION`, `NAMESPACE_QUALIFIED_CONFLICT`, `NAMING_RULE_VIOLATION` (each violated explicit constraint), `BASELINE_KEY_EVIDENCE` (key exists at HEAD in a changed file — removed or rewritten in the working tree, so not available), `DUPLICATE_NEW_KEY` (same key — exact or case/NFC variant — proposed for another candidate of the same submission or held by another candidate of the draft), `KEY_RESERVED_BY_ACTIVE_DRAFT`, translation errors (§6) |
| **UNRESOLVED** (diagnostic; never reserved, never validated) | `DYNAMIC_KEY_OVERLAP` (any bounded overlap — static prefix, suffix or middle text — or pattern overflow; unbounded-only overlaps do NOT block under the active owner-approved `UNBOUNDED_DYNAMIC_KEY_POLICY = WARN_ONLY`, OD-059: they add the review item `UNBOUNDED_DYNAMIC_KEY_USAGE`, shown in the review requirements and named with the residual collision risk in the review confirmation; never a uniqueness claim), `BASELINE_DYNAMIC_KEY_OVERLAP` (bounded HEAD-version patterns only, ADR-065), `CASE_OR_NORMALIZATION_VARIANT`, `BASELINE_CASE_OR_NORMALIZATION_VARIANT`, `KEY_PATH_PREFIX_LEAF`, `POSSIBLE_KEY_USAGE_HEURISTIC`, `NAMESPACE_AMBIGUITY`, `RULE_APPLICABILITY_UNRESOLVED`, `LOCAL_KEY_COVERAGE_INCOMPLETE`, `BASELINE_KEY_EVIDENCE_INCOMPLETE`, `RESERVATION_LIMIT_REACHED`, `INDEX_STALE`/`INDEX_UNAVAILABLE` |
| **LOCALLY_VALIDATED** (provisional, reserved) | none of the above |
| review (non-blocking) | `NAMING_SEMANTIC_REVIEW_REQUIRED` (applicable semantic rule statements, e.g. "first segment is the feature namespace" — never claimed as verified), `NO_ENFORCEABLE_NAMING_RULES`, translation review flags (§6) |

Nothing is renamed, repaired or suffixed; there is no force or skip option. A known existing key is always rejected; an `INVALID_RULE` key never becomes validated; local uncertainty stays unresolved even if the Agent insists. Naming conventions are never hard-coded: only the repository's applicable rules are enforced (illustrative Atlas-like format `feature.subGroup.element`, camelCase segments).

**Cross-brand replication** of one logical key (PHASE 06 records per brand) is not a duplicate (REQ-KEY-007): uniqueness applies to logical source occurrences.

## 5. Same-session reservations (ADR-064)

In-memory map keyed by canonical repository + key identity (NFC + lower case, conservative). A reservation binds `(draftId, candidateId)`; it is acquired only for `LOCALLY_VALIDATED` entries, atomically with the revision commit (synchronous section after the asynchronous full revalidation). A candidate keeps its own reservation when resubmitting the same key; a replaced, rejected or unresolved resubmission releases it; invalidation, expiry and eviction of the draft release all of its reservations; stale revisions are rejected before anything changes. Bounded by `translation.maxReservations`. Not persistent, not distributed, not a remote API reservation: other MCP processes, developers or API clients are NOT covered (PHASE 06 create-only verification, BLK-001).

## 6. Turkish value and English translation (REQ-TR-002, REQ-TR-008)

- **Turkish (`tr`)** = the extraction candidate's displayed value (`display`): entities decoded (`Ücretsiz&nbsp;Kargo` → `Ücretsiz` + U+00A0 + `Kargo`), ASCII whitespace edges trimmed, internal ASCII whitespace collapsed for non-preformatted text (the EXTRACTION_POLICY rendering rule), never paraphrased, corrected, re-cased or re-punctuated. It is never accepted from the Agent (strict input schemas reject a `tr` field). Raw text, decoded value and exact range stay available for replacement verification. Flags: `TR_DECODED_FROM_HTML_ENTITIES`, `TR_INTERNAL_WHITESPACE_COLLAPSED_FOR_DISPLAY`, `TR_PREFORMATTED_WHITESPACE_SIGNIFICANT`, `SOURCE_LANGUAGE_*`, extraction hints.
- **English (`en`)** structural checks (rejects): blank (`TRANSLATION_EMPTY`), unpaired surrogates or control characters other than tab/line breaks (`TRANSLATION_INVALID_UNICODE_OR_CONTROL`, via the payload builder), invisible/bidi characters, surrounding whitespace, line breaks absent from the Turkish value, longer than 4 000 characters, missing protected tokens (`{name}`, `{{x}}`, `%s`, `%1$d`, `${x}` present in the Turkish value). Review flags: `TRANSLATION_SEMANTIC_REVIEW_REQUIRED` (always — structural checks never prove linguistic accuracy), `NUMBER_NOT_PRESERVED:<n>`, `TRANSLATION_IDENTICAL_TO_TURKISH`, `TRANSLATION_CONTAINS_TURKISH_LETTERS`, `SOURCE_LANGUAGE_*`. No dictionary, no second AI service. Rich text and interpolation remain extraction exclusions.

## 7. Local versus remote uncertainty (ADR-061)

The repository index cannot know messages loaded at runtime from a backend (Atlas: BFF). Therefore: local `NOT_FOUND` is never global uniqueness; remote `NOT_CHECKED` alone is not a local conflict or local uncertainty; runtime message loading is reported as the remote dimension (`messageSources.runtimeLoading`, key-check `remoteVerification.reasons: RUNTIME_MESSAGES_NOT_INDEXED`) and does not lower repository-local coverage; local uncertainty stays local (`UNRESOLVED`). Every entry carries `remoteVerification: NOT_CHECKED`; drafts carry `remote.status: NOT_CHECKED`. No BFF/API contact, no `getAtlasTranslations()`, no bulkupsert existence checks.

## 8. Draft identity, revisions and freshness (ADR-063)

Draft states: `AWAITING_PROPOSALS`, `INCOMPLETE` (some candidates without proposal), `VALIDATION_FAILED` (any REJECTED/UNRESOLVED), `LOCALLY_VALIDATED`; plus validity `STALE` (sticky) and `EXPIRED`. Revisions start at 1; every accepted submission creates revision n+1 (deep-frozen) with `parentFingerprint`; `expectedRevision` must equal the current revision (`STALE_REVISION`); only the current revision is authoritative. The fingerprint is SHA-256 over canonical content without random IDs or timestamps (candidates by extraction fingerprints), so identical evidence and proposals give identical fingerprints. Freshness: full extraction/scope/profile revalidation before every authoritative operation and a cheap re-hash plus profile freshness check afterwards; any failure invalidates the draft permanently (source change, rule change, new conflicting key, scope/profile/extraction staleness, repository identity) and releases its reservations. Bounded by `translation.maxDrafts`, `ttlMs`, `maxProposalsPerSubmission`, `maxResponseItems`.

`LOCALLY_VALIDATED` never means remote uniqueness, API approval, human approval, guaranteed translation quality, safe replacement or (for PARTIAL extractions) complete localization — stated in every draft (`notMeaning`).

## 9. PARTIAL extractions

A PARTIAL extraction yields a draft with `restrictions.partialExtraction = acknowledgementRequired = true`; only its independently eligible candidates are present; narrowing never upgrades coverage; no tool argument or Agent statement counts as the acknowledgement (PHASE 07).

## 10. Payload compatibility

Logical entries `{ key, tr, en }` are exactly `LocalizationEntry` of the PHASE 03.1 builder (`src/payload/builder.ts`, the only payload generator). Validation runs the builder (all five brands, placeholder tag, nothing exported or sent) and reports `COMPATIBLE` with record counts; the exact bulkupsert contract, brand registry, dynamic tags, provisional `lastModifiedId` and the configurable default endpoint are unchanged. Production orchestration is PHASE 06.

## 11. Remaining limitations

Remote key existence (BLK-001/002), cross-process/developer collisions, translation-quality review and partial-coverage acknowledgement (PHASE 07), replacement (PHASE 08). Actual Atlas verification is **deferred by the owner** (BLK-008d open); synthetic fixtures do not establish Atlas compatibility.
