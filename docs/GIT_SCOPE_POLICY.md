# Git Scope Policy — Localization MCP

| Field | Value |
|---|---|
| Document status | Scope semantics **[OWNER]** (REQ-GIT-*), corrected per COR-001/COR-003 in PHASE 01; commands and algorithms **[PROVISIONAL]** until validated by PHASE 02/04 tests |
| Last updated | 2026-12-03 |

## 1. Purpose

Define exactly which files and which text nodes the MCP may treat as localization candidates, how that scope is locked, and how it is revalidated before any mutation. This policy enforces INV-003 (no out-of-scope modification) and INV-012 (no Git mutation).

## 2. Scope modes

| Mode | Definition | Status |
|---|---|---|
| `working-tree` (default) | Net difference between the `HEAD` commit and the current working tree contents, for tracked files, plus non-ignored untracked files. Staged, unstaged and mixed states collapse into one net comparison. | [OWNER] — implemented in PHASE 02 |
| `branch-compare` | Explicit opt-in comparison against a named base ref (e.g. merge-base with `main`). Never the default; requires its own review of semantics. | [FUTURE] — not in current roadmap |

"Net" means: what the developer's files look like **now** compared to `HEAD`. Consequences:

- Staged change later reverted in the working tree → no net change → not in scope.
- Change staged and then further modified → only the final working-tree content matters.
- Committed changes on the current branch → identical in `HEAD` and working tree → not in scope.

## 3. Git execution rules

All Git calls go through one runner (`ARCHITECTURE.md` §4.2):

- `child_process.execFile("git", args, { cwd: <canonical root>, shell: false })` — never a shell, never string interpolation.
- Allowlisted subcommands only: `rev-parse`, `symbolic-ref`, `diff`, `ls-files`, `ls-tree`, `cat-file`, `status` (read-only forms). Anything else is a programming error. **PHASE 01 implementation (`src/git/git-runner.ts`) allows only `rev-parse` and `symbolic-ref`**; PHASE 02 extends the list deliberately, with tests.
- Global flags on every call: `--no-optional-locks`, `-c core.quotePath=false`, `-c core.fsmonitor=false`. Diff calls add `--no-ext-diff --no-textconv --no-color`.
- Environment: minimal allowlisted environment; explicitly unset `GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE`, `GIT_OBJECT_DIRECTORY`, `GIT_CEILING_DIRECTORIES` from the inherited environment; set `GIT_OPTIONAL_LOCKS=0`, `GIT_TERMINAL_PROMPT=0`, `GIT_PAGER=cat`, `LC_ALL=C`.
- Path arguments always follow `--`. Paths containing NUL, newline or other control characters are rejected and reported.
- Output parsed in `-z` (NUL-separated) form where available.
- Timeouts and output-size limits on every call.

**Never executed** (INV-012): `commit`, `push`, `pull`, `fetch`, `stash`, `reset`, `checkout`, `switch`, `restore`, `clean`, `rebase`, `merge`, `cherry-pick`, `add`, `rm`, `mv`, `update-index`, `apply --index`, `config` writes, `gc`, hooks. `--no-optional-locks` prevents `diff`/`status` from refreshing and rewriting `.git/index`, so the index file is byte-identical after a run (AC-006).

### 3.1 Scope computation

1. Preconditions (§4.1) pass.
2. Tracked net changes: `git diff HEAD --name-status -z -M --no-ext-diff --no-textconv` → statuses `A`, `M`, `D`, `R<score>`, `T`, `U`.
3. Untracked non-ignored files: `git ls-files --others --exclude-standard -z`.
4. Union of (2) and (3) by path. No path can appear twice because (2) covers index-known paths and (3) covers paths unknown to the index. Staged and unstaged diffs are **never** concatenated (REQ-GIT-002).
5. Baseline content for `M`/`T`/`R`: blob OID from `git ls-tree -z HEAD -- <path>` (old path for renames), content from `git cat-file blob <oid>`.
6. Current content: read from the working tree via the path guard (`SECURITY_POLICY.md` §4.1).
7. Changed line ranges in current content: `git diff HEAD -U0 --no-ext-diff --no-textconv -- <path>` hunk headers (tracked) or whole file (untracked/added).

## 4. File-level eligibility

### 4.1 Session preconditions (session refuses to start if any fails)

| Condition | Detection | Result |
|---|---|---|
| Not a Git working tree / bare repository | `rev-parse --is-inside-work-tree`, `--is-bare-repository` | Reject |
| No valid `HEAD` (unborn branch, empty repo) | `rev-parse --verify -q HEAD` fails | Reject — baseline undefined; treating every file as new would exceed the developer's changes |
| Merge, rebase, cherry-pick, revert or bisect in progress | `rev-parse --git-path` for `MERGE_HEAD`, `rebase-merge`, `rebase-apply`, `CHERRY_PICK_HEAD`, `REVERT_HEAD`, `BISECT_LOG` | Reject |
| Unmerged index entries | `U` status or `ls-files -u` non-empty | Reject |
| Empty scope | No eligible files after classification | Session completes with "nothing to localize"; no further steps |

### 4.2 Per-file classification

| Case | Eligible for candidates | Notes |
|---|---|---|
| Modified (`M`) | Yes | Text-level rules apply (§5). |
| Added, staged (`A`) | Yes | Baseline empty; all eligible text nodes are candidates subject to cross-file move check (§5.3, OD-017). |
| Untracked, non-ignored | Yes | Same as added. |
| Renamed (`R`) | Yes, at the new path | Baseline is `HEAD` content at the old path; only new/modified texts are candidates. The old path is never written. |
| Type change (`T`, e.g. file ↔ symlink) | No | Reported. |
| Deleted (`D`) | No | Baseline texts contribute to cross-file move detection only. |
| Ignored (`.gitignore`, `info/exclude`) | No | Never listed; never read for candidates. |
| Binary (NUL byte in first 8 KiB, or non-decodable as UTF-8) | No | Reported as unsupported. |
| Unsupported extension (no adapter) | No | Reported with the adapter list. |
| Symlink (in working tree) | No | Never followed; reported. |
| Submodule (gitlink) | No | A submodule is a different repository (REQ-WS-006). |
| Path outside canonical root after resolution | No | Security violation; session fails (`SECURITY_POLICY.md` §4.1). |
| File larger than configured limit (provisional 1 MiB) | No | Reported. |
| Generated/vendored paths (adapter/profile exclusions) | No | Reported. |
| Changed again after snapshot (concurrent edit) | Not mutable | Detected by hash revalidation (§7). |

## 5. Text-level eligibility (REQ-GIT-005…007)

A changed file does **not** make all of its text eligible.

### 5.1 Inputs per file

- Baseline text nodes `B` and current text nodes `C`, both produced by the same framework adapter (`ARCHITECTURE.md` §4.5). Each node has `kind`, exact `range`, `raw` text and `normalized` text (framework whitespace semantics applied; e.g. JSX whitespace collapsing).
- Changed line ranges `H` in the current file (§3.1 step 7).
- If either side fails to parse → the file yields **no** candidates and is reported as `manual-review: parse-failed`.

### 5.2 Candidate rule — occurrence-aware correspondence (COR-001, ADR-018)

> **Correction (PHASE 01, COR-001):** the PHASE 00 rule "eligible only when the string value has positive excess over `HEAD`" (ADR-005) is **rejected**. String-value equality cannot identify new UI. Example: `HEAD` has one `<button>Keşfet</button>`; the working tree keeps it and adds a second `<button>Keşfet</button>` inside a new `<div className="new-campaign">`. The second button is eligible; the first is not.

Eligibility is decided per **occurrence** by establishing a correspondence between baseline nodes `B` and current nodes `C`:

1. **Signature per node:** node kind (JSX text, attribute name, call site), normalized text, structural path (ancestor element/component chain, sibling index among same-kind siblings), enclosing component/function name, and the relative occurrence index of the same normalized text within that structural parent.
2. **Anchor matching:** current nodes outside the changed ranges `H` are matched to their baseline counterparts by position mapping through the diff (unchanged regions map 1:1). These are never candidates.
3. **Structural matching inside `H`:** remaining current nodes are matched to remaining baseline nodes by signature, strongest first (same text + same structural path + same component → same occurrence, possibly reformatted or moved within its parent). Matched nodes are not candidates.
4. **Unmatched current nodes** are new occurrences → candidates, provided their structural parent or position is itself new or changed (i.e. they did not merely move).
5. **Move vs. copy:** if an unmatched current node has an unmatched baseline node with identical normalized text (the original disappeared from its old place), it is treated as a **move** → not a candidate (`excluded: moved`). If the baseline counterpart is still present and matched in its original place, the new node is a **copy into a new location** → candidate.
6. **Ambiguity:** when more than one correspondence is equally plausible (e.g. several identical siblings reordered and one added), all affected occurrences become `manual-review: ambiguous-correspondence`; none are auto-replaced.

Implementation of this algorithm belongs to PHASE 04 and is validated against fixtures; the steps above define the required behavior, not a finished design.

### 5.3 Whitespace, formatting and moves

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

### 5.4 Narrowing during review (COR-003)

The developer may exclude changed files and individual candidates in review. Exclusion only narrows the locked scope. Necessary i18n imports/hooks may be added only inside already eligible files and only as part of the approved patch.

## 6. Scope snapshot (REQ-GIT-008)

Captured once at `SCOPE_LOCKED`, immutable afterwards:

```
ScopeSnapshot {
  repository: { root, repoId, branch | "detached", headOid }
  capturedAt
  mode: "working-tree"
  files: [{
    relPath, oldRelPath?, status,                // A | M | R | untracked
    baselineBlobOid?, baselineSha256?,
    currentSha256, size, encoding, bom, eol,     // eol: "lf" | "crlf" | "mixed"
    changedRanges: [{ startLine, endLine }]
  }]
  excludedFiles: [{ relPath, reason }]
  candidates: [{ candidateId, relPath, range, nodeKind, raw, normalized, rawSha256 }]
  textExclusions: [{ relPath, range, reason }]   // unchanged-occurrence, moved, probable-move, ambiguous-correspondence, unsupported-construct
}
scopeHash = sha256(canonicalJson(ScopeSnapshot without capturedAt))
```

Original source content is not duplicated into the snapshot beyond candidate `raw` texts; the per-file `currentSha256` binds the full content.

## 7. Revalidation (REQ-GIT-009, REQ-REP-006)

Revalidation runs (a) when approval is requested, (b) immediately before API submission, and (c) immediately before each file write. It recomputes:

| Check | Failure effect |
|---|---|
| Canonical root, branch, `HEAD` OID unchanged | Before submission: `INVALIDATED`. After submission: replacement halted → `RECOVERY_REQUIRED`. |
| No merge/rebase/etc. in progress; no unmerged entries | Same as above. |
| Recomputed scope file set equals the snapshot file set | Same as above. |
| Each in-scope file's `currentSha256` equals the snapshot value (for files with approved patches: re-read immediately before writing) | That file's patches are not applied; reported as unresolved; others proceed only if their own checks pass. |
| Each patch's target paths ⊆ snapshot eligible files | Patch rejected; no scope expansion (REQ-REP-006). |

Residual risk: a file could change in the small interval between the final hash check and the write. The write path minimizes this window (read → compare → write in one step under the repository lock) and the post-write verification (`ARCHITECTURE.md` §4.9 step 5) detects mismatches and reports them. This risk is accepted as inherent to editing a live working tree; it is documented, not hidden.

## 8. Branch comparison mode [FUTURE]

If ever introduced: explicit opt-in per session, explicit base ref shown in the review UI and bound into the plan, merge-base computed read-only, and committed content still subject to §5 text-level rules. Not part of PHASE 02.
