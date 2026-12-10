# Decision Log — Localization MCP

| Field | Value |
|---|---|
| Last updated | 2026-12-08 |

## Status values

| Status | Meaning |
|---|---|
| **Owner-mandated** | Directly derived from an explicit owner requirement in the PHASE 00 brief. Recorded as a decision for traceability; changing it requires an owner change request. |
| **Proposed** | Architect's recommendation. **Not approved.** Becomes `Approved` only when the owner approves it (date and approver recorded). |
| **Approved** | Approved by the owner. |
| **Verified** | Backed by executed evidence (named in the entry). Automated evidence never implies Cursor GUI verification. |
| **Blocked** | Approved direction that cannot take effect until a blocker is resolved. |
| **Superseded** | Replaced by a later decision (link). |

The owner conditionally approved PHASE 00 in the PHASE 01 brief (2026-12-03), subject to corrections COR-001…COR-005. Statuses below reflect that approval. **Verified** is used only for decisions backed by executed evidence and states which evidence.

## Decisions

### ADR-001 — Local stdio MCP server in TypeScript
- **Status:** Owner-mandated (INV-001, §4 of brief)
- **Decision:** Node.js + strict TypeScript + pnpm; official MCP TypeScript SDK; stdio transport; no remote hosting or infrastructure.

### ADR-002 — Session-oriented, narrow tool surface with server-side state machine
- **Status:** Approved — owner, PHASE 01 brief, 2026-12-03 (server-owned session model and controlled state machine retained)
- **Context:** The brief requires that tools cannot bypass execution states and that low-level mutation tools are not exposed.
- **Decision:** ~8 model-visible tools and 3 app-only tools operating on a server-held session (`MCP_TOOL_CONTRACTS.md`). Mutation only inside execution tools that obtain approval themselves.
- **Alternatives:** one tool per engine (more flexible, but exposes intermediate states and makes bypass easier); a single monolithic tool (cannot support the agent translation round-trip).

### ADR-003 — Explicit workspace resolution; roots optional; `cwd` never used
- **Status:** Approved — owner, PHASE 01 brief, 2026-12-03 (direction); refined by ADR-023; Cursor behavior pending manual verification
- **Decision:** Agreement-required resolution from tool argument, configured env value and single MCP root (`ARCHITECTURE.md` §4.1); human sees the resolved repository before approval.
- **Context:** Cursor `roots/list` reportedly unsupported (community reports); `process.cwd()` of a stdio server is not the workspace.

### ADR-004 — Net working-tree scope via a single HEAD comparison
- **Status:** Approved — owner, PHASE 01 brief, 2026-12-03 (COR-003 retains working tree vs HEAD as default scope)
- **Decision:** `git diff HEAD --name-status -z -M` + `git ls-files --others --exclude-standard -z`; hardened, read-only Git runner with `--no-optional-locks` (`GIT_SCOPE_POLICY.md` §4).
- **Alternatives:** concatenating `--cached` and unstaged diffs (rejected by the brief: duplicates/reverted candidates); libgit2 bindings (extra native dependency, INV-010).

### ADR-005 — Text-level eligibility by normalized multiset comparison within changed hunks
- **Status:** Superseded by ADR-018 (rejected by owner, COR-001)
- **Decision:** `GIT_SCOPE_POLICY.md` §8: candidates are text nodes whose normalized value has positive excess over the baseline and lie in changed hunks; ambiguity → manual review; cross-file moves excluded by default.
- **Alternatives:** line-diff only (flags reformatted and moved text — violates REQ-GIT-007); full AST tree-diff (complex, fragile; INV-010).

### ADR-006 — Localization Profile; deterministic enforcement only of structured constraints
- **Status:** Approved — owner, PHASE 01 brief, 2026-12-03 (repository-specific rules discovery retained)
- **Decision:** Rules are discovered and excerpted; only structured fields (key regex, translation access pattern) are enforced deterministically; excerpts are shown to agent and human. Missing/ambiguous conventions block replacement for affected candidates.
- **Rationale:** Natural-language rules cannot be reliably compiled; pretending otherwise would give false assurance.

### ADR-007 — Translation via agent-orchestrated structured task, no sampling
- **Status:** Approved — owner, PHASE 01 brief, 2026-12-03 (deterministic validation of AI-generated proposals retained)
- **Decision:** Server issues a task; the Cursor Agent returns `{candidateId, en, key}`; server validates. MCP sampling is not used because Cursor support is unverified.

### ADR-008 — Canonical plan and SHA-256 plan hash bind approval
- **Status:** Approved — owner, PHASE 01 brief, 2026-12-03 (direction); implemented with the payload in PHASE 06 (RM-02)
- **Decision:** Canonical JSON (RFC 8785 JCS or documented equivalent) of the full plan, including payload bytes and file post-image hashes; approval references the hash; plan code (12 hex chars) shown to humans.

### ADR-009 — Two-factor human approval: MCP Apps review + elicitation confirmation; fail closed
- **Status:** Approved — owner, PHASE 01 brief, 2026-12-03 as direction, refined by COR-004 (ARCHITECTURE.md §6.2); **Blocked** by BLK-007 until Cursor confirmation behavior is verified
- **Context:** MCP Apps spec gives no way to distinguish app-originated tool calls from model calls; elicitation responses come from the client UI. Both features have reported reliability issues in Cursor.
- **Decision:** `ARCHITECTURE.md` §6. Text-mode fallback with elicitation only. No trusted channel → no mutation.
- **Alternatives:** Cursor's per-tool "Run" approval (can be auto-approved; confirms agent args, not the plan — rejected as sole factor); typed confirmation code in chat (the agent sees the code — rejected); local loopback browser approval page (viable but adds an HTTP listener and browser step — kept as OD-003 option).

### ADR-010 — Live API writes disabled by default; mock-first development
- **Status:** Owner-mandated (brief §14)
- **Decision:** Live client cannot be constructed until all prerequisites in `API_CONTRACT.md` §5.3 are met and approved. Compiled-in endpoint allowlist; test environment only; redirects refused.

### ADR-011 — Per-key, all-brand verification gate before replacement
- **Status:** Owner-mandated (INV-008, brief §18)

### ADR-012 — Minimal in-place range patching; no formatter or AST reprinting
- **Status:** Approved — owner, PHASE 01 brief, 2026-12-03 (minimal range-based replacement retained)
- **Decision:** Apply precomputed byte-range patches back-to-front after hash revalidation; write in place preserving mode; no temporary files in the target repository; human approves exact post-image.
- **Trade-off:** Atomic temp-file+rename would create transient files in the target repository (scope concern) and replace the inode; in-place write accepts a tiny partial-write risk mitigated by post-write verification and recovery manifest.

### ADR-013 — Local state directory outside the target repository and install directory
- **Status:** Proposed (location OD-016)
- **Decision:** Journals, reservations, locks and recovery manifests in a per-user state directory with 0700/0600 permissions.

### ADR-014 — The MCP never executes repository tooling
- **Status:** Proposed
- **Decision:** No package scripts, formatters, linters, type-checkers or tests from the target repository are run by the MCP; the final report recommends the developer run them.
- **Rationale:** Executing repository code is arbitrary code execution driven by untrusted content, and formatters would rewrite unrelated code (INV-009).

### ADR-015 — Brand registry as a frozen typed constant with composite identity
- **Status:** Owner-mandated (brief §11)

### ADR-016 — MCP SDK line chosen by PHASE 01 spike
- **Status:** Superseded by ADR-019 (decided in PHASE 01)
- **Context:** npm `latest` (2026-12-03): `@modelcontextprotocol/sdk` 1.32.2 (v1 maintenance line) vs `@modelcontextprotocol/server` 2.4.0; `@modelcontextprotocol/ext-apps` 2.x requires the v2 packages, 1.7.x requires sdk ≥ 1.29.
- **Decision:** Resolve OD-001 with evidence from the PHASE 01 spike in Cursor.

### ADR-017 — One new key per candidate by default
- **Status:** Approved — owner, PHASE 01 brief, 2026-12-03 (COR-002; OD-023 resolved)
- **Decision:** Identical Turkish texts at different candidate locations in one plan each get their own new key, per INV-004's "every newly accepted candidate". Grouping requires owner decision.

### ADR-018 — Occurrence-aware candidate detection
- **Status:** Approved — owner, PHASE 01 brief (COR-001). Algorithm details [PROVISIONAL] until PHASE 04 fixtures.
- **Decision:** Eligibility is per occurrence, using structural correspondence between baseline and current nodes (AST identity/kind, parent and component context, changed ranges, relative occurrence); copy-into-new-location is eligible, moves are not, unresolvable correspondence is reported as ambiguous (`GIT_SCOPE_POLICY.md` §8.2, REQ-GIT-011).
- **Supersedes:** ADR-005 (string-value multiset rule), which would miss a copied `<button>Keşfet</button>` in a new UI location.

### ADR-019 — MCP SDK: `@modelcontextprotocol/server` 2.4.0 + `@modelcontextprotocol/ext-apps` 2.0.4 (resolves OD-001)
- **Status:** Verified by automated tests (test client, in-process and compiled stdio). Cursor runtime compatibility pending manual verification.
- **Evidence (2026-12-03):** v2 is GA (2.0.0 published 2026-07-27; 2.4.0 is npm `latest`, not a prerelease). v2 core's latest protocol is `2025-11-25`, identical to the latest protocol in Cursor 3.31.11's bundled client (`@modelcontextprotocol/sdk` 1.25.1). `ext-apps` 2.x (npm `latest` 2.0.4) peers on the v2 packages; its server helpers (`registerAppTool`, `registerAppResource`, `getUiCapability`) work with v2 `McpServer`. Stdio, tools, resources, structured results, client-capability discovery, elicitation and roots are exercised by the test suite.
- **Known forward-compatibility risk:** in v2, push-style `elicitInput`/`listRoots` are deprecated for the 2026-07-28 protocol era (replaced by `inputRequired` multi-round-trip) but remain functional on 2025-era connections such as Cursor's. Tracked as OD-026.
- **Not installed:** the v1 `@modelcontextprotocol/sdk` (no demonstrated need for both generations).

### ADR-020 — ESM, `module: NodeNext`, Node `>=22.12.0`
- **Status:** Verified by build and tests.
- **Rationale:** The v2 SDK is published as ESM-first (`"type": "module"`); Vitest 5 requires Node `^22.12 || ^24 || >=26`; the SDK requires `>=20`. Node 20 is past end of life.

### ADR-021 — TypeScript 6.0.3 pinned
- **Status:** Verified by typecheck and lint.
- **Rationale:** TypeScript `latest` is 7.0.2, but typescript-eslint 8.74.0 (latest) supports `typescript >=4.8.4 <6.1.0`. Pinning 6.0.3 keeps type-aware linting. Revisit when typescript-eslint supports 7.x.

### ADR-022 — Local configuration location and precedence (resolves OD-020)
- **Status:** Verified by unit tests.
- **Decision:** Optional JSON file at `LOCALIZATION_MCP_CONFIG`, else `$XDG_CONFIG_HOME|~/.config/localization-mcp/config.json` (macOS/Linux) or `%APPDATA%\localization-mcp\config.json` (Windows). Precedence: defaults < file < `LOCALIZATION_MCP_LOG_LEVEL` < validated tool inputs (workspace path only). Strict schema (unknown keys rejected). `api.mode` accepts only `"disabled"`; no setting or environment variable enables mutations. Invalid config ⇒ server runs `degraded` and probes fail closed.
- **Note:** `~/.config` was chosen over `~/Library/Application Support` on macOS for a single, visible, portable location; no per-repository config file is required.

### ADR-023 — Workspace identification direction (OD-004)
- **Status:** Approved direction (owner brief §15); implemented at diagnostic level and verified by automated tests; Cursor behavior pending manual verification.
- **Decision:** Sources: `workspacePath` tool argument, `LOCALIZATION_MCP_WORKSPACE` (e.g. from `${workspaceFolder}` if Cursor interpolates it), MCP roots (Cursor 3.31.11 statically implements `roots/list`). All present sources must agree; multi-root without an explicit choice is ambiguous; `process.cwd()` is never used. Canonicalization via `realpath` + `git rev-parse --show-toplevel`; `..` segments, control characters and relative paths rejected; MCP install directory, home directory and filesystem root refused; optional `workspace.allowedRoots` checked against canonical paths (blocks symlink escape). A path is never trusted because the agent supplied it: future phases must show the canonical repository and branch in the human-approved plan (REQ-WS-007).

### ADR-024 — PHASE 01 MCP Apps probe built without a UI framework
- **Status:** Verified by automated tests (HTML parses as a valid ES module; official `App` class intact). Rendering in Cursor not yet verified.
- **Decision:** The probe page inlines the official `App` class from `@modelcontextprotocol/ext-apps/app-with-deps` (its single trailing `export{…}` rewritten to a local binding; build fails closed on any other shape), plus self-contained selection logic serialized from unit-tested functions. No React, bundler, CDN or external resources; CSP left to the host default (no declared domains). Page size ≈ 552 KB. The PHASE 07 review UI technology remains open (OD-028).

### ADR-025 — Capability evidence vocabulary
- **Status:** Verified by automated tests.
- **Decision:** Server-side statuses are `unsupported`, `advertised`, `observed`, `unknown`. `verified` is never set by the server; it is recorded only from manual Cursor observations in `CURSOR_COMPATIBILITY.md`.

### ADR-026 — Refined execution state machine accepted (OD-024)
- **Status:** Approved — owner, PHASE 01 brief, provided no unsafe transitions are introduced. Not implemented in PHASE 01.

### ADR-027 — Roadmap refinements RM-01…RM-03 accepted (OD-025)
- **Status:** Approved — owner, PHASE 01 brief.

### ADR-028 — Session-correlated state fetch for the MCP Apps probe (FIX-001)
- **Status:** Proposed — verified by automated tests (official AppBridge/App harness); Cursor GUI verification pending.
- **Context:** Cursor delivered an initial tool result to the view without usable `structuredContent` (EVIDENCE-003; static S-5).
- **Decision:** `localization_probe_app` creates an in-memory probe session (server-generated UUID v4, 15-minute TTL, at most 32). The ID travels in `structuredContent` and in a server-written text marker. The view uses native structured state when present; otherwise it recovers the ID from the marker and calls the app-only, read-only `localization_probe_app_state` for **that** session. No "latest session" lookup; unknown/expired/malformed IDs fail closed. The page embeds no state. Native delivery, fallback, correlation and readiness are reported separately. The ID is correlation, never authorization.
- **Alternatives rejected:** embedding fixture data (hides a broken path); global latest-session state (cross-instance leakage); Cursor `toolInfo.id`/progress-token equality (undocumented internals).

### ADR-029 — Uniform structured output convention (FIX-003)
- **Status:** Proposed — verified at raw protocol level; Cursor agent receives text only (host behavior).
- **Decision:** Every tool declares an `outputSchema` and returns validated `structuredContent` plus a concise text summary ending with `[structuredContent sent separately: <keys>]`. Text never duplicates the structured payload; agent prose is never parsed as server state.

### ADR-030 — Uninterpolated workspace placeholders are "unavailable", not invalid (FIX-004; refines ADR-023)
- **Status:** Proposed — verified by automated tests.
- **Decision:** A `LOCALIZATION_MCP_WORKSPACE` value containing `${...}` is reported as an unavailable source with an actionable note, never resolved against any directory, and excluded from agreement checks. Any other invalid explicit source still fails closed; conflicting valid sources remain ambiguous.

### ADR-031 — Elicitation outcome vocabulary extended (FIX-006)
- **Status:** Proposed — verified by automated tests; Cursor decline/cancel pending.
- **Decision:** `accepted` only for accept with `confirmDiagnostic === true`; new `accepted_unconfirmed` (accept with `false`) and `aborted` (tool call cancelled or connection closed; the tool's abort signal is forwarded to the pending elicitation). Late responses after a timeout are discarded by the SDK's request correlation and cannot change a recorded outcome.

### ADR-032 — Runtime build identification
- **Status:** Proposed — verified by automated tests and an end-to-end stale-process demonstration on the compiled server.
- **Context:** The PHASE 01.1 retest ran stale PHASE 01 processes (CURSOR_COMPATIBILITY §5a).
- **Decision:** Version 0.1.1 / `PHASE 01.1`. `buildId` = first 12 hex of SHA-256 over the loaded code tree (sorted relative paths + contents of `.js`/`.ts`, excluding maps and declarations), computed at process start and recomputed from disk on each health call; `staleProcess` when they differ. Health also reports mode (compiled/source), entry point relative to the installation directory (absolute paths outside it are not disclosed), installation directory name, pid, start time and registered tool count. The MCP App shows the serving build and the state build. No build step, timestamp, database or dependency.

### ADR-033 — Hardened Git runner: plumbing diff-index, empty-tree attribute source, stdin path lists
- **Status:** **Approved — owner, PHASE 03 brief (2026-12-04)** (PHASE 02 incl. final hardening approved; owner-reported successful Cursor smoke test). History: conditionally approved in the PHASE 02 final hardening brief, subject to hardening verification → verification performed: two bypasses found and closed (attribute sources outside `--attr-source`; lazy fetch in partial clones), see ADR-038. Verified on Git 2.54.0 only.
- **Evidence:** plain `status` ran a configured clean filter and fsmonitor; `core.fsmonitor=false` alone left the filter running; `--attr-source=<empty tree>` stopped it; porcelain `git diff HEAD` rewrote `.git/index` despite `--no-optional-locks`, `diff-index` did not (GIT_SCOPE_POLICY §4.3).
- **Decision:** Allowlist `rev-parse`, `symbolic-ref`, `status`, `diff-index`, `cat-file`, `check-ignore`; forbidden-option guard; mandatory empty-tree attribute source for `status`/`diff-index`; NUL-delimited stdin input for path lists; sanitized environment; timeout + output cap. Git versions without `--attr-source` fail closed.

### ADR-034 — Changed ranges from an own deterministic line diff over raw bytes
- **Status:** **Approved — owner, PHASE 03 brief (2026-12-04)** (PHASE 02 incl. final hardening approved; owner-reported successful Cursor smoke test). History: approved in the PHASE 02 final hardening brief. Amended by ADR-038: coarse results are excluded, never eligible.
- **Decision:** Git supplies metadata and baseline blobs; ranges come from a Myers diff over terminator-preserving lines (zero-based half-open lines + UTF-16 offsets), with explicit `coarse` precision above `maxEditDistance`. Git diff output (and its configuration) is not parsed.

### ADR-035 — Immutable server-owned scope snapshots with deterministic fingerprints
- **Status:** **Approved — owner, PHASE 03 brief (2026-12-04)** (PHASE 02 incl. final hardening approved; owner-reported successful Cursor smoke test). History: approved in the PHASE 02 final hardening brief. Amended by ADR-038: sticky family invalidation; explicit response totals.
- **Decision:** Random `scopeId` + SHA-256 canonical-JSON `fingerprint`; deep-frozen; bounded in-memory store (16, 30 min); consistency re-check with one bounded retry; revalidation by fresh collection; narrowing only to subsets of a VALID parent. No persistence, no "latest" lookup, no caller-supplied snapshots or ranges.

### ADR-036 — Conservative file eligibility policy
- **Status:** **Approved — owner, PHASE 03 brief (2026-12-04)** (PHASE 02 incl. final hardening approved; owner-reported successful Cursor smoke test). History: conditionally approved in the PHASE 02 final hardening brief, subject to conservative eligibility verification → verified (hidden index flags block; ambiguous moves excluded; tracked-but-ignored exclusion retained per OD-033).
- **Decision:** Path-based exclusions before any read (excluded directories, secrets/credentials, lockfiles, minified/generated, unsupported extensions); symlinks, submodules, nested repositories, non-regular files, binary and non-UTF-8 files excluded; tracked files matching ignore rules excluded. Source extensions are configurable and do not imply extraction support (BLK-008).

### ADR-037 — Progression approvals recorded
- **Status:** **Approved — owner, PHASE 03 brief (2026-12-04)** (PHASE 02 incl. final hardening approved; owner-reported successful Cursor smoke test). History: approved in the PHASE 02 final hardening brief: PHASE 00/01/01.1 approved for progression; OD-030 accepted (app-only visibility is not an authorization boundary).

### ADR-038 — PHASE 02 final hardening corrections
- **Status:** **Approved — owner, PHASE 03 brief (2026-12-04).** Verified by automated tests (245 tests at the time).
- **Defects found and closed:** (1) a clean filter named in `.git/info/attributes` or `core.attributesFile` still ran despite `--attr-source=<empty tree>` → every configured filter driver is now neutralized (`config -z --get-regexp ^filter\.` → `-c filter.<name>.{clean,smudge,process}=` and `required=false`), plus `core.attributesFile=<null device>` and `GIT_ATTR_NOSYSTEM=1`; (2) partial clones lazily fetched missing objects → `--no-lazy-fetch`, `GIT_NO_LAZY_FETCH=1`, `protocol.allow=never`; (3) `assume-unchanged`/`skip-worktree` hid changes → `HIDDEN_INDEX_FLAGS` block on eligible paths; (4) a STALE scope could become VALID again after a revert → sticky per-family invalidation.
- **Behavior changes:** coarse diffs → `RANGES_UNRESOLVED` exclusion (never eligible); copies → whole-file ranges + `copySource` evidence (copy-source comparison never excludes new occurrences); moves without `git mv` → bounded similarity analysis, uncertain cases `AMBIGUOUS_RENAME`; minimum Git 2.54.0 with a feature probe (`GIT_UNSUPPORTED`, no weaker fallback); responses report `totals` and `inventoryComplete`.
- **Runner allowlist additions (read-only, exact argument lists):** `config -z --get-regexp ^filter\.`, `ls-files -z -v`, `version`.

### ADR-039 — Repository Intelligence Engine: Git-enumerated, read-only, profile-based (PHASE 03)
- **Status:** **Approved — owner, PHASE 03.1 brief (2026-12-04), within its documented limitations** (PHASE 03 approved; owner-reported successful PHASE 03 manual tests). Previously: Proposed — verified by automated tests; owner review pending.
- **Decision:** Discovery requires a VALID server-owned Git scope (single repository identity source), enumerates files from Git only (`ls-files -z -v` + `status`; no new subcommand), classifies paths before reading, reads through the PHASE 02 path guard, and stores an immutable, bounded, in-memory profile (random `profileId`, canonical-evidence `fingerprint`). Profiles never alter scopes; the key index is repository-wide regardless of narrowing. Semantics: `REPOSITORY_INTELLIGENCE.md`.

### ADR-040 — Static analysis with the TypeScript parser (existing dependency moved to runtime)
- **Status:** **Approved — owner, PHASE 03.1 brief (2026-12-04), within its documented limitations** (PHASE 03 approved; owner-reported successful PHASE 03 manual tests). Previously: Proposed — owner review pending.
- **Decision:** `typescript` 6.0.3 (already pinned, ADR-021) moves from devDependencies to dependencies and is loaded lazily, only for discovery. Only `createSourceFile` and `parseJsonText` are used (syntax trees with positions for JS/JSX/TS/TSX and JSON with line numbers); no program, type checker, module resolution, transpilation or evaluation. No new package was added.
- **Alternatives:** regular expressions (rejected: cannot establish bindings, scopes or completeness — REQ-EXT-001 principle); `@babel/parser`, `acorn`+`acorn-jsx`, `@typescript-eslint/typescript-estree`, `oxc-parser`/`@swc/core` (each a new dependency, some with native binaries; TypeScript already audited and pinned); `JSON.parse` alone (no line numbers or duplicate detection; still used for `package.json` data); a YAML library for frontmatter (rejected: only three scalar/list fields are needed; a restricted line reader avoids general YAML loading).
- **Security:** parser input is untrusted text only; no file system or network access by the parser; bounded recursion depth; a parser exception in one file marks it `ANALYSIS_FAILED` (coverage PARTIAL).

### ADR-041 — Cursor rule semantics from the installed host (official documentation unreachable)
- **Status:** **Approved — owner, PHASE 03.1 brief (2026-12-04), within its documented limitations** (PHASE 03 approved; owner-reported successful PHASE 03 manual tests). Previously: Proposed — official verification pending (OD-036).
- **Evidence:** `cursor.com/docs` and `docs.cursor.com` redirected to a non-Cursor domain on 2026-12-04 (not followed). Read-only inspection of the installed Cursor 3.31.11 bundle (`cursor-agent-host`) showed the rule-type order alwaysApply → globs → description → manual, `.cursor/rules/**/*.mdc` and `AGENTS.md` loaded from a directory and its ancestors, `.cursorrules` loaded from the Git root as always-apply, `globs` split on top-level commas, and `CLAUDE.md` gated by a third-party setting. Nothing was modified.
- **Decision:** implement exactly these; unverified aspects (nested glob base, CLAUDE.md enablement, model-driven selection) yield `POTENTIAL`, never `APPLIES`.

### ADR-042 — Conservative coverage and key-check semantics
- **Status:** **Approved — owner, PHASE 03.1 brief (2026-12-04), within its documented limitations** (PHASE 03 approved; owner-reported successful PHASE 03 manual tests). Previously: Proposed — owner review pending.
- **Decision:** Coverage `COMPLETE_FOR_SUPPORTED_PATTERNS` only without any processing or recognition limitation; dynamic patterns are evaluated per key (overlap ⇒ `UNCERTAIN`); uniqueness is always `NOT_ESTABLISHED`. Raw-key matches anywhere and namespace-qualified matches are `CONFLICT`; the same raw key in another or unresolved namespace, case/normalization variants, dotted-prefix leaves and heuristic calls are `UNCERTAIN`; rule violations of applicable explicit constraints are `INVALID_RULE`; unknown applicability or conflicting rules are `UNCERTAIN`; any coverage limitation turns a not-found key into `UNCERTAIN`. Inferred conventions use no numeric thresholds and are never enforced.

### ADR-043 — Profile freshness: cheap check before key checks, full validation on request, sticky staleness
- **Status:** **Approved — owner, PHASE 03.1 brief (2026-12-04), within its documented limitations** (PHASE 03 approved; owner-reported successful PHASE 03 manual tests). Previously: Proposed — owner review pending.
- **Decision:** Before every key check: HEAD, branch, raw Git status and size/mtime/inode of every input (documented limit: same-size, same-mtime, same-inode rewrites). Full validation re-collects and re-hashes all inputs and revalidates the associated scope. Stale is permanent per profile; refresh = new discovery with a new `profileId`. Default retention lowered to 4 profiles after measuring ~35–86 MB retained per profile at 16k–52k keys.

### ADR-044 — Single pure payload builder and export format (PHASE 03.1)
- **Status:** **Approved — owner, PHASE 04 brief (2026-12-06), within its documented limitations** (PHASE 03.1 approved; owner-reported successful PHASE 03.1 manual tests). Previously: Proposed — verified by automated tests; owner review pending.
- **Owner requirements:** REQ-PAY-002…004 (exact array, reusable builder, manual export).
- **Provisional technical decisions:** entries in input order, brands in registry order; export text = `JSON.stringify(payload, null, 2)` without trailing newline, SHA-256 as payload identity; reject-not-repair validation; limits 1 000 entries / key 512 / value 4 000 characters / 4 MiB; values may contain tab and line breaks (JSON-escaped), other control characters and unpaired surrogates are rejected; keys reject surrounding whitespace and control/invisible characters; duplicate brands/tags are removed and reported. The compatibility probe's server action now uses this builder (no second generator); its in-page display helper is unchanged.

### ADR-045 — Dynamic tag model (PHASE 03.1)
- **Status:** **Approved — owner, PHASE 04 brief (2026-12-06), within its documented limitations** (PHASE 03.1 approved; owner-reported successful PHASE 03.1 manual tests). Previously: Proposed — owner review pending.
- **Owner requirement:** REQ-PAY-001 (several tags, default `atlas`, removable, array on every record).
- **Provisional:** separators whitespace and comma; exact (case-sensitive) de-duplication; rejection of control/invisible characters, embedded separators, > 100 characters, > 20 tags; at least one tag for a ready export (product rule, not an API rule; OD-040). Implemented as import-free functions shared by the server and the page.

### ADR-046 — Endpoint model: syntax ≠ compiled-in allowlist ≠ execution approval (PHASE 03.1)
- **Status:** **Approved — owner, PHASE 04 brief (2026-12-06), within its documented limitations** (PHASE 03.1 approved; owner-reported successful PHASE 03.1 manual tests). Previously: Proposed — owner review pending.
- **Owner requirement:** REQ-PAY-005/006 (exact editable default, reset, empty allowed in manual export, separate authorization).
- **Decision:** pure WHATWG parsing with explicit pre-checks (scheme `http`/`https` with `//`, no credentials incl. bare `@`, no fragment, whitespace, control/invisible characters or backslash, ≤ 2 048 characters); canonical form reported. The allowlist stays **compiled-in** as specified in PHASE 00 (`API_CONTRACT` §6) — a config-file extension was prototyped and removed because an agent with terminal access could edit configuration; further destinations need an owner-approved mechanism (OD-041). `approvedForLiveExecution` is always false. No network activity.
- **Existing test refined:** `side-effects.test.ts` "contains no network client code and no Beymen host" previously forbade the host in every source file; it now allows exactly one occurrence — the exact default constant — in `src/payload/endpoint.ts` (which must itself contain no network code) and still forbids it everywhere else; it additionally forbids `node:dns` imports. Owner requirement for the default URL; disclosed in the PHASE 03.1 report.

### ADR-047 — Execution-plan identity (PHASE 03.1)
- **Status:** **Approved — owner, PHASE 04 brief (2026-12-06), within its documented limitations** (PHASE 03.1 approved; owner-reported successful PHASE 03.1 manual tests). Previously: Proposed — owner review pending.
- **Decision:** `computePlanFingerprint` = SHA-256 of canonical JSON over workflow mode, scopeId, profileId, entries (key, tr, en), brand IDs, tags, payload SHA-256, endpoint (DIRECT mode only; unused and therefore unbound in MANUAL_EXPORT) and source patch identity. Comparison yields NO_PRIOR_PLAN / UNCHANGED / INVALIDATED. Identity only — no approval exists before PHASE 07.

### ADR-048 — Synthetic payload export demo as a second MCP App (PHASE 03.1)
- **Status:** **Approved — owner, PHASE 04 brief (2026-12-06), within its documented limitations** (PHASE 03.1 approved; owner-reported successful PHASE 03.1 manual tests). Previously: Proposed — verified by automated tests; Cursor GUI verification pending.
- **Decision:** separate resource and two tools (model-visible opener with optional text-mode export; app-only update). The view holds no authoritative data: payloads, counts, endpoint assessment and plan fingerprint come from the server per demo session and strictly increasing revision; stale/foreign results are rejected in the view and stale revisions on the server (`STALE_REVISION`). Clipboard: Clipboard API, then selection copy; success is reported only if one of them succeeded, otherwise the read-only JSON text area is selected for manual copy (host permission unverified, OD-043). The compatibility probe is unchanged.

### ADR-049 — parse5 for the standard HTML adapter (PHASE 04)
- **Status:** **Approved within documented limitations — owner, PHASE 05 brief (2026-12-08).** History: accepted within limitations in the PHASE 04.1 brief (2026-12-07); conditionally accepted in the PHASE 04 final acceptance brief (2026-12-06), subject to the focused review (performed; corrections in ADR-054). Previously: Proposed — owner review pending.
- **Decision:** `parse5` 8.1.1 (exact pin; MIT; ESM; Node ≥ 20.19; one dependency `entities` 9.0.0). WHATWG-conformant tokenizer and tree builder with source locations: exact UTF-16 offsets into the original text (verified: CRLF counted, entities kept in the raw slice, decoded values provided), attribute locations, parse-error callbacks, no DOM, no script execution, no network.
- **Alternatives:** hand-written tokenizer (rejected: named character references and tokenizer states are error-prone; correctness of exact offsets is critical); `htmlparser2` (not spec-conformant; four packages); `node-html-parser`/`cheerio`/`jsdom` (no exact source locations, larger, DOM/serialization oriented — the brief forbids DOM round trips).
- **Security:** input is untrusted text only; the parser does not fetch, execute or evaluate; recursion is bounded by the engine (`maxNodesPerFile`, depth 400). `pnpm audit`: no known vulnerabilities.

### ADR-050 — Occurrence matching from Git line evidence, hunk alignment and a scope-wide deletion pool (PHASE 04)
- **Status:** **Approved within documented limitations — owner, PHASE 05 brief (2026-12-08).** History: accepted within limitations in the PHASE 04.1 brief (2026-12-07); conditionally accepted in the PHASE 04 final acceptance brief (2026-12-06), subject to the focused review (performed; corrections in ADR-054). Previously: Proposed — verified by automated tests; owner review pending.
- **Decision:** `EXTRACTION_POLICY.md` §7: unchanged lines map 1:1 to the baseline (UNCHANGED); inside a hunk, LCS by value (FORMATTING_ONLY) then by slot (MODIFIED); leftovers are additions resolved against a deletion pool over all HTML files of the original scope (MOVED_UNCHANGED / AMBIGUOUS) and against identical unchanged siblings (AMBIGUOUS). Bounded by `maxMatchingCells`. Conservative: uncertainty never becomes a candidate.

### ADR-051 — Extraction snapshots and candidate identity (PHASE 04)
- **Status:** **Approved within documented limitations — owner, PHASE 05 brief (2026-12-08).** History: accepted within limitations in the PHASE 04.1 brief (2026-12-07); conditionally accepted in the PHASE 04 final acceptance brief (2026-12-06), subject to the focused review (performed; corrections in ADR-054). Previously: Proposed — owner review pending.
- **Decision:** random `extractionId`/`candidateId` (correlation only), deterministic candidate fingerprints and an ID-free snapshot fingerprint (scope fingerprint + profile inputs digest instead of random scope/profile IDs, so identical evidence ⇒ identical fingerprint); deep-frozen bounded in-memory store; sticky family invalidation; narrowing preserves IDs.

### ADR-052 — HTML-only adapter in PHASE 04; framework syntax explicitly unsupported (BLK-008)
- **Status:** **Approved within documented limitations — owner, PHASE 05 brief (2026-12-08).** History: accepted within limitations in the PHASE 04.1 brief (2026-12-07); conditionally accepted in the PHASE 04 final acceptance brief (2026-12-06), subject to the focused review (performed; corrections in ADR-054). Previously: Proposed — owner review pending.
- **Superseded in part by ADR-055 (PHASE 04.1):** Vue SFC templates now have the `vue-sfc@1` adapter; JSX/TSX, Svelte and Angular remain unsupported.
- **Decision:** no company framework evidence was supplied, so only the standard HTML adapter is implemented. JSX/TSX, Vue, Svelte and Angular template semantics are not supported: such changed files are `UNSUPPORTED_ADAPTER`, framework syntax inside HTML is `UNSUPPORTED` and coverage is `PARTIAL`. The TypeScript parser is not used for extraction until evidence justifies a JSX/TS adapter (OD-044).

### ADR-053 — Full validation is mandatory before extraction; shared `validateProfileFully` (PHASE 04)
- **Status:** **Approved within documented limitations — owner, PHASE 05 brief (2026-12-08).** History: accepted within limitations in the PHASE 04.1 brief (2026-12-07); conditionally accepted in the PHASE 04 final acceptance brief (2026-12-06), subject to the focused review (performed; corrections in ADR-054). Previously: Proposed — owner review pending.
- **Decision:** the PHASE 03 validate tool's logic was extracted unchanged into `validateProfileFully` and is used by extraction, extraction validation and narrowing together with scope revalidation and input re-hashing. Quick freshness checks never suffice for authoritative extraction.

### ADR-054 — PHASE 04 final review corrections (structural identity, movement safety, rendered text, coverage)
- **Status:** **Approved within documented limitations — owner, PHASE 05 brief (2026-12-08).** Verified by automated tests (435 tests at the time). The owner's Atlas diagnostic is NOT evidence that the synthetic PHASE 04 manual smoke test was executed; that remains a separate owner step.
- **Confirmed defects and corrections:** (1) identical text took precedence over structural identity inside a changed block (brief Case A lost the new occurrence) → unique-id anchors (file-wide, same tag) and attribute-bearing structural signatures are paired before text; (2) movement was checked only for additions, so existing text moved into a slot holding different text became a trusted MODIFIED candidate → move resolution covers MODIFIED (→ AMBIGUOUS) and weakly replaced values are move sources; (3) text removed from changed files without an adapter (JSX/TS) or from unreadable changed source files was not considered as move evidence → `POSSIBLE_MOVE_FROM_UNSUPPORTED_SOURCE` / `MOVE_EVIDENCE_INCOMPLETE`; (4) visible text that looked like an identifier was excluded as technical → candidate with `LOOKS_LIKE_IDENTIFIER` review hint (URLs and e-mail addresses stay technical); (5) internal whitespace changes were labelled formatting-only → `AMBIGUOUS (WHITESPACE_CHANGE_SEMANTICS_UNKNOWN)`, and inline `white-space` styles make whitespace significant; (6) scope exclusions of changed source/UI files were not visible in extraction coverage → `SCOPE_EXCLUDED_CHANGED_FILES` (PARTIAL); (7) consumption rules were documentation only → every snapshot carries `consumption { mode, candidatesOnly, rules }`.
- **Changed existing test:** `extract-html.test.ts` expected `product_card` visible text to be TECHNICAL; it now expects a candidate with the `LOOKS_LIKE_IDENTIFIER` hint (owner requirement §4).

### ADR-055 — `@vue/compiler-dom` and the `vue-sfc@1` extraction adapter (PHASE 04.1; resolves OD-044 for the first adapter)
- **Status:** **Approved within documented limitations — owner, PHASE 05 brief (2026-12-08)** (previously accepted within limitations, PHASE 04.1 brief) (framework selection evidenced by the owner's Atlas diagnostic). Implementation verified by automated tests on synthetic fixtures; actual-Atlas verification pending (BLK-008d).
- **Decision:** parse `.vue` files with the official Vue template parser `@vue/compiler-dom` **3.5.47** (exact pin; MIT; same 3.5 line as the evidenced Vue ^3.5.27). `parse(text, { parseMode: "sfc", prefixIdentifiers: true, whitespace: "preserve", comments: true })` yields SFC blocks and the template AST with UTF-16 offsets into the exact string given (the BOM-stripped decoded text ⇒ full-file offsets); template expressions are parsed into Babel syntax trees inside the Vue parser and inspected as data. Nothing is compiled, transformed, rendered or executed.
- **Why not `@vue/compiler-sfc`:** it adds `postcss`, `magic-string`, `@vue/compiler-ssr` and compilation APIs that are not needed; `compiler-dom` (→ `@vue/compiler-core`, `@vue/shared`, `@babel/parser`, `entities` 7, `estree-walker`, `source-map-js`) is the smallest official set that parses SFC blocks and templates with locations. `@babel/parser` is reached only through the Vue parser (no direct import).
- **Adapter scope:** template static text, static user-facing attributes (the HTML allowlist; `title`/`aria-*` also on components), provably static bound literals (`:attr="'…'"`, template literals without substitutions, escapes or entities). Localized expressions (`t()`, `$t()`, `$i18n.t()`, `<i18n-t>`, `v-t`) are never candidates (ALREADY_LOCALIZED with mechanism evidence, otherwise UNCERTAIN). Sentence fragments, literals inside expressions/handlers, `v-pre`, `v-html`/`v-text`, `<i18n-t>` slot content, SVG/MathML: UNSUPPORTED. `<script>` blocks are never extraction sources; visible-looking literals there are reported UNSUPPORTED (TypeScript parser) and serve as plain-text move evidence. Unsupported template languages / external `src` / multiple templates / script parse errors are unsupported regions: changes inside them make coverage PARTIAL (`UNSUPPORTED_SFC_CONTENT`).

### ADR-056 — vue-i18n / @nuxtjs/i18n key recognition with evidence-gated Nuxt auto-imports (PHASE 04.1)
- **Status:** **Approved within documented limitations — owner, PHASE 05 brief (2026-12-08)** (previously accepted within limitations, PHASE 04.1 brief). Verified by automated tests on synthetic fixtures.
- **Decision:** scripts and `<script setup>` blocks: `useI18n` from `vue-i18n` (or `#imports`/`#i18n` with Nuxt evidence); Nuxt auto-imported `useI18n`/`useNuxtApp` ONLY when the application declares `nuxt` + `@nuxtjs/i18n`, the module is not provably unregistered, `imports.autoImport` is not false, and the name has no local binding (shadowing respected). Destructuring and aliases (`{ t: translate }`), composer methods (`t/tc/te/tm`), `$i18n.t`, `this.$t` (with vue-i18n evidence). Templates: `t()`/`$t()`/`$i18n.t()` in interpolations and directive expressions, `<i18n-t keypath>` (static and bound), `v-t`; template-scope shadowing (`v-for`, slot props). Constants from `<script setup>` and imported constants (relative or alias imports) resolve to keys; template literals and concatenations keep prefix/suffix as dynamic patterns. Unconfirmed bindings stay heuristic. Support level `KEY_RECOGNITION_PARTIAL` (custom `<i18n>` blocks and Options-API `setup()` returns are not analysed).

### ADR-057 — Nuxt configuration facts and alias resolution without execution (PHASE 04.1; OD-045/046/047 stay conservative)
- **Status:** **Approved within documented limitations — owner, PHASE 05 brief (2026-12-08)** (previously accepted within limitations, PHASE 04.1 brief).
- **Decision:** `nuxt.config.*` is parsed with the TypeScript parser; only literal values of the top-level config object are read (`modules`, `srcDir`, `imports.autoImport`, `future.compatibilityVersion`, `i18n.langDir/detectBrowserLanguage/strategy`, custom alias names). Never executed, imported or evaluated; `nuxt prepare` is never run; `.nuxt/` stays excluded (no read policy for generated output). Aliases: `~`/`@` → srcDir (literal `srcDir`; or `app/` for Nuxt ≥ 4 / compatibilityVersion 4 only when `app/` exists in the Git inventory; or the root for Nuxt 3; otherwise UNRESOLVED — `app` is never assumed), `~~`/`@@` → application root, `#shared` → `shared/` only with Nuxt ≥ 4 evidence and the directory present, virtual modules (`#app`, `#imports`, `#build`, `#components`, `#internal`, other `#…`) never. Resolutions are normalized, must stay inside the application root and repository, and only target Git-enumerated inventory files (symlink/secret/ignored/nested/submodule protections unchanged). Unresolved aliases are reported (`UNRESOLVED_ALIAS_IMPORTS`).

### ADR-058 — Rule interpretation corrections (PHASE 04.1)
- **Status:** **Approved within documented limitations — owner, PHASE 05 brief (2026-12-08)** (previously accepted within limitations, PHASE 04.1 brief).
- **Decision:** (1) `INVARIANT_OVERRIDE_IGNORED` only for instructions to reuse/share KEYS themselves (one key for several texts); sharing a feature namespace/prefix/segment/convention is naming guidance; directly negated reuse ("never reuse keys") agrees with the invariants. Prompt-injection and other security detection is unchanged. (2) A documented dot-separated key format (`` `feature.subGroup.element` ``) on a key statement implies `SEGMENT_SEPARATOR "."`; segment count is enforced only from explicit statements (`SEGMENT_COUNT`, e.g. "at least 3 segments"); `MAX_LENGTH` requires length wording. (3) Statements about cookies, CSS, APIs, routing, configuration, storage or locale codes yield no key constraints (mixed statements are AMBIGUOUS); placeholder words of a format (`feature`, `namespace`, …) are never literal prefixes — so `i18n_redirected` never becomes a key prefix. (4) Brace globs (`app/**/*.{vue,ts}`) are evaluated by the existing matcher (verified by tests). (5) Documents apply only through explicit references (markdown links, `@path`, or a repository-relative document path such as `` `docs/i18n.md` ``): a referenced document inherits its referrers' applicability; unreferenced documents stay POTENTIAL. A rule file named for localization (e.g. `i18n.mdc`) is localization-relevant. No Atlas-specific rule is hard-coded.

### ADR-059 — Identical-sibling protection extended to MODIFIED (PHASE 04.1 matching refinement)
- **Status:** **Accepted — owner, PHASE 05 brief (2026-12-08).** Verified by automated tests.
- **Decision:** a weak positional MODIFIED whose new value equals an unchanged identical sibling (same parent and element signature) is `AMBIGUOUS (REPEATED_IDENTICAL_SIBLINGS)`, exactly like an ADDED twin. Strictly more conservative; no existing test changed.

### ADR-060 — Message-source coverage and extraction outcome distinctions (PHASE 04.1)
- **Status:** Accepted within limitations — owner, PHASE 04.1 brief (2026-12-07); not listed in the PHASE 05 approval (049…059). **Amended by ADR-061** (runtime loading is the remote dimension, not local coverage); the outcome distinctions and `availability: NOT_ESTABLISHED` are unchanged.
- **Decision:** the key index reports `messageSources { repositoryLocal, runtimeLoading, remoteApiChecked: false, remote: "NOT_CHECKED" }`. Runtime message loading (`setLocaleMessage`/`mergeLocaleMessage`) is detected as code and never executed or fetched; it makes coverage PARTIAL and every key check `existingKey: UNCERTAIN (RUNTIME_MESSAGES_NOT_INDEXED)`. Key checks always report `availability: "NOT_ESTABLISHED"` — a local NOT_FOUND never authorizes a new remote record, and bulkupsert is never an existence check. Extractions report `outcome`: `EMPTY_SCOPE` (nothing exercised; a clean tree is not evidence), `NO_SUPPORTED_FILES`, `PROCESSED_PARTIAL`, `PROCESSED_COMPLETE`.

### ADR-061 — Remote verification is a separate dimension from local key uncertainty (PHASE 05; amends ADR-060)
- **Status:** **Technically accepted within its reported limitations — owner, PHASE 06 brief (2026-12-08).** Verified by automated tests. Implements PHASE 05 brief §10 ("remote NOT_CHECKED does not by itself imply a local conflict").
- **Confirmed narrow defect:** in PHASE 04.1, runtime message loading (`setLocaleMessage` with backend data) added `RUNTIME_MESSAGE_LOADING` to the local coverage reasons (index PARTIAL) and `RUNTIME_MESSAGES_NOT_INDEXED` to `existingKey` (UNCERTAIN), so on an API-driven project every key check was locally UNCERTAIN for a remote reason.
- **Decision:** runtime loading stays reported in `coverage.messageSources` / `localization.runtimeMessages`; it no longer lowers repository-local coverage; key checks report it under a new `remoteVerification { status: NOT_CHECKED, reasons }` field. `availability: NOT_ESTABLISHED`, `remoteApi: NOT_CHECKED` and all local collision rules (existing keys, namespaces, case variants, dynamic patterns, heuristics, unanalysed formats) are unchanged. Two PHASE 04.1 tests were updated to assert the separation (the remote reason is present; it is absent from the local reasons).

### ADR-062 — Cursor Agent as the semantic layer; deterministic server authority (PHASE 05)
- **Status:** Owner-mandated (PHASE 05 brief §5); implemented; technically accepted within its reported limitations — owner, PHASE 06 brief (2026-12-08).
- **Decision:** key names and English translations are proposed by the user's Cursor Agent through ordinary tool calls (no MCP sampling, no AI-provider integration, no API key, no translation service, no local LLM). The server owns candidate identity, the Turkish value, evidence, validation, reservations and draft validity. `KEY_TRANSLATION_POLICY.md` §1.

### ADR-063 — Immutable, revisioned, server-owned translation drafts (PHASE 05)
- **Status:** **Technically accepted within its reported limitations — owner, PHASE 06 brief (2026-12-08).** Verified by automated tests.
- **Decision:** in-memory deep-frozen revisions; revision 1 at preparation; optimistic concurrency by `expectedRevision`; one authoritative current revision; ID/timestamp-free content fingerprints chained by `parentFingerprint`; full revalidation before and cheap freshness checks after each authoritative operation; sticky invalidation; logical entries only for fully LOCALLY_VALIDATED non-stale drafts; strict input schemas (no Turkish value, path, offset, brand, tag or authorization field). Tools: prepare / propose / get / validate (25 tools). The proposal tool is named `localization_propose_translations` rather than the suggested `…_submit_…` because the existing guard test forbids request-like verbs (`submit`, `send`, `post`…) in tool names; the guard was kept, not weakened.

### ADR-064 — Same-session key reservations (PHASE 05)
- **Status:** **Technically accepted within its reported limitations — owner, PHASE 06 brief (2026-12-08).** Verified by automated tests.
- **Decision:** a bounded in-memory map (repository + NFC/lower-case key → draft, candidate), acquired only for LOCALLY_VALIDATED entries atomically with the commit, kept on same-key resubmission, released on replacement/rejection/invalidation/expiry/eviction. No database, no persistence, no locking across processes; explicitly not a remote reservation.

### ADR-065 — Key evidence from HEAD versions of changed files (PHASE 05)
- **Status:** **Technically accepted within its reported limitations — owner, PHASE 06 brief (2026-12-08).** Verified by automated tests.
- **Decision:** at draft preparation the HEAD versions of the scope's changed files (eligible, deleted, narrowed-out, ambiguous-rename, unresolved-range, pure-rename and non-source changes such as locale JSON; never secrets, ignored files, symlinks, submodules, nested repositories, binaries or generated/excluded paths) are read through hardened `cat-file` and indexed with the same key analysis. A key that exists there is `BASELINE_KEY_EVIDENCE` (rejected) even when the working tree removed it; unreadable HEAD versions make proposals `BASELINE_KEY_EVIDENCE_INCOMPLETE`. Only **bounded** dynamic patterns of this partial index count (`BASELINE_DYNAMIC_KEY_OVERLAP`): cross-file constants are unresolvable in a changed-files-only index and would produce unbounded artifacts; unbounded patterns of the full current index still apply. No Git history scanning.

### ADR-066 — Server-owned payload plans from validated drafts (PHASE 06)
- **Status:** Accepted (owner, PHASE 07 brief, 2026-12-08).
- **Decision:** three read-only tools (prepare / get incl. export / validate; 28 tools). A plan is built only from a fully revalidated LOCALLY_VALIDATED draft at its current revision through the single payload builder; brands only by registry id (no default), tags validated (default `["atlas"]`); exact JSON, body SHA-256 and the PHASE 03.1 execution-plan fingerprint (endpoint bound for DIRECT only); immutable, bounded, superseded by newer plans of the same draft, permanently stale on any draft-revision, evidence, body or destination change. Manual export returns the JSON array as its own text content, independent of any endpoint or connectivity. No plan subset selection: narrowing happens upstream (extraction narrowing).

### ADR-067 — API client foundation with an injected transport; no network code before the blockers are resolved (PHASE 06)
- **Status:** **Superseded in part by ADR-090 (owner activation decision, 2026-12-09):** the injected-transport client is kept; the "no network code" restriction is replaced by exactly one reviewed transport module. (Previously: Accepted (owner, PHASE 07 brief, 2026-12-08); the live transport remains disabled (OD-051 open).)
- **Decision:** the client builds the exact request, enforces one attempt, timeout, response-size bound, redirect/destination-substitution rejection and conservative classification, but the transport is injected. Production code keeps the existing static guarantee of **no network code at all** (no `node:http/https/net/tls/dns`, no `fetch`; guard test unchanged). Adding the live Node.js transport (built-in `node:https`/`node:http`, no new dependency) requires resolved blockers (API_CONTRACT §8) and explicit owner approval (OD-051), and must implement the destination requirements of API_CONTRACT §6.2. **Why:** the brief requires real transport execution to stay disabled; not shipping a transport makes that verifiable by a static test instead of a runtime flag.

### ADR-068 — Owner-controlled destinations file (resolves OD-041 at the foundation level, PHASE 06)
- **Status:** Accepted within its documented limitations (owner, PHASE 07 brief, 2026-12-08). A local destination configuration file is not a trusted human authorization mechanism.
- **Decision:** destinations beyond the compiled-in owner default are allowlisted by exact canonical URL in `<user config dir>/localization-mcp/authorized-destinations.json` (strict schema, owner-only permissions, no symlink, fail closed where unverifiable, plain HTTP only with explicit opt-in and still blocked by BLK-005). Allowlisting is a narrowing filter, not authorization: approval for live execution is PHASE 07 trusted approval binding the exact destination. Editable URLs, agent arguments, repository content and the MCP config file never authorize a destination.

### ADR-069 — Server-owned review sessions and a dependency-free review page (PHASE 07)
- **Status:** Accepted within its reported limitations (owner, PHASE 08 brief, 2026-12-09). PHASE 08 hardening: see ADR-075.
- **Decision:** `localization_open_review` creates a bounded, expiring, in-memory review session from the CURRENT revision of a fully revalidated draft; the session owns the eligibility boundary (candidate IDs at opening), the current extraction/draft/plan, the selection (brands, tags, mode, endpoint), the last proposals per candidate, request/server revisions and the confirmation. `localization_update_review` applies changes in a fixed order — narrowing (new draft from a narrowed ROOT extraction; old draft invalidated through the PHASE 05 sticky lifecycle so reservations are released; proposals carried and re-validated), edits (PHASE 05 validator), selection — then rebuilds the plan with the PHASE 06 builder path (`createPlanForDraft`, extracted unchanged). Request revisions must increase strictly; the view discards stale/foreign results. The page uses no UI framework: pure, import-free functions are unit-tested and inlined via `Function.prototype.toString` (ADR-024 construction), data is rendered as text only. **Why:** the brief requires server-owned state with stale-safe correlation and no client-side generator; no new dependency is needed.

### ADR-070 — Review confirmation through host form elicitation; same tool for app and agent paths (PHASE 07; addresses OD-031)
- **Status:** Accepted within its reported limitations (owner, PHASE 08 brief, 2026-12-09); BLK-007 and OD-031 stay open until Cursor is verified.
- **Decision:** `localization_confirm_review {reviewSessionId, planId, expectedFingerprint}` validates the current plan fully, freezes a binding digest (and an 8-character review code), sends one form elicitation showing the code and the reviewed content with required booleans (`reviewedExactPlan`, `translationsReviewed`, plus `partialCoverageAcknowledged` for PARTIAL coverage), and records a confirmation only for `accept` with all required booleans `true`, when the review did not change while the dialog was open and a second full validation succeeds. It never takes the answer as input and never retries. The same tool is callable by the view and by the agent (the documented fallback when app-originated dialogs are unreliable, ARCHITECTURE §6.6). The confirmation is **review-only** (`executionAuthorization: NOT_GRANTED`), invalidated by any change (incl. endpoint-only), expires (`review.confirmationTtlMs`), is kept in a bounded history and never persisted. **Why:** the host dialog is the only channel the agent cannot answer (trusted-host assumption, ARCHITECTURE §6.2); keeping it review-only avoids implying execution approval while BLK-001…007 are open.

### ADR-071 — Single-use execution authorization foundation without a caller (PHASE 07)
- **Status:** Accepted within its reported limitations (owner, PHASE 08 brief, 2026-12-09). PHASE 08 adds distinct purposes (ADR-074).
- **Decision:** `src/review/authorization.ts` fixes the future semantics: grant only for a READY gate (unreachable: the gate type is BLOCKED-only) and an exact source patch identity; bound to session, plan fingerprint, binding digest, patch and API evidence digest; consumed at most once; expiry and per-session revocation. It is never returned to the agent or the view. **Why:** the brief asks for single-use semantics without enabling execution; a review confirmation must not be convertible into an authorization.

### ADR-072 — Immutable replacement plans and read-only source diff tools (PHASE 08)
- **Status:** Accepted within reported limitations (owner, PHASE 09 brief, 2026-12-09).
- **Decision:** `localization_prepare_source_diff` / `get` / `validate` derive an exact, fingerprinted replacement plan from a CURRENT, fully revalidated payload plan using server-owned evidence only (REPLACEMENT_POLICY §2–§8): one exact edit per eligible `vue-sfc@1` occurrence (text, static user-facing attribute, bound string literal), built from original slices (no AST reprinting, no formatting), self-verified structurally, with a localization-only unified diff. Plans are bounded, expire, are superseded per payload plan and stay stale; the fingerprint binds before/after hashes and every input identity. Tool names avoid `replace`/`apply`/`write` because of the existing static tool-name guard (not weakened). `html@1` candidates are blocked (`HTML_REPLACEMENT_MECHANISM_UNRESOLVED`, OD-054). **Why:** the brief requires exact, reviewable patches before any write path.

### ADR-073 — Translation binding resolution and minimal additions under GIT_SCOPE_POLICY §8.4 (PHASE 08)
- **Status:** Accepted within reported limitations (owner, PHASE 09 brief, 2026-12-09).
- **Decision:** reuse an existing `useI18n` composer binding (incl. aliases) or the template's existing `$t`; otherwise add exactly `const { t } = useI18n()` (plus `import { useI18n } from 'vue-i18n'` without established auto-import) inside the EXISTING `<script setup>` of an eligible file — the pre-existing §8.4 / REQ-REP-005 exception — as separately listed edits (outside changed ranges allowed only for this category). Never create script blocks, never edit an existing `useI18n` call or import, never rename, never add when `t`/`useI18n` conflicts or is shadowed; block with the required edit as a diagnostic (REPLACEMENT_POLICY §5). Rule documents do not drive the binding style (OD-053).

### ADR-074 — Guarded internal writer without a production caller; in-place writes per ADR-012; distinct authorization purposes (PHASE 08)
- **Status:** Accepted within reported limitations (owner, PHASE 09 brief, 2026-12-09). OD-052: in-place writes per ADR-012 retained for synthetic development; production write strategy and crash safety unresolved.
- **Decision:** `src/replace/writer.ts` implements the guarded write (REPLACEMENT_POLICY §10–§12) with injected revalidation and single-use authorization; it writes in place on the same inode (approved ADR-012: no temporary files in the target repository; temp + rename is only proposed, OD-052), stops at the first failure, never retries or rolls back, and reports exact per-file outcomes including `WRITE_FAILED_CONTENT_UNKNOWN`. The static side-effect guard now allows write primitives in exactly this module and asserts that no other source module imports it and that no bypass flag exists. Execution authorizations gain a `purpose` (`API_SUBMISSION` / `SOURCE_REPLACEMENT`) so one can never be consumed as the other. The execution gate R1…R7 (REPLACEMENT_POLICY §9) is BLOCKED-only. `createLocalizationServer` additionally returns its tool context for in-process test introspection (not reachable through MCP).

### ADR-075 — Review hardening: freshness on every update, permanent STALE state, bounded refresh, source diff bound into the confirmation (PHASE 08 §5, §17)
- **Status:** Accepted within reported limitations (owner, PHASE 09 brief, 2026-12-09).
- **Decision:** confirmed defects fixed: (1) an update that reuses the current plan now fully revalidates it, so a recorded confirmation never outlives changed source evidence; (2) evidence failures turn the review permanently STALE and are returned as state (`stale.reasons`), not as errors; (3) the view stops automatic refreshes after a second consecutive server error (it previously re-requested every 400 ms forever). The review state carries the source diff (section H, withdrawn while changes are pending); the confirmation's binding digest and record include the replacement fingerprint, and the dialog summarizes the source diff (preview only).

### ADR-076 — Minimal server-owned operation lifecycle with typed evidence (PHASE 09)
- **Status:** Accepted within its documented limitations (owner, PHASE 10 brief, 2026-12-09) — technical acceptance, not production activation.
- **Decision:** one in-memory, bounded `LocalizationOperation` per payload plan binds the existing identities (scope, profile, extraction, draft, payload plan + body hash, mode, candidates, brands, tags, destination, replacement plan + per-file hashes) and retains the exact JSON. States and the transition table are in `ARCHITECTURE.md` §7a; only server code calls `transition()` with typed evidence; mutation transitions are entered once; EXPORTED never leads to a direct submission. Per-record reconciliation (`API_CONTRACT.md` §12) is the only route to REMOTE_VERIFIED. Production tools can reach PREPARED, EXPORTED, AWAITING_REMOTE_VERIFICATION and STALE only.

### ADR-077 — Memory-only manifests and in-process coordination until the state directory is approved (PHASE 09)
- **Status:** **Superseded in part by ADR-093 (activation):** memory-only remains the default; durable records and cross-process locks are used when the OWNER enables `activation.stateDirectory`. (Previously: Accepted within its documented limitations (owner, PHASE 10 brief, 2026-12-09); the production server stays memory-only. PHASE 10 adds the synthetic-only durable foundation (ADR-083).)
- **Decision:** recovery manifests use a strict, checksummed, value-free codec behind a `ManifestStore` interface; production keeps them in memory (lost on restart); tests simulate restarts with the same codec. Repository coordination is in-process (owner tokens, no expiry, no stealing). **Why:** ADR-013/OD-016 (state directory, retention) are not approved, durable writes would need a second write-capable module, and payload values on disk are an unresolved privacy decision (OD-042). Consequence: no crash-safe recovery and no cross-process coordination — a production blocker (BLK-009).

### ADR-078 — Test-only synthetic execution harness (PHASE 09)
- **Status:** **Superseded by ADR-092 (activation):** the synthetic harness was removed; the production executor is exercised against isolated loopback test servers. (Previously: Accepted within its documented limitations (owner, PHASE 10 brief, 2026-12-09) — synthetic evidence only.)
- **Decision:** `src/operation/synthetic-executor.ts` drives the lifecycle through the PHASE 06 client (injected transport, synthetic contract, test-granted API_SUBMISSION authorization, synthetic read-backs) and the PHASE 08 writer (test-granted SOURCE_REPLACEMENT authorization). It is the only importer of the writer and the only caller of `sendBulkUpsert`; static tests assert nothing imports it. Every operation it touches is permanently `SYNTHETIC_TEST`. Production gates (P1…P9, R1…R7) are unchanged and BLOCKED-only.

### ADR-079 — Creation evidence is attributed by the operation's own submission receipt, never by the body hash alone (PHASE 10, defect D1)
- **Status:** **Superseded by owner decision (activation, 2026-12-09; OD-056 superseded):** separate creation attribution is not required; the documented bulkupsert success response is sufficient evidence (ADR-091). (Previously: Accepted within its documented limitations (owner, PHASE 11 brief, 2026-12-09).)
- **Decision:** reconciliation verifies a record only when the read-back names the exact body SHA-256 **and** the remote-issued receipt that the operation recorded from its own (single) submission response. `ResponseContract.parse` may return such a receipt; the real API's equivalent is unknown (BLK-002/BLK-003, OD-056). **Why:** PHASE 09 accepted any read-back row naming the body hash; identical bytes can come from another attempt, another operation or an independent manual submission of the exported JSON, so that evidence was reusable. **Consequence:** a timed-out or manually exported operation cannot be verified until a contract attributes such submissions (it stays REMOTE_OUTCOME_UNKNOWN / AWAITING_REMOTE_VERIFICATION; replacement stays impossible). Two PHASE 09 test expectations that encoded the unsafe behaviour (AC-090, AC-092) were changed accordingly.

### ADR-080 — Payload ledger: exported or submitted bytes are never submitted directly again (PHASE 10, defect D2)
- **Status:** Accepted within its documented limitations (owner, PHASE 11 brief, 2026-12-09).
- **Decision:** the operation store keeps a bounded ledger (default 4 096 body hashes, never evicted with operations) of payload bodies EXPORTED or SUBMITTED by any operation. The state machine refuses `SUBMISSION_IN_PROGRESS` for such a hash and, when the ledger is full, for every hash (fail closed); the synthetic executor refuses earlier (before consuming an authorization). **Why:** PHASE 09 prevented a second submission only within one operation and one active operation per plan; a superseding plan (e.g. an endpoint-only change) or a new operation with identical bytes could be submitted after the JSON had been exported. **Limitation:** memory-only like the store (lost on restart, BLK-009).

### ADR-081 — Write-ahead operation evidence (PHASE 10, defects D3/D4)
- **Status:** Accepted within its documented limitations (owner, PHASE 11 brief, 2026-12-09).
- **Decision:** the in-progress record is saved before a request is sent or a file is touched; if that save fails the operation moves to BLOCKED (submission `NOT_SENT`, replacement `FAILED_BEFORE_WRITE`) and nothing happens. A failed per-file evidence save stops the writer before the next file. A failed save after a completed transition is recorded on the operation (blocker), never thrown over it; a durable record left "in progress" is classified INTERRUPTED after a restart. **Why:** previously a failed save left the operation stuck in an in-progress state or escaped as an exception after RECOVERY_REQUIRED.

### ADR-082 — Rule-driven localization binding selection (PHASE 10, OD-053)
- **Status:** Accepted within its documented limitations (owner, PHASE 11 brief, 2026-12-09).
- **Decision:** rule lines yield `BINDING_STYLE` (`COMPOSER_T` / `GLOBAL_T`) and `I18N_IMPORT_STYLE` (`EXPLICIT_IMPORT` / `AUTO_IMPORT`) constraints through fixed patterns (Turkish and English preferences, rejections, ambiguity). For each file, only explicit constraints of rules that APPLY are enforced; ambiguous or POTENTIAL ones are "unresolved" and block a result they contradict; disagreeing applicable rules block. Resolution (`REPLACEMENT_POLICY.md` §5.1): `COMPOSER_T` reuses the existing composer (incl. aliases), else adds the minimal §8.4 binding (existing `$t` untouched); `GLOBAL_T` uses `$t` only where the template proves it and otherwise blocks; `EXPLICIT_IMPORT` adds `import { useI18n } from '#imports'` under the Nuxt auto-import (`'vue-i18n'` without it); `AUTO_IMPORT` without auto-import evidence blocks. No rule → the PHASE 08 order unchanged. Binding constraints are ignored by key checks. Nothing about Atlas is hard-coded.

### ADR-083 — Owner-local state-directory foundation, not activated (PHASE 10, OD-016 synthetic acceptance, BLK-009)
- **Status:** Accepted within its documented limitations (owner, PHASE 11 brief, 2026-12-09).
- **Decision:** `src/operation/state-dir.ts` provides `defaultStateDirectory` (`~/.config/localization-mcp/state/` on macOS/Linux, XDG/APPDATA conventions), private directories (0700, owner, no symlinks, never inside a repository), durable manifests (same strict value-free codec; temp → fsync → rename → dir fsync inside the state directory; explicit retention of settled COMPLETED/CANCELLED records only) and an owner-local repository lock (complete record hard-linked into place = atomic exclusive creation; no expiry; never removed automatically; PID liveness reported, PID reuse treated as held; release only by owner token). It is the second module allowed write primitives and is imported by no production module (static and compiled-graph tests). **Not activated:** persisting company operation metadata needs explicit owner authorization; BLK-009 stays open.

### ADR-084 — Strict input schemas for every tool (PHASE 10, defect D5)
- **Status:** Accepted within its documented limitations (owner, PHASE 11 brief, 2026-12-09).
- **Decision:** the 21 PHASE 01–04 tools that declared non-strict (or no) input schemas now reject unknown arguments (`additionalProperties: false`; the SDK validates missing arguments as `{}`). **Why:** unknown arguments such as `approved: true` were silently stripped — no privilege, but the Agent could believe an ignored flag took effect, inconsistent with PHASE 05+ tools.

### ADR-085 — Writer outcome for a content-correct write that reported an error (PHASE 10, defect D6)
- **Status:** Accepted within its documented limitations (owner, PHASE 11 brief, 2026-12-09).
- **Decision:** when the write/truncate/sync reports an error but the read-back equals the expected result, the file outcome is `WRITTEN_UNVERIFIED` ("durability not verified") instead of `WRITE_FAILED_CONTENT_UNKNOWN` with a detail claiming the content matches neither hash. Status and state are unchanged (RECOVERY_REQUIRED). Test-only injection points for truncate, sync and the pre-read-back moment were added.

### ADR-086 — Recommended production writer policy (PHASE 10 assessment, OD-052) 
- **Status:** **Accepted as a production writer recommendation (owner, PHASE 11 brief, 2026-12-09) — not an implementation or activation authorization; OD-052 remains unresolved and production source writes stay DISABLED.**
- **Recommendation:** keep in-place writing (ADR-012: same inode, permissions, extended attributes, hard links and editor file watchers preserved; no files in the repository) and add, before production: (1) write-ahead durable operation records in the approved state directory (ADR-081/083); (2) an owner-authorized, bounded, owner-only **preimage backup outside the repository** of exactly the files of the current operation, deleted after the operation settles (resolves the torn-write gap that inspection alone cannot repair, OD-055); (3) recovery that remains inspection-first, with any restore an explicit, separately confirmed action. Same-filesystem temp + rename is atomic per file but changes the inode, can drop extended attributes/ACLs and break hard links, creates transient files in the repository (scope exception) and is still not atomic across files — not recommended. No strategy removes the external-editor race; the write boundary must keep its identity/content checks. See `REPLACEMENT_POLICY.md` §14a.

### ADR-087 — Local distribution: source checkout or local `pnpm pack` tarball with the lockfile (PHASE 11)
- **Status:** Accepted (owner, activation brief, 2026-12-09). (Previously: Proposed — verified by `tests/integration/package-install.test.ts` and one manual registry install.)
- **Decision:** two install paths, both local stdio and both using the exact lockfile: (a) the project directory (`pnpm install --frozen-lockfile`, `pnpm build`); (b) a local tarball from `pnpm pack` (`files` allowlist: `dist/**/*.js`, `pnpm-lock.yaml`, config helper, two examples, `INSTALLATION.md`, `PRODUCTION_ACTIVATION.md`, `THIRD_PARTY_NOTICES.md`; README and package.json implicit), extracted anywhere and installed with `pnpm install --prod --frozen-lockfile --ignore-scripts`. The TEST-ONLY synthetic harness is excluded from the production build (`tsconfig.build.json`), so the repository `dist/` and the packaged `dist/` are identical and share one build ID. No bundling, single executable, `bin` shim, installer framework, publication or upload (package stays `private`). **Why:** smallest standard model; the lockfile keeps transitive dependencies exact; source maps are useless without `src/` and are excluded.

### ADR-088 — Prerequisite diagnostics and a print-only Cursor configuration helper (PHASE 11)
- **Status:** Accepted (owner, activation brief, 2026-12-09). (Previously: Proposed — verified by automated tests.)
- **Decision:** `localization_health` adds `prerequisites` (Node.js vs the `engines` minimum; Git found by the hardened runner vs the minimum verified 2.54.0 — `SUPPORTED` / `UNSUPPORTED` / `UNAVAILABLE`); readiness is `degraded` when one fails; an unsupported Node.js is logged at startup (stderr) with the executable path. `scripts/cursor-config.mjs` (`pnpm cursor-config`) prints the `localization-mcp` entry with the real absolute Node.js and entry paths (nvm-aware note) and the expected build ID; it never writes the Cursor configuration, a repository or state. No checks were weakened; Git tools keep failing closed. No new tool (38 unchanged).

### ADR-089 — Owner API contract adopted; superseded API prerequisites (activation milestone)
- **Status:** Accepted — owner decisions in the activation brief (2026-12-09).
- **Decision:** bulkupsert UPSERTS (updating existing remote records is acceptable); no authentication (VPN connectivity suffices); plain HTTP is authorized for the exact internal destination only; `lastModifiedId` 0; tags are developer strings; the documented success response is sufficient persistence evidence. Superseded and removed from active execution policy: remote existence lookup, global remote uniqueness, atomic create-only, separate read-back and creation attribution (BLK-001 create-only part, BLK-002, OD-049, OD-056, ADR-079). Kept: repository-local key protection, no automatic retry, unknown-outcome handling, accidental-repeat protection (ADR-080). Still unknown and handled conservatively: error-response schema, two-language response shape, partial-success and timeout semantics (BLK-003).

### ADR-090 — Real Node.js HTTP transport (activation, OD-051)
- **Status:** Accepted for the activation candidate — verified only against isolated loopback test servers; never against a real host.
- **Decision:** `src/api/http-transport.ts` is the only module with network primitives (built-in `node:http`/`node:https`/`node:dns`, no dependency): POST only, http/https only, no embedded credentials, DNS resolved once and the connection pinned to that address (socket remote address re-checked), Host/SNI keep the authorized name, metadata / link-local / unspecified / multicast addresses refused, private ranges allowed (internal endpoint over VPN), loopback refused unless the TEST-ONLY `allowLoopback` option (never set in `src/`, static + compiled tests), fresh agent per request (no keep-alive, no environment proxy), redirects never followed, bounded response, no retry; errors before connect are NOT_SENT with a VPN hint.

### ADR-091 — Bulkupsert response parser and response-based operation states (activation)
- **Status:** Accepted for the activation candidate.
- **Decision:** `src/api/bulkupsert-response.ts` parses the owner-supplied success shape for both direct and pasted responses against the operation's exact immutable payload: `isSuccess === true`, array `data.upsertedDataList`, exactly one record per key × tenantId × storeId (order-independent), no unexpected or duplicate records, TR and EN values per languageCode, request `tag` vs response `tags` compared as a set; `id`/`createTime`/`lastModifiedId` are metadata. Incomplete → PARTIAL; `isSuccess:false`, malformed, non-2xx, timeout, redirect → UNKNOWN; never success, never filled in. States: `DIRECT_RESPONSE_CONFIRMED` / `MANUAL_RESPONSE_CONFIRMED` replace `REMOTE_VERIFIED`; `AWAITING_REMOTE_VERIFICATION`, `AWAITING_REPLACEMENT_APPROVAL` and `REMOTE_CONFLICT` were removed (13 states). A confirmed response never claims a record was newly created.

### ADR-092 — Production executor and three host-confirmed execution tools (activation)
- **Status:** Accepted for the activation candidate — protocol-tested; actual Cursor host confirmation is unverified (BLK-007).
- **Decision:** `src/operation/executor.ts` (replaces the synthetic harness) is the only caller of `sendBulkUpsert` and the writer. Tools (41 total): `localization_execute_api_submission` {operationId, expectedPayloadSha256}, `localization_record_manual_response` {operationId, expectedPayloadSha256, responseJson ≤ 1 MB}, `localization_execute_source_replacement` {operationId, replacementPlanId, expectedReplacementFingerprint}. Order: gate (incl. allowlisted destination with authorized transport) → owner policy → accidental-repeat ledger → in-process + cross-process lock → full revalidation → HOST dialog naming endpoint, method, brands, tags, record count, payload hash and the upsert effect (resp. files, diff fingerprint, occurrences, payload, writer policy; resp. response origin) → single-use authorization of the right purpose → write-ahead durable record → one attempt → response analysis. A stale source after a confirmed response blocks only the replacement; the API result and the JSON are kept and nothing is re-sent. The review page enables its buttons only from server-computed availability.

### ADR-093 — Owner activation policy in the owner configuration (activation; OD-016, BLK-009)
- **Status:** Accepted mechanism; the owner's actual choice is pending (defaults DISABLED).
- **Decision:** `activation.stateDirectory` (`DISABLED` | `ENABLED`) and `activation.sourceWriter` (`DISABLED` | `IN_PLACE` | `ATOMIC_SAME_DIRECTORY`) in the owner config file (outside repositories). The policy is honoured only from a file owned by the current user and not group/world-writable; otherwise it is ignored with a health warning and execution stays DISABLED (ADR-095). They are preconditions, never authorizations: every execution still needs the host dialog. With `stateDirectory: ENABLED` the server opens `~/.config/localization-mcp/state/`, writes value-free write-ahead operation records and uses cross-process locks (ADR-083); direct submission and source replacement are refused while it is DISABLED. No Agent argument or environment variable can set them.

### ADR-094 — Owner-selectable production writer (activation; OD-052 decision pending)
- **Status:** Accepted within its limitations (owner, final activation check); **the `ATOMIC_SAME_DIRECTORY` part is withdrawn by ADR-095** (refused before any change). ADR-012 is not overridden: `IN_PLACE` is ADR-012.
- **Decision:** `IN_PLACE` (same inode; a crash during one file's write can leave it torn — detected, reported, never repaired) or `ATOMIC_SAME_DIRECTORY` (per file: temp file `.<name>.lmcp-<id>.tmp` next to the exact target, written, fsynced, permissions copied, original re-verified immediately before `rename`, directory fsync; hard-linked files refused; temp removed on any failure; new inode, extended attributes/ACLs not preserved; not atomic across files). No preimage backups (OD-055), no rollback, no Git recovery. External-editor races remain (identity/content re-checks narrow them).

### ADR-095 — Writer metadata safety: atomic replace refused; owner-only activation config (final activation check)
- **Status:** Implemented (2026-12-09); owner review pending.
- **Context:** The owner required that files carrying metadata the writer cannot keep are either preserved or rejected before any modification, never silently stripped. A same-directory atomic replace creates a new file: extended attributes, ACLs and BSD file flags are not carried over and owner/group become the server process's. Node.js has no xattr/ACL/file-flag API, only allowlisted Git child processes are permitted and no native dependency is approved, so the server can neither inspect nor copy that metadata and cannot prove a file has none.
- **Decision:** `ATOMIC_SAME_DIRECTORY` stays a valid config value but every replacement under it is refused before any change — gate R4 (no dialog, no authorization), the executor and the writer itself; the atomic write branch was removed from `src/replace/writer.ts` (no temporary files in target repositories). `IN_PLACE` (ADR-012) is the only writing mode: same inode, therefore permissions, owner, group, extended attributes and ACLs are kept (verified on macOS: AC-130). The activation policy is honoured only from an owner-only config file (owned by the current user, not group/world-writable); otherwise ignored with a warning (AC-138).
- **Trade-off:** in-place writing can leave one torn file if the process dies during that file's write (detected by read-back, reported as RECOVERY_REQUIRED, never repaired; no backups, OD-055). Re-enabling an atomic mode needs an owner-approved metadata inspection/preservation mechanism (OD-058).

### ADR-096 — Dynamic key classification; finite const aliases; unbounded-pattern policy proposed (Atlas validation)
- **Status:** **Accepted** (owner, OD-059 final approval, 2026-12-10). Classification and precision fixes implemented; `WARN_ONLY` is the **active** compiled-in policy from build `56025df4999b` (PHASE_STATUS §20).
- **Context:** Real Atlas validation (owner, Cursor): 1 file, 7 occurrences, coverage COMPLETE, native review — but all 7 proposed keys UNRESOLVED with `DYNAMIC_KEY_OVERLAP` from 9 patterns, e.g. a composable line with prefix "" and suffix "". Root cause: `checkKey` matched a pattern with `startsWith(prefix) && endsWith(suffix)`; with both empty this is true for every key, so a single unbounded expression anywhere in the repository makes every new key UNCERTAIN, and the draft maps every overlap to UNRESOLVED. Bounded and unbounded patterns were not distinguished at validation time.
- **Decision (implemented, deterministic evidence only, nothing executed):** (1) exact existing keys unchanged (CONFLICT → REJECTED); (2) finite values: a block-scoped `const` alias is analysed through its initializer (conditional / `??` / `||` literals become indexed usages; templates become bounded patterns); (3) bounded patterns keep prefix, suffix and ordered middle text (`infix`) and block every key they can produce; (4) a pattern with no static letter/digit text is UNBOUNDED; `checkKey` reports `boundedOverlapping`, `unboundedOverlapping`, `unboundedPolicy` and `unboundedStatus`. Pattern overflow stays blocking.
- **Active policy (OD-059 approved):** `UNBOUNDED_DYNAMIC_KEY_POLICY = "WARN_ONLY"` in `src/intel/key-check.ts` (production default; no override in production code). An unbounded-only overlap no longer blocks a key on its own; each affected key carries the review item `UNBOUNDED_DYNAMIC_KEY_USAGE`, listed in the plan's review requirements and named with the residual risk in the host review-confirmation message. Existing keys, keys present at HEAD, finite alias values, bounded overlaps, case/Unicode variants, duplicates, naming violations, incomplete/unsupported analysis (`LOCAL_KEY_COVERAGE_INCOMPLETE`) and pattern overflow stay blocking. JSON generation, export and source-diff preparation are not blocked by the warning. Reverting to `BLOCK` requires another recorded owner decision.
- **Residual risk (if approved):** an unbounded expression (e.g. `t(titleKey)` with a parameter) may at runtime produce exactly the new key — e.g. a key stored in data, a route, an API response or another component's prop. The MCP cannot see those values; repository-local NOT_FOUND is never global uniqueness, and bulkupsert would then update/define a key that such code already renders. Mitigation: the warning is shown per key; bounded and exact evidence still block.

### ADR-097 — Compact everyday review (PHASE 12.1)
- **Status:** Implemented (2026-12-10); owner review pending.
- **Decision:** The default review shows only: heading with key count, entries (key, read-only TR, EN, selection), stores (names only, none by default, Select all / Clear all), tags, JSON output with record count and Copy, collapsed API settings, one Send Request button. Removed from the default view (kept in tools, server state, hidden diagnostics or collapsed secondary sections): section letters, build/version, repository/branch, draft revision, state source, candidate IDs, paths/lines (tooltip only), technical validation and review codes, tenant/store IDs (tooltip only), mode selector, Apply/Discard, the Confirm button, the permanent diff panel, operation/recovery panels, status dimensions, explanatory paragraphs. Edits are validated automatically (800 ms pause or blur); a value typed while another is being validated stays pending. The view always uses the direct-submission plan (the JSON body is identical). **Send Request** = review confirmation (host dialog 1, incl. coverage and dynamic-key risk) → wait for the settled, unchanged plan → operation → API submission (host dialog 2) — separate authorizations, nothing merged; activation-disabled and other gate reasons are shown in plain words. Manual submission (record export + pasted response) and Status & recovery are collapsed secondary sections shown when relevant; "Replace Static Texts…" appears only after a complete confirmed response, shows the exact diff on request and needs its own host dialog. The API response section appears only after a submission attempt or a recorded pasted response, separating the raw response (as received; Copy Response) from the server's per-record check. Server additions only: `extraction.notInReview` in the review state, `rawResponse` in the execution result, the dynamic-key risk line in the API dialog; agent guidance requires bounded automatic key correction (≤ 3 rounds) and explicit narrowing of unresolved occurrences before opening the review.
- **Evidence:** headless Chrome harness (PHASE_STATUS §22); not actual Cursor.

### ADR-098 — Native MCP prompt `localization` (PHASE 12.2)
- **Status:** Implemented (2026-12-10); owner review pending.
- **Decision:** The canonical agent workflow lives in one module (`src/workflow/localization-workflow.ts`) and is served as exactly one native MCP prompt via the installed SDK's `registerPrompt` (name `localization`, title "Localization", description "Localize current Git changes and open the interactive Localization Review.", no arguments; capability `prompts: { listChanged: false }`). The server instructions embed a summary from the same module. Retrieval only returns text: no tool runs, no repository is read, no state is created, nothing is authorized; the host agent then uses the existing tools with their unchanged safeguards. The workflow covers preparation and review only (health/capabilities → scan → discover → extract → draft → propose → ≤3 automatic correction rounds → narrow unresolved occurrences → open the review; never stores, confirmation, operations, sending, replacement, Git, terminal or other AI services) and asks for one-line chat output. No tool, Cursor Skill/Rule/slash-command file, extension, plugin, background service, sampling or dependency was added.
- **Limits:** whether and how a client surfaces MCP prompts (slash menu, name prefix) is client-specific; protocol tests prove discovery and retrieval only, not IDE display or agent compliance.

## Dependency justifications (INV-010)

| Package | Version | Kind | Justification |
|---|---|---|---|
| `@modelcontextprotocol/server` | 2.4.0 | runtime | Official MCP TypeScript SDK (server, stdio transport) |
| `@modelcontextprotocol/ext-apps` | 2.0.4 | runtime | Official MCP Apps helpers and `App` view class |
| `zod` | 4.6.7 | runtime | Schema validation (SDK peer, config, tool inputs) |
| `parse5` | 8.1.1 | runtime (PHASE 04) | Spec-conformant HTML parsing with exact source locations for the HTML extraction adapter (ADR-049); brings `entities` 9.0.0 transitively |
| `@vue/compiler-dom` | 3.5.47 | runtime (PHASE 04.1) | Official Vue template/SFC parser with exact source locations for the `vue-sfc@1` adapter and Vue key recognition (ADR-055); brings `@vue/compiler-core`, `@vue/shared`, `@babel/parser`, `entities` 7.0.1, `estree-walker`, `source-map-js` transitively (parser APIs only, no direct imports) |
| `@modelcontextprotocol/client` | 2.4.0 | dev | Official SDK client for integration tests |
| `typescript` | 6.0.3 | runtime (since PHASE 03) | Compiler (ADR-021); its parser API is used at runtime for read-only static analysis of repository files (ADR-040) |
| `@types/node` | 24.19.4 | dev | Node type definitions |
| `vitest` | 5.1.2 | dev | Test runner (owner-specified) |
| `eslint`, `@eslint/js`, `typescript-eslint` | 10.16.0, 10.0.1, 8.74.0 | dev | Type-aware linting incl. no-console / no-network-import rules |

PHASE 10, PHASE 11 and the activation milestone added no dependency (the transport uses built-in Node.js modules).

## Change requests

None recorded.
