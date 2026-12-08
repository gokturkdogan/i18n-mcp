# Git Scope Policy — Localization MCP

| Field | Value |
|---|---|
| Document status | **Implemented in PHASE 02** (§2–§7, §9–§14) and verified by automated tests; §8 is the PHASE 04 contract. Scope semantics are **[OWNER]** (REQ-GIT-*, COR-001/COR-003). |
| Last updated | 2026-12-04 |
| Code | `src/git/git-runner.ts`, `src/scope/*`, `src/tools/git-scope.ts` |

## 1. Purpose

Define exactly which files and source ranges future localization phases may touch, how that scope is locked into an immutable server-owned snapshot, and how it is revalidated. Enforces INV-003 (no out-of-scope modification) and INV-012 (no Git mutation). PHASE 02 is strictly read-only.

## 2. Three boundaries (REQ-GIT-013)

| Boundary | Definition | Used for |
|---|---|---|
| **Repository boundary** | Canonical root of the explicitly selected Git working tree (`realpath` + `git rev-parse --show-toplevel`). Git may read legitimate metadata outside it (e.g. a linked worktree's common directory); that never authorizes reading other source files. Neighbouring repositories, nested repositories and submodules are never entered. | Every filesystem and Git access |
| **Repository-wide discovery boundary** | Read-only discovery inside the repository (keys, rules, conventions) — implemented in PHASE 03. Never permission to localize or modify every file. | PHASE 03 |
| **Localization change boundary** | The immutable set of eligible changed files and changed line ranges in a Git scope snapshot. Being inside the repository, or inside a changed file, is not sufficient; PHASE 04 further restricts to new/genuinely modified text occurrences (§8). | PHASE 04 extraction, PHASE 08 replacement |

PHASE 03 implements the repository-wide read-only discovery boundary (`REPOSITORY_INTELLIGENCE.md` §2–§3): it reads Git-enumerated files outside the scope but never adds them, their ranges or excluded files to any scope, and uses no Git subcommand beyond §4.1.

## 3. Baseline and scope modes

| Mode | Definition | Status |
|---|---|---|
| `WORKING_TREE_VS_HEAD` (default, only mode) | Net difference between the exact `HEAD` commit and the current working tree, for index-known paths, plus non-ignored untracked files. Staged, unstaged and mixed states collapse into one net comparison. | Implemented |
| Branch comparison | Explicit opt-in comparison against a named base ref. No remote fetch, no inferred base. | [FUTURE] — not implemented; requires owner approval |

Consequences (all covered by tests):

- `HEAD: Sepete Ekle` → staged `Satın Al` → working tree `Alışverişe Başla`: one modified file; baseline `Sepete Ekle`, current `Alışverişe Başla`; the staged value is never a separate state.
- Staged change reverted in the working tree → no net change (`NO_NET_CHANGE`).
- Committed branch work with a clean tree → empty scope.
- No valid `HEAD` (unborn branch) → `NO_HEAD`, fail closed; no empty-tree substitution.
- Detached `HEAD` → supported; `baseline.detached = true`, `branch = null`.
- The exact `HEAD` object ID is recorded; a branch name is never the sole baseline identity.

## 4. Git execution (REQ-GIT-010, ADR-033)

### 4.1 Commands actually used

| Purpose | Command (argument array; no shell) |
|---|---|
| Repository metadata | `rev-parse --show-object-format --absolute-git-dir --git-common-dir`; `rev-parse --verify -q HEAD^{commit}`; `symbolic-ref -q --short HEAD` |
| In-progress / sparse markers | `rev-parse --git-path MERGE_HEAD --git-path rebase-merge --git-path rebase-apply --git-path CHERRY_PICK_HEAD --git-path REVERT_HEAD --git-path BISECT_LOG --git-path info/sparse-checkout` (then `lstat` only) |
| Provenance, untracked, unmerged, index identity | `status --porcelain=v2 -z --untracked-files=all --no-renames --ignore-submodules=dirty` |
| Net HEAD → working tree, renames/copies | `diff-index --raw -z --no-abbrev --find-renames --find-copies --no-ext-diff --no-textconv --ignore-submodules=dirty HEAD --` |
| Baseline content | `cat-file -s <oid>`, `cat-file blob <oid>` (no filters, no textconv) |
| Tracked-but-ignored check | `check-ignore --no-index --stdin -z` (paths NUL-delimited on stdin) |
| Filter-driver enumeration (for neutralization) | `config -z --get-regexp ^filter\.` — the only permitted form of `config` |
| Hidden index flags | `ls-files -z -v` — the only permitted form of `ls-files` |
| Compatibility probe | `version` (with all hardening options) — the only permitted form |

Allowlist (enforced in the runner): `rev-parse`, `symbolic-ref`, `status`, `diff-index`, `cat-file`, `check-ignore`, and — each restricted to exactly one argument list — `config`, `ls-files`, `version`. Everything else — including every mutating command (`add`, `commit`, `push`, `pull`, `fetch`, `stash`, `reset`, `restore`, `checkout`, `switch`, `clean`, `rebase`, `merge`, `gc`, `update-index`, `config`, …) — is rejected before a process is spawned.

### 4.2 Hardening applied to every call

`--no-pager`, `--no-optional-locks`, `--no-lazy-fetch`, `-c core.fsmonitor=false`, `-c core.untrackedCache=false`, `-c core.quotePath=false`, `-c core.attributesFile=<null device>`, `-c diff.external=`, `-c protocol.allow=never`, `-c status.submoduleSummary=false`, `-c submodule.recurse=false`; environment `GIT_NO_LAZY_FETCH=1`, `GIT_ATTR_NOSYSTEM=1`. `status`/`diff-index` additionally **require** (a) `--attr-source=<empty tree>` (SHA-1 `4b825dc…` / SHA-256 `6ef19b4…`) and (b) `-c filter.<name>.clean= -c filter.<name>.smudge= -c filter.<name>.process= -c filter.<name>.required=false` for **every** filter driver found in the repository's effective configuration. Because the drivers themselves are disabled, no attribute source — in-tree `.gitattributes`, `.git/info/attributes`, `core.attributesFile`, system attributes — can execute a filter command. A driver name that cannot be expressed safely as a `-c` key (contains `=`, newline or NUL) fails the scan. Forbidden options before `--`: `--output`, `--ext-diff`, `--textconv`, `--exec-path`, `--upload-pack`, `--receive-pack`, `--open-files-in-pager`, `--paginate`, `--git-dir`, `--work-tree`, `--namespace`, `--super-prefix`, `--config-env`, `-c`, `-C`, `-O`; NUL bytes rejected. Environment: allowlist only (`PATH`, `HOME`, temp dirs, Windows system vars) plus `GIT_OPTIONAL_LOCKS=0`, `GIT_TERMINAL_PROMPT=0`, `GIT_PAGER=cat`, `PAGER=cat`, `LC_ALL=C` — inherited `GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE`, `GIT_CONFIG_*` etc. are dropped. Limits: timeout (default 15 s, SIGKILL) and output cap (default 32 MiB); exceeding either fails closed.

### 4.3 Evidence gathered in PHASE 02 (Git 2.54.0, macOS)

| Observation | Consequence |
|---|---|
| Plain `git status` ran a configured clean filter **and** fsmonitor | Never run Git unhardened |
| `-c core.fsmonitor=false` stopped fsmonitor; the clean filter still ran | Attributes must be disabled too |
| With `--attr-source=<empty tree>` no filter ran | Required for `status`/`diff-index` |
| Porcelain `git diff HEAD` **rewrote `.git/index`** (same bytes, new mtime) even with `--no-optional-locks` and `GIT_OPTIONAL_LOCKS=0`; `diff-index` and `status` did not | Use plumbing `diff-index`; porcelain `diff` is not allowlisted |
| `check-ignore -z` requires `--stdin` | Runner supports stdin input |
| **Hardening review:** `--attr-source=<empty tree>` did **not** stop a clean filter named in `.git/info/attributes` or in a `core.attributesFile` | Confirmed defect in the first PHASE 02 build; closed by neutralizing every configured filter driver plus `core.attributesFile=<null device>` and `GIT_ATTR_NOSYSTEM=1` (tests with marker-file hooks, plus controls proving the bypass under `--attr-source` alone) |
| **Hardening review:** in a partial clone, a plain `cat-file` of a missing blob **lazily fetched** it from the promisor remote | Confirmed defect; closed by `--no-lazy-fetch`, `GIT_NO_LAZY_FETCH=1` and `protocol.allow=never` — the call now fails closed and the object stays missing (test) |
| `assume-unchanged` / `skip-worktree` entries hide real modifications from **both** `status` and `diff-index`; `ls-files -v` reveals them | Scan blocks (`HIDDEN_INDEX_FLAGS`) when a flagged path is eligible; flags are never cleared |
| With `core.autocrlf=true`, a CRLF working copy of an LF blob was reported modified | Never omitted; appears as raw changed ranges (§7) |

Remaining limitations: Git still reads the developer's global and system configuration — values that execute commands are neutralised where a mechanism exists (fsmonitor, external diff, pager, all filter drivers, remote protocols); hooks are not triggered because no index or ref is written. Other configuration may change *what* Git reports (e.g. `core.autocrlf`, `core.ignoreCase`) without executing anything. With in-tree attributes disabled, `eol`/`text` normalisation from `.gitattributes` does not apply, which can surface extra (conservative) "modified" entries. Clean-filtered content (e.g. Git LFS text files) is compared as raw working-tree bytes against the stored blob (pointer), so such files can appear fully changed — conservative inclusion, never omission.

### 4.4 Minimum Git version and required features (OD-032)

| Item | Decision |
|---|---|
| Minimum supported version | **2.54.0** — the lowest version on which the hardening has been verified |
| Tested versions | 2.54.0 (Apple Git-157, macOS arm64) only |
| Required features | `--attr-source`, `--no-lazy-fetch`, `--no-optional-locks`, `-c` overrides used above, `status --porcelain=v2 -z`, `diff-index --raw -z --find-renames --find-copies`, `check-ignore --stdin -z`, `ls-files -z -v`, `rev-parse --show-object-format --git-path` |
| Enforcement | Before the first Git call, the runner executes `git version` **with every global hardening option**; an unknown option (exit 129), an unparseable version or a version below the minimum makes every call fail with `GIT_UNSUPPORTED` |
| Fallback | None — the runner never retries with weaker options |
| Windows / Linux | Not verified; the minimum and the probe apply unchanged. `O_NOFOLLOW` is unavailable on Windows (see §14) |

Lowering the minimum requires running the PHASE 02 test suite (including the hostile-configuration tests) on that Git version and recording it here.

## 5. Repository states (REQ-GIT-004)

| State | Result |
|---|---|
| Clean / normal changes | Scope created |
| Detached HEAD | Supported, reported |
| Linked worktree | Supported; `worktreeKind: "linked"`, warning added |
| No valid HEAD | `BLOCKED: NO_HEAD` |
| Unmerged entries / merge conflict | `BLOCKED: UNMERGED_ENTRIES` (or `OPERATION_IN_PROGRESS`) |
| Merge, rebase, am, cherry-pick, revert, bisect in progress | `BLOCKED: OPERATION_IN_PROGRESS` |
| Sparse checkout (`info/sparse-checkout` present) | `BLOCKED: SPARSE_CHECKOUT_UNSUPPORTED` (OD-035) |
| `assume-unchanged` / `skip-worktree` on an eligible path | `BLOCKED: HIDDEN_INDEX_FLAGS` (changes would be invisible; flags never cleared) |
| Same flags only on non-eligible paths (secrets, lockfiles, excluded dirs, unsupported types) | Scope created with a warning; those paths are not inspected |
| Git below 2.54.0 or lacking a required option | `BLOCKED: GIT_UNSUPPORTED` |
| Partial clone with missing objects | Missing objects are never fetched; a needed missing object fails the scan (`GIT_FAILURE`) |
| Repository changes during collection | One bounded retry; then `BLOCKED: INCONSISTENT_STATE` |
| Git missing / failing / timeout | `BLOCKED: GIT_UNAVAILABLE` / `GIT_FAILURE` |
| Limits exceeded | `BLOCKED: LIMIT_EXCEEDED` (no partial scope) |
| Bare repository, non-Git directory, MCP install dir, home dir, filesystem root, outside `allowedRoots` | Rejected by workspace resolution before scanning |

A blocked scan never creates a scope. The MCP never repairs Git state.

## 6. Changed-file classification and eligibility (REQ-GIT-005, REQ-GIT-012)

Each current path appears **exactly once** in the inventory. Provenance (`staged`, `unstaged`, `untracked`) is recorded per file and never duplicates entries.

| Classification | Meaning | Eligible? |
|---|---|---|
| `modified` | Tracked, content differs from HEAD | Yes (changed ranges vs HEAD) |
| `added` | New index entry (`git add`) | Yes (whole file) |
| `untracked` | Non-ignored untracked file | Yes (whole file) |
| `renamed` | Git-detected rename (`diff-index --find-renames`) | Yes, ranges vs the **original** baseline path; pure (identical) renames excluded `PURE_RENAME` |
| `copied` | Git-detected copy (`--find-copies`, source must itself be modified) | Yes — a copy is a **new path / UI context**: `ranges` cover the whole file; `copySource {path, blobOid, sha256, rangesVsSource, precision}` keeps the comparison with the source as evidence for PHASE 04, which decides occurrence novelty. Copy-source comparison never excludes new occurrences. |
| `recreated` | Deleted from the index, recreated in the working tree | Yes, ranges vs HEAD content of that path |
| `deleted` | Gone from the working tree | Never (`DELETED`) |
| `index-only` | Index differs, working tree equals HEAD | Never (`NO_NET_CHANGE`) |
| `type-changed` | e.g. file ↔ symlink | Never (`TYPE_CHANGE`) |

**Moves without `git mv` (OD-034).** Untracked files are compared with deleted eligible files using a bounded line-multiset similarity (Dice over non-blank, right-trimmed lines, repeated lines counted with multiplicity), at most 2,500 pairs:

| Situation | Result |
|---|---|
| Identical bytes, one source ↔ one destination | `PURE_RENAME` (excluded); source `DELETED` with detail `moved to …` |
| Exactly one source ≥ 30 % similar, that source ≥ 30 % similar to no other destination, similarity ≥ 60 % | `renamed`, `renameDetection: "untracked-similarity"`, baseline = original path, ranges only for the edits |
| Any other plausible correspondence (several sources ≥ 30 %, one source shared by several destinations, similarity 30–60 %, identical content shared) | `AMBIGUOUS_RENAME` — excluded, **never** treated as a whole-file addition |
| No deleted file ≥ 30 % similar | Genuinely new `untracked` file (whole file) |
| Analysis impossible (pair bound exceeded, a deleted candidate too large to compare) | Every untracked destination → `AMBIGUOUS_RENAME` with the reason |

Thresholds and the pair bound are constants in `scope-engine.ts`. Copies of files that still exist (source not deleted) are intentionally not matched: they are new UI contexts.

Exclusion reasons (machine-readable, checked **before** any content is read where path-based): `UNSAFE_PATH`, `UNSUPPORTED_PATH_ENCODING`, `NESTED_REPOSITORY`, `SUBMODULE`, `SYMLINK`, `NOT_REGULAR_FILE`, `TYPE_CHANGE`, `EXCLUDED_DIRECTORY`, `SECRET_OR_CREDENTIAL_FILE`, `LOCKFILE`, `MINIFIED_OR_GENERATED`, `UNSUPPORTED_FILE_TYPE`, `TRACKED_BUT_IGNORED`, `BINARY`, `UNSUPPORTED_ENCODING`, `BASELINE_UNSUPPORTED_ENCODING`, `FILE_TOO_LARGE`, `MODE_ONLY_CHANGE`, `CONTENT_UNCHANGED`, `NO_NET_CHANGE`, `PURE_RENAME`, `AMBIGUOUS_RENAME`, `RANGES_UNRESOLVED`, `DELETED`, `NARROWED_OUT`. Exclusions may carry a human-readable `detail`.

Eligibility policy (configurable, `scope.*`): source extensions `.html .htm .js .jsx .ts .tsx .vue .svelte` (scope analysis; extraction adapters exist for `.html`/`.htm` (PHASE 04) and `.vue` (PHASE 04.1) only — BLK-008); excluded directories `node_modules .git dist build coverage .next .nuxt .output .svelte-kit .angular .turbo .cache .vercel`; secret/credential names (`.env*`, `.npmrc`, `.netrc`, `id_*`, `credentials*`, `secret(s)*`, `*.pem *.key *.p12 *.pfx *.jks *.keystore *.crt …`); lockfiles; `*.min.*`, `*.bundle.*`, `*.chunk.*`, `*.map`. Ignored untracked files are never enumerated (Git omits them). **Tracked files matching ignore rules are excluded** (`TRACKED_BUT_IGNORED`). This is an intentional localization policy approved by the owner (OD-033): Git itself still tracks such files; the MCP simply does not treat paths matched by the repository's ignore rules as localization targets, because they usually hold generated output.

## 7. Source model and changed-range engine (ADR-034)

Per eligible file the snapshot keeps: current path, baseline path, baseline commit (snapshot-level), baseline blob OID, SHA-256 of raw baseline and current bytes, size, line count, encoding (`utf-8`), BOM, EOL style (`lf`/`crlf`/`mixed`/`none`), final newline, provenance, ranges.

- **Hashing:** SHA-256 over raw bytes, never over normalised text.
- **Decoding:** strict UTF-8; a UTF-8 BOM is recorded and excluded from the decoded text. Invalid UTF-8 → `UNSUPPORTED_ENCODING`; NUL byte → `BINARY`.
- **Lines:** split after `\n`, terminators kept (`\r\n` stays part of the line); a last line without newline is a line. Comparison includes terminators, so an EOL-only change is a change (raw evidence).
- **Diff:** own deterministic Myers diff (common prefix/suffix trimmed, O((N+M)·D) time, O(D²) memory). Git's diff output is not parsed, so diff configuration cannot change ranges.
- **Coarse results are never trusted (contract for PHASE 04/08):** if the edit distance exceeds `scope.maxEditDistance` (default 2000), exact ranges cannot be established and the file is **excluded** as `RANGES_UNRESOLVED` (with detail). Every eligible file has `precision: "exact"`. PHASE 04 and PHASE 08 must consume only `files[].ranges` of a revalidated scope; excluded files — including `RANGES_UNRESOLVED` and `AMBIGUOUS_RENAME` — are never extraction or replacement targets, and narrowing can never bring them back. A coarse comparison may only appear as diagnostic evidence (`copySource.precision`).
- **Coordinates:** zero-based, half-open. `ranges[]`: `{kind: "added"|"modified", startLine, endLine, startOffset, endOffset, baseStartLine, baseEndLine}` — offsets are UTF-16 code units into the decoded current text (BOM excluded), matching JavaScript/TypeScript parser offsets. `deletions[]`: deletion-only hunks `{baseStartLine, baseEndLine, atCurrentLine}` — **never** eligible current ranges. Unchanged context lines are never inside a range. New files: one `added` range covering the file (`wholeFile: true`); empty new files have no ranges. Human-readable text uses 1-based inclusive lines.
- **Semantic limitation:** a line diff cannot tell whether a text occurrence is new. Formatting-only edits, moved lines and reordered identical text produce changed ranges without producing localization candidates; copying `<button>Keşfet</button>` into a new block yields a range covering only the new lines. Deciding occurrence novelty is §8 (PHASE 04).

## 8. Occurrence-level eligibility — PHASE 04 responsibility (REQ-GIT-005…007, REQ-GIT-011)

PHASE 02 stops at file and line-range evidence. PHASE 04 implements the rules below for the standard HTML adapter (`EXTRACTION_POLICY.md` §7–§8); it adds the read-only `cat-file <headOid>:<path>` form (already allowlisted `cat-file`, no filters/textconv) to read baselines of deleted and narrowed-out files as move evidence, and no new Git subcommand.

A changed file does **not** make all of its text eligible.

### 8.1 Inputs per file

- Baseline text nodes `B` and current text nodes `C`, both produced by the same framework adapter (`ARCHITECTURE.md` §4.5). Each node has `kind`, exact `range`, `raw` text and `normalized` text (framework whitespace semantics applied; e.g. JSX whitespace collapsing).
- Changed line ranges `H` in the current file (§7, `ranges` of each scope file).
- If either side fails to parse → the file yields **no** candidates and is reported as `manual-review: parse-failed`.

### 8.2 Candidate rule — occurrence-aware correspondence (COR-001, ADR-018)

> **Correction (PHASE 01, COR-001):** the PHASE 00 rule "eligible only when the string value has positive excess over `HEAD`" (ADR-005) is **rejected**. String-value equality cannot identify new UI. Example: `HEAD` has one `<button>Keşfet</button>`; the working tree keeps it and adds a second `<button>Keşfet</button>` inside a new `<div className="new-campaign">`. The second button is eligible; the first is not.

Eligibility is decided per **occurrence** by establishing a correspondence between baseline nodes `B` and current nodes `C`:

1. **Signature per node:** node kind (JSX text, attribute name, call site), normalized text, structural path (ancestor element/component chain, sibling index among same-kind siblings), enclosing component/function name, and the relative occurrence index of the same normalized text within that structural parent.
2. **Anchor matching:** current nodes outside the changed ranges `H` are matched to their baseline counterparts by position mapping through the diff (unchanged regions map 1:1). These are never candidates.
3. **Structural matching inside `H`:** remaining current nodes are matched to remaining baseline nodes by signature, strongest first (same text + same structural path + same component → same occurrence, possibly reformatted or moved within its parent). Matched nodes are not candidates.
4. **Unmatched current nodes** are new occurrences → candidates, provided their structural parent or position is itself new or changed (i.e. they did not merely move).
5. **Move vs. copy:** if an unmatched current node has an unmatched baseline node with identical normalized text (the original disappeared from its old place), it is treated as a **move** → not a candidate (`excluded: moved`). If the baseline counterpart is still present and matched in its original place, the new node is a **copy into a new location** → candidate.
6. **Ambiguity:** when more than one correspondence is equally plausible (e.g. several identical siblings reordered and one added), all affected occurrences become `manual-review: ambiguous-correspondence`; none are auto-replaced.

Implementation of this algorithm belongs to PHASE 04 and is validated against fixtures; the steps above define the required behavior, not a finished design.

### 8.3 Whitespace, formatting and moves

| Situation | Outcome | Mechanism |
|---|---|---|
| Whitespace-only change in a text | Not a candidate | Normalized values equal; node matched. |
| Formatting-only change (re-indentation, line wrapping, attribute reordering) | Not a candidate | Structural signature unchanged; node matched. |
| Text moved within the same file (original disappears) | Not a candidate | Step 5 (move). |
| Copy of an existing text into a new UI location (original stays) | **Candidate** (only the new occurrence) | Step 5 (copy). |
| Text moved from one in-scope file to another (incl. untracked copies of deleted files) | Excluded by default as `probable-move` | Unmatched baseline occurrence in one file and unmatched current occurrence in another (OD-014). |
| Genuine text modification (`"Sepete Ekle"` → `"Hemen Sepete Ekle"`) | Candidate | Same structural position, changed text. |
| Text already wrapped in a localization call | Not a candidate | Adapter exclusion (REQ-EXT-004). |
| Correspondence not reliably determinable | Manual review | Step 6. |

### 8.4 Narrowing during review (COR-003)

The developer may exclude changed files and individual candidates in review. Exclusion only narrows the locked scope. Necessary i18n imports/hooks may be added only inside already eligible files and only as part of the approved patch.

**PHASE 08 implementation of this exception** (`REPLACEMENT_POLICY.md` §5): it covers exactly one `const { t } = useI18n()` and, without established auto-import, one `import { useI18n } from 'vue-i18n'` inside the EXISTING `<script setup>` of an eligible file, as separately listed edits (`insideChangedRange: false` when outside the changed ranges). Every occurrence edit stays inside one authorized range; converting a static attribute into a binding needs the whole attribute inside one range, otherwise the candidate is blocked (never widened). Nothing else outside changed ranges is ever edited.

## 9. Scope snapshot (REQ-GIT-008, ADR-035)

Server-owned, deep-frozen, bounded in memory (default 16 scopes, 30-minute TTL, oldest evicted first). Never persisted; no repository source is logged.

```
ScopeSnapshot {
  schemaVersion: 1
  scopeId                 random UUID v4 — identity of this object
  rootScopeId, parentScopeId
  createdAt, expiresAt
  repository  { root, commonDir, worktreeKind, objectFormat }
  baseline    { mode: "WORKING_TREE_VS_HEAD", headOid, branch | null, detached }
  indexIdentity           SHA-256 over HEAD + (path, index mode, index OID) of every changed index entry
  inventory[] { path, classification }      every changed path, sorted
  files[]     eligible files (§7)
  excluded[]  { path, baselinePath, classification, reason }
  warnings[]
  narrowing   null | { parentFingerprint, removedPaths[] }
  fingerprint             SHA-256 of canonical JSON (sorted keys) of schemaVersion, repository, baseline,
                          indexIdentity, inventory, files, excluded, narrowing — no IDs, no timestamps
}
```

`scopeId` identifies a stored object; `fingerprint` identifies the evidence (identical evidence ⇒ identical fingerprint). The fingerprint protects scope identity only; it is not the PHASE 06 execution-plan hash. Callers can only reference scopes by ID; no tool accepts a caller-built snapshot or caller-supplied ranges. There is no "latest scope" lookup.

## 10. Consistency during collection

A scan reads repository state, status, `diff-index`, blobs and files, then re-reads HEAD, branch and the raw status bytes and re-hashes every eligible file. Any difference ⇒ one more attempt; still different ⇒ `INCONSISTENT_STATE`, no scope. A sequence of reads is not an atomic filesystem snapshot; this check detects changes during the scan but cannot exclude a change that happens and is reverted between reads. No background monitoring, no unbounded retry.

## 11. Revalidation (REQ-GIT-009)

`localization_validate_git_scope` re-resolves the repository root (same canonical root, same workspace checks), performs a fresh read-only collection and compares:

| Reason | Trigger |
|---|---|
| `REPOSITORY_IDENTITY_CHANGED` | root or common directory differs / no longer resolves |
| `HEAD_CHANGED`, `BRANCH_CHANGED` | commit or branch differs |
| `INDEX_CHANGED` | staged state differs (even if the working tree is identical) |
| `INVENTORY_CHANGED` | any changed path added, removed or reclassified (whole inventory, also for narrowed scopes) |
| `FILE_CONTENT_CHANGED` | a scope file's bytes differ |
| `FILE_NO_LONGER_ELIGIBLE` | a scope file is missing or now excluded (e.g. replaced by a symlink) |
| `INTEGRITY_FAILURE` | stored snapshot no longer matches its own fingerprint |
| `UNSAFE_STATE`, `SCAN_FAILED` | fresh collection blocked |

Statuses: `VALID`, `STALE`, `EXPIRED`, `UNKNOWN_SCOPE`, `REPOSITORY_UNAVAILABLE`, `UNSAFE_REPOSITORY_STATE`, `VALIDATION_FAILED`. A snapshot is never updated. **Invalidation is sticky per scope family** (root scope + narrowed descendants): once any member is observed `STALE`, `UNSAFE_REPOSITORY_STATE`, `REPOSITORY_UNAVAILABLE` or fails integrity, every member reports `STALE` with `PREVIOUSLY_INVALIDATED` — even if the repository later returns to the captured state. Only transient `VALIDATION_FAILED` (e.g. a Git timeout) is not sticky. A new scan creates a new family. Any future approval bound to a stale scope is invalid. `VALID` is diagnostic, never authorization.

## 12. Narrowing (REQ-GIT-012, COR-003)

`localization_narrow_git_scope` takes `keepPaths` **or** `removePaths`; every path must already be an eligible file of the parent (otherwise `SCOPE_EXPANSION_REJECTED` — unknown, excluded, absolute or traversal paths included). The parent must revalidate as `VALID` (`SCOPE_STALE` otherwise). The child keeps the parent's baseline, file entries and ranges byte-for-byte, adds removed files as `NARROWED_OUT` exclusions, records `parentScopeId`, `rootScopeId` and the parent fingerprint, and gets its own ID and fingerprint. Empty or no-op narrowing is rejected. Candidate-level narrowing waits for PHASE 04 candidate identities.

## 13. Resource limits (`scope.*` config)

| Limit | Default | When exceeded |
|---|---|---|
| `maxChangedFiles` | 2000 | `LIMIT_EXCEEDED`, no scope |
| `maxFileBytes` | 1 MiB | file excluded `FILE_TOO_LARGE` (explicit) |
| `maxTotalBytes` | 32 MiB | `LIMIT_EXCEEDED`, no scope |
| `maxEditDistance` | 2000 lines | range reported `coarse` + warning |
| `gitTimeoutMs` / `maxGitOutputBytes` | 15 s / 32 MiB | `GIT_FAILURE` / `LIMIT_EXCEEDED` |
| `maxScopes` / `ttlMs` | 16 / 30 min | oldest evicted / `EXPIRED` |
| `maxConcurrentOperations` | 2 | `SCOPE_BUSY` (retryable) |
| `maxResponseFiles` | 200 | response lists truncated with explicit `…Truncated: true`, `totals {files, excluded, returnedFiles, returnedExcluded}` and `inventoryComplete: true`; the stored scope is always complete and future phases consume it by `scopeId`, never from a response |

## 14. Known limitations (PHASE 02)

- Moves without `git mv` are matched only within the bounds of §6 (similarity thresholds, 2,500 pairs); anything uncertain is excluded as `AMBIGUOUS_RENAME`, which can exclude a genuinely new file that happens to resemble a deleted one.
- Copy detection (`copySource`) only finds tracked copies whose source file is also modified (`--find-copies` without `--find-copies-harder`, for performance). Undetected copies are still eligible as whole new files; only the copy provenance is missing for PHASE 04.
- Sparse checkout and eligible paths flagged `assume-unchanged`/`skip-worktree` are rejected rather than supported.
- Only Git 2.54.0 on macOS has been verified.
- Submodule pointer changes are reported as `SUBMODULE` exclusions; submodule contents are never inspected.
- Non-UTF-8 source encodings are excluded.
- Filesystem races: `O_NOFOLLOW`/`O_NONBLOCK` and inode checks are used where the platform offers them; on platforms without `O_NOFOLLOW` (Windows) only `lstat` checks apply. Races are detected by identity checks, consistency re-reads and revalidation, not prevented against a malicious local process with write access.
- MCP roots: Cursor 3.31.11 returned an error for `roots/list` in an owner observation; scans rely on `workspacePath`/`LOCALIZATION_MCP_WORKSPACE` in that case (agreement still required).

## 15. Branch comparison mode [FUTURE]

If ever introduced: explicit opt-in, explicit base ref bound into the snapshot, merge-base computed read-only, no fetch, and the same §6–§8 rules. Not implemented.
