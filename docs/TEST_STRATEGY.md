# Test Strategy — Localization MCP

| Field | Value |
|---|---|
| Document status | PHASE 00 draft — **[PROVISIONAL]**; test tool (Vitest) is **[OWNER]** |
| Last updated | 2026-12-08 (PHASE 06 additions) |
| Test results to date | **None.** No code or tests exist in PHASE 00. |

## 1. Principles

- Every requirement with an AC (`PROJECT_REQUIREMENTS.md` §6) has at least one automated test referencing its ID in the test name (e.g. `AC-009 …`), unless marked manual.
- **No real API traffic.** A global test setup replaces `fetch` with a guard that fails the test on any request whose host is not `127.0.0.1`/`localhost` (AC-025). The real endpoint host is additionally on a deny list in the guard.
- Tests are hermetic: temporary directories, temporary Git repositories, no reliance on the developer's global Git config (tests set `HOME`, `GIT_CONFIG_GLOBAL=/dev/null`, `GIT_CONFIG_NOSYSTEM=1` for the fixture repos).
- Evidence is the test run output (`pnpm test` with reporter output). Reports never claim results that were not produced by an actual run.

## 2. Test levels

| Level | Scope | Tooling |
|---|---|---|
| Unit | Pure modules: brand registry, payload builder, canonical JSON + plan hash, state machine transitions, key validation, placeholder comparison, path guard, config schema | Vitest |
| Integration — Git | Scope engine against real temporary Git repositories built per test | Vitest + `git` CLI |
| Integration — adapters | Extraction/replacement per framework adapter against fixture files (baseline + current pairs) | Vitest, golden files |
| Integration — API | HTTP client against local mock server on `127.0.0.1`; in-process mock for executor tests | Vitest + Node `http` |
| Protocol | Server over stdio using an MCP client from the SDK: tool listing, schemas, error model, stdout cleanliness, app-only tool visibility metadata | Vitest + SDK client |
| UI | View component tests (brand tri-state, enablement, invalidation, no client-side computation) | Vitest + DOM environment (decided in PHASE 07) |
| End-to-end (mock) | Full session on a fixture repo through the MCP client: start → translate (scripted agent) → review → approval (scripted elicitation response) → mock API → replacement → report | Vitest |
| Manual in Cursor | Connectivity, MCP Apps rendering, elicitation dialogs, themes, fallback mode | Checklist with screenshots, recorded in `PHASE_STATUS.md` |

## 3. Test matrix

| Area | Cases | Verifies |
|---|---|---|
| Workspace | no target given; cwd = MCP dir; target = MCP dir/state dir; non-Git dir; bare repo; `..` traversal; symlinked path to outside; conflicting sources; multi-root roots | AC-002, AC-003 |
| Git scope | staged-only; unstaged-only; staged then reverted in working tree; staged + further unstaged edit; untracked; ignored; added; deleted; `git mv` rename; manual rename (delete + untracked); binary; unsupported extension; symlink file; submodule; empty scope; unborn HEAD; merge in progress; unmerged entries; path with spaces/unicode/Turkish characters | AC-004 |
| Text eligibility (occurrence-aware, COR-001) | unchanged text in changed file; whitespace-only; reformat/rewrap; attribute reorder; move within file; move across files; **copy of an existing string into a new UI location (only the new occurrence is a candidate — the `Keşfet` example)**; same string added in two new places (two candidates, two keys — COR-002); genuine modification; reordered identical siblings plus one added (ambiguous → manual review); text already localized | AC-005 |
| Git immutability | `.git/index` bytes + mtime and `git status --porcelain=v2` identical before/after a full mock run; HEAD unchanged; no new refs or stash entries | AC-006 |
| Rules & profile | `.mdc` with globs and alwaysApply; nested AGENTS.md scoping; conflicting rules → ambiguity → replacement blocked; no rules → inferred profile labeled as inferred; instruction-like text in rules ignored | REQ-RULE-*, AC-022 |
| Key index | resource files; translation calls; constants; dynamic template keys (pattern + unresolved count); uncommitted new keys; excluded dirs; provenance recorded; completeness reported as partial when unresolved | REQ-KEY-001…003 |
| Uniqueness | collision with definition; with usage; with uncommitted key; with dynamic pattern; duplicate in plan; reserved by another session; same Turkish text as existing key → still new key; numeric/random suffix rejected unless profile allows; cross-brand replication not flagged | AC-007 |
| Translation validation | unknown candidate; Turkish altered; empty/whitespace English; control characters; placeholder missing/extra/renamed; key pattern violation; partial submissions; resubmission replaces reservation | AC-008 |
| Brands & payload | each of the 31 non-empty brand subsets: record count `K × B`, exact `(tenantId, storeId)`, `tr` + `en` per record, ordering; Beymen vs Divarese distinct; registry immutability; no manual tenant/store input path | AC-009 |
| UI brand control | 0/1–4/5 selected tri-state; Select All transitions; default none; button disabled at 0; change → new plan hash → approval reset | AC-010, AC-011 |
| Approval | no tool input reaches `APPROVED`; elicitation decline/cancel/timeout; challenge reuse; stale plan hash; approval after edit; approval after file change; server restart drops approval; concurrent execution on same repo | AC-011…AC-014 |
| API safety | live mode refused while prerequisites unmet (no network call observed); non-allowlisted URL; production-like URL; redirect 301/302/307/308 refused; HTTP without `allowInsecureHttp`; secret redaction in logs, errors, tool output, journal | AC-015, AC-016, AC-023 |
| API outcomes (mock) | all created; 4 of 5 brands; all failed; 2xx with item failures; timeout; connection reset; malformed body; oversized body | AC-017, AC-018 |
| Replacement | exact range replacement; CRLF file; BOM file; mixed EOL; file mode preserved; import/hook insertion where safe; hook placement violation → unsupported; required out-of-scope change → refused; file changed after approval → that file skipped; post-write verification failure handling | AC-014, AC-019, AC-020 |
| Recovery | API verified + replacement failed → manifest contents and permissions; recovery completes only own keys; pre-image mismatch → abandoned and reported; no resend of verified records; no new keys | AC-021 |
| Protocol | stdout contains only valid JSON-RPC frames during a full run; logs on stderr; tool output schemas validated | AC-001 |
| Design preservation | golden-file comparison: only approved ranges differ between pre- and post-image | AC-019 |

## 3a. PHASE 01 implemented tests (foundation)

| File | Covers |
|---|---|
| `tests/unit/config.test.ts` | defaults, platform paths, explicit config, invalid configs, mutation cannot be enabled, precedence, env validation, permission warning, example files |
| `tests/unit/logger.test.ts` | stderr JSON lines, levels, redaction (keys, values, errors), structured tool errors without internals |
| `tests/unit/probe-logic.test.ts` | brand fixture equals `BRAND_REGISTRY.md` §2, composite identity, Select All tri-state, toggling, synthetic payload, version |
| `tests/unit/app-probe-html.test.ts` | required content, no external resources, single inline script, `node --check` validity, official `App` class intact, bundle shape guard |
| `tests/integration/server.test.ts` | initialize/protocol, tool discovery (exactly 6), annotations, MCP Apps metadata/visibility, resource MIME type, health, capabilities statuses, invalid input, app action echo, fail-closed on invalid config |
| `tests/integration/elicitation.test.ts` | unsupported, accept, decline, cancel, invalid content, invalid action, timeout, app-probe confirmation |
| `tests/integration/workspace.test.ts` | valid root, spaces + Turkish characters, nested, unborn HEAD, relative/traversal/control/missing, non-Git, install dir, home dir, symlink + allowedRoots escape, ambiguity, uninterpolated placeholder, roots single/multi, not-specified, no repo/index mutation, roots via test client |
| `tests/integration/stdio.test.ts` | compiled server via SDK stdio client; stdout contains only JSON-RPC lines with debug logging; stderr JSON logs; clean exit on stdin close and SIGTERM; degraded start with invalid config |
| `tests/integration/side-effects.test.ts` | static scans (no network code, no fs write APIs, child processes only in the Git runner without shell, read-only Git allowlist, no approval-like inputs or mutation-named tools); full probe session with accepted confirmations leaves the temp repo and `.git/index` byte-identical; no blocked network attempts |

### PHASE 01.1 additions (132 tests in 13 files; 138 in 14 files after the runtime build identification fix — `tests/unit/build-info.test.ts`)

| File | Covers |
|---|---|
| `tests/unit/probe-view.test.ts` (new) | native result classification (structured / Cursor-style text-only / unexpected), session marker extraction and fail-closed cases, state validation, view reducer: readiness, fallback correlation (mismatch, other request, error), not-received vs late delivery, zero/one/Beymen+Divarese/all brands, Select All on/off/partial, selection lock while pending, duplicate run prevention, stale results, stale completions, malformed/mismatched/unsafe results, confirmation display |
| `tests/unit/probe-sessions.test.ts` (new) | UUID v4 server IDs, malformed/unknown/expired fail closed, bounded store |
| `tests/integration/app-lifecycle.test.ts` (new) | official `AppBridge` + `App`: structured delivery to a pre-registered handler; Cursor-style text-only delivery → fallback state fetch → action; late handler registration misses the notification; per-session isolation; app-initiated elicitation through a spec host |
| `tests/integration/raw-protocol.test.ts` (new) | compiled server, raw JSON-RPC: serialized `_meta` for app-only tools, `outputSchema` on every tool, `structuredContent` + non-JSON text summary on every tool, structured errors, stdout purity |
| `tests/integration/elicitation.test.ts` (extended) | accept+false → `accepted_unconfirmed`, wrong field type, late response after timeout, concurrent request correlation, tool-call cancellation → `aborted`, client disconnect → `aborted` |
| `tests/integration/workspace.test.ts` (extended) | env-only resolution, placeholder does not block a valid argument, other placeholder forms, non-placeholder invalid env fails closed, env vs roots conflict, three agreeing sources |

Existing tests changed in PHASE 01.1 (none removed or skipped): tool count 6 → 7 (`server`, `stdio`); app action now requires `probeSessionId` (`server`, `elicitation`, `side-effects`; a missing-session case was added); the HTML test now asserts that **no** state is embedded (previously asserted `Keşfet` was embedded); the placeholder test now expects `unavailable` + `not-specified` instead of `invalid` (FIX-004); health phase label `PHASE 01.1`.

### PHASE 02 additions (221 tests in 19 files)

| File | Covers |
|---|---|
| `tests/integration/git-scope-engine.test.ts` (28) | Git state matrix: clean; single/multiple modified; staged-only/unstaged-only; staged-then-modified (Sepete Ekle → Satın Al → Alışverişe Başla); staged-then-reverted; added/untracked/ignored/empty; deleted; rename with/without edits; move without `git mv` (exact + ambiguous); copy; staged add + modify; staged delete + recreate; mode-only; binary/unsupported/secret/lockfile/minified/dist/non-UTF-8; tracked-but-ignored; mixed statuses (each path once); committed branch changes; detached HEAD; no HEAD; merge conflict, rebase in progress, sparse checkout; symlinks (file/dir), nested repository, submodule gitlink; spaces/Turkish/option-like filenames; linked worktree; limits (changed files, file size, aggregate size, Git output, Git timeout); consistency (persistent change → INCONSISTENT_STATE; single change absorbed by one retry). Every scan asserts the repository snapshot (files, index bytes+mtime, status, HEAD, refs, config) is unchanged. |
| `tests/integration/git-runner-security.test.ts` (6) | Hostile local config (clean/process filter, textconv, external diff, fsmonitor, pager, post-index-change hook) runs nothing during a scan, with a control proving the fixture triggers under plain Git; forbidden options/NUL; mandatory attribute source; rejected calls never spawn; inherited `GIT_DIR`/`GIT_WORK_TREE`/`GIT_INDEX_FILE` ignored |
| `tests/integration/git-scope-tools.test.ts` (21) | MCP tools: scan/get with ranges and exclusions, no content leakage, repository untouched; text vs structured coordinates; BLOCKED result; invalid/forbidden/missing/conflicting workspaces; unknown/malformed scope IDs; repository isolation; concurrency limit; VALID; STALE after modification, deletion, new untracked file, staging, commit, branch change, symlink replacement; unsafe state; repository removed; narrowing (subset, new identity, parent unchanged, child VALID), expansion rejection, stale parent |
| `tests/unit/scope-primitives.test.ts` (21) | line splitting, hunk shapes (insert start/end, single/multi-line, deletion-only, multiple hunks, missing final newline, CRLF), Keşfet copy example, repeated lines, formatting/moves as raw evidence, reconstruction fuzz, coarse fallback; BOM/CRLF/mixed/no-newline/binary/invalid UTF-8; raw-byte hashing, UTF-16 offsets; undecodable paths; relative-path validation; path policy; sibling-prefix containment; safe read vs symlink file/parent, directory, FIFO, oversize, missing |
| `tests/unit/scope-store.test.ts` (6) | canonical JSON, deterministic fingerprint vs random IDs, immutability, malformed/unknown/expired/bounded, narrowing evidence preservation, precise invalidation reasons |
| `tests/integration/raw-protocol.test.ts` (+1) | scan/get/validate through the compiled server over raw JSON-RPC |

### PHASE 02 final hardening additions (245 tests in 19 files)

| File | Added |
|---|---|
| `git-runner-security.test.ts` (+8) | filters named via `.git/info/attributes` and `core.attributesFile` (incl. process filter, `required`, dotted driver names) never run, with controls proving `--attr-source` alone does not stop them; partial clone: missing blob not lazily fetched, scan still works; Git version gate (`GIT_UNSUPPORTED`, no weaker retry); installed Git meets the minimum; filter-override validation |
| `git-scope-engine.test.ts` (+13) | assume-unchanged / skip-worktree block (flags untouched); flags on non-eligible paths → warning; moves without `git mv`: exact, move + edits (renamed, edit-only ranges), repeated Turkish text, multiple plausible sources, one source → two destinations, weak similarity, unrelated new + deleted, analysis impossible; coarse diff → `RANGES_UNRESOLVED`; `core.autocrlf` never omits |
| `git-scope-tools.test.ts` (+3) | STALE never returns to VALID after a revert (incl. narrowed relative); response truncation vs complete server scope (narrowing to a file not in the response); unresolved-range file cannot be narrowed into scope |

### PHASE 06 additions (523 tests in 39 files: 499 previous + 24 new)

| File | Added |
|---|---|
| `tests/unit/api-client.test.ts` (6) | exact POST bytes and owner headers, exactly one call; body-hash mismatch → NOT_SENT without a call; without an established contract 2xx/400/401/403/409/429/5xx are never verified (outcome UNKNOWN); SYNTHETIC contract: verified success (never replacement-eligible), existing-key conflict, partial success, all-failed rejection, authentication failure, rate limiting, server failure; malformed, incomplete, oversized, redirected and destination-substituted responses → UNKNOWN; timeout (abort signalled, bounded), post-send failure, pre-send failure, transport exception; no retry |
| `tests/unit/api-policy.test.ts` (11) | destination levels: exact default allowlisted but plain HTTP blocked and unapproved; valid custom syntax ≠ authorization; unsupported protocols, credentials, fragments invalid; owner destinations file: exact canonical URLs only (path/port/scheme/host substitution rejected), rejected for writable permissions, symlink, non-regular file, unverifiable platform, foreign owner, invalid JSON, plain HTTP without opt-in, non-canonical URL, unknown fields; opted-in HTTP still transport-blocked; forbidden resolved addresses; execution gate BLOCKED even with everything else satisfied (P8), synthetic/unknown remote checks and missing create-only never satisfy P5/P6, MANUAL_EXPORT and plain HTTP fail P7; owner checklist; remote verifier (NOT_CHECKED, conflicts in any scope, incomplete rows UNKNOWN, absence never authorizes); plan store (frozen, superseding per draft and repository, bounded, expiry, malformed IDs) |
| `tests/integration/payload-plans.test.ts` (6) | AC-057 exact owner-format JSON for two brands/two tags, export content is the JSON alone, remote NOT_CHECKED warnings, repository unchanged, no network; AC-058 all five brands (Beymen vs Divarese), one brand, deterministic identity, no default brand, no tenant/store or unknown brand input, invalid tags; AC-059 tag/brand/mode/endpoint-only identity changes, SUPERSEDED older plans, fingerprint mismatch; AC-060 default/custom/owner-file destinations, file change stales DIRECT plans, invalid endpoints, MANUAL_EXPORT ignores the endpoint, export stays available; AC-061 unknown draft, wrong revision, translation change (DRAFT_REVISION_CHANGED), unresolved conflict (PLAN_NOT_READY), source change (permanent STALE, no export); AC-062 PARTIAL extraction acknowledgement and review requirements visible |
| `tests/integration/raw-protocol.test.ts` (+1) | PHASE 06 prepare / export / validate through the compiled server over raw JSON-RPC |

Existing tests changed in PHASE 06 (none removed or skipped): `server.test.ts` lists 28 tools; `payload-demo.test.ts` additionally allows the `endpoint` input on `localization_prepare_payload_plan` (an endpoint that is only assessed, never contacted; every other tool still must not take URL/host/header inputs, and no tool may have a request-like name); `drafts.test.ts` and `payload-plans.test.ts` run their multi-step workflows with a 90 s per-test timeout (they timed out at 20 s under full parallel load; assertions unchanged). The static no-network guard in `side-effects.test.ts` is unchanged and still passes (ADR-067).

### PHASE 05 additions (499 tests in 36 files: 472 previous + 27 new)

| File | Added |
|---|---|
| `tests/unit/draft-validate.test.ts` (15) | dot-separated camelCase keys validated and reserved with review flags; incorrect casing and non-human-readable names (`key1`, `text123`, digit runs, hashes, UUIDs, whitespace) rejected; required prefix and a different (snake_case) convention from the repository's own rules; existing keys in the same file, another component, outside the changed files and with the same Turkish value rejected; HEAD-version keys (removed in the working tree) rejected, unreadable HEAD evidence unresolved; dynamic overlap, case variant, i18next namespace ambiguity and incomplete local coverage unresolved and never reserved; unresolved rule applicability; remote NOT_CHECKED does not make a key locally uncertain; two identical Turkish values with two keys vs the same key twice (exact and case variant); reservations (other draft, own resubmission, replacement release, capacity); draft status; translation contract (valid with semantic-review flag; empty, malformed Unicode, control, bidi, surrounding whitespace, extra line breaks, length; protected tokens, numbers, Turkish letters, untranslated text, source-language flags; entity-decoded displayed Turkish value with punctuation and payload-builder compatibility) |
| `tests/unit/draft-store.test.ts` (4) | frozen revision 1, new immutable revisions, stale revisions cannot commit; deterministic ID/timestamp-free fingerprints; reservations per repository, released on replacement, invalidation and expiry; invalidated drafts never commit; bounded retention and malformed/unknown IDs |
| `tests/integration/drafts.test.ts` (7) | AC-050 prepare (eligible candidates only, authoritative Turkish values, context, rules); AC-051 existing key rejected, naming violation rejected, dynamic overlap unresolved, duplicate rejected, corrections validated, logical entries, validation and exact payload-builder output, repository byte-identical, no network; AC-052 unknown/duplicate candidate IDs, Turkish/approval/path/brand fields, stale revision, Turkish value unchanged, no logical entries for incomplete drafts; AC-053 cross-draft reservation conflicts (exact and case variant), release on replacement, concurrent submissions serialize; AC-054 new conflicting key → STALE permanently, reservations released, fresh draft works; AC-055 empty extraction, PARTIAL restrictions, narrowed inventory, unknown drafts; AC-056 response truncation vs authoritative inventory |
| `tests/integration/raw-protocol.test.ts` (+1) | PHASE 05 prepare / propose / validate through the compiled server over raw JSON-RPC |

Existing tests changed in PHASE 05 (none removed or skipped): `server.test.ts` lists 25 tools; `extraction.test.ts` compares `registeredToolCount` with `TOOL_INFO.length` instead of the literal 21 (same assertion); `vue-nuxt-intel.test.ts` (REQ-KEY-018) and `vue-nuxt.test.ts` (AC-045) now assert ADR-061: runtime message loading appears in `remoteVerification` and NOT among the local reasons, and a new key in a fully indexed repository is `NOT_FOUND_IN_REPOSITORY_INDEX` locally with remote `NOT_CHECKED` (previously the remote reason made it locally UNCERTAIN — the confirmed defect). The guard test forbidding request-like verbs in tool names was kept; the proposal tool is therefore named `localization_propose_translations`.

### PHASE 04.1 additions (472 tests in 33 files: 435 previous + 37 new)

| File | Added |
|---|---|
| `tests/unit/extract-vue.test.ts` (12) | `vue-sfc@1` contexts (static text, static/bound placeholder, aria-label, bound template literal, v-for = one occurrence); localized `t()`/`$t()`/bound `t()`/`<i18n-t>` never candidates (ALREADY_LOCALIZED with evidence, UNCERTAIN without; unbound and aliased `t`); exact full-file coordinates with BOM, CRLF, entities, emoji; interpolation-split text, literals in ternaries/handlers, escapes and entities in bound literals, inline content, `v-pre` → UNSUPPORTED; components (slot text, title, unknown props incl. `NuxtLink to`); `v-for` shadowing of `t`; script literals reported but never candidates (keys, imports, types, comparisons and class lists excluded); pug / external src / multiple templates / parse errors / script parse errors / no parser → unsupported regions; SVG, code, translate=no, node limit; `looksLinguistic` |
| `tests/unit/vue-nuxt-intel.test.ts` (17) | vue-i18n script recognition (explicit import, destructuring, aliases, `te`, instance `t`); Nuxt auto-import only with evidence (else heuristic); shadowing (local `useI18n`, parameter `t`, import from another module); `useNuxtApp().$i18n`, `this.$t`, dynamic template literals; runtime message loading → PARTIAL, `RUNTIME_MESSAGES_NOT_INDEXED`, `availability NOT_ESTABLISHED`; SFC key indexing with exact lines (`t()`, bound attribute, `<i18n-t keypath>` static/bound/dynamic, `v-t`, `$t`, `<script setup>` constants, template literal pattern, `v-for` shadowing); no-evidence heuristics; SFC limitations as coverage reasons; alias-imported constants resolved, unresolved aliases reported; `nuxt.config` literal facts, spreads/parse errors; srcDir (Nuxt 4 `app/` only if present, Nuxt 3 root, unknown); auto-import evidence (declared, unregistered, `autoImport: false`); alias table incl. `#shared`, virtual modules, escapes; rule corrections (feature namespace vs key reuse incl. Turkish and negation; documented format → separator; segment counts; cookie/CSS/API/placeholder prefixes; mixed contexts; brace globs; referenced vs unreferenced docs) |
| `tests/integration/vue-nuxt.test.ts` (6) | AC-044 synthetic Nuxt extraction end to end (exact candidates and byte ranges, HTML→Vue move, localized/mixed/script exclusions, PARTIAL, byte-identical repository, no network); AC-045 profile (Nuxt facts, mechanisms, keys from template/script/composable/alias constant, message sources, mdc constraints and reference) and key checks (CONFLICT, INVALID_RULE ×3, UNCERTAIN with NOT_ESTABLISHED); AC-046 EMPTY_SCOPE, NO_SUPPORTED_FILES, unsupported template language → PARTIAL; AC-047 Vue moves, id-anchored MODIFIED, script→template move AMBIGUOUS, identical siblings AMBIGUOUS; AC-048 side-effecting `nuxt.config`/SFC script never executed |
| `tests/unit/extract-matching.test.ts` (+1) | ADR-059: weak positional MODIFIED equal to an unchanged identical sibling → AMBIGUOUS |
| `tests/integration/raw-protocol.test.ts` (+1) | PHASE 04.1 Vue/Nuxt extraction, Nuxt facts and key checks through the compiled server over raw JSON-RPC |

Existing tests changed in PHASE 04.1 (none removed, weakened or skipped): `intel-primitives.test.ts` uses a `.svelte` file instead of `.vue` as the example of an unanalysed source format (`.vue` is now analysed; the assertion is unchanged); `repository-intel.test.ts` (mixed-framework case) expects vue-i18n `KEY_RECOGNITION_PARTIAL` instead of `DETECTED_ONLY`, `extractionSupport` naming `html@1` and `vue-sfc@1` instead of `NOT_IMPLEMENTED (PHASE 04)`, and additionally asserts that `vue-i18n` is recognized in code; `extraction-store.test.ts` and `profile-store.test.ts` fixtures gained the new required fields (`outcome`, `vue`, `outerQuote`, `nuxt`, `runtimeMessages`, `messageSources`).

### PHASE 04 final acceptance review additions (435 tests in 30 files: 412 previous + 23 new)

| File | Added |
|---|---|
| `tests/unit/extract-review.test.ts` (18) | Case A with id anchors and with class signatures; duplicated ids and different tags are not anchors; Case B distinct contexts; Case C reordering (with and without ids) → zero candidates; Case D separate identical new occurrences; Case E identical siblings excluded; movement into a slot that held different text and into an existing element from another file → AMBIGUOUS; weakly replaced text reappearing elsewhere → MOVED_UNCHANGED while the replacement stays MODIFIED; movement within a block; copies with surviving originals; moved-and-edited text; several plausible sources; human-readable vs technical aria attributes; semantic contexts of value/label/title/placeholder/alt/meta; template expressions in attribute values; identifier-looking visible text kept with a hint; internal whitespace vs edge formatting; inline white-space styles; NBSP and equivalent entity spellings |
| `tests/integration/extraction.test.ts` (+5) | Case A end to end; move from an unsupported TSX source vs surviving copy; move from a narrowed-out file into an existing element; scope exclusions in coverage, PARTIAL and consumption mode preserved by narrowing, unreadable changed source → no automatic candidates; stale parent and children stay stale after a revert |

Existing test changed (not weakened): `extract-html.test.ts` now expects identifier-looking visible text (`product_card`) to remain a candidate with the `LOOKS_LIKE_IDENTIFIER` hint instead of TECHNICAL (owner requirement, final review §4).

### PHASE 04 additions (412 tests in 29 files: 371 previous + 41 new)

| File | Added |
|---|---|
| `tests/unit/extract-html.test.ts` (10) | user-facing text and attribute contexts (heading, paragraph, button, link, label, placeholder, title, alt, aria-label, submit value, option label); technical exclusions (class, id, data-*, technical value, comments, script, style, URLs, e-mail, identifiers, non-linguistic, code, translate=no); already-localized markers only with profile evidence (pipe, translate directive, i18n, data-i18n, pipe binding) else uncertain; interpolation, server templates, dynamic bindings, mixed inline content, unknown component properties, SVG; Svelte braces only in Svelte apps; instruction-like text stays data; parse errors and node limits; exact raw/decoded/UTF-16 offsets (Turkish, emoji, CRLF, multiline, entities, single quotes); missing final newline; preformatted; entity edge whitespace fails closed; language labels (Turkish without special letters, mixed, ambiguous, non-linguistic) never remove candidates |
| `tests/unit/extract-matching.test.ts` (13) | cases A–I: unchanged, modified with baseline, deleted, brief §4 workflow, copy of an existing value in a new context, two identical new values, formatting-only, preformatted whitespace significance, unchanged text on a changed line, sibling-index shifts, in-file move, cross-file move and deleted-file move vs surviving-original copy, identical siblings and over-subscribed moves → AMBIGUOUS, new text next to an old identical value, span crossing a range border, bounded matching work |
| `tests/unit/extraction-store.test.ts` (3) | random extraction/candidate IDs vs ID-free deterministic fingerprint, deep freeze, narrowing preserves IDs and shares sticky family invalidation, bounded retention, expiry, malformed/unknown IDs |
| `tests/integration/extraction.test.ts` (14) | brief §4 end to end with byte-identical repository, VALID scope and extraction, no network; mixed change set (modified, copied value, identical new values, placeholder, technical attributes, moved text); already-localized via profile evidence and PARTIAL coverage for framework syntax; byte offsets equal raw bytes with BOM/CRLF/emoji/entities; zero-candidate COMPLETE vs PARTIAL (unsupported adapter, parse errors); pure rename, rename with edits, copied file; move from a deleted file vs AMBIGUOUS_RENAME exclusion; narrowed scope keeps original-scope move evidence; wrong repository, wrong scope family, stale profile, stale scope; permanent staleness after revert, new identity with identical fingerprints, unknown IDs; narrowing (identity preservation, expansion rejection, stale parent); source changing during extraction blocks; candidate limit blocks, node limit PARTIAL, pagination vs full snapshot; malicious text stays data |
| `tests/integration/raw-protocol.test.ts` (+1) | scan, discovery, extraction and validation through the compiled server over raw JSON-RPC |

Existing tests changed in PHASE 04 (none removed, weakened or skipped): `server.test.ts` lists 21 tools; `payload-demo.test.ts` compares `registeredToolCount` with `TOOL_INFO.length` instead of the literal 17 (same assertion, phase-independent).

### PHASE 03.1 additions (371 tests in 25 files: 312 previous + 59 new)

| File | Added |
|---|---|
| `tests/unit/payload-model.test.ts` (40) | brand registry = BRAND_REGISTRY.md §2 and diagnostics reuse the same object; tags (default `atlas`, single/multiple, whitespace/comma input, duplicates, empty input, removing the default, case/underscore/hyphen preservation, control/invisible characters incl. U+FEFF and bidi, length/count/input limits, array validation rejecting `"atlas,cop_locales"`); builder (owner example exactly, field names/order, export = array only, K × B records and × 2 values, Beymen/Divarese distinction, registry order, determinism, input immutability, no shared references, Unicode/quotes/newlines escaping, duplicate keys, empty/whitespace/control keys, missing translations, malformed Unicode, unknown/duplicate brands, invalid/empty tags, limits incl. 4 MiB); endpoint (exact default, http/https syntax, canonical form, empty, 15 invalid forms, compiled-in allowlist, never approved, no network attempts); plan identity (10 execution-relevant changes invalidate incl. endpoint-only, determinism, endpoint unbound in manual export) |
| `tests/unit/payload-demo-view.test.ts` (10) | no brand by default; Select All tri-state and partial selection; regeneration with exact counts; tag add/remove; endpoint edit/reset with identical body; stale revision, foreign session and unsafe/inconsistent results rejected; marker-based fallback and fail-closed; honest copy status; no interaction before server state; page notice/controls/disabled submit, no embedded data, no external resources, own code without network APIs; `node --check`; inlined functions run self-contained in an isolated VM context |
| `tests/integration/payload-demo.test.ts` (8) | open (synthetic state, defaults, marker); text-mode export with two tags and two brands; regeneration and plan invalidation (endpoint-only change keeps body/sha256); endpoint validation and compiled-in allowlist (config cannot extend it); direct submission disabled, tag errors reported; stale revisions, unknown session, non-synthetic entries, session isolation; tool surface (update app-only, no HTTP/request tool, only the demo's text `endpoint` property); no repository/Git-scope change, health 17 tools, no network |
| `tests/integration/raw-protocol.test.ts` (+1) | demo through the compiled server over raw JSON-RPC |

Existing tests changed in PHASE 03.1 (none removed or skipped): `server.test.ts` lists 17 tools; `side-effects.test.ts` "no Beymen host" now allows exactly one occurrence — the exact owner default constant — in `src/payload/endpoint.ts` and still forbids it elsewhere, and additionally forbids `node:dns` imports (ADR-046); `tests/helpers/harness.ts` now calls `listTools()` after connecting, so the SDK client strictly validates every `structuredContent` against the advertised output schema in all harness-based tests (stricter). This revealed one PHASE 03 defect (the `frameworks` profile section returned an undeclared `mechanisms` field), fixed in PHASE 03.1.

### PHASE 03 additions (312 tests in 22 files: 245 previous + 67 new)

| File | Added |
|---|---|
| `tests/unit/intel-primitives.test.ts` (36) | safe glob matcher (braces, classes, `*` never crosses `/`, expansion limit, polynomial time on a pathological pattern); frontmatter (observed field set, unknown fields, malformed); rule modes and applicability (always, glob, agent-requested, manual, nested `.cursorrules`, nested AGENTS.md / nested rules, CLAUDE.md, unverified glob base → POTENTIAL); explicit vs ambiguous constraints, semantic statements, conflicting rules; prompt-injection/command/URL/key-reuse/API/secret findings; excerpt sanitizing; bounded, cycle-safe, in-repository references; inventory classification (rules, docs, resources, sources, secrets never read, lockfiles, minified, nested repos, unsafe paths); i18next hooks/namespaces/Trans/instances, shadowing and unrelated helpers, constants/enums/enumerations/conditionals/dynamic patterns, next-intl, ngx-translate service + template pattern, JSON resources (nesting, duplicates, malformed, `__proto__` as data), cross-file constants and instances; every coverage reason; checker (definitions, usages, qualified namespaces, path collisions, other-namespace, case/NFC variants, dynamic overlap, case-sensitive/Unicode identity, stale/unavailable, PARTIAL ⇒ UNCERTAIN) |
| `tests/unit/profile-store.test.ts` (4) | deterministic fingerprint vs random IDs, deep freeze, bounded retention/expiry/malformed/unknown IDs, sticky invalidation, full comparison and integrity failure |
| `tests/integration/repository-intel.test.ts` (26) | AC-026 end-to-end fixture (rules, frameworks, keys from unchanged/changed/untracked files, new static text not indexed, secret and ignored files not read, scope VALID, repository byte-identical, no network); staged/unstaged resource keys; other monorepo package and identical Turkish values; checker statuses, duplicates, invalid input, out-of-scope `sourcePath`, unknown profile, `PROFILE_REPOSITORY_MISMATCH`; narrowing keeps repository-wide coverage (AC-030); freshness (key outside the narrowed scope, sticky after revert, refresh = new ID, rule/resource/manifest/new file changes, re-hash of an already-modified out-of-scope file); deterministic fingerprints; stale scope blocks discovery; concurrent changes (bounded retry, INCONSISTENT_STATE); `.cursorrules`/nested AGENTS.md conflicts and explicit-vs-inferred; repository without rules or mechanisms (UNSUPPORTED); prompt-injection rules without effect; Angular + ngx-translate; mixed monorepo, malformed/missing manifests, plain HTML, detected-only mechanisms; symlink to outside, nested repository, tracked-but-ignored resource; sibling-prefix references; no execution of config/scripts/code, oversized rule file; limits (BLOCKED / FILE_TOO_LARGE ⇒ PARTIAL); bounded responses vs full server index; full workflow leaves repository byte-identical |
| `tests/integration/raw-protocol.test.ts` (+1) | discover, profile section, key check and validation through the compiled server over raw JSON-RPC |

Existing tests changed in PHASE 03 (none removed, weakened or skipped): `server.test.ts` lists the four new tools (15); health's `registeredToolCount` is now counted from actual registrations (assertion unchanged).

Existing tests changed in the hardening (none removed, weakened or skipped): the copied-file test now expects whole-file ranges plus `copySource` (intended semantic change, ADR-038); the allowlist assertion includes the three exact-argument subcommands and additionally asserts that `config`/`ls-files`/`version` writes or variants are rejected.

Existing tests changed in PHASE 02 (none removed, weakened or skipped): version/phase/tool-count expectations now read `SERVER_VERSION`, `CURRENT_PHASE` and `TOOL_INFO` instead of literals; the Git allowlist assertion now lists the six read-only subcommands and additionally asserts that 21 mutating subcommands are rejected.

Observed during PHASE 01: a plain `git status` (without `--no-optional-locks`) run by a test helper rewrote `.git/index` (mtime changed). This confirms the need for `--no-optional-locks` in every Git call (GIT_SCOPE_POLICY §4) and the test helper was corrected.

## 4. Fixtures

- Fixture repositories are generated by test helpers (scripts creating commits and working-tree states), not committed as nested `.git` directories.
- Framework fixtures (baseline/current file pairs) are created per adapter, based on anonymized patterns described by the owner (OD-013). No proprietary source is copied. PHASE 04.1: `tests/helpers/vue-fixture.ts` ("Lumen Nuxt Shop", written from scratch after the owner-described Atlas patterns; no company code).

## 5. Manual Cursor verification checklist (recorded with date, Cursor version, OS)

1. Server appears in Cursor MCP settings and lists tools.
2. Workspace resolution works from the team's chosen configuration (OD-004).
3. MCP Apps review renders; light and dark theme.
4. App-only tools are not visible in the agent's tool list.
5. Elicitation form and confirmation are visible and usable; decline works.
6. Fallback mode works with `ui.mode = "text"`.
7. stdio: no protocol errors in Cursor MCP logs.

## 6. Coverage and quality gates (provisional)

- Line coverage target ≥ 90% for `git/`, `plan/`, `approval/`, `api/`, `execution/`, `brands/`; ≥ 80% overall. Coverage is a signal, not a substitute for the matrix.
- `tsc --noEmit` strict, lint (including no `console.log` in `src/server`), and `pnpm audit` run in the local verification script.
