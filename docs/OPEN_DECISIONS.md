# Open Decisions and Blockers — Localization MCP

| Field | Value |
|---|---|
| Last updated | 2026-12-06 (PHASE 04) |

Open decisions (OD) need an owner or external answer. Blockers (BLK) prevent a specific capability until resolved; they never block mock-mode development unless stated. A recommendation is **[PROVISIONAL]** until the owner approves it.

## 1. Blockers

| ID | Blocks | Description | Resolution needed from | Related |
|---|---|---|---|---|
| BLK-001 | Live API writes | No known overwrite-safe creation mechanism for `bulkupsert` (create-only, conditional create, or lookup + accepted residual risk). | Localization API team / owner | U-API-01…05, INV-007 |
| BLK-002 | Live API writes; INV-008 in live mode | No known per-record verification mechanism (lookup endpoint or item-level response). | API team | U-API-01, 07, 09 |
| BLK-003 | Live API writes | Success, failure and partial-success response schemas unknown. | API team | U-API-07…09 |
| BLK-004 | Live API writes | Authentication requirements unknown. | API team / owner | U-API-11, OD-009 |
| BLK-005 | Live API writes | Plain-HTTP internal endpoint: owner confirmation of internal network policy required. | Owner / security | SECURITY_POLICY §4.6 |
| BLK-006 | Live API writes | `lastModifiedId` semantics unconfirmed (examples used `0` and `1`). | API team | U-API-14, OD-005 |
| BLK-007 | Any mutation (API or source) | A trusted human confirmation channel has not been sufficiently verified. **Partial evidence (owner, 2026-12-04):** agent-initiated elicitation displayed a real Cursor dialog and returned `accepted` (EVIDENCE-006). **Still unverified:** decline, cancel/dismiss, timeout in Cursor; app-initiated elicitation (static risk S-8); plan-bound confirmation (future). | RETEST-06/07 + owner decision OD-003/OD-031 | ADR-009 |
| BLK-008 | Framework-specific extraction adapters | Target frameworks and representative repositories not yet identified. PHASE 04 implemented only the generic HTML adapter on synthetic fixtures (ADR-052). PHASE 03 detection was verified on synthetic fixtures only; this does not establish company framework or localization support (an optional owner-run read-only discovery in Cursor may supply evidence). | Owner | OD-012, OD-013 |

## 2. Open decisions

| ID | Question | Options | Recommendation | Needed by |
|---|---|---|---|---|
| OD-001 | MCP SDK line | — | **Resolved (PHASE 01) → ADR-019:** `@modelcontextprotocol/server` 2.4.0 + `ext-apps` 2.0.4. Cursor runtime check pending. | — |
| OD-002 | Supported Cursor version(s) and operating systems for the team | macOS only / macOS + Windows / + Linux; minimum Cursor version | **Partially answered:** immediate development on macOS (owner); long-term portable to Windows/Linux. Owner machine: Cursor 3.31.11, macOS 27.2.1 arm64. Still open: team-wide minimum Cursor version and OS list. | PHASE 07 |
| OD-003 | Acceptable trusted approval channel(s) | (a) MCP Apps review + host elicitation confirmation; (b) local browser review alternative (threat model ARCHITECTURE §6.4); (c) no mutation | **Direction set by owner (COR-004):** (a) preferred; visibility is not authorization; text-only review is not a substitute (COR-005). Open until Cursor evidence exists; (b) to be proposed only if (a) fails in Cursor. | PHASE 07 |
| OD-004 | How the target repository path is supplied | argument / `LOCALIZATION_MCP_WORKSPACE` / MCP roots / `allowedRoots` | **Direction decided → ADR-023/030; reused by the PHASE 02 scope scan.** Owner observation: argument and `LOCALIZATION_MCP_WORKSPACE` agreed on the Atlas repository; `roots/list` returned an error. Native roots remain unverified; scans do not depend on them. | — |
| OD-005 | `lastModifiedId` value and meaning | 0 / 1 / per-developer ID / API-provided | Keep configurable, provisional `1`; confirm with API team. | Live enablement |
| OD-006 | `tag` value and meaning (`"atlas"`) | Fixed / per repository / per team | **Partially resolved (owner, PHASE 03.1):** tags are user-selected per session (one or several), default `["atlas"]`. Still open: meaning of tags and API-side rules (OD-040). | PHASE 06 |
| OD-007 | Remote key existence / safe creation mechanism | Create-only endpoint; conditional create; lookup + accepted race risk | Ask API team for create-only or conditional create. | Live enablement (BLK-001) |
| OD-008 | Verification method after writes | Lookup endpoint; item-level response | Lookup by `(key, tenantId, storeId)` returning values. | Live enablement (BLK-002) |
| OD-009 | Authentication and secret storage | None / API key / bearer token; env var / OS keychain | Env var referenced by name; keychain only if required by policy. | PHASE 06 |
| OD-010 | Internal HTTP policy | Accept HTTP for test env / require HTTPS | Owner/security to confirm. | Live enablement (BLK-005) |
| OD-011 | Batch size and splitting | Single request per plan / split with explicit approval | Single request; refuse plans exceeding the limit once known. | PHASE 06 |
| OD-012 | First framework adapter(s) | React (TSX/JSX), Next.js, Angular, Vue, plain HTML | Owner to name the frameworks of the target repositories; recommend one adapter first. | PHASE 04 |
| OD-013 | Representative target repositories for read-only analysis and fixtures | — | Owner to provide 1–2 repositories (read-only use; anonymized fixtures). PHASE 03 offers an owner-controlled read-only discovery prompt (`MANUAL_SMOKE_TEST.md`) whose summary the owner may share; Claude Code does not access company repositories. | PHASE 04 |
| OD-014 | Cross-file moved text | Exclude by default / manual review / treat as new | Exclude by default, listed as `probable-move` in review. | PHASE 04 |
| OD-015 | Behavior when no key convention can be determined | Block those candidates / owner-defined default convention in MCP config | Block, with optional owner-defined per-repo profile override. | PHASE 05 |
| OD-016 | Local state location and retention | `~/.localization-mcp` / XDG dirs; retention 30/90 days / manual | `~/.localization-mcp/state`, manifests kept until recovered or manually removed. | PHASE 09 |
| OD-017 | Entirely new files (added/untracked): are all their texts eligible? | All eligible (subject to move check) / require developer confirmation per file | All eligible, subject to cross-file move check, visible in review. | PHASE 04 |
| OD-018 | Replace the Visual Studio `.gitignore` | — | **Resolved (PHASE 01):** replaced with root-anchored Node/TypeScript rules; verified with `git check-ignore` (dist, build, coverage, env files, local state, OS artifacts ignored; src, docs, tests, lockfile not ignored). | — |
| OD-019 | Guidance on Cursor auto-run for this server and terminal commands | Require manual tool approval / allow auto-run | Recommend manual approval for this server's destructive tools and terminal commands; not relied on for safety. | PHASE 11 |
| OD-020 | Configuration file location and per-repository profile overrides | — | **Location resolved → ADR-022.** Per-repository overrides were not needed for PHASE 03 synthetic evidence; see OD-039. | PHASE 05 |
| OD-021 | Distribution method | Internal Git repository clone / packed tarball / internal npm registry | Clone or tarball (no remote Git required to run). | PHASE 11 |
| OD-022 | Allow correcting Turkish source text in review | No (current) / Yes with diff | No; [FUTURE]. | — |
| OD-023 | Identical Turkish texts at multiple new locations in one plan | — | **Resolved by owner (COR-002):** one new key per eligible occurrence (REQ-KEY-009, ADR-017). | — |
| OD-024 | Refined execution state names | — | **Resolved:** accepted by owner (ADR-026), provided no unsafe transitions. | — |
| OD-025 | Roadmap refinements RM-01…RM-03 | — | **Resolved:** accepted by owner (ADR-027). | — |
| OD-026 | Migration from push-style elicitation/roots to `inputRequired` (protocol 2026-07-28) | Migrate when Cursor's client adopts 2026-07-28 / keep 2025-era | Keep 2025-era push-style while Cursor negotiates `2025-11-25`; re-check Cursor's client protocol at each phase start. | Ongoing |
| OD-027 | `@modelcontextprotocol/ext-apps` 2.1.0 is published but not tagged `latest` | Stay on 2.0.4 / move to 2.1.0 | Stay on the `latest`-tagged 2.0.4 until 2.1.x is tagged. | PHASE 07 |
| OD-028 | Technology of the final PHASE 07 review UI | Framework-free (as the probe) / React single-file bundle / other | Decide in PHASE 07 using the probe's Cursor results; keep no external resources. | PHASE 07 |
| OD-029 | Accept the text-marker + state-fetch correlation (ADR-028) as the pattern for future review sessions? | Accept / require native structured delivery only | Accept for read-only state; never for authorization. | PHASE 07 |
| OD-030 | Residual host limitation: app-only tools visible to the Cursor Agent | — | **Resolved — accepted by owner (PHASE 02 brief, ADR-037).** No security property depends on visibility. | — |
| OD-031 | If app-initiated elicitation is unreliable in Cursor (RETEST-06), adopt the frozen-plan + agent-visible confirmation fallback (ARCHITECTURE §6.6)? | Adopt / browser alternative (§6.4) / keep writes disabled | Decide after RETEST-06; adopt §6.6 if the agent-initiated dialog remains reliable. | PHASE 07 |
| OD-032 | Minimum supported Git version | — | **Resolved and approved by owner (PHASE 03 brief):** minimum **2.54.0** (lowest verified), runtime feature probe with all hardening options, `GIT_UNSUPPORTED` fail-closed, no weaker fallback (GIT_SCOPE_POLICY §4.4). Windows/Linux and other versions unverified. | — |
| OD-033 | Tracked files matching ignore rules | — | **Resolved by owner:** retain exclusion (`TRACKED_BUT_IGNORED`) as an intentional localization policy — not a claim that Git ignores tracked files. | — |
| OD-034 | Moved-and-edited files without `git mv` | — | **Resolved and approved by owner (PHASE 03 brief):** ambiguous moves never become whole-file additions; bounded similarity analysis, uncertain → `AMBIGUOUS_RENAME` (GIT_SCOPE_POLICY §6). | — |
| OD-035 | Sparse-checkout repositories | — | **Resolved by owner:** unsupported, fail closed (`SPARSE_CHECKOUT_UNSUPPORTED`; eligible skip-worktree entries → `HIDDEN_INDEX_FLAGS`). | — |
| OD-036 | Official Cursor rule semantics | — | **Accepted by owner (PHASE 03.1 brief):** conservative applicability (unverified aspects stay `POTENTIAL`) per ADR-041; official verification still welcome. | — |
| OD-037 | Unbounded dynamic key usages and heuristic helper calls | — | **Decided by owner (PHASE 03.1 brief):** unresolved dynamic keys remain `UNCERTAIN` (never available). | — |
| OD-038 | TypeScript path alias / re-export resolution | — | **Owner direction (PHASE 03.1 brief):** implement only when actual repository requirements show the need. | When evidence exists |
| OD-039 | Custom/API-driven localization helper support | — | **Owner direction (PHASE 03.1 brief):** only from actual repository evidence; never hardcoded. | When evidence exists |
| OD-040 | API-side tag rules (allowed characters, length, count, whether an empty tag array is valid) and the meaning of tags | Confirm with the API team / keep provisional product validation | Keep the provisional validation (ADR-045) and the "at least one tag" product rule until the API contract states otherwise. | PHASE 06 |
| OD-041 | How destinations other than the owner default become authorized for live execution | Compiled-in list changed per owner change request / signed or owner-protected local list / none | Keep compiled-in only (current); decide with BLK-004/005 in PHASE 06. Never tool input, repository content or agent-editable configuration. | PHASE 06 |
| OD-042 | Retention and privacy of executed payloads (REQ-PAY-009) | In-memory per session / local file with retention / none | Decide with the recovery manifest design (OD-016); payloads contain no secrets but contain unreleased texts. | PHASE 09 |
| OD-043 | Clipboard support in Cursor's MCP Apps sandbox | Clipboard API / selection copy / host-mediated action / manual selection only | The owner reported successful PHASE 03.1 manual tests but not which copy mechanism worked; still open until that observation is recorded. The view never claims success it did not observe. | PHASE 07 |
| OD-044 | First framework-specific extraction adapter | — | **Owner direction (PHASE 04 final brief):** selection requires representative evidence (owner diagnostic in `MANUAL_SMOKE_TEST.md`); no adapter is implemented speculatively. | Before PHASE 05 automation on company code |
| OD-045 | Rich text and interpolation | — | **Decided by owner (PHASE 04 final brief):** remain unsupported and explicitly excluded (`MIXED_INLINE_CONTENT`, `TEMPLATE_EXPRESSION_OR_INTERPOLATION`). | — |
| OD-046 | Unknown custom-component properties | — | **Decided by owner (PHASE 04 final brief):** remain UNCERTAIN (never candidates) until evidence-based support is approved. | — |
| OD-047 | Language hints | — | **Decided by owner (PHASE 04 final brief):** diagnostic labels only, never automatic exclusion rules. | — |
