# Replacement Policy — Localization MCP

| Field | Value |
|---|---|
| Document status | Authoritative for replacement planning, source diffs and the writer. Supported contexts and the binding policy are verified on synthetic Nuxt fixtures |
| Source replacement | **Off by default.** Enabled only by the owner policy (`activation.sourceWriter`, `activation.stateDirectory`) and started only automatically by the one-click Send Request, after a complete verified API response (§9, §13, §15) |

## 1. Purpose

Turn the eligible static-text occurrences of a current payload plan into an exact, reviewable, fingerprinted source change: a **replacement plan** with a localization-only unified diff. The review derives it automatically for its current plan; the source-diff tools expose it as a preview. It is written only by the one-click run that Send Request starts, after a complete verified response to the same reviewed JSON (§9, §13).

The engine never edits existing localized expressions or keys, existing localization values, unchanged static text, unrelated files, CSS, business logic, unrelated imports, configuration or Git metadata. It performs no formatting and no refactoring.

## 2. Authoritative input (REQ-REP-001, REQ-REP-003)

- **Inputs:** `localization_prepare_source_diff {planId, expectedFingerprint}`, which accepts identifiers only; the review derives the same plan internally from its current payload plan. Paths, contents, ranges, snippets, patches, Turkish values, candidate objects, remote results and authorization are never accepted; the strict schemas reject unknown fields.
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

Eligibility is `ELIGIBLE` (all selected occurrences have an edit), `PARTIALLY_ELIGIBLE` or `NOT_ELIGIBLE`. Execution requires `ELIGIBLE` (§9 R2): Send Request stays disabled, with the reason, until blocked occurrences are narrowed out (unticked) in the review — so a predictable replacement blocker never surfaces after the API request was sent.

## 5. Translation binding (REQ-REP-002, REQ-REP-005)

Bindings are resolved per file with the TypeScript parser (static data only; nothing is executed or imported), in this order:

1. **Existing composer.** A top-level `const { t } = useI18n()` or `const { t: alias } = useI18n()` in `<script setup>`, where `useI18n` is provably vue-i18n: imported from `vue-i18n` / `#imports` / `#i18n`, or the Nuxt auto-import established by the profile with no local declaration of that name. The local name (e.g. `translate`) is reused; nothing is renamed.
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

A function named `t` is never assumed to be a translation function. Repository rule documents are untrusted data; they may only refine the binding among the safe options below (§5.1) — never authorize, widen or rewrite anything.

### 5.1 Repository-rule-driven binding

Rule lines yield `BINDING_STYLE` (`COMPOSER_T`, `GLOBAL_T`) and `I18N_IMPORT_STYLE` (`EXPLICIT_IMPORT`, `AUTO_IMPORT`) constraints through fixed patterns (e.g. "Şablonlarda `$t` yerine `useI18n()` içindeki `t` kullanın", "Use the global `$t`; do not use `useI18n`", "`useI18n` is auto-imported; do not import it"). Per file, explicit constraints of rules that APPLY are enforced; ambiguous or POTENTIAL ones are unresolved.

| Rule | Existing evidence | Result |
|---|---|---|
| none | — | replacement order (§5) unchanged |
| `COMPOSER_T` | existing composer (incl. alias) | reuse it; no second binding |
| `COMPOSER_T` | only `$t` / nothing | minimal §8.4 addition; existing `$t` expressions untouched (reported) |
| `GLOBAL_T` | template already uses `$t` | `$t` |
| `GLOBAL_T` | only a composer | **`BINDING_RULE_CONFLICT`** (using `t` contradicts the rule; `$t` availability unproven) |
| `GLOBAL_T` | nothing | **`BINDING_RULE_REQUIRES_UNESTABLISHED_BINDING`** (no composer added against the rule, no `$t` assumed) |
| `EXPLICIT_IMPORT` | addition needed, Nuxt auto-import | adds `import { useI18n } from '#imports'` (Nuxt's explicit form); `'vue-i18n'` without auto-import; merge into an existing `#imports`/`vue-i18n` import is blocked |
| `AUTO_IMPORT` | addition needed, no auto-import evidence | **`BINDING_RULE_CONFLICT`** |
| applicable rules disagree | — | **`BINDING_RULE_CONFLICT`** |
| unresolved rule contradicting the result | — | **`BINDING_RULE_UNRESOLVED`** |

All identifier, shadowing, script-block and insertion-point checks of §5 still apply first and are never relaxed by a rule.

## 6. Coordinates and byte preservation (REQ-REP-004, INV-009)

- Offsets are UTF-16 code units into the decoded text with the BOM excluded, exactly as. Hashes are computed over raw bytes.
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

## 9. Execution prerequisites (`src/replace/prerequisites.ts`)

| ID | Prerequisite |
|---|---|
| R1 | Current, fully revalidated source diff |
| R2 | `ELIGIBLE`: every selected occurrence has an exact supported edit |
| R3 | A complete confirmed bulkupsert response for every key × selected brand, bound to this diff, with source evidence unchanged since the response. Only the direct response of the same one-click operation (`DIRECT_RESPONSE_CONFIRMED`) satisfies it; a pasted (manual) response never does |
| R4 | Owner source-writer policy that preserves file metadata (`activation.sourceWriter: IN_PLACE`; see §15) |
| R5 | Durable operation records and cross-process locks (`activation.stateDirectory` enabled) |
| R6 | Send Request click on exactly this reviewed plan (single-use, server-checked) |

R1–R5 are evaluated by the gate (`READY` / `BLOCKED`, shown by the source-diff and operation tools); R6 is `AT_EXECUTION`: it is satisfied only by the one-click Send Request in the browser review, whose single-use capability is bound to the plan and this diff's ID and fingerprint (`SECURITY_POLICY.md` §4.3). R2, R4 and R5 are also checked before the click is accepted, so they block Send Request before anything is sent. At execution the executor grants and immediately consumes an internal single-use `SOURCE_REPLACEMENT` authorization.

**What never authorizes a source write:** an agent statement, a tool argument or boolean, a host dialog answer, a review-only confirmation, a pasted manual response, an `API_SUBMISSION` authorization (authorization purposes are distinct in the single-use store), a copied or exported JSON without a confirmed response, an HTTP 2xx alone, or synthetic test evidence.

Manual export never requires an API submission.

## 10. Internal writer and filesystem safety (`src/replace/writer.ts`)

**Reachability:**

- The writer is the only source module (besides the private state directory module) allowed filesystem write primitives (static guard).
- Only `src/operation/executor.ts` imports it; `replaceSource` is called only by the one-click service `src/tools/one-click.ts`, which only the browser review's Send Request route starts (compiled reachability audit and static guard). No MCP tool writes source.
- No configuration flag or environment variable bypasses the gate; `FORCE_REPLACE`-style flags are absent, and a static test checks this.

**Order of operations:**

1. Check eligibility.
2. Run full revalidation. The authorization is not consumed when this fails.
3. Consume the internal single-use authorization.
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

Writes are in place: same inode and permissions, no temporary files in the target repository. A temp-file + rename strategy is refused (§15). No Git command is run. The Git metadata (`HEAD`, `index`, `packed-refs`, `config`, `refs/`) is hashed before and after, and any change is reported. Races cannot be fully eliminated (TOCTOU). They are narrowed and detected, never claimed impossible.

## 11. Partial write outcomes

| Per-file outcome | Meaning |
|---|---|
| `WRITTEN_VERIFIED` | Written in place; hash, inode and permissions verified |
| `WRITTEN_UNVERIFIED` | Written, but the read-back differs (e.g. a concurrent edit) or metadata differs |
| `NOT_WRITTEN_EXTERNAL_CHANGE` | An external edit or file replacement was detected; it was **not** overwritten |
| `WRITE_FAILED` | The write failed; the original content is intact |
| `WRITE_FAILED_CONTENT_UNKNOWN` | The write failed half-way; the content is neither original nor expected. Manual inspection is required. |
| `NOT_ATTEMPTED` | Not attempted because an earlier file stopped the operation |

The overall status is `COMPLETE` only when every file is `WRITTEN_VERIFIED`. Otherwise it is `PARTIAL` (something was written) or `FAILED_BEFORE_WRITE`. The first failure stops the operation: there is no retry and no automatic rollback (`rollback: NOT_ATTEMPTED`), so externally modified files are never touched. The report lists `expectedChanges` (path, before and after hash).

## 12. Post-replacement verification

The writer checks:

- every written file's hash equals the plan's after hash;
- the inode and permissions are unchanged;
- no unexpected new directory entries appeared;
- Git metadata is unchanged.

Structural verification (localization calls present at every occurrence, unrelated bytes unchanged, no new parse errors) runs before writing on the exact resulting text. The hash equality proves that the written bytes are that text.

After a successful write, the original scope, extraction, draft, payload plan and replacement plan are **expected** to be stale. They are never revived. A new scan sees the replacement as new working-tree changes, and `expectedChanges` lets operations tell the operation's own changes apart from external interference. The target application, its builds and its scripts are never executed.

## 13. Operations integration (operation lifecycle)

- A source replacement belongs to a localization operation (`ARCHITECTURE.md` §9–§10) that binds the replacement plan fingerprint and per-file before/after hashes. It starts automatically within the same one-click operation, only from `DIRECT_RESPONSE_CONFIRMED` (complete verified response), after a fresh full revalidation of the bound source diff, under repository locks and with an internal single-use `SOURCE_REPLACEMENT` authorization; it is entered at most once. `MANUAL_RESPONSE_CONFIRMED` has no transition into a replacement (state machine, gate R3 and executor all refuse it): nothing replaces source after a pasted response.
- A developer edit during the API request makes that revalidation fail: the replacement is blocked (`sourceEvidence: STALE`), the edit is preserved, the API result and exact JSON are kept and nothing is re-sent (one-click status `API_OK_SOURCE_NOT_CHANGED`). Writer outcomes map to `COMPLETED`, `RECOVERY_REQUIRED` (any file written, torn write or interruption) or `BLOCKED` (nothing written).
- The in-progress operation record is saved before the first write; a failed save → `BLOCKED` with nothing written. The writer reports each file's outcome before touching the next (`afterFileOutcome`); a failed per-file evidence save stops before the next file. An interruption leaves an `inProgress: REPLACEMENT` manifest that is classified as needing recovery.
- Recovery is **inspection only** (`localization_inspect_recovery`): each planned file matches the original, matches the expected result, matches neither (manual intervention), is missing/unreadable, or is unsafe. No automatic rollback, retry, restore or Git command. Original bytes are not backed up, so content matching neither hash cannot be reconstructed.
- After a replacement the original snapshots are expected to be stale; the operation keeps its evidence and exact payload, and `sourceEvidence` is `NOT_REVALIDATED_AFTER_EXECUTION`.

**Fault matrix** (`operation-lifecycle.test.ts`): pre-write validation failure → `BLOCKED`, nothing written; open failure → `WRITE_FAILED` (original intact) → `BLOCKED`; partial byte write → `WRITE_FAILED_CONTENT_UNKNOWN` → `RECOVERY_REQUIRED`; truncation or sync failure with correct content → `WRITTEN_UNVERIFIED` → `RECOVERY_REQUIRED`; post-write verification mismatch (concurrent edit) → `WRITTEN_UNVERIFIED`, inspection `MATCHES_NEITHER`; crash between files → `RECOVERY_REQUIRED`, next file untouched; external change before open → `NOT_WRITTEN_EXTERNAL_CHANGE`, never overwritten. No case is retried, repaired or reported as success.

## 14. Standard HTML

`html@1` extraction, drafts, payload plans and JSON export remain fully supported. Source replacement for ordinary HTML is **unsupported**: no translation function, data attribute or runtime script is invented, and Vue syntax is never inserted into `.html` files. Adding support needs repository evidence of an exact mechanism.

## 15. Activation writer modes

`activation.sourceWriter` in the owner config: `DISABLED` (default) or `IN_PLACE` (same inode — permissions, group, extended attributes and ACLs kept). `ATOMIC_SAME_DIRECTORY` is refused for every file before any change (gate R4, executor and writer): a new file would silently drop extended attributes, ACLs and file flags that this server cannot inspect. The writer creates no temporary files in target repositories. Replacement runs only inside the one-click run started by Send Request, after a complete verified bulkupsert response; there is no separate replacement dialog, button or tool. Existing localized expressions, unchanged text and unrelated bytes are never edited (verified byte-for-byte in AC-111/AC-150). A pasted (manual) response never leads to source localization.

