# Open Decisions and Blockers — Localization MCP

| Field | Value |
|---|---|
| Last updated | 2026-12-03 |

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
| BLK-007 | Any mutation (API or source) | A trusted human approval channel has not been verified in the team's Cursor version (MCP Apps and elicitation both have reported issues). | PHASE 01 spike + owner decision OD-003 | ADR-009 |
| BLK-008 | PHASE 04 adapter work | Target frameworks and representative repositories not yet identified. | Owner | OD-012, OD-013 |

## 2. Open decisions

| ID | Question | Options | Recommendation | Needed by |
|---|---|---|---|---|
| OD-001 | MCP SDK line | (a) v2 split packages `@modelcontextprotocol/server` 2.x + `ext-apps` 2.x; (b) `@modelcontextprotocol/sdk` 1.32.x + `ext-apps` 1.7.x | Decide by PHASE 01 spike. Lean (a) if the v2 line is declared stable and works in Cursor, since current `ext-apps` targets it; otherwise (b). | PHASE 01 |
| OD-002 | Supported Cursor version(s) and operating systems for the team | macOS only / macOS + Windows / + Linux; minimum Cursor version | Owner to state the team's environment; capability spike runs on each supported OS (elicitation issues were reported OS-specific). | PHASE 01 |
| OD-003 | Acceptable trusted approval channel(s) | (a) Apps + elicitation (both required); (b) elicitation alone in text mode; (c) Apps app-only tool alone if elicitation fails; (d) local loopback browser approval page as extra fallback; (e) no mutation without (a) | Accept (a) as primary and (b) as fallback; reject (c); consider (d) only if spike shows elicitation unusable. | PHASE 07 (preliminary answer PHASE 01) |
| OD-004 | How the target repository path is supplied | (a) agent passes `repositoryPath`; (b) global Cursor config with workspace variable interpolation (if supported); (c) optional `allowedRepositoryParents` allowlist in MCP config | (a) + (c), plus (b) if the spike confirms interpolation; all sources must agree. | PHASE 01 |
| OD-005 | `lastModifiedId` value and meaning | 0 / 1 / per-developer ID / API-provided | Keep configurable, provisional `1`; confirm with API team. | Live enablement |
| OD-006 | `tag` value and meaning (`"atlas"`) | Fixed / per repository / per team | Configurable, provisional `["atlas"]`; owner to confirm meaning. | PHASE 06 |
| OD-007 | Remote key existence / safe creation mechanism | Create-only endpoint; conditional create; lookup + accepted race risk | Ask API team for create-only or conditional create. | Live enablement (BLK-001) |
| OD-008 | Verification method after writes | Lookup endpoint; item-level response | Lookup by `(key, tenantId, storeId)` returning values. | Live enablement (BLK-002) |
| OD-009 | Authentication and secret storage | None / API key / bearer token; env var / OS keychain | Env var referenced by name; keychain only if required by policy. | PHASE 06 |
| OD-010 | Internal HTTP policy | Accept HTTP for test env / require HTTPS | Owner/security to confirm. | Live enablement (BLK-005) |
| OD-011 | Batch size and splitting | Single request per plan / split with explicit approval | Single request; refuse plans exceeding the limit once known. | PHASE 06 |
| OD-012 | First framework adapter(s) | React (TSX/JSX), Next.js, Angular, Vue, plain HTML | Owner to name the frameworks of the target repositories; recommend one adapter first. | PHASE 04 |
| OD-013 | Representative target repositories for read-only analysis and fixtures | — | Owner to provide 1–2 repositories (read-only use; anonymized fixtures). | PHASE 03 |
| OD-014 | Cross-file moved text | Exclude by default / manual review / treat as new | Exclude by default, listed as `probable-move` in review. | PHASE 04 |
| OD-015 | Behavior when no key convention can be determined | Block those candidates / owner-defined default convention in MCP config | Block, with optional owner-defined per-repo profile override. | PHASE 05 |
| OD-016 | Local state location and retention | `~/.localization-mcp` / XDG dirs; retention 30/90 days / manual | `~/.localization-mcp/state`, manifests kept until recovered or manually removed. | PHASE 09 |
| OD-017 | Entirely new files (added/untracked): are all their texts eligible? | All eligible (subject to move check) / require developer confirmation per file | All eligible, subject to cross-file move check, visible in review. | PHASE 04 |
| OD-018 | Replace the current `.gitignore` (Visual Studio template) with a Node/TypeScript-appropriate one | Replace / extend | Replace in PHASE 01. Verified with `git check-ignore` on 2026-12-03: `dist/`, `build/`, `coverage/` and `.DS_Store` are **not** ignored; `node_modules/`, `out/`, `.env` are. | PHASE 01 |
| OD-019 | Guidance on Cursor auto-run for this server and terminal commands | Require manual tool approval / allow auto-run | Recommend manual approval for this server's destructive tools and terminal commands; not relied on for safety. | PHASE 11 |
| OD-020 | Configuration file location and per-repository profile overrides | `~/.config/localization-mcp/config.json` / install-dir config | Per-user config dir; overrides keyed by canonical repo path or remote URL. | PHASE 01 |
| OD-021 | Distribution method | Internal Git repository clone / packed tarball / internal npm registry | Clone or tarball (no remote Git required to run). | PHASE 11 |
| OD-022 | Allow correcting Turkish source text in review | No (current) / Yes with diff | No; [FUTURE]. | — |
| OD-023 | Identical Turkish texts at multiple new locations in one plan | One key per candidate / one shared new key | One key per candidate (ADR-017), unless owner prefers grouping. | PHASE 05 |
| OD-024 | Approval of the refined execution state names (`ARCHITECTURE.md` §7) | Accept refined / keep brief's list | Accept refined (adds `TRANSLATION_PENDING`, `API_VERIFYING`, `API_PARTIAL`, `API_OUTCOME_UNKNOWN`, `RECOVERY_REQUIRED`; merges `TRANSLATED` into `VALIDATED` flow). | PHASE 07 |
| OD-025 | Roadmap refinements RM-01…RM-03 (`IMPLEMENTATION_ROADMAP.md` §3) | Accept / reject each | Accept all three. | Before PHASE 01 |
