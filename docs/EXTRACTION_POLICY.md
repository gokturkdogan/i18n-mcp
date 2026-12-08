# Static Text Extraction Policy — Localization MCP

| Field | Value |
|---|---|
| Document status | PHASE 04 accepted within limitations (owner, 2026-12-07); PHASE 04.1 Vue SFC adapter implemented (automated evidence on synthetic fixtures); owner review pending |
| Last updated | 2026-12-07 (PHASE 04.1: `vue-sfc@1`, outcome distinctions, ADR-055/059/060) |
| Requirements | REQ-GIT-005…007, REQ-GIT-011, REQ-EXT-001…017, AC-005, AC-037…AC-044, AC-046, AC-047 |
| Decisions | ADR-049…ADR-055, ADR-059, ADR-060; open: OD-045…OD-048, BLK-008d |

Authoritative semantics of PHASE 04 extraction. Tool shapes: `MCP_TOOL_CONTRACTS.md` §0d. Git scope semantics: `GIT_SCOPE_POLICY.md`; repository profile: `REPOSITORY_INTELLIGENCE.md`.

## 1. Scope of PHASE 04

Extracts **newly added or modified user-facing static text occurrences** from the exact changed ranges of a server-owned Git scope, using a server-owned repository profile. Produces immutable extraction snapshots. Does **not** generate keys or translations, build payloads, reserve keys, replace source or contact any API.

## 2. Inputs and integration (REQ-EXT-008)

- Required: a `scopeId` and a `profileId` of the **same canonical repository** and the **same scope family** (`rootScopeId`); otherwise `PROFILE_REPOSITORY_MISMATCH` / `PROFILE_SCOPE_MISMATCH`.
- Before extraction both are **fully** revalidated: scope revalidation (fresh collection) and full profile validation (re-enumeration and re-hash). Quick freshness checks are never sufficient (`SCOPE_STALE` / `PROFILE_STALE`).
- Candidate sources: only **eligible scope files**, with their current content hash equal to the scope snapshot (else `STALE_SOURCE`). PHASE 02 exclusions are never targets (`AMBIGUOUS_RENAME`, `RANGES_UNRESOLVED`, unsafe/unsupported/ignored/deleted files, pure renames, hidden-flag blocks).
- Context evidence (never candidates): other HTML and Vue files of the **original** scope — deleted files (baseline at the scope's HEAD), narrowed-out files, ambiguous-rename destinations and unresolved-range files — are read through the same path guard and hardened `cat-file` (no filters, no textconv) to detect moves and copies. A narrowed scope therefore cannot hide move evidence.
- No caller-supplied file, content, offset or range is accepted.

## 3. Adapters (REQ-EXT-002, ADR-049, ADR-052)

| Adapter | Formats | Status |
|---|---|---|
| `html@1` (parse5 8.1.1, WHATWG tokenizer and tree builder, source locations) | `.html`, `.htm` | Implemented; synthetic fixtures only |
| `vue-sfc@1` (`@vue/compiler-dom` 3.5.47 `parse`, `parseMode: "sfc"`; §3a) | `.vue` | Implemented (PHASE 04.1); synthetic fixtures only — actual Atlas verification pending (BLK-008d) |
| JSX/TSX, Svelte, Angular template semantics, server templates | — | **Not implemented** (BLK-008): changed files of these types are `UNSUPPORTED_ADAPTER`; coverage `PARTIAL` |

Separation: parsing (`html-adapter.ts`) → occurrence discovery and context classification (adapter) → baseline/current matching (`matching.ts`) → Git range eligibility and candidate creation (`engine.ts`) → snapshot (`store.ts`). Nothing is executed (no scripts, templates, expressions, DOM, configuration or dependencies). Generic HTML parsing of a framework template is **not** framework support: any framework syntax found in a node makes that node `UNSUPPORTED` and the file `PROCESSED_PARTIAL` (`FRAMEWORK_TEMPLATE_SYNTAX`); candidates from such files carry a warning.

## 3a. Vue single-file components — `vue-sfc@1` (REQ-EXT-015…017, ADR-055)

**Parsing.** The decoded text (BOM removed) is parsed by the official Vue parser in SFC mode; template expressions are parsed into syntax trees by the Vue parser and inspected as data. Nothing is compiled, transformed, rendered, bundled or executed; `<script>` is never evaluated. Vue offsets are UTF-16 offsets into the given text, i.e. full-file offsets (§6 applies unchanged: lines, columns, bytes with the BOM prefix).

**Blocks.** Exactly one `<template>` without `lang` (or `lang="html"`), without `src` and without block directives is analysed. Other template forms (`lang="pug"`, external `src`, several template blocks, an SFC the parser cannot read) are **unsupported regions**: no occurrence is produced and any changed range inside them adds `UNSUPPORTED_SFC_CONTENT` (coverage PARTIAL). `<script>`/`<script setup>` content is never an extraction source; string literals that look like visible text (TypeScript parser; keys of `t()`/`useI18n`, imports, types, property names and comparisons excluded) become `UNSUPPORTED (SCRIPT_STRING_LITERAL_NOT_EXTRACTED)` occurrences, reported when a changed range touches them; script parse errors make the block an unsupported region. Script, style and custom-block content (incl. `<i18n>`) is plain-text **move evidence** (`POSSIBLE_MOVE_FROM_UNSUPPORTED_SOURCE`).

**Candidate contexts (template only).**

| Context | Example | Editable span / `replacementContext.kind` |
|---|---|---|
| Static text | `<p>Ücretsiz Kargo</p>` | trimmed text / `vue-text` |
| Static user-facing attribute (HTML allowlist §4; `title`, `aria-label`, `aria-description`, `aria-placeholder`, `aria-roledescription`, `aria-valuetext` also on components) | `aria-label="Kapat"` | value without quotes / `vue-attribute-value` |
| Provably static bound literal: `:attr` / `v-bind:attr` whose expression is exactly one string literal or substitution-free template literal, without escapes or entities | `:placeholder="'Ürün Ara'"` | literal content without its quotes / `vue-bound-string-literal` (`quote` = literal quote, `outerQuote` = attribute quote) |

A `v-for` body is one source occurrence. Component slot text is a candidate (like custom elements in HTML).

**Never candidates.**

| Construct | Classification |
|---|---|
| `{{ t('…') }}`, `{{ $t('…') }}`, `:aria-label="t('…')"`, `$i18n.t()`, `v-t`, `<i18n-t>` | `ALREADY_LOCALIZED (VUE_I18N_EXPRESSION)` with vue-i18n/@nuxtjs/i18n evidence, else `UNCERTAIN`; an unbound `t()` (no `useI18n` destructuring in the SFC) is `UNCERTAIN (UNVERIFIED_TRANSLATION_FUNCTION)`; template-scope shadowing (`v-for`, slot props) is respected |
| Text split by an interpolation (`Toplam {{ n }} ürün`) | `UNSUPPORTED (MIXED_INTERPOLATION)` |
| Text split by elements or text-bearing components | `UNSUPPORTED (MIXED_INLINE_CONTENT)` |
| Visible-looking literals inside expressions (ternaries, concatenation, arguments, `v-text`/`v-html`) and event handlers | `UNSUPPORTED (STRING_LITERAL_IN_EXPRESSION / …_IN_EVENT_HANDLER)` |
| Bound literals with escapes or entities | `UNSUPPORTED (BOUND_LITERAL_ESCAPES / ENTITY_IN_BOUND_EXPRESSION)` |
| `<i18n-t>` slot content, `v-pre` content, content replaced by `v-html`/`v-text` | `UNSUPPORTED (I18N_T_SLOT_CONTENT / V_PRE_RAW_CONTENT / CONTENT_REPLACED_BY_DIRECTIVE)` |
| Other component properties (static or bound literal) | `UNCERTAIN (UNKNOWN_COMPONENT_PROPERTY)` (OD-046) |
| `input value` with a bound `type` | `UNCERTAIN (DYNAMIC_INPUT_TYPE)` |
| Dynamic expressions without literals | not occurrences (counted as `dynamicExpressions`) |

**Matching.** Vue occurrences use the §7 engine unchanged: unchanged-line mapping, id/structural anchors, LCS, whitespace rule, scope-wide move pool — including HTML↔Vue cross-format moves (attribute names are normalized, so `placeholder="x"` and `:placeholder="'x'"` match). ADR-059 extends the identical-sibling rule to MODIFIED.

**Reporting.** Per file `vue { blocks, templateProcessed, templateProblem, scriptBlocksProcessed, localizedExpressions, unverifiedTranslationCalls, dynamicExpressions, scriptLiteralsNotExtracted, unsupportedSyntax }`; per extraction the aggregate `vue` summary.

## 4. User-facing contexts and exclusions (REQ-EXT-003/004)

Candidate contexts: non-whitespace text nodes (including `<title>`, `<option>`, `<textarea>`, `<template>` content; not script/style/noscript/iframe/xmp content) and static attributes `title`, `aria-label`, `aria-description`, `aria-placeholder`, `aria-roledescription`, `aria-valuetext` (any element), `placeholder` (`input`, `textarea`), `alt` (`img`, `area`, `input[type=image]`), `value` (`input[type=submit|reset|button]` only), `label` (`option`, `optgroup`, `track`), meta `content` for `description`, `og:title`, `og:description`, `twitter:title`, `twitter:description`.

| Classification | Cause |
|---|---|
| TECHNICAL | other attributes (class, id, href, src, data-*, name, type, …; counted, never listed) including every technical `aria-*` attribute (`aria-hidden`, `aria-expanded`, `aria-controls`, `aria-labelledby`, `aria-describedby`, `aria-live`, `aria-checked`, `aria-selected`, `aria-valuenow`, `aria-haspopup`, … — only the six human-readable aria attributes above are candidates), comments, script/style content, `code`/`kbd`/`samp`/`var` text, `translate="no"` subtrees, URLs, e-mail addresses, non-linguistic text (no letters). Visible text that merely **looks** like an identifier or path (`#YeniSezon`, `Kod_A1`, `/kampanya`) stays a candidate with the review hint `LOOKS_LIKE_IDENTIFIER`. |
| ALREADY_LOCALIZED | only when the repository profile evidences the mechanism: `{{ 'K' \| translate }}`/`\| transloco` (ngx-translate/transloco), `[attr]="'K' \| translate"`, `translate` directive attribute (ngx-translate), `i18n`/`i18n-<attr>` (angular-localize), `data-i18n` (i18next), `v-t` (vue-i18n); without evidence the same markers are `UNCERTAIN` (→ AMBIGUOUS) |
| UNSUPPORTED | interpolation/template expressions (`{{ }}`, `{% %}`, `<% %>`, `${ }`, Svelte `{…}` in Svelte apps), dynamic bindings (`[x]`, `:x`, `v-bind`, …), mixed inline content (text sharing a sentence with inline elements that carry text — never split), SVG/MathML text, entity-encoded edge whitespace |
| UNCERTAIN → AMBIGUOUS | unknown properties of custom elements (`<app-card heading="…">`), localization markers without mechanism evidence |

## 5. Language classification (REQ-EXT-012)

Structural context decides eligibility; language is a label only: `LIKELY_TURKISH` (Turkish letters or small closed Turkish hint list), `MIXED_LANGUAGE`, `LANGUAGE_AMBIGUOUS` (e.g. "Beymen", "OK"), `NON_LINGUISTIC` (no letters → TECHNICAL). Short labels and text without Turkish letters ("Kampanya", "Sepet", "Stok") are never discarded; non-Turkish-likely candidates get `languageReview: true`. No detection service is used.

## 6. Coordinates and exact source evidence (REQ-EXT-005)

- Offsets: zero-based, half-open **UTF-16 code-unit** offsets into the decoded text with the UTF-8 BOM excluded — identical to PHASE 02. Line/column: 1-based, column in UTF-16 units. `byteStart`/`byteEnd`: raw UTF-8 byte offsets in the file **including** the BOM (verified in tests: the byte slice equals `raw`).
- Text nodes: editable span = node without ASCII-whitespace edges; `leadingWhitespace`/`trailingWhitespace` keep the raw edges; `raw` is the exact source (entities, CRLF untouched); `value` is parse5's decoded value (newlines normalized by the HTML parser); `display` collapses ASCII whitespace (not NBSP) outside preformatted contexts. An independent decode of the raw slice must equal `value`, else `UNSUPPORTED (ENTITY_BOUNDARY_AMBIGUITY)`.
- Attributes: editable span = the value without quotes; `replacementContext.quote` records the quote character.
- Preformatted (whitespace significant): `pre`, `textarea`, `listing`, and elements whose inline `style` sets `white-space: pre|pre-wrap|pre-line|break-spaces` (stylesheets are not evaluated).
- `readSpan` = whole text node or `name="value"` (context only, never editable). Source hashes: file `sourceSha256`, `rawSha256`. Nothing is normalized or rewritten; no replacement code is produced.

## 7. Occurrence matching (REQ-GIT-006/007/011, ADR-050)

1. **Git line evidence.** The engine recomputes the exact line diff of the file (PHASE 02 algorithm) and requires it to equal the scope's ranges (`RANGE_MISMATCH` otherwise). A current occurrence whose editable span lies on unchanged lines maps to the byte-identical baseline position; it is `UNCHANGED` when the baseline has the same occurrence there, otherwise `AMBIGUOUS (CONTEXT_CHANGED_OUTSIDE_RANGES)`.
2. **Structural identity before text (final review).** (a) File-wide: an element `id` that is unique in both versions, with the same tag, kind and attribute, anchors identity (`ID_ANCHOR`); duplicated ids or a different tag contradict it and are not used. (b) Per hunk: an attribute-bearing element signature with identical ancestry, unique on both sides (`STRUCTURAL_ANCHOR`). Anchored pairs with a different value are `MODIFIED`; equal values are `FORMATTING_ONLY` (same hunk) or `MOVED_UNCHANGED` (relocated).
3. **Text alignment.** Remaining occurrences of a hunk are aligned by LCS on (kind, attribute, display value), then order-free for reordered identical text → `FORMATTING_ONLY`. Equal rendered text whose internal whitespace differs is `AMBIGUOUS (WHITESPACE_CHANGE_SEMANTICS_UNKNOWN)` (CSS may preserve it); only edge/indentation changes are formatting. Then weak positional pairing by slot (kind, attribute) → `MODIFIED`, whose replaced baseline value stays a possible move source; leftovers → `ADDED`; unmatched baseline occurrences → deletion pool. LCS work is bounded by `extraction.maxMatchingCells` (beyond: `AMBIGUOUS (MATCHING_LIMIT_EXCEEDED)`).
4. **Movement safety for ADDED and MODIFIED** across all processed files of the original scope (incl. deleted and narrowed-out files). Move sources = deleted occurrences + weakly replaced values (anchored pairs are not move sources). For a value present in the sources: if they cover all claimants, `ADDED` → `MOVED_UNCHANGED` and `MODIFIED` → `AMBIGUOUS (MOVE_OR_MODIFICATION_UNCERTAIN)` (existing text moved into a slot that held different text is never a trusted modification); otherwise all → `AMBIGUOUS (MOVE_OR_COPY_UNCERTAIN)`. Text that exists elsewhere but was not removed is no move: a copy whose original survives stays `ADDED`; moved-and-edited text is a new value and stays a candidate.
5. **Unsupported-syntax and unavailable move sources.** Changed source files of the original scope without an adapter (JSX/TS/Vue/Svelte; eligible, deleted, narrowed-out, ambiguous-rename or unresolved-range) are read as plain text: a candidate whose text occurs fewer times in that file than in its baseline is `AMBIGUOUS (POSSIBLE_MOVE_FROM_UNSUPPORTED_SOURCE)`. If such a changed file cannot be read (too large, binary, encoding, symlink, non-regular, type change), movement cannot be ruled out: all additions/modifications become `AMBIGUOUS (MOVE_EVIDENCE_INCOMPLETE)`. Secret, ignored, generated and unsafe files are never read.
6. **Identical siblings.** An addition next to an identical unchanged sibling (same parent, same element signature) is `AMBIGUOUS (REPEATED_IDENTICAL_SIBLINGS)`; the engine never picks one arbitrarily.
7. **Spans crossing a changed-range border** are never editable: `FORMATTING_ONLY` if the same text existed, else `UNSUPPORTED (SPAN_OUTSIDE_AUTHORIZED_RANGES)`.
8. Severe parse errors in the current or baseline file turn its additions/modifications into `AMBIGUOUS (SOURCE_HAS_PARSE_ERRORS)` (`missing-doctype` and self-closing non-void tags are benign); unreadable context files turn all additions into `AMBIGUOUS (MOVE_EVIDENCE_INCOMPLETE)`.

Neither line numbers alone nor sibling indexes establish identity. Relocations reformatted across hunks may be labelled `MOVED_UNCHANGED` rather than `FORMATTING_ONLY`; both are excluded.

## 8. Git range eligibility (REQ-EXT-009)

Every candidate's editable span must lie inside **one** exact authorized range of the scope file (`authorizingRange`), the file hash must equal the snapshot and the range must be exact. Intersecting a changed line is not enough; a new parent element or class change grants nothing. Otherwise the occurrence is `UNSUPPORTED` (fail closed).

## 9. Candidates and snapshots (REQ-EXT-007, REQ-EXT-010/011, ADR-051)

Candidate: `candidateId` (random, server-generated, kept by narrowed children), `fingerprint` (SHA-256 of path, adapter, classification, kind, element, attribute, offsets, raw hash, source hash, baseline value), path, adapter, ADDED/MODIFIED, element/attribute/ancestry, raw/value/display/baselineValue, whitespace edges, flags, `range`, `readSpan`, `sourceSha256`, baseline identity, `authorizingRange`, language (+ review flag), applicable rule references (APPLIES/POTENTIAL), localization mechanism and framework evidence, `replacementContext`, warnings. Identical values at different locations are different candidates. No key, translation or payload.

Snapshot: schema version, `extractionId`, `rootExtractionId`, `parentExtractionId`, scope and profile identities, baseline, adapters, per-file summaries, candidates, exclusions in changed code (list capped by `extraction.maxListedExclusions`; counts exact), counts, coverage, inputs (path, role, current/baseline hashes), warnings, `fingerprint` (ID-free: scope fingerprint and profile inputs digest instead of random IDs). Deep-frozen, bounded (`maxExtractions`), expiring (`ttlMs`), in memory only, lookup by explicit ID only.

Freshness: full validation = scope revalidation + full profile validation + re-hash of every input. Any failure invalidates the extraction **family** permanently (`PREVIOUSLY_INVALIDATED`); refresh = a new extraction with a new ID (identical evidence ⇒ identical fingerprint). Collection is re-checked once; continuous change blocks (`INCONSISTENT_STATE` / `STALE_SOURCE`). No atomic filesystem snapshot is claimed.

Narrowing: subset of a VALID parent's candidates only; IDs, ranges and relationships preserved; unknown IDs → `EXTRACTION_EXPANSION_REJECTED`; empty or no-op → `INVALID_INPUT`.

## 10. Coverage and limits

Coverage `COMPLETE` only if every eligible file was processed by an adapter without parse errors, framework syntax, unsupported occurrences, limits, range mismatches or incomplete move evidence, and no changed source/UI file of the scope was excluded; otherwise `PARTIAL` with reasons (`UNSUPPORTED_ADAPTER_FILES`, `FRAMEWORK_TEMPLATE_SYNTAX`, `PARSE_ERRORS`, `UNSUPPORTED_OCCURRENCES`, `FILE_LIMIT_EXCEEDED`, `RANGE_MISMATCH`, `MOVE_EVIDENCE_INCOMPLETE`, `MATCHING_LIMIT_EXCEEDED`, `UNSUPPORTED_SFC_CONTENT`, `SCOPE_EXCLUDED_CHANGED_FILES` — e.g. `AMBIGUOUS_RENAME`, `RANGES_UNRESOLVED`, `TRACKED_BUT_IGNORED`, `FILE_TOO_LARGE`, `BINARY`, encoding, symlink, type change of changed source/UI files). `requiresReview` is set by any reason (incl. `AMBIGUOUS_OCCURRENCES`, `UNCERTAIN_LOCALIZATION_OR_COMPONENT`) or language review. A COMPLETE result with zero candidates means "no new text in supported files", never "nothing to localize anywhere".

**Outcome (ADR-060).** Every extraction states `outcome.status`: `EMPTY_SCOPE` (no eligible file — nothing was exercised; a clean working tree is never evidence that extraction works), `NO_SUPPORTED_FILES` (eligible files exist but none has an adapter), `PROCESSED_PARTIAL`, or `PROCESSED_COMPLETE`, with eligible/supported/processed file counts.

| Limit (`extraction.*`, plus `scope.maxFileBytes`/`maxEditDistance`) | Default | Exceeded ⇒ |
|---|---|---|
| `maxTotalParsedBytes` | 64 MiB | BLOCKED |
| `maxNodesPerFile` | 100 000 | file `LIMIT_EXCEEDED`, coverage PARTIAL |
| `maxCandidates` | 5 000 | BLOCKED (no partial snapshot) |
| `maxMatchingCells` | 1 000 000 | hunk AMBIGUOUS |
| `maxListedExclusions` | 5 000 | list capped, counts exact |
| `maxExtractions` / `ttlMs` | 8 / 30 min | evicted / EXPIRED |
| `maxResponseItems` | 200 | paginated |

Measured (synthetic, compiled server, SDK client, macOS arm64): 20 changed HTML files × 300 lines → 400 candidates, extract 4.4 s, validate 3.1 s; 100 files → 2 000 candidates, extract 16.0 s, validate 10.5 s (most time is the mandatory full scope and profile revalidation).

## 11. Consumption rules (PHASE 05 consumes them: `KEY_TRANSLATION_POLICY.md`)

Every snapshot (and every narrowed child, unchanged) carries `consumption { mode, candidatesOnly: true, rules }`; `mode` is `COMPLETE_FOR_SUPPORTED_FILES` only for COMPLETE coverage without review items, else `PARTIAL_REQUIRES_EXPLICIT_ACKNOWLEDGEMENT`. Binding rules:

1. Use only candidates of an extraction that is VALID at the consuming boundary (validate first; stale families never become valid).
2. Only listed ADDED/MODIFIED candidates may be processed automatically; excluded, ambiguous, uncertain and unsupported occurrences never are.
3. Each candidate needs its own new key; identical values are never merged.
4. With `PARTIAL_REQUIRES_EXPLICIT_ACKNOWLEDGEMENT`, the developer must explicitly acknowledge the listed limitations in the review (PHASE 07); a PARTIAL extraction is never a complete localization of the change set and never an unrestricted production plan.
5. Narrowing only removes candidates; it never turns PARTIAL or incomplete evidence into COMPLETE.
6. Replacement (PHASE 08, `REPLACEMENT_POLICY.md`) re-verifies `sourceSha256`, `raw` at `range`, the authorizing range and extraction validity, consumes only `replacementContext` kinds `vue-text`, `vue-attribute-value` and `vue-bound-string-literal`, and never broadens extraction: `html-*` candidates are exported but not replaced (OD-054).

A plain-HTML extraction may proceed independently of unsupported framework capabilities only within these boundaries: its candidates are confined to processed HTML files and exact ranges; everything else is reported and excluded.

## 12. Remaining company-specific requirements (BLK-008)

PHASE 04.1 implemented the Vue SFC adapter from the owner's Atlas evidence (BLK-008a/b/c, see `OPEN_DECISIONS.md`). **BLK-008d — actual Atlas verification — remains open**: the owner-run read-only verification prompt in `MANUAL_SMOKE_TEST.md` §2 must show the adapter processing real Atlas changes (a clean working tree reports `EMPTY_SCOPE` and verifies nothing). Synthetic fixtures do not establish Atlas production readiness. JSX/TSX, Svelte and Angular remain without adapters.
