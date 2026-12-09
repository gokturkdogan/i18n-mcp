# Implementation Roadmap — Localization MCP

| Field | Value |
|---|---|
| Document status | Phase list **[OWNER]**; phase contents and exit criteria **[PROVISIONAL]** |
| Last updated | 2026-12-03 |
| Gate rule | No phase starts without explicit owner approval of the previous phase's report (`PHASE_STATUS.md`). |

## 1. Phase overview

| Phase | Name | Primary outputs | Key dependencies |
|---|---|---|---|
| 00 | Requirements & Architecture | Governance and architecture documents | — |
| 01 | MCP Foundation & Cursor Connectivity | Project scaffold, stdio server, config schema, logging, host capability spike | OD-001, OD-002, OD-004, OD-018, OD-020 |
| 01.1 | Cursor Compatibility, Security & Foundation Fixes (owner-authorized correction phase) | Evidence-based fixes for initial result delivery, structured output, workspace placeholders, elicitation outcomes; host limitations documented | Owner Cursor evidence (EVIDENCE-001…006) |
| 02 | Git Scope Isolation Engine | Git runner, workspace resolver, path guard, scope engine, scope snapshot | — |
| 03 | Repository Intelligence & Existing Key Index | Rule discovery, Localization Profile, key index | OD-013 |
| 03.1 | Dynamic Tags, Payload Export & Configurable API Endpoint (owner-authorized) | Dynamic tag model, single brand registry, pure payload builder, manual JSON export foundation, endpoint model, plan identity, synthetic MCP Apps demo, workflow documentation | OD-006, OD-040…043 |
| 04 | Framework-Aware Static Text Extraction | Adapter interface, first adapter, text-level eligibility | OD-012, OD-013, OD-014, OD-017 |
| 04.1 | Vue 3, Nuxt 4 & Atlas Localization Compatibility (owner-authorized) | `vue-sfc@1` adapter, vue-i18n/@nuxtjs/i18n key recognition, Nuxt alias resolution, runtime/remote message-source coverage, rule-interpretation corrections, extraction outcome distinctions | Owner Atlas evidence; OD-038, OD-039, OD-044…048; BLK-008a…d |
| 05 | Translation & Unique Key Generation | Translation task, validation, uniqueness engine, reservations | OD-015, OD-023 |
| 06 | Brand Registry & Localization API Integration | Registry, payload builder, mock API, gated live client | OD-005, OD-006, OD-009, OD-011; live: BLK-001…006 |
| 07 | Interactive Review & Human Approval | Plan builder/hash, approval gate, MCP Apps view, text fallback | OD-003, OD-019; BLK-007 |
| 08 | Scoped Code Replacement | Replacement engine, import/hook insertion, post-write verification | — |
| 09 | Verification, Recovery & Execution Integrity | State machine hardening, journal, recovery manifest and tool, locks | OD-016 |
| 10 | Security & End-to-End Testing | Threat-table walkthrough with evidence, E2E mock runs, manual Cursor checklist | — |
| 11 | Local Installation, Cursor Integration & Internal Distribution | Install guide, Cursor config, versioning, distribution | OD-021 |

## 2. Phase details and exit criteria

### PHASE 01 — MCP Foundation & Cursor Connectivity
- pnpm project, strict `tsconfig`, Vitest, lint rule against `console.log` in server code, lockfile, Node engine constraint.
- stdio server with read-only diagnostic tools (implemented: `localization_health`, `localization_get_capabilities`, `localization_probe_workspace`, `localization_probe_approval`, `localization_probe_app`, app-only `localization_probe_app_action` — see MCP_TOOL_CONTRACTS §0).
- Config loader with strict schema and `CONFIG_INVALID` handling; stderr structured logging.
- **Host capability spike (RM-01, accepted):** in the team's Cursor version(s): render a minimal MCP Apps view; call an app-only tool from the view; confirm the app-only tool is absent from the agent's tool list and observe what happens if the agent is asked to call it by name; issue a form elicitation; test `roots/list`; test config interpolation for workspace path.
- Exit: server connects in Cursor; protocol test proves stdout cleanliness; spike results recorded with Cursor version/OS; OD-001 and OD-004 resolved with evidence.
- **Status (2026-12-03):** implementation checkpoint reached (automated gates pass; OD-001 resolved; OD-004 direction decided). Cursor GUI observations pending (`CURSOR_COMPATIBILITY.md`); PHASE 01 is not complete until they are recorded and the owner approves.

### PHASE 01.1 — Cursor Compatibility, Security & Foundation Fixes
- Scope: FIX-001…FIX-010 from the owner's PHASE 01.1 brief; no future-phase functionality.
- Exit: automated gates pass; Cursor retest (`MANUAL_SMOKE_TEST.md`) recorded; owner decides OD-030 before PHASE 02.
- **Status (2026-12-04):** implementation checkpoint reached; owner GUI retest pending.

### PHASE 02 — Git Scope Isolation Engine
- **Status (2026-12-04):** **approved by the owner** (PHASE 03 brief), including the final hardening review; owner-reported successful Cursor smoke tests.
- Exit: all Git scope and workspace cases in `TEST_STRATEGY.md` §3 pass (file-level); `.git/index` immutability test passes; scope snapshot and `scopeHash` deterministic.

### PHASE 03 — Repository Intelligence & Existing Key Index
- Exit: profile and index produced for fixture repos and at least one owner-provided real repository (read-only run, results reviewed by owner); completeness reported honestly; prompt-injection fixtures have no effect.
- **Status (2026-12-04):** **approved by the owner** (PHASE 03.1 brief) with owner-reported successful manual tests; the optional real-repository discovery has not been reported.

### PHASE 03.1 — Dynamic Tags, Payload Export & Configurable API Endpoint
- Scope: REQ-PAY-001…008 foundations only — tag model, `src/brands/registry.ts`, pure payload builder and export text, endpoint model (syntax / compiled-in allowlist / no execution), plan identity, synthetic MCP Apps demo, workflow documentation. Not: extraction (04), translation and key generation (05), API client, endpoint authorization and remote uniqueness (06), production review and approval (07), replacement (08), reconciliation/retention (09).
- Exit: automated gates pass; owner Cursor smoke test of the demo (`MANUAL_SMOKE_TEST.md`).
- **Status (2026-12-06):** **approved by the owner** (PHASE 04 brief) with owner-reported successful manual tests.

### PHASE 04 — Framework-Aware Static Text Extraction
- **Status (2026-12-06):** implementation checkpoint reached — generic extraction infrastructure and the standard HTML adapter (`EXTRACTION_POLICY.md`), 4 read-only tools; framework-specific adapters not implemented (BLK-008 open, OD-044); owner Cursor smoke test pending.
- **Status (2026-12-07):** **accepted within documented limitations by the owner** (PHASE 04.1 brief; ADR-049…054). The synthetic PHASE 04 manual smoke test remains a separate owner step.

### PHASE 04.1 — Vue 3, Nuxt 4 & Atlas Localization Compatibility (inserted by the owner, 2026-12-07)
- Scope: `vue-sfc@1` extraction adapter (official Vue parser APIs only), vue-i18n/@nuxtjs/i18n key recognition in scripts and SFC templates with evidence-gated Nuxt auto-imports, Nuxt alias resolution inside the repository, repository-local vs runtime/remote message-source coverage, rule-interpretation corrections, `EMPTY_SCOPE`/`NO_SUPPORTED_FILES` outcomes. Same 21 tools (schemas extended). Not: key generation, translation, reservations (05), API (06), review/approval (07), replacement (08).
- Exit: automated gates pass on a synthetic Vue/Nuxt fixture; compiled-server verification; owner-run read-only Atlas verification (`MANUAL_SMOKE_TEST.md` §2) is required before claiming Atlas support (BLK-008d).
- **Status (2026-12-07):** implementation checkpoint reached.
- **Status (2026-12-08):** **technically approved by the owner** (PHASE 05 brief); actual Atlas verification explicitly **deferred** by the owner (BLK-008d open).
- First adapter only (OD-012). Text-level eligibility (`GIT_SCOPE_POLICY.md` §8).
- Exit: all text-eligibility and extraction cases pass for the first adapter; unsupported constructs produce `manual-review`; supported framework list updated in README.

### PHASE 05 — Translation & Unique Key Generation
- **Status (2026-12-08, PHASE 06 brief):** **technically approved by the owner**; ADR-061…065 accepted within their reported limitations.
- **Status (2026-12-08):** implementation checkpoint reached — server-owned translation drafts, Cursor-Agent proposals, deterministic key/translation validation, same-session reservations, payload-builder compatibility (4 read-only tools, 25 total; `KEY_TRANSLATION_POLICY.md`). Owner review and Cursor smoke test pending.
- Exit: validation and uniqueness matrix passes; a manual Cursor run shows the agent completing a translation task end-to-end on a fixture repo (read-only).

### PHASE 06 — Brand Registry & Localization API Integration
- **Status (2026-12-08, PHASE 07 brief):** **technically approved by the owner**; ADR-066 and ADR-067 accepted (live transport stays disabled), ADR-068 accepted within its limitations, OD-041 foundation accepted.
- **Status (2026-12-08):** implementation checkpoint reached — payload plans from validated drafts, exact JSON export, destination policy (OD-041 foundation), API client foundation with injected transport, conservative response classification, remote verification interface, execution gate (always BLOCKED); 3 read-only tools (28 total). No live execution; API blockers unchanged. Owner review pending.
- Must reuse the PHASE 03.1 registry, payload builder, endpoint model and plan identity (no second implementation); adds the API client, endpoint authorization (OD-041), remote uniqueness / create-only verification and execution plan integration.
- Exit: all 31 brand subsets tested; mock API outcomes tested; allowlist/redirect/HTTP/redaction tests pass; live client refuses construction while prerequisites are unmet. **No live request is made in this phase unless the owner separately approves a controlled test plan after BLK-001…006 are resolved.**

### PHASE 07 — Interactive Review & Human Approval
- **Status (2026-12-09, PHASE 08 brief):** **technically approved by the owner** within documented limitations; ADR-069…071 accepted within their reported limitations.
- **Status (2026-12-08):** implementation checkpoint reached — real MCP Apps review from server-owned drafts (open / update / confirm; 31 tools), validated edits, narrowing, brands, tags, exact JSON export, endpoint levels, review-only host confirmation (ADR-069…071); verified with official SDK clients and the AppBridge harness only. Cursor GUI verification (BLK-007, OD-031) and owner review pending. Execution and replacement stay disabled.
- Exit: approval tests pass (AC-010…AC-013); MCP Apps view and text fallback verified manually in Cursor; if no trusted channel works in the team's Cursor version, mutation stays disabled and this is reported (REQ-APR-006).

### PHASE 08 — Scoped Code Replacement
- **Status (2026-12-09, PHASE 09 brief):** **technically approved** within documented limitations; ADR-072…075 accepted; OD-052 (in-place for synthetic development), OD-053 and OD-054 decided by the owner.
- **Status (2026-12-09):** implementation checkpoint reached — exact replacement plans and localization-only source diffs (3 read-only tools, 34 total), Vue binding resolution with the §8.4 addition policy, review section H, guarded internal writer verified only on synthetic fixtures (ADR-072…075, `REPLACEMENT_POLICY.md`). Production replacement DISABLED; owner review pending.
- Exit: replacement matrix passes on the first adapter (EOL, BOM, mode, ranges, imports/hooks, out-of-scope refusal); golden-file preservation tests pass.

### PHASE 09 — Verification, Recovery & Execution Integrity
- **Status (2026-12-09, PHASE 10 brief):** **technically approved** within documented limitations; ADR-076…078 accepted.
- **Status (2026-12-09):** implementation checkpoint reached — operation lifecycle (ADR-076), per-record reconciliation, in-process repository coordination and memory-only manifests (ADR-077), read-only recovery inspection, exact historical JSON retention, review section I, synthetic execution harness (ADR-078); 4 tools (38 total). Production mutation disabled (BLK-001…007, BLK-009); owner review pending.
- Exit: partial success, unknown outcome and recovery tests pass; journal allows reconstruction after simulated crash at each state; lock behavior tested.

### PHASE 10 — Security & End-to-End Testing
- **Status (2026-12-09, PHASE 11 brief):** **technically approved** within documented limitations; ADR-079…085 accepted, ADR-086 accepted as a recommendation only.
- **Status (2026-12-09):** implementation checkpoint reached — complete synthetic E2E workflow (AC-111…113), six confirmed defects fixed (ADR-079…081, 084, 085), OD-053 rule-driven binding (ADR-082), state-directory foundation not activated (ADR-083), compiled reachability audit (AC-114), production writer assessment (ADR-086); 38 tools unchanged; 637 tests. Owner review pending.
- Exit: every row of the `SECURITY_POLICY.md` §3 threat table has linked test evidence or a documented accepted residual risk; full E2E mock suite passes; manual Cursor checklist completed.

### PHASE 11 — Local Installation, Cursor Integration & Internal Distribution
- **Status (2026-12-09):** implementation checkpoint reached — local install (checkout or local package with lockfile, ADR-087), print-only Cursor config helper and prerequisite diagnostics (ADR-088), install/update/uninstall/diagnostics docs, production activation checklist (`PRODUCTION_ACTIVATION.md`); 38 tools unchanged. **This completes the development roadmap technically; production activation (API submission, verification, source replacement) is a separate owner-approved milestone (`PRODUCTION_ACTIVATION.md`).** Owner review and Cursor smoke test pending.
- Exit: a developer can install from a local directory or internal archive following the README; Cursor configuration documented; versioning and update procedure documented.

### Activation milestone (v0.12.0 activation candidate; owner brief 2026-12-09, RM-03)
- **Status (2026-12-09):** activation candidate implemented — owner API contract adopted (ADR-089), real built-in HTTP transport with test-only loopback (ADR-090), owner-supplied bulkupsert response parser and response-based states (ADR-091), production executor with three host-confirmed execution tools (ADR-092), owner activation policy for durable value-free records and cross-process locks (ADR-093), owner-selectable writer (ADR-094); 41 tools. Verified with isolated loopback test servers and synthetic repositories only. **Not** verified: actual Cursor GUI, the real API, Atlas. Next: the owner's final activation test (`MANUAL_SMOKE_TEST.md` top). Version 1.0.0 is not declared.

## 3. Roadmap refinements — **accepted by the owner in the PHASE 01 brief (ADR-027)**

| ID | Proposal | Justification |
|---|---|---|
| RM-01 | Add a **host capability spike** to PHASE 01 (MCP Apps rendering, app-only tool hiding, elicitation, roots, config interpolation). | The approval design (BLK-007), workspace resolution (OD-004) and SDK choice (OD-001) depend on behavior that is only reported in community posts. Discovering a blocker in PHASE 07 would invalidate earlier work. |
| RM-02 | Implement the plan builder and canonical hashing early in PHASE 06 (with the payload builder) rather than in PHASE 07. | Payload and hash are tightly coupled; testing them together reduces rework. PHASE 07 then focuses on approval and UI. |
| RM-03 | Live API enablement is treated as a separate, owner-approved milestone after PHASE 10, not an automatic part of PHASE 06. | Live-write blockers are external (API team) and may not be resolved on the project timeline; mock mode keeps all other phases unblocked. |
