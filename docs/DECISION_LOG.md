# Decision Log — Localization MCP

| Field | Value |
|---|---|
| Last updated | 2026-12-03 |

## Status values

| Status | Meaning |
|---|---|
| **Owner-mandated** | Directly derived from an explicit owner requirement in the PHASE 00 brief. Recorded as a decision for traceability; changing it requires an owner change request. |
| **Proposed** | Architect's recommendation. **Not approved.** Becomes `Approved` only when the owner approves it (date and approver recorded). |
| **Approved** | Approved by the owner. |
| **Superseded** | Replaced by a later decision (link). |

No decision in this log currently has status `Approved`. Owner approval of the PHASE 00 report may approve some or all `Proposed` entries.

## Decisions

### ADR-001 — Local stdio MCP server in TypeScript
- **Status:** Owner-mandated (INV-001, §4 of brief)
- **Decision:** Node.js + strict TypeScript + pnpm; official MCP TypeScript SDK; stdio transport; no remote hosting or infrastructure.

### ADR-002 — Session-oriented, narrow tool surface with server-side state machine
- **Status:** Proposed
- **Context:** The brief requires that tools cannot bypass execution states and that low-level mutation tools are not exposed.
- **Decision:** ~8 model-visible tools and 3 app-only tools operating on a server-held session (`MCP_TOOL_CONTRACTS.md`). Mutation only inside execution tools that obtain approval themselves.
- **Alternatives:** one tool per engine (more flexible, but exposes intermediate states and makes bypass easier); a single monolithic tool (cannot support the agent translation round-trip).

### ADR-003 — Explicit workspace resolution; roots optional; `cwd` never used
- **Status:** Proposed (depends on OD-004 spike)
- **Decision:** Agreement-required resolution from tool argument, configured env value and single MCP root (`ARCHITECTURE.md` §4.1); human sees the resolved repository before approval.
- **Context:** Cursor `roots/list` reportedly unsupported (community reports); `process.cwd()` of a stdio server is not the workspace.

### ADR-004 — Net working-tree scope via a single HEAD comparison
- **Status:** Proposed (semantics Owner-mandated by REQ-GIT-001/002)
- **Decision:** `git diff HEAD --name-status -z -M` + `git ls-files --others --exclude-standard -z`; hardened, read-only Git runner with `--no-optional-locks` (`GIT_SCOPE_POLICY.md` §3).
- **Alternatives:** concatenating `--cached` and unstaged diffs (rejected by the brief: duplicates/reverted candidates); libgit2 bindings (extra native dependency, INV-010).

### ADR-005 — Text-level eligibility by normalized multiset comparison within changed hunks
- **Status:** Proposed
- **Decision:** `GIT_SCOPE_POLICY.md` §5: candidates are text nodes whose normalized value has positive excess over the baseline and lie in changed hunks; ambiguity → manual review; cross-file moves excluded by default.
- **Alternatives:** line-diff only (flags reformatted and moved text — violates REQ-GIT-007); full AST tree-diff (complex, fragile; INV-010).

### ADR-006 — Localization Profile; deterministic enforcement only of structured constraints
- **Status:** Proposed
- **Decision:** Rules are discovered and excerpted; only structured fields (key regex, translation access pattern) are enforced deterministically; excerpts are shown to agent and human. Missing/ambiguous conventions block replacement for affected candidates.
- **Rationale:** Natural-language rules cannot be reliably compiled; pretending otherwise would give false assurance.

### ADR-007 — Translation via agent-orchestrated structured task, no sampling
- **Status:** Proposed (INV-011 Owner-mandated)
- **Decision:** Server issues a task; the Cursor Agent returns `{candidateId, en, key}`; server validates. MCP sampling is not used because Cursor support is unverified.

### ADR-008 — Canonical plan and SHA-256 plan hash bind approval
- **Status:** Proposed
- **Decision:** Canonical JSON (RFC 8785 JCS or documented equivalent) of the full plan, including payload bytes and file post-image hashes; approval references the hash; plan code (12 hex chars) shown to humans.

### ADR-009 — Two-factor human approval: MCP Apps review + elicitation confirmation; fail closed
- **Status:** Proposed (blocked by BLK-007, OD-003)
- **Context:** MCP Apps spec gives no way to distinguish app-originated tool calls from model calls; elicitation responses come from the client UI. Both features have reported reliability issues in Cursor.
- **Decision:** `ARCHITECTURE.md` §6. Text-mode fallback with elicitation only. No trusted channel → no mutation.
- **Alternatives:** Cursor's per-tool "Run" approval (can be auto-approved; confirms agent args, not the plan — rejected as sole factor); typed confirmation code in chat (the agent sees the code — rejected); local loopback browser approval page (viable but adds an HTTP listener and browser step — kept as OD-003 option).

### ADR-010 — Live API writes disabled by default; mock-first development
- **Status:** Owner-mandated (brief §14)
- **Decision:** Live client cannot be constructed until all prerequisites in `API_CONTRACT.md` §5.3 are met and approved. Compiled-in endpoint allowlist; test environment only; redirects refused.

### ADR-011 — Per-key, all-brand verification gate before replacement
- **Status:** Owner-mandated (INV-008, brief §18)

### ADR-012 — Minimal in-place range patching; no formatter or AST reprinting
- **Status:** Proposed (preservation requirements Owner-mandated)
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
- **Status:** Proposed
- **Context:** npm `latest` (2026-12-03): `@modelcontextprotocol/sdk` 1.32.2 (v1 maintenance line) vs `@modelcontextprotocol/server` 2.4.0; `@modelcontextprotocol/ext-apps` 2.x requires the v2 packages, 1.7.x requires sdk ≥ 1.29.
- **Decision:** Resolve OD-001 with evidence from the PHASE 01 spike in Cursor.

### ADR-017 — One new key per candidate by default
- **Status:** Proposed (OD-023)
- **Decision:** Identical Turkish texts at different candidate locations in one plan each get their own new key, per INV-004's "every newly accepted candidate". Grouping requires owner decision.

## Change requests

None recorded.
