# Replacement Policy — Localization MCP

| Field | Value |
|---|---|
| Document status | PHASE 08 — authoritative for replacement planning, source diffs and the internal writer. Supported contexts and the binding policy are **[PROVISIONAL]** (verified on synthetic Nuxt fixtures only; actual Atlas verification deferred, BLK-008d) |
| Last updated | 2026-12-09 (PHASE 09: §13 lifecycle integration) |
| Production source replacement | **DISABLED.** No MCP tool, configuration value or environment variable writes source files |
| Related | GIT_SCOPE_POLICY §7–§8.4, EXTRACTION_POLICY §6–§11, KEY_TRANSLATION_POLICY, API_CONTRACT §8–§11, ARCHITECTURE §4.9, SECURITY_POLICY §4.4h, ADR-012, ADR-072…075 |

## 1. Purpose

Turn the eligible static-text occurrences of a current payload plan into an exact, reviewable, fingerprinted source change: a **replacement plan** with a localization-only unified diff. The plan is a preview. Writing it is prepared and tested in an internal writer that has no production caller (§10).

The engine never edits existing localized expressions or keys, existing localization values, unchanged static text, unrelated files, CSS, business logic, unrelated imports, configuration or Git metadata. It performs no formatting and no refactoring.

## 2. Authoritative input (REQ-REP-001, REQ-REP-003)

- **Inputs:** `localization_prepare_source_diff {planId, expectedFingerprint}`, which accepts identifiers only. Paths, contents, ranges, snippets, patches, Turkish values, candidate objects, remote results and authorization are never accepted; the strict schemas reject unknown fields.
- **Validation before any plan:** the payload plan must exist, be current (not superseded or invalidated) and match `expectedFingerprint`. It must then pass full revalidation (`validatePlanFully`): draft revision, reservations, key checks, extraction, Git scope, profile and a rebuild of the request body.
- **Derived from server-owned evidence only:**
  - every selected candidate of the payload plan, which must exist in the extraction inventory;
  - its validated key;
  - its exact range and expected raw slice;
  - the scope file (exact changed ranges and current hash);
  - the profile's Nuxt auto-import evidence;
  - the candidate's localization-mechanism evidence.
- A valid payload plan permits a preview. It never permits a write.

## 3. Supported Vue contexts (`vue-sfc@1` candidates only)

| Context | Before | After | Edited span |
|---|---|---|---|
| Static text (`vue-text`) | `<button>Sepete Ekle</button>` | `<button>{{ t('product.actions.addToCart') }}</button>` | The trimmed text only. Surrounding whitespace is kept, and the file's interpolation style (`{{ x }}` / `{{x}}`) is followed. |
| Static user-facing attribute (`vue-attribute-value`: placeholder, title, aria-*, alt, … — the extraction allowlist) | `<input placeholder="Ürün Ara">` | `<input :placeholder="t('search.input.placeholder')">` | The whole attribute `name="value"` at exact parser coordinates. It must lie inside **one** authorized changed range; the original quote style is kept, and the inner quote is the other kind. |
| Bound static literal (`vue-bound-string-literal`) | `<button :aria-label="'Menüyü Aç'">` | `<button :aria-label="t('navigation.mobile.openMenu')">` | The literal including its quotes. The directive syntax is kept. |

Each occurrence gets its own key: two identical new texts get two keys, and identical values are never merged. A text equal to an unchanged existing occurrence never affects that occurrence, because edits come only from candidates, never from string search.

## 4. Blocked contexts (never widened, never guessed)

Established extraction exclusions stay excluded. These include:

- rich text and mixed interpolation;
- unsupported bound expressions and dynamic attribute names;
- unknown component properties;
- script literals and unsupported template languages;
- ambiguous correspondence.

The planner additionally blocks a candidate, with a reason and, where known, the required edit. The reasons are:

| Reason | Meaning |
|---|---|
| `HTML_REPLACEMENT_MECHANISM_UNRESOLVED` | `html@1` candidate: standard HTML has no established localization runtime. Extraction, drafts and JSON export stay available (§14). |
| `KEY_NOT_SAFE_FOR_SOURCE` | Key not matching `^[A-Za-z0-9_][A-Za-z0-9_.:-]{0,254}$`. No quotes, backslashes, braces, spaces or `$` can reach source. |
| `SOURCE_SLICE_MISMATCH`, `SPAN_OUTSIDE_AUTHORIZED_RANGES` | The exact original slice is not at its range, or the span is not inside one authorized range. |
| `ATTRIBUTE_SPAN_OUTSIDE_AUTHORIZED_RANGE` | Converting the attribute needs the whole attribute, which is not inside one authorized range. The required edit is reported. |
| `ATTRIBUTE_SYNTAX_UNSUPPORTED`, `BOUND_LITERAL_SYNTAX_UNSUPPORTED` | The source does not have the plain shape required for an exact transformation. |
| `DUPLICATE_ATTRIBUTE_BINDING`, `OBJECT_BINDING_ON_ELEMENT` | The element already binds the same attribute, or uses `v-bind="obj"`. |
| `BINDING_SHADOWED` | The binding name is shadowed by a `v-for` / `v-slot` variable at the occurrence. |
| `BINDING_*` (see §5) | No translation binding can be established safely. |
| `OCCURRENCE_NOT_LOCATED`, `TEMPLATE_NOT_ANALYSABLE`, `CONTEXT_UNSUPPORTED` | Fail closed. |
| File errors (`OVERLAPPING_EDITS`, `RESULT_VERIFICATION_FAILED`, `FILE_*`, `SOURCE_CHANGED`) | Every candidate of that file is blocked. |

Eligibility is `ELIGIBLE` (all selected occurrences have an edit), `PARTIALLY_ELIGIBLE` or `NOT_ELIGIBLE`. Execution requires `ELIGIBLE` (§9 R2): blocked occurrences must be narrowed out in the review first.

## 5. Translation binding (REQ-REP-002, REQ-REP-005)

Bindings are resolved per file with the TypeScript parser (static data only; nothing is executed or imported), in this order:

1. **Existing composer.** A top-level `const { t } = useI18n()` or `const { t: alias } = useI18n()` in `<script setup>`, where `useI18n` is provably vue-i18n: imported from `vue-i18n` / `#imports` / `#i18n`, or the Nuxt auto-import established by the profile (ADR-056) with no local declaration of that name. The local name (e.g. `translate`) is reused; nothing is renamed.
2. **Existing global `$t`.** Used when the template already calls it unshadowed.
3. **Minimal addition**, allowed only by the established GIT_SCOPE_POLICY §8.4 / REQ-REP-005 exception ("necessary i18n imports/hooks only inside already eligible files and only as part of the approved patch"):
   - `const { t } = useI18n()` is inserted inside the **existing** `<script setup>`, on the line after the last top-level import, or before the first statement when there are no imports.
   - The insertion copies the existing indentation, semicolon style and line ending (EOL).
   - When the profile establishes no auto-import, `import { useI18n } from 'vue-i18n'` is added first, using the existing quote style.
   - Each addition is an explicit `BINDING_ADDITION` / `IMPORT_ADDITION` edit. It is marked `insideChangedRange: false` when it lies outside the changed ranges, and is shown separately in the diff and the review.
   - A file gets at most one addition, whatever the number of occurrences.

Blocked binding cases:

| Code | When |
|---|---|
| `BINDING_LOCALIZATION_MECHANISM_NOT_ESTABLISHED` | vue-i18n / @nuxtjs/i18n is not evidenced for the candidate |
| `BINDING_NO_SCRIPT_SETUP_BLOCK` | Creating a script block is not permitted |
| `BINDING_MULTIPLE_SCRIPT_SETUP_BLOCKS`, `BINDING_EXTERNAL_SCRIPT_SRC`, `BINDING_SCRIPT_PARSE_ERRORS`, `BINDING_TEMPLATE_NOT_ANALYSABLE` | Fail closed |
| `BINDING_COMPOSER_WITHOUT_T` | `useI18n()` is already called without `t` (e.g. `const i18n = useI18n()` or `const { locale } = useI18n()`). Editing it or adding a second call is not permitted. |
| `BINDING_IDENTIFIER_CONFLICT` | `t` is already declared or referenced (script or template; property names excluded), or `useI18n` is declared by something other than a vue-i18n import |
| `BINDING_IMPORT_MERGE_REQUIRED` | An import from `vue-i18n` exists without `useI18n`. It is never merged into. |
| `BINDING_INSERTION_POINT_UNRESOLVED` | No safe line for the insertion |

A function named `t` is never assumed to be a translation function. Repository rule documents are untrusted data. They do not select the binding style; binding style follows recognized framework evidence only, which is a limitation recorded as OD-053.

## 6. Coordinates and byte preservation (REQ-REP-004, INV-009)

- Offsets are UTF-16 code units into the decoded text with the BOM excluded, exactly as in PHASE 02/04. Hashes are computed over raw bytes.
- The result is built by concatenating original slices with replacements in ascending order. It is never a reprint of the syntax tree, and no formatter or linter runs.
- BOM, LF/CRLF/mixed line endings, final newline (present or missing), indentation, comments, attribute order, Unicode (Turkish characters, emoji) and entities outside edited spans are preserved byte for byte. Tests prove this by exact SHA-256 equality of expected bytes.
- Every edit carries its expected original slice. Overlaps, out-of-bounds edits and slice mismatches reject the file.

**Self-verification of every planned file** (`verifyResult`):

- all bytes outside the edits are identical;
- the SFC parses with no new parse error;
- each occurrence edit is exactly one call of the resolved binding with the expected key, at the expected position (interpolation or directive).

A parser check is not proof of rendering or runtime correctness.

## 7. Replacement plan identity (REQ-REP-008)

- **What a plan retains** (immutable, in memory, bounded by `replacement.maxPlans`, expiring after `replacement.ttlMs`):
  - repository, payload plan ID + fingerprint + body SHA-256, mode, brands and tags;
  - draft revision, extraction, scope and profile identities;
  - selected and replaceable candidate IDs, and keys;
  - per file: before/after SHA-256, BOM/EOL/final newline, binding, exact edits and diff;
  - blocked candidates and file errors, counts, eligibility, coverage restrictions, and the diff with its SHA-256.
- **Fingerprint:** SHA-256 over all of the above. IDs and times of the plan itself are excluded, so the same evidence yields the same fingerprint. Any change of key, translation, brand, tag, endpoint (Direct mode), selection or source evidence changes it.
- **Supersession and staleness:** a newer plan of the same payload plan supersedes older ones, and invalidation is sticky. `localization_validate_source_diff` recomputes the plan from fully revalidated evidence and requires the identical fingerprint. Stale plans never become valid again, even when the source is restored.
- **What the fingerprint is not:** never an authorization. No caller-generated patch is accepted, and no generic apply-patch tool exists.

## 8. Source diff semantics

The diff compares the **current authorized working-tree text** with the **exact proposed text**, using unified format with 3 context lines and `\ No newline at end of file` where relevant. It shows only the MCP's localization edits: the developer's own pre-existing changes against HEAD appear only as unchanged context. Existing localized expressions appear as unchanged context. Binding and import additions are separate edits.

## 9. Execution prerequisites (always BLOCKED in PHASE 08)

| ID | Prerequisite | PHASE 08 |
|---|---|---|
| R1 | Current, fully revalidated replacement plan | evaluable |
| R2 | `ELIGIBLE` (every selected occurrence has an exact edit) | evaluable |
| R3 | Verified remote creation for **every key × selected brand**, with every condition below met | no production source of such evidence (BLK-001…003) |
| R4 | Trusted execution authorization for purpose `SOURCE_REPLACEMENT`, bound to replacement fingerprint, payload fingerprint and candidate selection; single use | no production path (BLK-007) |
| R5 | API contract blockers resolved | BLK-001…006 open |
| R6 | Trusted confirmation verified in the actual host | BLK-007 open |
| R7 | Production source replacement enabled | **DISABLED** |

R3 conditions (all must hold):

- provenance `ESTABLISHED_CONTRACT`;
- atomic create-only, so no existing record was reused or overwritten;
- the same request body;
- `CREATED_VERIFIED` rows with exactly the Turkish and English values.

**What never satisfies R3:** `AGENT_STATEMENT`, `CALLER_BOOLEAN`, `MANUAL_EXPORT_UNVERIFIED` (copied or exported JSON), `HTTP_2XX_ONLY`, `SYNTHETIC_TEST`, or a matching existing key and value (`PRE_EXISTING`).

**What never satisfies R4:**

- A PHASE 07 review-only confirmation.
- An `API_SUBMISSION` authorization. Authorization purposes are distinct in the single-use store, so an API approval can never be consumed as a source-write approval.

Manual export never requires an API submission. Reconciling manually submitted payloads is PHASE 09.

## 10. Internal writer and filesystem safety (`src/replace/writer.ts`)

**Reachability:**

- The writer is the only source module allowed filesystem write primitives (static guard).
- No other source module imports it (static guard).
- No tool, configuration or environment variable reaches it. `FORCE_REPLACE`-style flags are absent, and a static test checks this.
- It is exercised only by synthetic tests with injected revalidation and single-use authorization functions.

**Order of operations:**

1. Check eligibility.
2. Run full revalidation. The authorization is not consumed when this fails.
3. Consume the single-use authorization.
4. Prepare **every** file before the first write:
   - path-safe read with no symlinks anywhere on the path, regular file, inside the repository, `O_NOFOLLOW`;
   - exact before hash and BOM;
   - exact original slices;
   - exact expected after hash;
   - structural verification.
5. For each file:
   - re-check identity (inode/device) and content twice;
   - open the **same** file `O_WRONLY|O_NOFOLLOW` (never created);
   - verify the descriptor's inode, size and mtime;
   - write in place, truncate, fsync;
   - read back and verify the hash, the inode and the permission bits.

In-place writing follows the owner-approved ADR-012: same inode and permissions, no temporary files in the target repository. A temp-file + rename alternative is OD-052 and needs owner approval. No Git command is run. The Git metadata (`HEAD`, `index`, `packed-refs`, `config`, `refs/`) is hashed before and after, and any change is reported. Races cannot be fully eliminated (TOCTOU). They are narrowed and detected, never claimed impossible.

## 11. Partial write outcomes

| Per-file outcome | Meaning |
|---|---|
| `WRITTEN_VERIFIED` | Written in place; hash, inode and permissions verified |
| `WRITTEN_UNVERIFIED` | Written, but the read-back differs (e.g. a concurrent edit) or metadata differs |
| `NOT_WRITTEN_EXTERNAL_CHANGE` | An external edit or file replacement was detected; it was **not** overwritten |
| `WRITE_FAILED` | The write failed; the original content is intact |
| `WRITE_FAILED_CONTENT_UNKNOWN` | The write failed half-way; the content is neither original nor expected. Manual inspection is required (PHASE 09). |
| `NOT_ATTEMPTED` | Not attempted because an earlier file stopped the operation |

The overall status is `COMPLETE` only when every file is `WRITTEN_VERIFIED`. Otherwise it is `PARTIAL` (something was written) or `FAILED_BEFORE_WRITE`. The first failure stops the operation: there is no retry and no automatic rollback (`rollback: NOT_ATTEMPTED`), so externally modified files are never touched. The report lists `expectedChanges` (path, before and after hash) for PHASE 09.

## 12. Post-replacement verification

The writer checks:

- every written file's hash equals the plan's after hash;
- the inode and permissions are unchanged;
- no unexpected new directory entries appeared;
- Git metadata is unchanged.

Structural verification (localization calls present at every occurrence, unrelated bytes unchanged, no new parse errors) runs before writing on the exact resulting text. The hash equality proves that the written bytes are that text.

After a successful synthetic write, the original scope, extraction, draft, payload plan and replacement plan are **expected** to be stale. They are never revived. A new scan sees the replacement as new working-tree changes, and `expectedChanges` lets PHASE 09 tell the operation's own changes apart from external interference. The target application, its builds and its scripts are never executed.

## 13. PHASE 09 integration (operation lifecycle)

- A source replacement belongs to a localization operation (`ARCHITECTURE.md` §7a) that binds the replacement plan fingerprint and per-file before/after hashes. It can only start from `REMOTE_VERIFIED` (every record `VALUES_VERIFIED`), after full revalidation of the bound plan, under repository coordination and with a single-use `SOURCE_REPLACEMENT` authorization; it is entered at most once. Writer outcomes map to `COMPLETED`, `RECOVERY_REQUIRED` (any file written, torn write or interruption) or `BLOCKED` (nothing written).
- The writer reports each file's outcome before touching the next (`afterFileOutcome`), so the manifest records planned, attempted and confirmed files; an interruption leaves an `inProgress: REPLACEMENT` manifest that is classified as needing recovery.
- Recovery is **inspection only** (`localization_inspect_recovery`): each planned file matches the original, matches the expected result, matches neither (manual intervention), is missing/unreadable, or is unsafe. No automatic rollback, retry, restore or Git command; original bytes are not backed up, so content matching neither hash cannot be reconstructed. Safe automatic recovery would need an owner-approved preimage backup policy and writer strategy (OD-052, OD-055).
- After a replacement the original snapshots are expected to be stale; the operation keeps its historical evidence and exact payload, and `sourceEvidence` is `NOT_REVALIDATED_AFTER_EXECUTION`.
- Production replacement remains DISABLED: the lifecycle executor is a test-only harness.

Repository-rule-driven binding style (OD-053) was accepted by the owner within the §8.4 exception; the current implementation still derives the binding only from framework evidence (rule documents are untrusted data and are not interpreted) — rule-driven selection is not implemented.

## 14. Standard HTML

`html@1` extraction, drafts, payload plans and JSON export remain fully supported. Source replacement for ordinary HTML is **unsupported**: no translation function, data attribute or runtime script is invented, and Vue syntax is never inserted into `.html` files. Any future support needs repository evidence of an exact mechanism and owner approval (OD-054).
