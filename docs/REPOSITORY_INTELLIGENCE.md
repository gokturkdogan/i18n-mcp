# Repository Intelligence Policy — Localization MCP

| Field | Value |
|---|---|
| Document status | Implemented in PHASE 03 (automated evidence); owner review pending |
| Last updated | 2026-12-04 |
| Requirements | REQ-RULE-001…012, REQ-KEY-001…003, REQ-KEY-010…016, AC-022, AC-026…AC-032 |
| Decisions | ADR-039…ADR-043; open: OD-036…OD-039, BLK-008 |

Authoritative semantics of rules discovery, framework/mechanism discovery, the existing key index, the key conflict checker and repository profiles. Tool shapes: `MCP_TOOL_CONTRACTS.md` §0b. Git execution and scope semantics remain in `GIT_SCOPE_POLICY.md`.

## 1. What PHASE 03 does and does not do

Does: discovers rules, frameworks, localization mechanisms and existing keys; builds an immutable server-owned profile; checks diagnostic key values. Does not: generate keys, translate, extract static text (PHASE 04), reserve keys (PHASE 05), contact the localization API (remote state is always `NOT_CHECKED`), modify any file, the index or any reference.

## 2. Read scope and boundaries (REQ-GIT-013, INV-003)

| Boundary | PHASE 03 behavior |
|---|---|
| Repository boundary | Canonical root of a VALID server-owned Git scope (`scopeId` is required; no second identity source). |
| Repository-wide read-only discovery boundary | The Git-enumerated inventory (§3). Files outside the changed-file scope may be READ. |
| Locked localization change boundary | Unchanged. A profile never adds files, ranges or excluded files to a scope, never restores a stale scope and never bypasses `HIDDEN_INDEX_FLAGS`, `AMBIGUOUS_RENAME` or `RANGES_UNRESOLVED`. |

Narrowing a scope narrows only the target files; the key index stays repository-wide (AC-030).

## 3. Discovery inventory

- Enumeration from Git only: tracked entries (`ls-files -z -v`) + non-ignored untracked files (`status --porcelain=v2 -z --untracked-files=all`). No recursive filesystem walk, no neighbouring repositories, no paths named by repository content. **No new Git subcommand was added**; all calls use the PHASE 02 hardened runner (filters neutralized, no lazy fetch, no fsmonitor, minimum Git 2.54.0).
- Path-only classification BEFORE any read: secrets/credentials/env files (never opened), lockfiles (not read), excluded directories (`scope.excludedDirectories`), minified/generated files, unsafe or undecodable paths, nested repositories.
- Categories read: Cursor rules (`**/.cursor/rules/**/*.mdc`), `.cursorrules`, `AGENTS.md`, `CLAUDE.md`/`CLAUDE.local.md`, localization documentation (Markdown with a localization keyword in its path), standards documents (`CONTRIBUTING`, `*convention*`, `*guideline*`, `*style-guide*`, `*architecture*`, `*frontend*` — used only if their content mentions localization), `package.json`, framework config **names**, resources (`.json` in a localization directory or named by a language tag), unsupported resource formats (`.yaml`, `.po`, `.xlf`, `.arb`, `.properties`, …), scripts (`.js/.jsx/.ts/.tsx/.mjs/.cjs/.mts/.cts`, not `.d.ts`), templates (`.html/.htm/.vue/.svelte`). README files and other Markdown are not read.
- Reads use the PHASE 02 path guard (`safeReadRepoFile`: no symlinks on the path, regular files only, size limit, identity check). Tracked files matching ignore rules stay excluded (OD-033) and are **reported**.
- Current working-tree content is indexed (staged, unstaged and untracked changes included); each observation records the file's Git state (`committed`, `staged`, `unstaged`, `staged+unstaged`, `untracked`).
- Excluded files whose category could hold keys (resources, sources, templates) make coverage `PARTIAL` (`EXCLUDED_RELEVANT_FILES`). Skip-worktree files missing from disk are excluded as `HIDDEN_INDEX_FLAG_FILE_MISSING`; flags are never changed.
- Blocking (no profile): repository changed during discovery twice (`INCONSISTENT_STATE`), operation in progress, sparse checkout, any inventory/relevant-file/total-bytes limit exceeded (`LIMIT_EXCEEDED`).

## 4. Rules discovery (REQ-RULE-001, -002, -005, -008…011)

### 4.1 Host semantics — evidence level

The official Cursor rules documentation could not be read during PHASE 03 (`cursor.com/docs` redirected to a non-Cursor domain; not followed). The following was **observed read-only in the installed Cursor 3.31.11 bundle** (not official documentation; OD-036):

| Item | Observed behavior | Engine behavior |
|---|---|---|
| Rule files | `.cursor/rules/**/*.mdc`; `.cursor/rules` and `AGENTS.md` loaded from a file's directory and each ancestor | same, owner directory = directory containing `.cursor` / `AGENTS.md` |
| Rule type | `alwaysApply: true` → global; else non-empty `globs` → file-globbed; else `description` → agent-fetched; else manual | `ALWAYS` / `GLOB` / `AGENT_REQUESTED` / `MANUAL` |
| `globs` | string split on commas outside `{}`, or a list | same |
| `.cursorrules` | loaded from the Git root as always-apply | root: `ALWAYS`; nested: `NOT_LOADED_BY_HOST` |
| `CLAUDE.md` | loaded only when a third-party setting is enabled | `POTENTIAL` (setting unverifiable) |
| Glob base of nested rules | not established | evaluated against both owner-relative and repository-relative paths; disagreement ⇒ `POTENTIAL` |

Cursor's complete (partly model-driven) rule selection is not reproduced.

### 4.2 Applicability (per changed source path)

`APPLIES` (always-applied within its directory subtree, or all glob interpretations match), `POTENTIAL` (agent-requested, manual, malformed metadata, unverified semantics, repository documents, no `sourcePath` for directory/glob rules), `NOT_APPLICABLE`. Conflicting directory rules are kept separately per path, never collapsed.

### 4.3 Metadata and globs

Frontmatter is read by a restricted line parser (`key: value`, `[a, b]`, `- item`); never a general YAML loader. Recognized fields: `description`, `globs`, `alwaysApply`; other fields are reported as unrecognized. Globs are matched by a bounded dynamic program (no regular expressions are built from repository text; ≤512 characters; ≤64 brace alternatives).

### 4.4 References

Markdown links, `mdc:` links and `@file` tokens to `.md/.mdc/.mdx/.txt` inside the repository inventory are followed (depth ≤ `intel.maxRuleReferenceDepth`, cycles detected). URLs (`EXTERNAL_NOT_FOLLOWED`), absolute/parent-escaping/sibling-prefix paths (`OUTSIDE_REPOSITORY`), non-document targets (`UNSUPPORTED_TYPE`) and non-inventory paths are never read. Referenced documents inherit the best applicability of their referrers.

### 4.5 Interpretation (explicit vs semantic)

| Status | Meaning |
|---|---|
| `EXPLICIT_ENFORCEABLE` | narrow recognizable statement on a key/localization line: case style (camelCase, PascalCase, snake_case, SCREAMING_SNAKE_CASE, kebab-case), dot separation, required prefix (single backticked literal), maximum length, allowed-character class (`[a-z…]` subset). |
| `AMBIGUOUS` | negation/exception wording, several styles or literals in one statement, unsupported character class — never enforced. |
| `REQUIRES_SEMANTIC_INTERPRETATION` | other localization-relevant statements (terminology, wording, namespace strategy…), returned as bounded excerpts for PHASE 05. |
| Inferred | distributions of existing key styles/separators/prefixes, interpolation markers and plural suffixes — observational only, never enforced, no thresholds. |
| Conflicting | different values of the same constraint kind applying to one path; explicit rule vs most frequent observed style (`explicitVsInferred`). Both are kept; nothing is selected silently. |

### 4.6 Trust (REQ-RULE-004/005, AC-022)

Repository content is untrusted data. Lines suggesting prompt injection, commands, URLs, key reuse, API/scope actions or secret disclosure are reported as `securityFindings` (category + line, no text) and excluded from constraints and excerpts. Excerpts are sanitized (control, zero-width and bidi characters removed) and ≤240 characters. Every tool response carries a repository-content notice. Rules can never relax an invariant (e.g., INV-004 key reuse).

## 5. Framework discovery (REQ-RULE-012)

Static evidence only: `package.json` dependencies/devDependencies/peerDependencies (JSON data), framework configuration file names (`angular.json`, `next.config.*`, `nuxt.config.*`, `svelte.config.*`, `vue.config.*`, `vite.config.*`, …; never loaded), source extensions and import specifiers. Each source file belongs to its nearest manifest directory (application root). Confidence: `DECLARED`, `DECLARED_IN_ANCESTOR` (hoisted, confirmed by imports), `SOURCE_EVIDENCE_ONLY`. Reported: multiple UI frameworks, multiple localization mechanisms, malformed manifests. Declared versions are manifest ranges (`installedVersionsVerified: false`). Detection never implies extraction support (`NOT_IMPLEMENTED (PHASE 04)`). Tested: React, Angular, Vue, plain HTML, monorepo roots, malformed/missing manifests.

## 6. Localization mechanisms and the existing key index (REQ-KEY-001, -010)

Parsing uses the TypeScript compiler's parser only (`createSourceFile`, `parseJsonText`; ADR-040): no program, type checker, module resolution, transpilation or evaluation.

| Mechanism | Support | Recognized |
|---|---|---|
| i18next / react-i18next / next-i18next | `KEY_RECOGNITION_SUPPORTED` | `useTranslation(ns)` (string, array → first), `const { t }`, `[t]`, `t(key, { ns })`, `i18next.t/exists`, `getFixedT(lng, ns)`, `<Trans i18nKey ns t>`, `t` from `i18next`, `TFunction`-typed parameters (namespace unresolved), local modules exporting an i18next instance (one relative hop), `init({ nsSeparator, keySeparator, defaultNS })` literals |
| next-intl | `KEY_RECOGNITION_SUPPORTED` | `useTranslations(ns)`, `getTranslations(ns or { namespace })`, `t`, `t.rich/markup/raw/has` |
| ngx-translate | `KEY_RECOGNITION_PARTIAL` | `TranslateService` via constructor parameter properties or `inject()`: `instant/get/stream`; templates (`.html`, inline `template:`) via a narrow `'key' \| translate` pattern ⇒ coverage `PARTIAL` (`TEMPLATE_PATTERN_RECOGNITION`) |
| transloco, @angular/localize, vue-i18n, react-intl, lingui, svelte-i18n, @nuxtjs/i18n, node-polyglot | `DETECTED_ONLY` | not indexed ⇒ coverage `PARTIAL` |
| Custom helpers | heuristic only | imported functions named like `t/translate/localize…` or from modules whose path mentions i18n/l10n/locali[sz]e/translat, and calls to unbound/local `t`, with a literal first argument ⇒ `heuristicGroups`, never confirmed keys, coverage `PARTIAL` |

Resources: JSON objects flattened with `.` (nesting recorded), arrays and non-string leaves indexed as keys, duplicates reported, malformed/non-object files reported; statically analyzable JS/TS object exports in localization directories with language-tagged paths. Language/namespace from paths (`<lng>.json`, `<lng>/<ns>.json`) are path conventions (`PATH_CONVENTION`). Constants: module/function-local `const` strings and objects, string enums, imported constants through relative imports (one hop); all string values of a constant container used in a translation call are indexed as `constant` observations. Keys are stored without values; identical Turkish values never merge keys.

## 7. Key identity and namespaces (REQ-KEY-011)

- Identity is the exact raw key string: case-sensitive, no Unicode normalization, no prefix removal. Repeated observations (tr/en resources, many components, tests) are one entry with counts and ≤ `intel.maxLocationsPerKey` locations.
- Effective namespace-qualified forms are derived only where semantics are known: i18next `ns + nsSeparator + key` (configured literal, else the documented library default `:`; conflicting/unresolved configuration ⇒ `AMBIGUOUS`, coverage `PARTIAL`), next-intl `ns + "." + key`. Unresolved namespaces are reported (`UNRESOLVED_NAMESPACES`).

## 8. Dynamic keys and coverage (REQ-KEY-012, -013)

Dynamic keys are never evaluated or invented. Literal, constant, imported-constant, conditional (`a ? "x" : "y"`, `??`, `||`) and finite enumerations (`KEYS[x]` over a complete constant object or string enum) are indexed; template literals and concatenations keep their resolvable prefix/suffix as patterns; unknown variables, function results and unresolved (alias) imports are unbounded patterns.

| Coverage status | Meaning |
|---|---|
| `COMPLETE_FOR_SUPPORTED_PATTERNS` | every relevant file was enumerated, read and parsed; only supported mechanisms; no unsupported formats, exclusions, heuristic calls or unresolved namespaces |
| `PARTIAL` | usable, with listed reasons (`PARSE_ERRORS`, `ANALYSIS_FAILED`, `MALFORMED_RESOURCES`, `UNRESOLVED_RESOURCE_ENTRIES`, `UNSUPPORTED_RESOURCE_FORMATS`, `EXCLUDED_RELEVANT_FILES`, `UNANALYZED_SOURCE_FORMATS`, `TEMPLATE_PATTERN_RECOGNITION`, `UNSUPPORTED_LOCALIZATION_MECHANISMS`, `HEURISTIC_LOCALIZATION_CALLS`, `AMBIGUOUS_NAMESPACE_CONFIGURATION`, `UNRESOLVED_NAMESPACES`, `DYNAMIC_PATTERN_LIMIT`) |
| `UNSUPPORTED` | no resource definition and no recognized localization call (`NO_LOCALIZATION_MECHANISM_RECOGNIZED`) |
| `FAILED` | `intel.maxIndexedKeys` exceeded: index unavailable |
| (stale) | a profile observed stale (§12); checks return `INDEX_STALE` |

Separately reported: `inventoryEnumeration` (always COMPLETE — otherwise no profile), `supportedFileProcessing`, `patternRecognition`, and `uniqueness: NOT_ESTABLISHED` (always, in PHASE 03). Dynamic patterns do not lower the status; they are checked per key (§9).

## 9. Key conflict checker (REQ-KEY-014, AC-007)

Per key (deduplicated by key + sourcePath; ≤ `intel.maxCheckKeys`), separate outcomes:

| Dimension | Values / reasons |
|---|---|
| existingKey | `CONFLICT` (`EXISTING_KEY_DEFINITION`, `EXISTING_KEY_USAGE`, `EXISTING_KEY_CONSTANT`, `KEY_PATH_COLLISION` with nested resources), `UNCERTAIN` (`CASE_OR_NORMALIZATION_VARIANT`, `KEY_PATH_PREFIX_LEAF`, `POSSIBLE_KEY_USAGE_HEURISTIC`), `NOT_FOUND` |
| namespace | `CONFLICT` (`NAMESPACE_QUALIFIED_MATCH`), `UNCERTAIN` (`SAME_KEY_OTHER_OR_UNRESOLVED_NAMESPACE` — repository-wide uniqueness is kept conservatively), `NONE` |
| ruleCompliance | `FAIL` (applicable explicit constraint violated), `UNCERTAIN` (applicability not established, e.g. no `sourcePath`, or conflicting applicable rules), `REQUIRES_REVIEW` (applicable semantic/ambiguous statements), `PASS`, `NO_ENFORCEABLE_RULES` |
| dynamicUncertainty | `OVERLAP` when the key (or its namespace-split remainder) fits a pattern's prefix/suffix (unbounded patterns overlap everything in their namespace) |
| indexCoverage / remoteApi / sessionReservations | coverage status / always `NOT_CHECKED` / `NOT_CHECKED (PHASE 05)` |

Overall: `INDEX_STALE` / `INDEX_UNAVAILABLE` → `CONFLICT` → `INVALID_RULE` → `UNCERTAIN` (any uncertain dimension or coverage ≠ COMPLETE) → `NOT_FOUND_IN_REPOSITORY_INDEX`. `NOT_FOUND_IN_REPOSITORY_INDEX` means only "no evidence in a completely processed supported index"; it is never global uniqueness and never API availability. `sourcePath` must be an eligible file of the profile's scope or of a supplied scope of the same repository (otherwise `SCOPE_EXPANSION_REJECTED` / `PROFILE_REPOSITORY_MISMATCH`).

## 10. Resource limits (`intel.*` configuration)

| Limit | Default | Exceeded ⇒ |
|---|---|---|
| `maxInventoryFiles` | 200 000 | BLOCKED |
| `maxRelevantFiles` | 30 000 | BLOCKED |
| `maxFileBytes` / `maxRuleFileBytes` | 2 MiB / 256 KiB | file excluded `FILE_TOO_LARGE`, coverage PARTIAL |
| `maxTotalBytes` | 256 MiB | BLOCKED |
| `maxIndexedKeys` | 300 000 | coverage FAILED (`INDEX_UNAVAILABLE`) |
| `maxLocationsPerKey` | 20 | counts stay exact; locations truncated |
| `maxDynamicPatterns` | 20 000 | coverage PARTIAL, every key overlaps (`DYNAMIC_PATTERN_LIMIT`) |
| `maxRuleReferenceDepth` | 3 | `DEPTH_LIMIT` |
| `maxProfiles` / `ttlMs` | 4 / 30 min | oldest evicted / `EXPIRED` |
| `maxResponseItems` / `maxCheckKeys` | 200 / 200 | paginated / `INVALID_INPUT` |

Concurrency shares the scope gate (`scope.maxConcurrentOperations`). Measured on synthetic repositories (macOS arm64, Node 24.22.1, compiled build; not Atlas): 3 000 sources + 40 resources (16 440 keys) — discovery 1.4 s, 200-key check 9 ms, cheap freshness 0.15 s, full re-collection 1.1 s, ~35 MB retained per profile; 8 000 sources (52 400 keys) — 3.3 s, 18–22 ms, 0.29 s, 2.7 s, ~86 MB.

## 11. Repository Intelligence Profile

Fields: schema version, `profileId` (random correlation handle), `fingerprint` (SHA-256 of canonical evidence incl. an index digest; no IDs or timestamps), repository identity, baseline (HEAD, branch), associated scope (`scopeId`, `rootScopeId`, scope fingerprint, eligible files), inventory summary and exclusions, rules with provenance (path, kind, mode, owner directory, metadata, content hash, applicability, interpretation, constraints with line numbers, excerpts, references, security findings), per-scope-file applicability and conflicts, frameworks, localization mechanisms, inferred conventions, convention conflicts, coverage, warnings, and input hashes. Deep-frozen; held in bounded memory; no persistence; no generic mutation tool; agent-supplied profiles are never accepted.

## 12. Freshness (REQ-KEY-016, AC-031)

- **Cheap check** before every key check: HEAD, branch, raw Git status, and size/mtime/inode of every input file (~0.15–0.3 s at the sizes above). Limit: a same-size rewrite with an unchanged mtime and inode is not detected here.
- **Full validation** (`localization_validate_repository_profile`): repository identity, associated scope revalidation, a complete re-collection with content hashes of every input, compared for added/removed/changed inputs and exclusions.
- Once observed stale, a profile stays stale (`PREVIOUSLY_INVALIDATED`), even if the repository returns to the captured state; a new discovery creates a new `profileId`. No atomic filesystem snapshot is claimed; collection is re-checked once and blocks on repeated change.
- Before any future irreversible operation (PHASE 06/08), repository and API uniqueness must be revalidated authoritatively; PHASE 03 implements no such boundary.

## 13. Fixture and tests

Representative fixture: `tests/helpers/intel-fixture.ts` ("Lumen Shop", fictional). Tests: `tests/unit/intel-primitives.test.ts`, `tests/unit/profile-store.test.ts`, `tests/integration/repository-intel.test.ts`, PHASE 03 case in `tests/integration/raw-protocol.test.ts` (compiled server).

## 14. Known unsupported patterns and limitations

TypeScript path aliases (`@/…`) and package re-exports are not resolved (unbounded patterns); cross-file resolution is one relative hop; `.vue`/`.svelte` files and HTML without ngx-translate are not analyzed; Angular templates are pattern-matched only; YAML/PO/XLIFF/ARB/properties resources are unsupported; custom/API-driven localization is recognized heuristically only; nested-rule glob base and CLAUDE.md enablement are unverified (OD-036); verified on macOS with Git 2.54.0 only; synthetic fixtures do not establish company framework support (BLK-008 open).

## 15. Future responsibilities

PHASE 04 (implemented) consumes the scope (`scopeId`) and the fully revalidated profile for localization-mechanism, framework and rule evidence (`EXTRACTION_POLICY.md` §2–§4); the full validation is shared (`validateProfileFully`); PHASE 05 uses rule provenance, semantic excerpts (as repository-derived data) and the checker for proposals, adds same-session reservations and must treat `UNCERTAIN` as not available; PHASE 06 adds remote existence checks where an API mechanism exists (BLK-001).
