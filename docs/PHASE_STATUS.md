# Phase Status — Localization MCP

| Field | Value |
|---|---|
| Last updated | 2026-12-09 (activation candidate) |
| Current phase | **ACTIVATION CANDIDATE v0.12.0 — implemented and tested (§17): host-confirmed direct bulkupsert submission through the real built-in transport, owner-contract response validation, pasted-response recording, host-confirmed source replacement with the owner writer policy, durable value-free records and cross-process locks under the owner policy. Verified only with isolated loopback test servers and synthetic repositories. Not verified: actual Cursor GUI (BLK-007), the real Beymen API, Atlas (BLK-008d). Owner review and the owner-executed final activation test pending; 1.0.0 not declared** |
| Next phase | None. Final activation check implemented (§18, build `24505e386a92`, 650/650); next: owner approval of the policies, the owner-executed final test (`MANUAL_SMOKE_TEST.md` top) and review. 1.0.0 not declared |

## 1. Phase table

| Phase | Status | Approved by / date |
|---|---|---|
| 00 Requirements & Architecture | **Conditionally approved** (corrections COR-001…COR-005 applied in PHASE 01) | Owner, PHASE 01 brief, 2026-12-03 |
| 01 MCP Foundation & Cursor Connectivity | Automated gates passed; owner Cursor tests performed (EVIDENCE-001…006) revealing issues addressed in 01.1 | Owner, PHASE 01.1 brief, 2026-12-04 (automated gates accepted) |
| 01.1 Cursor Compatibility, Security & Foundation Fixes | Owner-verified in Cursor (build identity, native MCP Apps, correlation, interaction) | Owner, PHASE 02 brief, 2026-12-04 |
| 02 Git Scope Isolation Engine | **Approved** incl. final hardening; owner-reported successful Cursor smoke tests | Owner, PHASE 03 brief, 2026-12-04 |
| 03 Repository Intelligence & Existing Key Index | **Approved**; owner-reported successful manual tests | Owner, PHASE 03.1 brief, 2026-12-04 |
| 03.1 Dynamic Tags, Payload Export & Configurable API Endpoint | **Approved**; owner-reported successful manual tests | Owner, PHASE 04 brief, 2026-12-06 |
| 04 Framework-Aware Static Text Extraction | **Accepted within documented limitations** (ADR-049…054); the synthetic PHASE 04 Cursor smoke test is still a separate owner step | Owner, PHASE 04.1 brief, 2026-12-07 |
| 04.1 Vue 3, Nuxt 4 & Atlas Localization Compatibility (owner-inserted) | **Technically approved**; actual Atlas verification explicitly deferred by the owner (BLK-008d open) | Owner, PHASE 05 brief, 2026-12-08 |
| 05 Translation & Unique Key Generation | **Technically approved**; ADR-061…065 accepted within reported limitations | Owner, PHASE 06 brief, 2026-12-08 |
| 06 Brand Registry & Localization API Integration | **Technically approved**; ADR-066/067 accepted (live transport disabled), ADR-068 accepted within its limitations, OD-041 foundation accepted | Owner, PHASE 07 brief, 2026-12-08 |
| 07 Interactive Review & Human Approval | **Technically approved** within documented limitations; ADR-069…071 accepted within their reported limitations | Owner, PHASE 08 brief, 2026-12-09 |
| 08 Scoped Code Replacement | **Technically approved** within documented limitations; ADR-072…075 accepted; OD-052 (in-place for synthetic development), OD-053, OD-054 decided | Owner, PHASE 09 brief, 2026-12-09 |
| 09 Verification, Recovery & Execution Integrity | **Technically approved** within documented limitations; ADR-076…078 accepted; OD-016 (synthetic state directory), OD-042 (bounded memory), OD-052 (in-place for synthetic testing), OD-055 (no persistent backups) decided | Owner, PHASE 10 brief, 2026-12-09 |
| 10 Security & End-to-End Testing | **Technically approved** within documented limitations; ADR-079…085 accepted, ADR-086 accepted as a recommendation only, OD-053 and OD-057 accepted | Owner, PHASE 11 brief, 2026-12-09 |
| 11 Local Installation, Cursor Integration & Internal Distribution | Implementation checkpoint; ADR-087/088 accepted by the owner in the activation brief | Owner, activation brief, 2026-12-09 |
| Activation candidate (v0.12.0) | **Technically accepted** within its reported limitations (build `47139538194b`, 41 tools, 648/648); ADR-089…094 accepted within their limitations | Owner, final activation check brief, 2026-12-09 |
| Final activation owner configuration & safety check | Correction implemented (§18): writer metadata safety (ADR-095); owner review and owner-executed final test pending | — |

## 2. PHASE 00 record (summary)

Deliverables: 15 governance/architecture documents. No code, no API access. Starting state was commit `19ec897` with a placeholder README and a Visual Studio `.gitignore`. The owner committed the PHASE 00 documents as `5badc95`.

## 3. PHASE 01 record

### 3.1 Environment (observed 2026-12-03)

| Item | Value |
|---|---|
| OS / CPU | macOS 27.2.1 (build 26B131), arm64 |
| Node.js | v24.22.1 (via nvm: `~/.nvm/versions/node/v24.22.1/bin/node`) |
| pnpm | 10.28.2 (Homebrew) |
| Git | 2.54.0 (Apple Git-157) |
| Cursor | 3.31.11 at `/Applications/Cursor.app`; bundled MCP client `@modelcontextprotocol/sdk` 1.25.1 |
| Global Cursor MCP config | exists, valid JSON, 1 server entry (a Figma entry); **not modified** and its contents not printed |
| Git at start of PHASE 01 | branch `main`, clean, HEAD `5badc95` |

### 3.2 Corrections applied (before implementation)

| ID | Applied to |
|---|---|
| COR-001 occurrence-aware detection | PROJECT_REQUIREMENTS (REQ-GIT-006, new REQ-GIT-011, AC-005), GIT_SCOPE_POLICY §8.2–8.3, TEST_STRATEGY, DECISION_LOG (ADR-005 superseded by ADR-018) |
| COR-002 unique key per occurrence | REQ-KEY-009, glossary, ARCHITECTURE §4.6, ADR-017 approved, OD-023 resolved |
| COR-003 scope precision | REQ-GIT-012, GIT_SCOPE_POLICY §8.4, UI_SPECIFICATION §3.3 |
| COR-004 approval trust boundary | REQ-APR-007, ARCHITECTURE §6 (rewritten incl. browser alternative threat model), SECURITY_POLICY §4.3, MCP_TOOL_CONTRACTS §4, BLK-007 kept open |
| COR-005 interactive review mandatory | REQ-UI-009, UI_SPECIFICATION §6, ARCHITECTURE §6.3 |

### 3.3 Quality gates (actual runs, 2026-12-03)

| Command | Exit code | Result |
|---|---|---|
| `pnpm install --frozen-lockfile` | 0 | lockfile consistent |
| `pnpm typecheck` | 0 | no errors |
| `pnpm lint` | 0 | no errors, no warnings |
| `pnpm build` | 0 | 24 JS files in `dist/` (228 KB) |
| `pnpm test` | 0 | 9 files, **80 passed**, 0 failed, 0 skipped (macOS) |
| `pnpm check` | 0 | all of the above in sequence |
| `pnpm audit` | 0 | "No known vulnerabilities found" |
| Compiled probe page | — | `dist/ui/app-probe-html.js` output parses with `node --check` |

Test counts per file: elicitation 8, server 10, side-effects 6, stdio 4, workspace 20, app-probe-html 5, config 16, logger 4, probe-logic 7.

### 3.4 Implementation acceptance gates

| Gate | Result | Evidence |
|---|---|---|
| Documentation corrections applied | Met | §3.2 |
| Node.js TypeScript project initialized | Met | `package.json`, `tsconfig*.json`, strict options |
| Official MCP SDK selected and justified | Met | ADR-019 |
| Dependency versions locked | Met | exact versions in `package.json`; `pnpm-lock.yaml` |
| Local stdio server operational | Met | `stdio.test.ts` (compiled `dist/index.js`) |
| Diagnostic tools discoverable and callable | Met | `server.test.ts`, `stdio.test.ts` |
| Structured diagnostic output | Met | `structuredContent` (+ `outputSchema` for health/approval probe) |
| Configuration validated | Met | `config.test.ts` |
| Logging does not corrupt stdio | Met | `stdio.test.ts` (every stdout line is JSON-RPC with debug logging) |
| Workspace validation strategy at diagnostic level | Met | `workspace.test.ts`, ADR-023 |
| Harmless MCP Apps probe | Met (server side) | `app-probe-html.test.ts`, `server.test.ts` |
| Harmless elicitation probe | Met (server side) | `elicitation.test.ts` |
| Local Cursor configuration example | Met | `integrations/cursor/` |
| Automated tests pass | Met | §3.3 |
| Production build succeeds | Met | §3.3 |
| Compiled server startup verified | Met | `stdio.test.ts`; manual raw-stdio handshake |
| No Beymen API request made | Met | no network code in `src/` (scanned by test); no request issued during the phase |
| No company frontend repository modified | Met | only this project and OS temp/scratch directories were written |
| No production mutation capability exists | Met | static source scans in `side-effects.test.ts` |
| No automatic Git mutation occurred | Met | no Git commands that mutate this or any repository were run by the server or by me; test fixtures run `git init/add/commit` only inside temporary directories |

### 3.5 Manual Cursor host acceptance gates

| Gate | Status |
|---|---|
| Actual Cursor connection established | **Pending** (not observed) |
| Actual tool discovery and execution observed | **Pending** |
| Actual MCP Apps rendering verified | **Pending** |
| Actual brand checkbox interaction verified | **Pending** |
| Actual UI-to-server diagnostic call verified | **Pending** |
| Actual elicitation behavior verified | **Pending** |
| Workspace context behavior verified | **Pending** |

Procedure: `MANUAL_SMOKE_TEST.md`. Results go to `CURSOR_COMPATIBILITY.md` §5.

### 3.6 Items requiring owner action/approval before PHASE 02

1. Run the manual smoke test and supply the evidence (or approve proceeding with gates pending).
2. Approve ADR-019…ADR-025 (SDK, module format, TypeScript pin, configuration, workspace direction, probe construction, evidence vocabulary).
3. Answer OD-002 (team Cursor versions/OS) and note OD-026…OD-028.
4. Review the files added in PHASE 01 and commit them if satisfied (no commit was made).

## 4. PHASE 01.1 record

### 4.1 Inputs
Owner-reported Cursor evidence EVIDENCE-001…006 (Cursor 3.31.11, macOS arm64, PHASE 01 build), recorded in `CURSOR_COMPATIBILITY.md` §4. Baseline re-verified before changes: owner commit `c5f7931`, clean tree, `pnpm check` exit 0, 80/80 tests.

### 4.2 Results per FIX

| FIX | Status | Evidence |
|---|---|---|
| FIX-001 initial result delivery | FIXED — MANUAL VERIFICATION PENDING (native structured delivery itself: probable HOST LIMITATION) | Static S-5; PHASE 01 view logic analysis; ADR-028; `app-lifecycle.test.ts`, `probe-view.test.ts` |
| FIX-002 app-only visibility | CONFIRMED HOST LIMITATION (root cause in host unresolved; our metadata spec-correct) | EVIDENCE-005; static S-7; `raw-protocol.test.ts` |
| FIX-003 structured output | FIXED AND AUTOMATED VERIFIED at protocol level; agent text-only delivery is host behavior | ADR-029; `raw-protocol.test.ts` |
| FIX-004 workspace discovery | FIXED — MANUAL VERIFICATION PENDING | ADR-030; `workspace.test.ts` (26) |
| FIX-005 preserve elicitation accept | NO CHANGE REQUIRED (accept path unchanged; regression-tested) | `elicitation.test.ts` |
| FIX-006 negative/timeout paths | FIXED AND AUTOMATED VERIFIED; Cursor decline/cancel pending | ADR-031; `elicitation.test.ts` (14) |
| FIX-007 app-initiated confirmation | PARTIALLY RESOLVED (works with a spec host in automation; Cursor untested; static risk S-8; fallback designed) | `app-lifecycle.test.ts`; ARCHITECTURE §6.6; OD-031 |
| FIX-008 diagnostic state consistency | FIXED — MANUAL VERIFICATION PENDING | `probe-view.test.ts` (21) |
| FIX-009 regression tests / capability reporting | FIXED AND AUTOMATED VERIFIED | 132 tests; capability evidence unchanged in vocabulary, extended with state-fetch evidence |
| FIX-010 documentation | Done | This file, `CURSOR_COMPATIBILITY.md`, `MANUAL_SMOKE_TEST.md`, DECISION_LOG, OPEN_DECISIONS, SECURITY_POLICY, ARCHITECTURE, MCP_TOOL_CONTRACTS, TEST_STRATEGY |

### 4.3 Quality gates (actual runs, 2026-12-04)

| Command | Exit code | Result |
|---|---|---|
| `pnpm typecheck` | 0 | no errors |
| `pnpm lint` | 0 | no errors |
| `pnpm test` | 0 | 13 files, **132 passed**, 0 failed, 0 skipped |
| `pnpm build` | 0 | — |
| `pnpm check` | 0 | all of the above in sequence |
| `pnpm audit` | 0 | "No known vulnerabilities found" |
| Compiled probe page | — | parses with `node --check`; embeds no brand/translation data |

Per file: app-lifecycle 5, elicitation 14, raw-protocol 10, server 10, side-effects 6, stdio 4, workspace 26, app-probe-html 6, config 16, logger 4, probe-logic 7, probe-sessions 3, probe-view 21.

### 4.4 Manual host gates (PHASE 01.1 build)

All pending: reconnection, workspace resolution, native result or fallback, checkbox interaction, App→server call, result display, app-initiated elicitation, decline, cancel/dismiss, app-only visibility observation, structured output host behavior. Procedure: `MANUAL_SMOKE_TEST.md`.

### 4.4a Runtime build mismatch investigation (2026-12-04)
Root cause: stale Cursor-launched processes started 09:11:33, before the 01.1 rebuild (CURSOR_COMPATIBILITY §5a). Fix: runtime build identification (ADR-032), version 0.1.1. Gates: `pnpm typecheck`, `lint`, `test`, `build`, `check` all exit 0; **138 passed** in 14 files (132 previous + 6 new: `build-info.test.ts` 5, health identity 1; existing tests updated only for version 0.1.1 and added assertions). Fresh compiled server: buildId `c479a04908de`, 7 tools, no stale warning. Owner retest of the 01.1 build in Cursor: still pending (requires a full Cursor restart first).

### 4.5 Owner decisions requested
OD-030 (accept visibility limitation) before PHASE 02; OD-029 and OD-031 before PHASE 07; approval of ADR-028…ADR-031.

## 5. PHASE 02 record

### 5.1 Approvals and inputs
Owner approved progression from PHASE 00/01/01.1 and accepted OD-030 (ADR-037). Owner-confirmed PHASE 01.1 behavior and the Atlas workspace observation (argument + env agreed; `roots/list` error) are recorded in `CURSOR_COMPATIBILITY.md` §6. Baseline re-verified before changes: owner commit `0497699`, clean tree, `pnpm check` exit 0 (138/138), build `c479a04908de`.

### 5.2 Implemented
Read-only Git Scope Isolation Engine (`src/git/git-runner.ts`, `src/scope/*`) and four MCP tools (`src/tools/git-scope.ts`); config `scope.*`; version 0.2.0 / `PHASE 02`. Semantics: `GIT_SCOPE_POLICY.md`; contracts: `MCP_TOOL_CONTRACTS.md` §0a. No extraction, translation, key generation, API client or source writing.

### 5.3 Quality gates (actual runs, 2026-12-04)

| Command | Exit code | Result |
|---|---|---|
| `pnpm typecheck` | 0 | no errors |
| `pnpm lint` | 0 | no errors |
| `pnpm test` | 0 | 19 files, **221 passed**, 0 failed, 0 skipped |
| `pnpm build` | 0 | — |
| `pnpm check` | 0 | all of the above |
| `pnpm audit` | 0 | "No known vulnerabilities found" |

Compiled server (SDK client): version 0.2.0, `PHASE 02`, 11 tools, smoke fixture produced the ranges documented in `MANUAL_SMOKE_TEST.md`, narrowing and validation worked. Final build ID: `90a270b84517` (version 0.2.0, PHASE 02, 11 tools, no stale warning).

### 5.4 Manual host gates (PHASE 02 build)
Pending: P1–P7 in `MANUAL_SMOKE_TEST.md`.

### 5.5 Final hardening review (2026-12-04)
Owner decisions recorded (ADR-033/036 conditionally approved, ADR-034/035/037 approved, OD-032…035 resolved). Confirmed defects found and closed (ADR-038): filters via `.git/info/attributes`/`core.attributesFile` bypassed `--attr-source`; lazy fetch in partial clones; hidden index flags; STALE→VALID after revert. Behavior corrections: coarse → `RANGES_UNRESOLVED`; copies → whole-file + `copySource`; bounded move-without-`git mv` analysis; minimum Git 2.54.0 probe; response totals.

| Command | Exit code | Result |
|---|---|---|
| `pnpm typecheck` / `lint` / `test` / `build` / `check` | 0 / 0 / 0 / 0 / 0 | **245 passed** in 19 files (221 previous + 24 new), 0 failed, 0 skipped |
| `pnpm audit` | 0 | "No known vulnerabilities found" |

Compiled server: version 0.2.0, `PHASE 02`, build **`7928f1c9f9f6`**, 11 tools, no stale warning, mutations disabled. Before/after hashes of the smoke fixture (`.git/index` bytes + mtime, `HEAD`, config, refs, working files) identical after scan, get, validate and narrow.

### 5.6 Owner acceptance (recorded 2026-12-04, PHASE 03 brief)
PHASE 00, 01, 01.1 and 02 (incl. final hardening) approved; ADR-033…ADR-038 approved; OD-032…OD-035 resolutions approved; the owner reported successful completion of the PHASE 02 manual Cursor smoke tests (no detailed logs supplied; none are invented here). BLK-001…BLK-008 remain open.

## 6. PHASE 03 record

### 6.1 Baseline
Owner commit `86fa912` ("phase 03" — the approved PHASE 02 hardening state), clean tree; version 0.2.0, build `7928f1c9f9f6`, 245 tests.

### 6.2 Implemented
Read-only Repository Intelligence Engine (`src/intel/`: inventory, rules + glob, frameworks, key index, key checker, profile/store/freshness) and four tools (`src/tools/repository-intel.ts`); config `intel.*`; error codes `PROFILE_NOT_FOUND`, `PROFILE_REPOSITORY_MISMATCH`; health counts actually registered tools; version 0.3.0 / `PHASE 03`. `typescript` 6.0.3 moved to runtime dependencies (ADR-040; no new package). No new Git subcommand. Semantics: `REPOSITORY_INTELLIGENCE.md`; contracts: `MCP_TOOL_CONTRACTS.md` §0b; decisions ADR-039…043; new open decisions OD-036…OD-039. Official Cursor rules documentation was unreachable (redirect to a non-Cursor domain, not followed); rule semantics were taken read-only from the installed Cursor 3.31.11 bundle (ADR-041).

### 6.3 Quality gates (actual runs, 2026-12-04, final build)

| Command | Exit code | Result |
|---|---|---|
| `pnpm typecheck` | 0 | no errors |
| `pnpm lint` | 0 | no errors |
| `pnpm test` | 0 | 22 files, **312 passed** (245 previous + 67 new), 0 failed, 0 skipped |
| `pnpm build` | 0 | — |
| `pnpm check` | 0 | all of the above |
| `pnpm audit` | 0 | "No known vulnerabilities found" |

Compiled server (raw stdio JSON-RPC on the `MANUAL_SMOKE_TEST.md` fixture): version 0.3.0, `PHASE 03`, build **`a573a9f96a2a`**, 15 tools, no stale warning, mutations disabled; Tests A–E produced the documented outputs; fixture hashes (all working files, `.git/index` bytes and mtime, HEAD, config, refs) unchanged except the deliberate Test E rule edit.

### 6.4 Performance (synthetic, compiled build, macOS arm64, Node 24.22.1)
3 000 sources + 40 resources (16 440 keys): discovery 1.4 s, 200-key check 8–9 ms, cheap freshness 0.15 s, full re-collection 1.1 s, ~35 MB retained; 8 000 sources (52 400 keys): 3.2–3.3 s, 18–22 ms, 0.28 s, 2.7 s, ~86 MB. Not Atlas measurements.

### 6.5 Pending
Owner Cursor smoke test (`MANUAL_SMOKE_TEST.md` Tests A–E); optional owner-run read-only discovery in a real repository (OD-013, BLK-008); owner review of ADR-039…043 and OD-036…OD-039.

### 6.6 Owner acceptance (recorded 2026-12-04, PHASE 03.1 brief)
PHASE 03 approved; the owner reported successful completion of the PHASE 03 manual tests (no detailed logs supplied; none invented; no Atlas discovery findings were supplied). ADR-039…043 approved within their limitations; OD-036 (conservative rule applicability) accepted; OD-037 (unresolved dynamic keys stay uncertain) decided; OD-038/OD-039 depend on actual repository evidence. BLK-001…BLK-008 remain open.

## 7. PHASE 03.1 record

### 7.1 Baseline
Owner commit `01a0995` ("phase 3.1" — the approved PHASE 03 state), clean tree; version 0.3.0, build `a573a9f96a2a`, 15 tools, 312 tests.

### 7.2 Implemented
`src/brands/registry.ts` (single brand registry), `src/payload/` (tag model, pure payload builder and export text, endpoint model with compiled-in allowlist, plan identity), synthetic MCP Apps demo (`src/ui/payload-demo-*.ts`, `src/tools/payload-demo.ts`: `localization_open_payload_demo`, app-only `localization_payload_demo_update`), error code `STALE_REVISION`, version 0.3.1 / `PHASE 03.1`. The compatibility probe's server action uses the new builder. Fixed: PHASE 03 `frameworks` profile section returned a field missing from its output schema (found by strict SDK validation). No dependency change. Owner requirements: REQ-PAY-001…009; provisional decisions: ADR-044…048; open: OD-040…043.

### 7.3 Quality gates (actual runs, 2026-12-04, final build)

| Command | Exit code | Result |
|---|---|---|
| `pnpm typecheck` | 0 | no errors |
| `pnpm lint` | 0 | no errors |
| `pnpm test` | 0 | 25 files, **371 passed** (312 previous + 59 new), 0 failed, 0 skipped |
| `pnpm build` | 0 | — |
| `pnpm check` | 0 | all of the above |
| `pnpm audit` | 0 | "No known vulnerabilities found" |

Compiled server, official MCP SDK client over stdio: version 0.3.1, `PHASE 03.1`, build **`bd3f0eb4e6cb`**, 17 tools (demo update app-only), no stale warning, mutations disabled; text-mode export produced the exact 4-record JSON with two tags; an endpoint-only change kept the payload SHA-256 and returned `INVALIDATED`; a repeated revision returned `STALE_REVISION`; the resource carried the diagnostic notice. Raw JSON-RPC test of the same flow passes in the suite.

### 7.4 Pending
Owner Cursor smoke test (`MANUAL_SMOKE_TEST.md` Tests A–F, incl. which clipboard mechanism works — OD-043); owner review of ADR-044…048 and OD-040…043.

### 7.5 Owner acceptance (recorded 2026-12-06, PHASE 04 brief)
PHASE 03.1 approved; the owner reported successful completion of the PHASE 03.1 manual Cursor tests (no detailed logs; which clipboard mechanism worked was not reported, so OD-043 stays open). ADR-044…048 approved within their limitations; OD-040…043 unchanged. BLK-001…BLK-008 remain open.

## 8. PHASE 04 record

### 8.1 Baseline
Owner commit `0832121` ("phase 3.1"), clean tree; version 0.3.1, build `bd3f0eb4e6cb`, 17 tools; `pnpm check` exit 0 with 371/371 tests before any change.

### 8.2 Implemented
`src/extract/` (language labels, standard HTML adapter on parse5, occurrence matching, extraction engine, snapshot store) and four read-only tools (`src/tools/extraction.ts`); config `extraction.*`; error codes `PROFILE_STALE`, `PROFILE_SCOPE_MISMATCH`, `EXTRACTION_NOT_FOUND`, `EXTRACTION_STALE`, `EXTRACTION_EXPANSION_REJECTED`; `readBlobAtCommit` (read-only `cat-file <commit>:<path>`); the PHASE 03 profile validation was extracted unchanged into `validateProfileFully`; version 0.4.0 / `PHASE 04`. New dependency `parse5` 8.1.1 (+ `entities` 9.0.0), ADR-049. Semantics: `EXTRACTION_POLICY.md`; contracts: `MCP_TOOL_CONTRACTS.md` §0d; decisions ADR-049…053; open OD-044…047. Only the standard HTML adapter exists; BLK-008 stays open (no company framework evidence supplied).

### 8.3 Quality gates (actual runs, 2026-12-06, final build)

| Command | Exit code | Result |
|---|---|---|
| `pnpm typecheck` | 0 | no errors |
| `pnpm lint` | 0 | no errors |
| `pnpm test` | 0 | 29 files, **412 passed** (371 previous + 41 new), 0 failed, 0 skipped |
| `pnpm build` | 0 | — |
| `pnpm check` | 0 | all of the above |
| `pnpm audit` | 0 | "No known vulnerabilities found" |

Compiled server, official MCP SDK client over stdio, on the `MANUAL_SMOKE_TEST.md` fixture: version 0.4.0, `PHASE 04`, build **`e63c4c7f769b`**, 21 tools, mutations disabled; extraction produced exactly the 6 documented candidates and 3 exclusions with COMPLETE coverage; narrowing kept 2 of 6; a file edit made the extraction STALE. Fixture working files and Git metadata unchanged by the tools (automated snapshot assertions; the only change was the deliberate step-9 edit).

### 8.4 Performance (synthetic, compiled server)
20 changed HTML files × 300 lines: 400 candidates, extract 4.4 s, validate 3.1 s; 100 files: 2 000 candidates, extract 16.0 s, validate 10.5 s (dominated by mandatory full scope and profile revalidation).

### 8.5 Pending
Owner Cursor smoke test (`MANUAL_SMOKE_TEST.md` PHASE 04 steps 1–9); optional owner Atlas diagnostic for BLK-008/OD-044; owner review of ADR-049…053 and OD-044…047.

### 8.6 Final acceptance review (2026-12-06)
Owner decisions recorded: ADR-049…053 conditionally accepted subject to this review; OD-044 (adapter selection requires evidence), OD-045 (rich text/interpolation unsupported), OD-046 (custom properties uncertain), OD-047 (language hints diagnostic only). Confirmed defects corrected (ADR-054): structural identity now precedes identical text; movement safety covers MODIFIED and weakly replaced values; unsupported-syntax and unreadable changed sources count as move evidence; identifier-looking visible text kept with a hint; internal whitespace changes ambiguous and inline white-space styles honored; scope exclusions visible in coverage; snapshots carry binding consumption rules.

| Command | Exit code | Result |
|---|---|---|
| `pnpm typecheck` / `lint` / `test` / `build` / `check` | 0 / 0 / 0 / 0 / 0 | **435 passed** in 30 files (412 previous + 23 new), 0 failed, 0 skipped |
| `pnpm audit` | 0 | "No known vulnerabilities found" |

Compiled server (official MCP SDK client, strict output-schema validation): version 0.4.0, `PHASE 04`, build **`18f51c3b02c8`**, 21 tools, mutations disabled; the smoke fixture produced the documented 6 candidates and 3 exclusions with `consumption COMPLETE_FOR_SUPPORTED_FILES`; narrowing and staleness as documented; the fixture's working files, `.git/index` bytes and mtime, HEAD, config and refs were unchanged except the deliberate step-9 edit.

## 9. PHASE 04.1 record (Vue 3, Nuxt 4 & Atlas localization compatibility)

### 9.1 Baseline
Owner commit `e02b905` ("phase 6"), clean tree; version 0.4.0, 21 tools; `pnpm check` exit 0 with **435/435** tests before any change.

### 9.2 Owner-supplied Atlas evidence (recorded as [OWNER] evidence; nothing hard-coded)
From the owner's read-only Atlas diagnostic (PHASE 04.1 brief): Vue `^3.5.27` (installed 3.5.38), Nuxt `^4.3.0` (4.4.8), `@nuxtjs/i18n` `^10.2.1`, vue-i18n 11.2.8 transitive; `.vue` SFCs (177 template files, 152 under `app/components`) with `<script setup lang="ts">`; `@nuxtjs/i18n` without `langDir`, `detectBrowserLanguage: false`; messages loaded at runtime by a plugin (`$i18n.setLocaleMessage` with data from a backend helper); usage `const { t } = useI18n()`, `{{ t('…') }}`, `:aria-label="t('…')"`, `<i18n-t keypath>`; `t` preferred over `$t`; `useLocalePath`/`useRouteBaseName`/`useLocalizedPath` are URL helpers; rules in `.cursor/rules/i18n.mdc` (glob `app/**/*.{vue,ts}`) and `docs/i18n.md`; key format `feature.subGroup.element` with camelCase segments; aliases `~`/`@` → `app`, `~~`/`@@` → root, `#shared/#server/#app` generated. Observed PHASE 04 failures: `html@1` cannot process `.vue`, `nuxt-i18n DETECTED_ONLY`, 0 recognized mechanisms, 51 heuristic `t` calls, 0 keys, UNSUPPORTED/UNCERTAIN checks, rule-interpretation defects (INVARIANT_OVERRIDE false positive, `docs/` applicability, `i18n_redirected` as prefix), and a clean tree → 0 files processed. **This diagnostic is framework evidence only; it is not evidence that the synthetic PHASE 04 smoke test was executed.** The counts and versions above are recorded here only; the implementation derives everything from repository evidence.

### 9.3 Implemented
- `src/vue/sfc.ts` (shared SFC parsing with `@vue/compiler-dom` 3.5.47, parser APIs only), `src/extract/vue-adapter.ts` (`vue-sfc@1`), engine adapter selection, unsupported SFC regions, script-block move evidence, `outcome` (`EMPTY_SCOPE` / `NO_SUPPORTED_FILES` / `PROCESSED_PARTIAL` / `PROCESSED_COMPLETE`) and `vue` reports; extraction schema version 2 (ADR-055, ADR-060).
- Key index: vue-i18n/@nuxtjs/i18n recognition in scripts and SFCs (explicit imports, evidence-gated Nuxt auto-imports, aliases, shadowing, template calls, `<i18n-t keypath>`, `v-t`, constants incl. alias-imported ones), runtime message loaders, `messageSources`; key checks report `messageSources`, `availability: NOT_ESTABLISHED`, `RUNTIME_MESSAGES_NOT_INDEXED` (ADR-056, ADR-060).
- `src/intel/nuxt.ts`: static `nuxt.config` facts, srcDir, alias resolution inside the repository (ADR-057). Support level of `vue-i18n`/`nuxt-i18n`: `KEY_RECOGNITION_PARTIAL`.
- Rules: key-reuse detection refined (namespace sharing ≠ override), documented dot-separated formats, explicit segment counts, non-key contexts (cookies/CSS/APIs…), placeholder prefixes, document references by path, localization-named rule files (ADR-058).
- Matching refinement: identical-sibling protection also for MODIFIED (ADR-059; found by a Vue test).
- Tool schemas and text summaries extended; still **21 tools**; version **0.4.1 / PHASE 04.1**.
- Documentation: requirements REQ-EXT-015…017, REQ-KEY-017…019, REQ-RULE-013, AC-044…049; ADR-049…054 accepted within limitations, ADR-055…060; OD-044 resolved for the first adapter, OD-038/039 partially addressed, OD-045…047 kept conservative, OD-048 new; BLK-008 split (a resolved, b implemented, c done, **d open**); roadmap 04.1 inserted; `EXTRACTION_POLICY` §3a, `REPOSITORY_INTELLIGENCE` §5a/§6a, `SECURITY_POLICY` §4.4d, `MCP_TOOL_CONTRACTS`, `ARCHITECTURE`, `GIT_SCOPE_POLICY`, `TEST_STRATEGY`, `MANUAL_SMOKE_TEST` (synthetic procedure + owner-executable read-only Atlas verification).
- Dependency: `@vue/compiler-dom` 3.5.47 (exact; transitive `@vue/compiler-core`, `@vue/shared`, `@babel/parser`, `entities` 7.0.1, `estree-walker`, `source-map-js`). Package-registry access was used only to inspect and install this dependency and for `pnpm audit` — no target-repository or Beymen network activity.

### 9.4 Quality gates (actual runs, 2026-12-08, final build)

| Command | Exit code | Result |
|---|---|---|
| `pnpm check` (typecheck → lint → build → test) | 0 | typecheck and lint without errors; build ok; **472 passed** in 33 files (435 previous + 37 new), 0 failed, 0 skipped |
| `pnpm audit` | 0 | "No known vulnerabilities found" |

(The `git-filter-client` lines on stderr come from the existing hardened-Git tests that deliberately configure hostile filter drivers; they are expected.)

Compiled server (official MCP SDK client over stdio, strict output-schema validation) on the synthetic Lumen Nuxt Shop (`MANUAL_SMOKE_TEST.md` §1, verified byte-identical to `tests/helpers/vue-fixture.ts`): `Localization MCP 0.4.1 (PHASE 04.1)`, build **`a8690264a883`**, `staleProcess` false, 21 tools, mutations disabled. Extraction: outcome `PROCESSED_PARTIAL`, exactly 4 candidates (`Yeni Sezon`, `Ücretsiz Kargo`, bound `Ürün Ara` as `vue-bound-string-literal`, v-for `Beden Seç`), exclusions `MOVED_UNCHANGED` (HTML→Vue), `ALREADY_LOCALIZED` (`t()`), 2 × `MIXED_INTERPOLATION`, `SCRIPT_STRING_LITERAL_NOT_EXTRACTED`; Vue summary 2 files, 2 templates, 1 script block, 5 localized expressions; validation VALID. Profile: Nuxt 4, srcDir `app` (`NUXT4_APP_DIRECTORY`), `@nuxtjs/i18n` declared + registered, `useI18n` auto-import recognized, mechanisms `vue-i18n`, 6 keys / 0 heuristic calls, message sources `NONE_FOUND` / `DETECTED_NOT_INDEXED` / remote `NOT_CHECKED`, 0 security findings. Key checks: 2 × CONFLICT, new valid key UNCERTAIN, 3 invalid forms INVALID_RULE, all `availability NOT_ESTABLISHED`. Working files and `.git` (content hashes and mtimes) unchanged.

### 9.5 Pending (owner)
Owner review of PHASE 04.1 and ADR-059 / OD-048; Cursor smoke test (`MANUAL_SMOKE_TEST.md` PHASE 04.1 §2); the owner-executable read-only Atlas verification (BLK-008d) with real uncommitted `.vue` changes — until then Atlas support is not verified; the synthetic PHASE 04 smoke test remains a separate step. PHASE 05 is not started and requires explicit approval.

## 10. PHASE 05 record (Translation & Unique Localization Key Generation)

### 10.1 Baseline and owner decisions
Owner commit `b32d8cd` ("phase 4.1"), clean tree; version 0.4.1 / PHASE 04.1, build `a8690264a883`, 21 tools, **472/472** tests (re-verified: `pnpm test` before any change). Owner decisions recorded (PHASE 05 brief, 2026-12-08): PHASE 00…04.1 technically approved; ADR-049…059 approved within their documented limitations (ADR-059 accepted); OD-048 accepted (script literals stay outside automatic extraction); **actual Atlas verification deferred** by the owner — BLK-008d stays open; synthetic development does not establish Atlas production compatibility. No Cursor smoke-test or Atlas results are claimed.

### 10.2 Implemented
- `src/draft/` (`model.ts`, `evidence.ts`, `validate.ts`, `store.ts`) and `src/tools/drafts.ts`: `localization_prepare_translation_draft`, `localization_propose_translations`, `localization_get_translation_draft`, `localization_validate_translation_draft` (25 tools). Config `translation.*`; error codes `DRAFT_NOT_FOUND`, `DRAFT_STALE`, `DRAFT_PROPOSAL_REJECTED`; `validateExtractionFully` exported for reuse; version **0.5.0 / PHASE 05**.
- Confirmed narrow defect fixed (ADR-061): runtime/remote message loading no longer makes local key checks UNCERTAIN; it is the separate `remoteVerification` dimension.
- Found during testing and fixed before acceptance: HEAD-version key evidence built from changed files only produced unbounded dynamic-pattern artifacts (unresolved cross-file constants) → only bounded HEAD-version patterns count (ADR-065).
- Documentation: `KEY_TRANSLATION_POLICY.md` (new), CLAUDE.md, requirements (REQ-TR-007…012, AC-050…056), architecture, repository intelligence, extraction policy, security (§4.4e), tool contracts (§0e), decision log (ADR-049…059 approved; ADR-061…065), open decisions (OD-048 accepted, OD-049, OD-050, BLK-008d deferral), roadmap, test strategy, manual smoke test, README, Cursor compatibility.
- No dependency added or changed (only the package version).

### 10.3 Quality gates (actual runs, 2026-12-08, final build)

| Command | Exit code | Result |
|---|---|---|
| `pnpm check` (typecheck → lint → build → test) | 0 | typecheck and lint without errors or warnings; build ok; **499 passed** in 36 files (472 previous + 27 new), 0 failed, 0 skipped |
| `pnpm audit` | 0 | "No known vulnerabilities found" |

Compiled server (official MCP SDK client over stdio) on the synthetic drafting fixture (`MANUAL_SMOKE_TEST.md` PHASE 05 §1, verified byte-identical to `tests/helpers/vue-fixture.ts`): `Localization MCP 0.5.0 (PHASE 05)`, build **`d11e73838478`**, **25 tools** registered, mutations disabled. Extraction COMPLETE with 3 candidates (CampaignBanner «Keşfet», ProductDetail «Ücretsiz Kargo», ProductDetail «Keşfet»); key index COMPLETE locally, runtime loading `DETECTED_NOT_INDEXED`, remote `NOT_CHECKED`. Proposals: `productDetail.info.title` → REJECTED `EXISTING_KEY_CONFLICT`; `campaign.banner.discover` → UNRESOLVED `DYNAMIC_KEY_OVERLAP` (pattern `campaign.banner.${variant}`); `productDetail.actions.discover` → LOCALLY_VALIDATED; reuse of it for the banner → REJECTED `DUPLICATE_NEW_KEY`; `ProductDetailFreeShipping` → REJECTED `NAMING_RULE_VIOLATION`; corrections `campaign.cta.discover` and `productDetail.shipping.freeShipping` → draft LOCALLY_VALIDATED (revision 4); validation VALID, payload compatibility COMPATIBLE (3 logical keys → 15 records for all 5 brands); a `tr` field is rejected by the strict schema; working files and `.git` unchanged; after a synthetic source edit the draft is STALE permanently (`PREVIOUSLY_INVALIDATED` on repeat).

### 10.4 Pending (owner)
Owner review of PHASE 05 and ADR-061…065, OD-049/050; Cursor smoke test (`MANUAL_SMOKE_TEST.md` PHASE 05); actual Atlas verification (deferred, BLK-008d). PHASE 06 is not started and requires explicit approval.

## 11. PHASE 06 record (Localization Payload & Optional API Integration foundation)

### 11.1 Baseline and owner decisions
Owner commit `2496144` ("phase 5"), clean tree; version 0.5.0 / PHASE 05, build `d11e73838478`, 25 tools, 499/499 tests. Owner decisions recorded (PHASE 06 brief, 2026-12-08): PHASE 00…05 technically approved; ADR-061…065 technically accepted within their reported limitations; actual Atlas verification still deferred (BLK-008d open); OD-049 and all API blockers stay open.

### 11.2 Implemented
- `src/payload/plan-store.ts`, `src/tools/payload-plan.ts`: `localization_prepare_payload_plan`, `localization_get_payload_plan` (summary / export), `localization_validate_payload_plan` (28 tools); config `payloadPlans.*`; error codes `PLAN_NOT_FOUND`, `PLAN_NOT_READY`; `fullDraftValidation` extracted from the PHASE 05 validate tool (logic unchanged) and reused.
- `src/api/contract.ts` (evidence table, owner checklist, gate P1…P9 — always BLOCKED), `src/api/destination.ts` (destination levels, owner destinations file, OD-041 foundation), `src/api/client.ts` (request construction, one attempt, timeout/size bounds, conservative classification; injected transport), `src/api/remote.ts` (verification interface, NOT_CHECKED only).
- No network transport and no execution tool were added (ADR-067); the PHASE 03.1 builder, brand registry, tag model, endpoint syntax and execution-plan identity are reused unchanged. No dependency added (only the package version changed).
- Documentation: API_CONTRACT §6.2, §8–§11 (incl. the owner API-evidence checklist), CLAUDE.md, requirements (REQ-API-012…017, AC-057…063), architecture, security §4.4f, tool contracts §0f, decision log (ADR-061…065 accepted; ADR-066…068 proposed), open decisions (OD-041 foundation, OD-049 updated, OD-051), roadmap, test strategy, manual smoke test, README, Cursor compatibility.

### 11.3 Quality gates (actual runs, 2026-12-08, final build)

| Command | Exit code | Result |
|---|---|---|
| `pnpm check` (typecheck → lint → build → test) | 0 | typecheck and lint without errors or warnings; build ok; **523 passed** in 39 files (499 previous + 24 new), 0 failed, 0 skipped |
| `pnpm audit` | 0 | "No known vulnerabilities found" |

Compiled server (official MCP SDK client over stdio) on the synthetic drafting fixture (PHASE 05 §1, verified byte-identical to `tests/helpers/vue-fixture.ts`) with synthetic proposals: `Localization MCP 0.6.0 (PHASE 06)`, build **`cb9188f32ce6`**, **28 tools**. MANUAL_EXPORT plan for Beymen + Network with tags `atlas`, `cop_locales`: 3 logical keys × 2 brands = 6 records, 12 language values, 2 066 bytes; the export's first text content is exactly the JSON array (owner field order and values); validation VALID (body rebuilt identically); gate BLOCKED (P5 contract, P6 remote/create-only, P7 no destination in MANUAL_EXPORT, P8 trusted approval). DIRECT plan with the default endpoint: allowlisted (compiled-in), PLAIN_HTTP, not approved; same body hash, different identity. Custom HTTPS endpoint: not allowlisted. The earlier MANUAL plan validated as SUPERSEDED (permanent). Working files and `.git` unchanged; no request of any kind was sent (no transport exists).

### 11.4 Pending (owner)
Owner review of PHASE 06 and ADR-066…068, OD-041 foundation, OD-051; the API evidence checklist (API_CONTRACT §8); Cursor smoke test (`MANUAL_SMOKE_TEST.md` PHASE 06); actual Atlas verification (deferred, BLK-008d). PHASE 07 is not started and requires explicit approval.

## 12. PHASE 07 record (Interactive Localization Review & Trusted Human Approval)

### 12.1 Baseline and owner decisions
Approved baseline (PHASE 07 brief §2): version 0.6.0 / PHASE 06, build `cb9188f32ce6`, 28 tools, 523/523 tests in 39 files; PHASE 00…06 technically approved. Recorded: ADR-066 accepted; ADR-067 accepted (live transport stays disabled); ADR-068 accepted within its documented limitations; OD-041 endpoint configuration foundation accepted; OD-051 open; OD-040 provisional; BLK-001…007 open; BLK-008d deferred. A local destination configuration file is not a trusted human authorization mechanism.

### 12.2 Implemented
- `src/review/` (session store, confirmation, execution-authorization foundation), `src/tools/review.ts` (`localization_open_review`, `localization_update_review` (app), `localization_confirm_review`; 31 tools), `src/ui/review-logic.ts`, `review-view.ts`, `review-html.ts` (real review page `ui://localization-mcp/review`). Config `review.*`; error codes `REVIEW_SESSION_NOT_FOUND`, `REVIEW_STALE`. `revalidateEvidence` and `postCheck` are now exported from `src/tools/drafts.ts` for reuse (bodies unchanged). `createPlanForDraft` / `validatePlanFully` extracted from the PHASE 06 tools without behavior change. Version 0.7.0 / PHASE 07. No dependency added.
- Wording corrections: the destination blocker, the draft "not meaning" list and the PARTIAL review requirement no longer say that approval "is PHASE 07"; they state that a review confirmation never authorizes execution (one existing assertion in `api-policy.test.ts` and one in `payload-plans.test.ts` updated to the new wording; nothing removed or weakened).
- Documentation: UI_SPECIFICATION §2a, ARCHITECTURE §4.5/§4.11/§6.5a/§6.6, PROJECT_REQUIREMENTS (REQ-UI-010…012, REQ-APR-008…012, AC-064…071), SECURITY_POLICY §4.4g, MCP_TOOL_CONTRACTS §0g, CURSOR_COMPATIBILITY §7, DECISION_LOG (ADR-066…068 accepted; ADR-069…071 proposed), OPEN_DECISIONS (BLK-007, OD-031, OD-040, OD-041, OD-051), TEST_STRATEGY, MANUAL_SMOKE_TEST PHASE 07, IMPLEMENTATION_ROADMAP, README, CLAUDE.md.

### 12.3 Quality gates (actual runs, 2026-12-08, final build)

| Command | Exit code | Result |
|---|---|---|
| `pnpm typecheck` | 0 | no errors |
| `pnpm lint` | 0 | no errors or warnings |
| `pnpm build` | 0 | ok |
| `pnpm check` (typecheck → lint → build → test) | 0 | **550 passed** in 42 files (523 previous + 27 new), 0 failed, 0 skipped (the `test` step of `pnpm check` is the `pnpm test` run) |
| `pnpm audit` | 0 | "No known vulnerabilities found" |

Compiled server (official MCP SDK client over stdio, test elicitation handler) on the synthetic drafting fixture (PHASE 05 §1 script) with synthetic proposals: `Localization MCP 0.7.0 (PHASE 07)`, build **`ace51da26c70`**, **31 tools**; review tools bound to `ui://localization-mcp/review` (open/confirm `["model","app"]`, update `["app"]`); review resource `text/html;profile=mcp-app` without external script/link. Open: no brand, tag `atlas`, no payload. Update to Beymen + Network and `atlas`, `cop_locales`: 3 keys × 2 brands = 6 records, 12 values, exact owner-format JSON. Confirm: declined → `DECLINED`; accepted → `ACCEPTED` (dialog text lists review code, entries, brands, tags, record count, body hash, mode); repeated → `ALREADY_CONFIRMED` without a dialog (2 dialogs in total). Direct mode + custom HTTPS endpoint: same body hash, different identity, not allowlisted, not approved; the confirmation moved to history as INVALIDATED; confirming the old plan → `STALE`; replayed request revision → `STALE_REVISION`. Fixture working files and `.git` unchanged; no request of any kind was sent (no transport exists). **This is not Cursor GUI evidence.**

### 12.4 Pending (owner)
Owner review of PHASE 07 and ADR-069…071; Cursor smoke test (`MANUAL_SMOKE_TEST.md` PHASE 07: native vs fallback state delivery, clipboard, app- vs agent-originated dialog, decline/cancel) — BLK-007 and OD-031 stay open until then; API evidence checklist (BLK-001…006, OD-040, OD-051); actual Atlas verification (deferred, BLK-008d). PHASE 08 is not started and requires explicit approval.

## 13. PHASE 08 record (Scoped Code Replacement Engine)

### 13.1 Baseline and owner decisions
Approved baseline (PHASE 08 brief §2): 0.7.0 / PHASE 07, build `ace51da26c70` (verified from the working tree before changes), 31 tools, 550/550 tests in 42 files. PHASE 00…07 technically approved within their documented limitations; ADR-069…071 recorded as accepted within their reported limitations; BLK-001…007 open; BLK-008d open and deferred; OD-051 open.

### 13.2 Implemented
- §5 PHASE 07 completion: abort/disconnect and late-answer tests; confirmed defects fixed (ADR-075): reused plans are now fully revalidated on every update (a recorded confirmation no longer outlives changed source evidence), evidence failures turn the review permanently STALE as returned state, and the view stops automatic refreshes after two consecutive errors (it previously re-requested every 400 ms indefinitely).
- `src/replace/` (`vue-binding.ts`, `planner.ts`, `store.ts`, `prerequisites.ts`, `writer.ts`) and `src/tools/source-diff.ts`: `localization_prepare_source_diff`, `localization_get_source_diff`, `localization_validate_source_diff` (34 tools); config `replacement.*`; error code `REPLACEMENT_PLAN_NOT_FOUND`; authorization `purpose`; review section H and source diff binding in confirmations; `createLocalizationServer` returns its context for in-process tests. Version 0.8.0 / PHASE 08. No dependency added.
- Writer strategy: in place per the owner-approved ADR-012 (the brief's "atomic replacement where supported and compatible" was not treated as superseding it; temp + rename is OD-052).
- Documentation: new `REPLACEMENT_POLICY.md`; PROJECT_REQUIREMENTS (REQ-UI-013, REQ-REP-009…012, AC-072…087), ARCHITECTURE §4.9, GIT_SCOPE_POLICY §8.4, EXTRACTION_POLICY §11, SECURITY_POLICY §4.4h, UI_SPECIFICATION §2a, MCP_TOOL_CONTRACTS §0h, DECISION_LOG (ADR-069…071 accepted; ADR-072…075 proposed), OPEN_DECISIONS (OD-052…054, BLK-007), TEST_STRATEGY, MANUAL_SMOKE_TEST PHASE 08, CURSOR_COMPATIBILITY, roadmap, README, CLAUDE.md.

### 13.3 Quality gates (actual runs, 2026-12-09, final build)

| Command | Exit code | Result |
|---|---|---|
| `pnpm typecheck` | 0 | no errors |
| `pnpm lint` | 0 | no errors or warnings |
| `pnpm build` | 0 | ok |
| `pnpm check` (typecheck → lint → build → test) | 0 | **586 passed** in 46 files (550 previous + 36 new), 0 failed, 0 skipped (the `test` step is the `pnpm test` run) |
| `pnpm audit` | 0 | "No known vulnerabilities found" |

Compiled server (official MCP SDK client over stdio, test elicitation handler) on the synthetic drafting fixture (PHASE 05 §1 script): `Localization MCP 0.8.0 (PHASE 08)`, build **`00d94946265f`**, **34 tools**. Payload plan Beymen + Network → `localization_prepare_source_diff`: ELIGIBLE, 3 of 3 occurrences in 2 files, 0 additions, 0 blocked; exact diffs (CampaignBanner button, ProductDetail paragraph and button; existing `t(...)`, `:aria-label`, `<i18n-t>` and dynamic-key lines unchanged as context); `localization_validate_source_diff` VALID; gate R1/R2 SATISFIED, R3…R7 NOT_SATISFIED; review section H present (ELIGIBLE, DISABLED); host confirmation ACCEPTED and bound to the source diff fingerprint. Fixture working files and `.git` unchanged. The internal writer was exercised only by the synthetic test harness (§13.2), never through the compiled server. **Not Cursor GUI evidence; not Atlas evidence.**

### 13.4 Pending (owner)
Owner review of PHASE 08, ADR-072…075 and OD-052…054; Cursor smoke test (`MANUAL_SMOKE_TEST.md` PHASE 08); BLK-001…007, OD-040, OD-051 unchanged; actual Atlas verification (deferred, BLK-008d). PHASE 09 is not started and requires explicit approval.

## 14. PHASE 09 record (Verification, Reconciliation & Recovery)

### 14.1 Baseline and owner decisions
Approved baseline (PHASE 09 brief §2): 0.8.0 / PHASE 08, build `00d94946265f` (re-computed before changes; owner commit `phase 08`), 34 tools, 586/586 tests in 46 files. Recorded: ADR-072…075 accepted within reported limitations; OD-052 in-place writer retained for synthetic development (production strategy and crash safety unresolved); OD-053 and OD-054 accepted; BLK-001…007 open; BLK-008d deferred; OD-040 provisional; OD-051 open.

### 14.2 Implemented
- `src/operation/` — lifecycle model and transition table (ADR-076), bounded operation store with frozen identity and exact retained JSON, per-record reconciliation, in-process repository coordinator, strict checksummed memory-only manifests and restart classification (ADR-077), read-only recovery inspection, lifecycle helpers; `synthetic-executor.ts` test-only harness (ADR-078). Writer: per-file outcome hook (`afterFileOutcome`). Tools (`src/tools/operations.ts`): `localization_prepare_operation`, `localization_get_operation_status`, `localization_get_operation_payload`, `localization_inspect_recovery` (38 tools). Review section I. Config `operations.*`; error codes `OPERATION_NOT_FOUND`, `OPERATION_EXISTS`, `OPERATION_LIMIT`. Version 0.9.0 / PHASE 09. No dependency added.
- Policy decision taken during implementation (owner confirmation requested): durable manifests, cross-process locks and on-disk payload retention were NOT enabled because OD-016/ADR-013 (state directory, retention) and OD-042 (payload privacy) are unresolved; this is recorded as the new production blocker BLK-009 and OD-055 (preimage backup).
- Defect found and fixed during testing: the synthetic executor refused a valid second replacement attempt after an authorization refusal left the operation in AWAITING_REPLACEMENT_APPROVAL.
- Documentation: ARCHITECTURE §4.10/§7a/§8, API_CONTRACT §12, REPLACEMENT_POLICY §13, SECURITY_POLICY §4.4i, MCP_TOOL_CONTRACTS §0i, UI_SPECIFICATION §2a (I), PROJECT_REQUIREMENTS (REQ-UI-014, REQ-REC-007…012, AC-088…101), DECISION_LOG (ADR-072…075 accepted; ADR-076…078 proposed), OPEN_DECISIONS (OD-016, OD-042, OD-052…055, BLK-009), TEST_STRATEGY, MANUAL_SMOKE_TEST PHASE 09, CURSOR_COMPATIBILITY, roadmap, README, CLAUDE.md.

### 14.3 Quality gates (actual runs, 2026-12-09, final build)

| Command | Exit code | Result |
|---|---|---|
| `pnpm typecheck` | 0 | no errors |
| `pnpm lint` | 0 | no errors or warnings |
| `pnpm build` | 0 | ok |
| `pnpm check` (typecheck → lint → build → test) | 0 | **612 passed** in 49 files (586 previous + 26 new), 0 failed, 0 skipped (the `test` step is the `pnpm test` run) |
| `pnpm audit` | 0 | "No known vulnerabilities found" |

Compiled server (official MCP SDK client over stdio) on the synthetic drafting fixture: `Localization MCP 0.9.0 (PHASE 09)`, build **`37a45b888a68`**, **38 tools**. Operation PREPARED (6 records, 2 affected files); duplicate → `OPERATION_EXISTS`; payload content[0] identical to the plan JSON, state EXPORTED, `authorization: none`; refreshed status AWAITING_REMOTE_VERIFICATION with all 6 records `UNSUPPORTED_VERIFICATION`; recovery inspection both files `MATCHES_ORIGINAL`; after a superseding plan the retained JSON is identical and labelled historical; a `state` input is rejected; fixture working files and `.git` unchanged. Synthetic complete and failed execution scenarios (full success, partial remote, unknown outcome, conflict, manual export, partial/torn writes, interruption, coordination) were verified only through the isolated test harness. **Not Cursor GUI evidence; not Atlas or real API evidence.**

### 14.4 Pending (owner)
Owner review of PHASE 09, ADR-076…078; decisions OD-016 (state directory and retention), OD-042 (durable payload retention), OD-052 (production write strategy), OD-055 (preimage backup), BLK-009; Cursor smoke test (`MANUAL_SMOKE_TEST.md` PHASE 09); BLK-001…007, OD-040, OD-051 unchanged; actual Atlas verification deferred (BLK-008d). PHASE 10 is not started and requires explicit approval.

## 15. PHASE 10 record (Security, End-to-End Testing & Final Readiness)

### 15.1 Baseline and owner decisions
Baseline re-verified before changes: owner commit `c0ac005 phase 09`, 0.9.0, build `37a45b888a68`, 38 tools, `pnpm check` exit 0 with 612/612 in 49 files. Recorded from the PHASE 10 brief: ADR-076…078 technically accepted; OD-016 minimal private state directory accepted for synthetic implementation only; OD-042 bounded-memory retention accepted, persistent payloads not authorized; OD-052 in-place writer kept for synthetic testing, production crash-safety unresolved; OD-053 to be completed (done, ADR-082); OD-055 persistent preimage backups not authorized; BLK-001…007 open, BLK-008d deferred, BLK-009 open, OD-040/OD-051 open.

### 15.2 Confirmed defects corrected (regression tests in brackets)
- **D1** creation evidence bound only to a reusable body hash → receipt + hash attribution (ADR-079) [AC-106, operation-model replay assertions; AC-090/AC-092 expectations corrected].
- **D2** exported/submitted payload bytes could be submitted directly by a new operation or superseding plan → payload ledger in the state machine (ADR-080) [AC-105, AC-112].
- **D3** a failed in-progress evidence save left an operation stuck in SUBMISSION/REPLACEMENT_IN_PROGRESS → write-ahead, fail closed (ADR-081) [AC-107].
- **D4** a failed evidence save after a completed transition escaped as an exception → recorded on the operation (ADR-081) [AC-107].
- **D5** 21 tools silently stripped unknown arguments → strict schemas (ADR-084) [AC-114].
- **D6** a content-correct write with a reported I/O error was described as "neither original nor expected" → `WRITTEN_UNVERIFIED` (ADR-085) [AC-108].
- **Gap OD-053** rule-driven binding selection implemented (ADR-082) [AC-109, AC-110, AC-111].
- Foundation: owner-local state directory, durable manifests, atomic cross-process locks — not activated (ADR-083) [AC-102…104]. Production writer assessment (ADR-086, REPLACEMENT_POLICY §14a).

### 15.3 Quality gates (actual runs, 2026-12-09, final code)

| Command | Exit code | Result |
|---|---|---|
| `pnpm typecheck` | 0 | no errors |
| `pnpm lint` | 0 | no errors or warnings |
| `pnpm build` | 0 | ok |
| `pnpm check` (typecheck → lint → build → test) | 0 | **637 passed** in 54 files (612 previous + 25 new), 0 failed, 0 skipped, 385.8 s |
| `pnpm audit` | 0 | "No known vulnerabilities found" |

Two earlier full runs (one-worker-per-core) exited 1 with 634/637: three multi-step tests timed out (extraction ×2 at 20 s, AC-067 at 90 s) although they pass alone with durations identical to the PHASE 09 baseline; `maxWorkers: 6` resolved the oversubscription (TEST_STRATEGY). Compiled server (official SDK client, stdio, consolidated smoke fixture): `Localization MCP 0.10.0 (PHASE 10)`, build **`4bdef80bfa6c`**, **38 tools (38 strict)**; unknown/`state` inputs rejected; 7 eligible files, 11 candidates (PARTIAL), draft LOCALLY_VALIDATED, 22 records, source diff PARTIALLY_ELIGIBLE (LegacyNotice `BINDING_NO_SCRIPT_SETUP_BLOCK`, PromoBanner rule-driven `t` addition), exported JSON identical, status AWAITING_REMOTE_VERIFICATION / UNSUPPORTED / gate BLOCKED, repository and index byte-identical.

### 15.4 Pending (owner)
Owner review of PHASE 10 and ADR-079…086; consolidated Cursor smoke test (`MANUAL_SMOKE_TEST.md` top section); decisions OD-016 (authorize persistence of company operation metadata), OD-052/ADR-086 (production writer policy), OD-055, OD-056 (creation-attribution contract), OD-057 (review latency). Production activation additionally requires BLK-001…007 and BLK-009. PHASE 11 not started.

## 16. PHASE 11 record (Local Installation, Distribution & Daily Usability)

### 16.1 Baseline and owner decisions
Baseline: owner commit `4ebde31 phase 10` with a clean working tree; build recomputed from the committed tree = `4bdef80bfa6c`, 38 tools; that tree passed `pnpm check` 637/637 (§15.3). A re-run of the full gate during PHASE 11 was not usable: the first attempt was stopped because sources were edited while it ran; a second attempt on a `git archive` extract (not a Git checkout, under the temp directory, linked `node_modules`) ended 624 passed / 13 failed (956 s; timeouts plus one test that depends on the installation directory being the project checkout) and is recorded as inconclusive, not as baseline evidence. Owner decisions recorded: ADR-079…085 accepted; ADR-086 accepted as a recommendation only; OD-053 accepted as implemented; OD-057 accepted (optimization deferred); OD-016 synthetic only; OD-042 bounded memory; OD-052, OD-055, OD-056, OD-040, OD-051 open; BLK-001…007 and BLK-009 open; BLK-008d deferred.

### 16.2 Implemented
- Local distribution (ADR-087): `package.json` `files` allowlist incl. `pnpm-lock.yaml`; synthetic harness excluded from the production build (`tsconfig.build.json`) so checkout and package share one build ID; `THIRD_PARTY_NOTICES.md` (28 runtime packages, MIT/Apache-2.0/BSD/ISC).
- Prerequisite diagnostics and print-only Cursor helper (ADR-088): `src/diagnostics/prerequisites.ts`, `localization_health.prerequisites` (+ `degraded` readiness), startup log of an unsupported Node.js and of the Node executable; `scripts/cursor-config.mjs` / `pnpm cursor-config`.
- Docs: README (rewritten, practical), INSTALLATION (install/package/config/workspace/diagnostics/update/uninstall), new `PRODUCTION_ACTIVATION.md` (single activation checklist), MANUAL_SMOKE_TEST (final installation + Cursor test), ARCHITECTURE §7b, SECURITY_POLICY §4.4k, MCP_TOOL_CONTRACTS §0k, DECISION_LOG (ADR-087/088), OPEN_DECISIONS (OD-021, OD-053, OD-057), PROJECT_REQUIREMENTS (REQ-INS-001…005, AC-115…120), TEST_STRATEGY, CURSOR_COMPATIBILITY, ROADMAP, CLAUDE.md.
- Defect found by the new package test: the packaged `INSTALLATION.md` contained the owner's absolute home path in an example; replaced by neutral placeholders (AC-115 now passes).

### 16.3 Quality gates (actual runs, 2026-12-09, final code)

| Command | Exit code | Result |
|---|---|---|
| `pnpm typecheck` | 0 | no errors |
| `pnpm lint` | 0 | no errors or warnings |
| `pnpm build` | 0 | ok |
| `pnpm check` | 0 | **642 passed** in 55 files (637 previous + 5 new), 0 failed, 0 skipped, 473.5 s (max 6 workers) |
| `pnpm audit` | 0 | "No known vulnerabilities found" |

The previous full run (before the placeholder fix) exited 1 with 641/642 (AC-115: owner path in the package) — the defect above.

### 16.4 Package and installed-server verification
`pnpm pack` → `localization-mcp-0.11.0.tgz`, 308 871 bytes, 103 files. Extracted into `…/Final Install/Localization MCP` (path with spaces) and installed with `pnpm install --prod --frozen-lockfile --ignore-scripts` from the registry (29 packages, 60 MB on disk). Official SDK client over stdio, cwd = the synthetic fixture, `LOCALIZATION_MCP_WORKSPACE` = literal `${workspaceFolder}`: `Localization MCP 0.11.0 (PHASE 11) — ready`, build **`5feaca0be8b4`** (same as the checkout), 38 tools / 38 strict, prerequisites Node 24.22.1 and Git 2.54.0 SUPPORTED, mutations DISABLED; scan without workspace → `WORKSPACE_NOT_SPECIFIED` (cwd not used); explicit path → 7 eligible files, 11 candidates (PARTIAL), draft LOCALLY_VALIDATED, review opens with no brand and tag `atlas`, Beymen + Network + `atlas,cop_locales` → 22 records, diff PARTIALLY_ELIGIBLE, send/replace disabled, exported JSON identical, status AWAITING_REMOTE_VERIFICATION / UNSUPPORTED / gate BLOCKED, fixture repository and index byte-identical.

### 16.5 Pending (owner)
Owner review of PHASE 11 and ADR-087/088; the final installation + Cursor smoke test (`MANUAL_SMOKE_TEST.md` top). Production activation requires every open item in `PRODUCTION_ACTIVATION.md` and a separate owner approval.


## 17. Activation candidate record (v0.12.0, FINAL PRODUCTION ACTIVATION brief)

### 17.1 Baseline and owner decisions
Baseline: owner commit `29dd2fb phase 11`. Owner decisions recorded (activation brief, 2026-12-09): bulkupsert upserts (updating existing remote records accepted); no remote lookup, create-only, uniqueness verification, receipt attribution or read-back; no authentication (VPN); plain HTTP only for the exact owner-authorized destination; `lastModifiedId` 0; tags are user strings; the documented success response is sufficient evidence. ADR-087/088 accepted; ADR-067/077/078/079 superseded; ADR-089…094 recorded. Storage (OD-016/BLK-009) and writer (OD-052) remain **owner policy choices in the owner config**, default DISABLED.

### 17.2 Implemented
Owner contract adopted (ADR-089); real transport `src/api/http-transport.ts` with TEST-ONLY loopback (ADR-090); response parser `src/api/bulkupsert-response.ts` and response-based states (ADR-091); executor `src/operation/executor.ts` and the three execution tools (ADR-092, 41 tools); durable value-free manifests v2 + cross-process locks only when `activation.stateDirectory` is ENABLED (ADR-093); owner-selectable writer incl. same-directory atomic mode (ADR-094, OD-052 pending); revised state machine, gates P1–P8 / R1–R6, review wiring (Send, pasted response, Replace source) without redesign; synthetic harness and read-back reconciliation removed. Docs: CLAUDE.md, DECISION_LOG, OPEN_DECISIONS, API_CONTRACT §13, PRODUCTION_ACTIVATION, ARCHITECTURE §7c, SECURITY_POLICY §4.4l, REPLACEMENT_POLICY, UI_SPECIFICATION §8, MCP_TOOL_CONTRACTS §0l, INSTALLATION, PROJECT_REQUIREMENTS (REQ-ACT-001…006, AC-121…137), TEST_STRATEGY, MANUAL_SMOKE_TEST (final activation test), CURSOR_COMPATIBILITY, ROADMAP, README, config example.

### 17.3 Defects found during the compiled-server verification and corrected (regression tests in brackets)
1. A pasted TR-only response (the owner example's shape) was refused as "confirms none of this operation's records" instead of being recorded as a coverage limitation; the refusal now applies only when no returned record matches any key/tenantId/storeId [AC-126 TR-only test].
2. A host-accepted submission that the transport provably did not send (connection refused / refused address) was reported as `outcome: "SENT"` with the text "API submission SENT once"; it is now `outcome: "NOT_SENT"`, "NOTHING WAS SENT", VPN hint [AC-131 connectivity test].

### 17.4 Quality gates (actual runs, 2026-12-09)
| Command | Exit code | Result |
|---|---|---|
| `pnpm typecheck` · `pnpm lint` · `pnpm build` | 0 | no errors or warnings (run inside `pnpm check`) |
| `pnpm check` (final code) | 0 | **648 passed** in 57 files, 0 failed, 0 skipped, 459.5 s (max 6 workers); build **`47139538194b`** |
| `pnpm audit` | 0 | "No known vulnerabilities found" |

An earlier full run on the code before the two §17.3 fixes: exit 0, 646 passed in 57 files (440.4 s).

### 17.5 Compiled-server verification (official SDK client over stdio — a test host, not Cursor)
Build `47139538194b`, isolated HOME, a copy of the synthetic op-smoke fixture, one isolated loopback HTTP server in the verifying process; no other destination. Results:
- No owner policy: `0.12.0 (ACTIVATION CANDIDATE)`, 41 tools, execution API/replacement/Git all DISABLED.
- Policy `stateDirectory ENABLED`, `sourceWriter ATOMIC_SAME_DIRECTORY`, destinations file allowlisting the loopback URL with `allowInsecureHttp`: health shows both executions available (host-confirmed); direct plan gate READY, `lastModifiedId` 0.
- Send → dialog **declined** → nothing sent. Send → **accepted** → the PRODUCTION transport refused the loopback address before connecting: `NOT_SENT (FORBIDDEN_ADDRESS)`, operation BLOCKED, **0 requests** reached the loopback server (loopback is test-only). The dialog showed endpoint, headers, brands, tags, record count, payload SHA-256 and the upsert notice.
- Manual path: export identical to the plan JSON (6 records); invalid JSON refused; a SYNTHETIC TR-only response recorded as REMOTE_PARTIAL (0/6 confirmed); a SYNTHETIC complete TR+EN response (reversed order, reversed tags) → MANUAL_RESPONSE_CONFIRMED 6/6. Replace → declined → fixture unchanged; accepted → COMPLETED, both files WRITTEN_VERIFIED with exactly the previewed `t('…')` spans, existing expressions unchanged, Git index unchanged, no temp files; a second replace refused; retained JSON identical; 6 host dialogs in total; state directory mode 0700.

### 17.6 Not verified / pending (owner)
Actual Cursor GUI behaviour of the three execution dialogs and app buttons (BLK-007); the real Beymen API (first request = owner-approved test, `PRODUCTION_ACTIVATION.md` §C), in particular whether its response returns both TR and EN and its error schema (BLK-003); Atlas (BLK-008d). Owner review of ADR-089…094 and the activation candidate. Nothing was staged, committed, pushed or published.

## 18. Final activation check — owner configuration & safety (2026-12-09)

### 18.1 Findings and correction
- **Metadata safety (brief item 3) was NOT enforced:** `ATOMIC_SAME_DIRECTORY` created a new file — extended attributes, ACLs and file flags were dropped and owner/group could change, silently. The server cannot inspect or copy them (no Node.js API; Git-only child processes; no approved native dependency). Correction (ADR-095): the atomic mode is refused before any change at gate R4 (no dialog, no authorization), in the executor and in the writer; the atomic write branch was removed (the writer creates no temporary files in target repositories); `IN_PLACE` is the only writing mode and keeps the inode, hence permissions, owner, group, extended attributes and ACLs. New OD-058 for any future atomic mode.
- **Activation policy trust:** ADR-093 stated that group/world-writable config files are rejected, but the loader only warned. Now the `activation` policy is honoured only from a config file owned by the current user and not group/world-writable; otherwise it is ignored (warning shown in the health text) and execution stays DISABLED (AC-138).
- Confirmed unchanged (items 5–7): durable records + cross-process locks are required inside the executor at both mutation boundaries (lock before revalidation/dialog; write-ahead record before the POST or the first write; failure → nothing sent/written); the POST needs a host dialog showing endpoint, headers, brands, tags, record count and payload SHA-256, bound by a single-use authorization to SHA-256(payload hash | destination); replacement needs R3 (complete confirmed response bound to this diff) and its own host dialog and single-use authorization.

### 18.2 Quality gates
| Command | Exit code | Result |
|---|---|---|
| `pnpm check` (typecheck → lint → build → test, final code) | 0 | **650 passed** in 57 files (648 + AC-130 in-place metadata test + AC-138), 0 failed, 520.2 s (max 6 workers); build **`24505e386a92`** |
| `pnpm audit` | 0 | "No known vulnerabilities found" |

A first full run on the same code exited **1** (12 of 650 failed in 10 files, 1517.9 s): all failures were timeouts or a session expiry caused by the slow run (test timeouts, `SdkError: Request timed out`, one STALE draft after > 7 min); none was an assertion on changed behaviour. The immediate re-run on unchanged code passed as above.

### 18.3 Compiled-server verification (official SDK client — a test host, not Cursor), build `24505e386a92`
- No policy → execution DISABLED. Policy `ENABLED` + `IN_PLACE` → both available; send declined → nothing sent; send accepted to a loopback destination → the **production** transport refused it before connecting (`NOT_SENT (FORBIDDEN_ADDRESS)`, 0 requests at the loopback server) — this is a refusal, **not** a successful production POST. Successful POSTs exist only in automated tests that use the TEST-ONLY `allowLoopback` transport (AC-111, AC-121…, AC-133).
- Manual path: invalid JSON refused; synthetic TR-only response → REMOTE_PARTIAL; synthetic complete response → MANUAL_RESPONSE_CONFIRMED 6/6; replace declined → unchanged; accepted → COMPLETED, 2 files WRITTEN_VERIFIED; second replace refused; JSON identical; Git index unchanged; no temporary files.
- Metadata: ProductDetail.vue carried an extended attribute and an ACL entry; after the in-place replacement inode, mode 644, uid, gid, the xattr value and the ACL entry were identical.
- `ATOMIC_SAME_DIRECTORY` policy → health `source replacement REFUSED (ATOMIC_SAME_DIRECTORY cannot preserve file metadata; use IN_PLACE)`. Group-writable config → `Owner activation policy IGNORED`, execution DISABLED.

## 19. Real Atlas validation — dynamic key overlap correction (2026-12-10)

### 19.1 Owner evidence (actual Cursor + Atlas)
Workspace resolution, repository discovery and Vue/Nuxt mechanism recognition successful; extraction 1 eligible file, 7 occurrences, coverage COMPLETE; real MCP Apps review opened (native state delivery); draft VALIDATION_FAILED — all 7 proposed keys UNRESOLVED (`DYNAMIC_KEY_OVERLAP`, 9 patterns, e.g. a composable line with prefix "" and suffix ""). Atlas was not inspected or modified during this correction.

### 19.2 Root cause and correction (ADR-096)
`checkKey` treated a pattern without prefix and suffix as matching every key (`startsWith("") && endsWith("")`); the draft maps any overlap to UNRESOLVED. Implemented (precision only, deterministic, nothing executed): BOUNDED/UNBOUNDED classification; ordered middle text (`infix`) kept for templates/concatenations; block-scoped `const` aliases analysed through their initializer (finite values indexed as usages, templates bounded); split overlap counts and examples (bounded first) in `checkKey`, the key-check tool and the `DYNAMIC_KEY_OVERLAP` detail. **Active policy unchanged: `UNBOUNDED_DYNAMIC_KEY_POLICY = "BLOCK"`.** The `WARN_ONLY` policy is implemented behind that compiled-in constant and exercised only by tests; it awaits the owner's decision (OD-059).

### 19.3 Quality gate
| Command | Exit code | Result |
|---|---|---|
| `pnpm check` (typecheck → lint → build → test) | 0 | **653 passed** in 57 files (650 + 3 AC-139), 464.3 s; build **`6bec79413b04`** |

No existing test expectation changed. 41 tools; no dependency, activation policy, API request, source replacement or Cursor configuration change.

### 19.4 Pending (owner)
Superseded by §20 (OD-059 decided). Re-run the Atlas draft after a full Cursor restart (build `6bec79413b04`): the `DYNAMIC_KEY_OVERLAP` detail now shows how many of the overlapping patterns are bounded vs unbounded, and the profile's `dynamicPatterns` list marks each pattern `bounded` with its prefix, suffix and middle text.

## 20. OD-059 final approval — WARN_ONLY activated (2026-12-10)

Owner: ADR-096 accepted; OD-059 approved. Change: `UNBOUNDED_DYNAMIC_KEY_POLICY` in `src/intel/key-check.ts` is now `"WARN_ONLY"` (production default; verified in the compiled `dist/intel/key-check.js`; no production caller passes an override). The host review-confirmation message adds the residual-risk line for keys carrying `UNBOUNDED_DYNAMIC_KEY_USAGE` (no new field, tool or layout). Protections unchanged: existing keys, keys present at HEAD, finite alias values, bounded overlaps, case/Unicode variants, duplicates, naming violations, incomplete/unsupported analysis, pattern overflow. JSON generation, export and source-diff preparation are not blocked by the warning (end-to-end AC-139 test).

| Command | Exit code | Result |
|---|---|---|
| `pnpm check` (typecheck → lint → build → test) | 0 | **654 passed** in 57 files (653 + 1 end-to-end AC-139), 463.4 s; build **`56025df4999b`** |
| `pnpm audit` | 0 | "No known vulnerabilities found" |

Changed expectation (required by the approved policy): the AC-139 policy test now asserts the `WARN_ONLY` default (`BLOCK` only when passed explicitly). 41 tools; no dependency, activation policy, API request, source replacement, Cursor configuration or Atlas change.

Pending (owner): fully restart Cursor (⌘Q), confirm health shows build `56025df4999b`, and re-run the Atlas draft.

## 21. Compact review layout (owner request, 2026-12-10)

Implemented (view only; no dependency, extension, tool or backend change): internal scrolling with `max-height` for entries (220px), JSON output (160px, grows with content up to 160px) and API response (160px, shown only after a sent POST or a recorded pasted response, full server-validated result, never cut); diff files (220px) and status/recovery details (160px) bounded the same way so the page does not grow with the entry count; no nested scroll areas; headings, counts, Copy, store/tag/URL/Send controls outside; page-wide wrapping, wrapping single-line fields for keys, English and the endpoint URL, compact entry cards below 560px; scroll offset, focus and caret kept across re-renders. Defect fixed on the way: after "Copy retained JSON" the view did not refresh, so the pasted-response input stayed disabled until another change; it now refreshes.

| Command | Exit code | Result |
|---|---|---|
| `pnpm check` | 0 | **656 passed** in 57 files (654 + 2 AC-140), 457.2 s; build **`349c600327dd`** |

Browser verification (headless Google Chrome via DevTools protocol, real review HTML with the host bridge stubbed to proxy to the compiled server, build `349c600327dd`; synthetic repositories with long keys and translations; a SYNTHETIC pasted response built from the exact JSON): 20/20 combinations of 1/7/50/100 entries × 280/320/360/400/480px pass — no horizontal overflow (page and areas), entries ≤220px (203px for one entry at 480px), JSON and API response 160px, every entry present and the last one reachable and editable, JSON with all 5×N records and API response with all 5×N record states, controls outside scroll areas, no nested scroll areas, no clipped wrapping field; page height independent of the entry count (e.g. 4894px at 280px for 1, 7, 50 and 100 entries); after editing and Apply with the list scrolled to 600px the offset stayed 600 and focus stayed on the edited field. Not verified: actual Cursor rendering (owner).

## 22. PHASE 12.1 — Final compact UI simplification (2026-12-10)

Implemented (ADR-097, REQ-UI-016, AC-141, UI_SPECIFICATION §11): whitelist-only default view (heading + key count, entries with key/TR/EN/selection, stores with Select all/Clear all and no default, tags, JSON output with record count and Copy, collapsed API settings, Send Request); automatic edit validation (800 ms / blur; a value typed during validation stays pending; nothing exportable while unvalidated); plain messages for entry errors, Send availability and API outcomes; Send Request = review dialog → settled unchanged plan → operation → API dialog; API Response only after an attempt or a recorded pasted response (raw response as received with Copy Response, separate server check); Replace Static Texts only after a complete confirmed response (diff on request, own dialog); Manual submission and Status & recovery as collapsed secondary sections; build/plan codes in hidden diagnostics. Server: `extraction.notInReview`, `rawResponse` (≤256 KiB shown, never cut, structured content only), dynamic-key risk line in the API dialog, agent guidance for ≤3 automatic key-correction rounds and explicit narrowing. Defects fixed on the way: "Record export" lost the freshly prepared operation; Send prepared nothing while the confirmed review was refreshing.

| Command | Exit code | Result |
|---|---|---|
| `pnpm check` | 0 | **661 passed** in 57 files, 485.1 s; build **`771cf3a77fe7`** |
| `pnpm audit` | 0 | "No known vulnerabilities found" |

Browser harness (headless Google Chrome, real review HTML, host bridge stubbed to proxy to the compiled server `771cf3a77fe7`, synthetic repositories, synthetic pasted responses; activation enabled ONLY in a temporary HOME for the Send/replacement scenarios, loopback destination refused by the production transport) — total page height in px (URL settings collapsed):

| Entries | Stores | 280 | 320 | 360 | 400 | 480 |
|---|---|---|---|---|---|---|
| 1 | 0 | 549 | 491 | 491 | 491 | 458 |
| 7 / 50 / 100 | 0 | 608 | 587 | 587 | 587 | 571 |
| 1 | 5 + 2 tags (light = dark) | 728 | 655 | 631 | 631 | 614 |
| 7 / 50 / 100 | 5 + 2 tags (light = dark) | 787 | 752 | 727 | 727 | 727 |

60/60 layout measurements without horizontal overflow, clipped fields, nested scroll areas or visible technical detail; entries ≤220px, JSON ≤160px, all records present, last entry reachable and editable. 24/24 behaviour checks: no default store; Select all/Clear all; disabled-activation message; Copy = exact JSON; JSON withdrawn while an edit is unvalidated; automatic validation with inline error and focus kept; corrected key returns the JSON; long URL wraps; keyboard Tab order / Space / Enter; failed (not recorded, no dialog), partial (warn) and complete (success) pasted responses; API response ≤160px and uncut; recovery reachable; replacement offered only after confirmation; Send = 2 separate dialogs, 0 requests reached the refused loopback URL ("Nothing was sent"); replacement diff on request with its own dialog, only previewed text changed. Not verified: actual Cursor rendering and dialogs (owner, `MANUAL_SMOKE_TEST.md` top).

## 23. PHASE 12.2 — Native MCP prompt integration (2026-12-10)

Implemented (ADR-098, REQ-PRM-001, AC-142): exactly one native MCP prompt `localization` (title "Localization", description "Localize current Git changes and open the interactive Localization Review.", no arguments) registered with the installed SDK's `registerPrompt`; capability `prompts: { listChanged: false }`; the canonical workflow in `src/workflow/localization-workflow.ts` (13 ordered steps with the existing tools, ≤3 correction rounds, narrowing of unresolved occurrences, preparation and review only, one-line chat output, honest MCP Apps limitation) also feeds the server-instruction summary. No tool, dependency, IDE file, extension, sampling or AI provider added; 41 tools.

| Command | Exit code | Result |
|---|---|---|
| `pnpm check` | 0 | **665 passed** in 58 files (661 + 4 AC-142), 458.3 s; build **`1755636f1120`** |
| `pnpm audit` | 0 | "No known vulnerabilities found" |

Compiled server, official SDK client over stdio (a test host, not an IDE): `capabilities.prompts = {"listChanged":false}`; prompts/list = [`localization` / "Localization" / the description]; prompts/get = one `user` message (3 632 characters, the canonical text); 41 tools; health ready, build `1755636f1120`. Raw JSON-RPC test against `dist/index.js` gives the same. Fetching the prompt returns text only — it does not run the workflow.

Actual IDE: NOT verified. A read-only look at the installed Cursor 3.34.8 bundle found `listPrompts`/`getPrompt` calls in its MCP extension (discovery support likely); presentation and invocation are for the owner to record (MANUAL_SMOKE_TEST step 3, CURSOR_COMPATIBILITY).
