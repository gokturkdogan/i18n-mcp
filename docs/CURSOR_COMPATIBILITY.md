# Cursor Compatibility Matrix — Localization MCP

| Field | Value |
|---|---|
| Last updated | 2026-12-09 (PHASE 08 row; Cursor GUI not tested) |
| Cursor version | 3.31.11 (macOS 27.2.1, arm64) — owner's machine; unchanged between PHASE 01 and PHASE 01.1 |
| Owner GUI observations | PHASE 01 build: §4 (EVIDENCE-001…006). PHASE 01.1 build: owner-confirmed (§6). Negative confirmation paths and App-originated production confirmation: not verified. PHASE 02 build: pending (`MANUAL_SMOKE_TEST.md`) |

## 1. Evidence types

| Type | Meaning | Proves Cursor behavior? |
|---|---|---|
| **Automated** | Vitest against our server with official SDK clients; includes the official ext-apps `AppBridge`/`App` lifecycle harness and raw stdio JSON-RPC inspection | No — proves our server/view logic only |
| **Static** | Read-only inspection of the installed Cursor 3.31.11 code (`extensions/cursor-mcp/dist/main.js`, `out/vs/workbench/workbench.desktop.main.js`) | No — shows implementation intent; minified code can be misread |
| **Owner-reported** | The owner performed the step in Cursor and supplied the output | Yes, for the build and version tested |

Statuses: `PASS`, `FAIL`, `UNSUPPORTED`, `NOT TESTED`, `BLOCKED`, `PARTIALLY VERIFIED`, `HOST LIMITATION` (owner-observed behavior our server cannot change).

## 2. Static findings (Cursor 3.31.11)

| # | Finding | Detail | Used for |
|---|---|---|---|
| S-1 | Client library | `cursor-mcp` pins `@modelcontextprotocol/sdk` 1.25.1 | SDK choice |
| S-2 | Declared capabilities | `elicitation: {form: {}}`, `roots: {listChanged: false}`, `extensions["io.modelcontextprotocol/ui"]` | Matches EVIDENCE-002 |
| S-3 | Protocol | latest `2025-11-25` | Matches EVIDENCE-002 |
| S-4 | `roots/list` | Handler returns all open workspace folders | FIX-004 |
| S-5 | **Tool result delivered to MCP Apps** | The view's `ui/notifications/tool-result` params are built from a **stored string** of the tool call (`toolCall.result.result`): if the string parses as a JSON object it is forwarded, otherwise it is wrapped as `{ content: [{ type: "text", text }] }`. One workbench path serializes `JSON.stringify({content, structuredContent})`; the owner's evidence (agent saw only text; view reported FAIL) is consistent with the stored string being the **text content only** in the path used. | FIX-001 root cause (probable) |
| S-6 | Host context | Cursor sends `toolInfo.id` = Cursor's internal tool-call ID (not visible to the server through any documented channel) | Not usable for correlation |
| S-7 | App-only filter | `getToolsForComposer` keeps a tool only if `meta.ui.visibility` is absent/empty or includes `"model"`. Several internal tool-list paths carry the server field as `_meta` while this filter reads `meta`; one snapshot path maps `_meta → meta`. Which path served the owner's agent is not determinable statically. | FIX-002 (host-side cause, unconfirmed) |
| S-8 | Elicitation routing | Cursor attaches an elicitation dialog to `currentToolCallContext` for the server, which is set only for calls carrying a Cursor tool-call ID (agent calls). App-initiated calls may have no or a stale context, so the dialog's placement/visibility is uncertain. Malformed or failed provider responses are mapped to `decline`. | FIX-007 risk |
| S-9 | Spawn cwd | Global config: home directory | Workspace never derived from cwd |
| S-10 | `${workspaceFolder}` | Documented by Cursor's `mcp.json` schema only for `envFile`; interpolation in `env` unconfirmed | FIX-004 |

## 3. Capability matrix

| Capability | Automated | Static | Owner-reported (PHASE 01 build) | Status |
|---|---|---|---|---|
| Local stdio startup | PASS | — | PASS (EVIDENCE-001) | **PASS** |
| MCP initialization / protocol | PASS (`2025-11-25`) | S-3 | PASS — `2025-11-25`, client `cursor-vscode 1.0.0` (EVIDENCE-002) | **PASS** |
| Tool discovery | PASS (7 tools) | — | PASS (tools discovered) | **PASS** (6-tool build) |
| Tool execution | PASS | — | PASS (health) | **PASS** |
| `structuredContent` in raw protocol | PASS — every tool, raw stdio (`raw-protocol.test.ts`) | — | — | PARTIALLY VERIFIED |
| `structuredContent` visible to the Cursor Agent | — | S-5 | Agent saw formatted text; JSON was reconstructed by the agent (EVIDENCE-001) | **HOST LIMITATION** (agent receives text) |
| MCP resources (UI resource read) | PASS | — | Implied by rendering | **PASS** |
| MCP Apps rendering | Page parses; official `App` intact | — | PASS (EVIDENCE-003) | **PASS** |
| `ui/initialize` handshake | PASS (AppBridge harness) | — | PASS (EVIDENCE-003) | **PASS** |
| Native initial tool result **with structuredContent** | PASS with spec host (AppBridge) | S-5 | FAIL — view received a result without usable structuredContent (EVIDENCE-003) | **HOST LIMITATION** (probable cause S-5); retest pending |
| Fallback state fetch (session-correlated) | PASS (AppBridge harness, text-only delivery) | — | — (new in 01.1) | NOT TESTED |
| Checkbox interaction | Reducer unit-tested | — | PENDING in EVIDENCE-003 | NOT TESTED |
| App → server call | PASS (AppBridge harness) | — | Not directly observed (EVIDENCE-004 origin unverified) | NOT TESTED |
| App-only tool hidden from agent | Metadata spec-correct in raw `tools/list` | S-7 | **FAIL** — `localization_probe_app_action` was directly available and callable by the Agent (EVIDENCE-005) | **HOST LIMITATION** (root cause unresolved) |
| Elicitation dialog (agent-initiated) | PASS | S-2 | PASS — real dialog shown (EVIDENCE-006) | **PASS** |
| Elicitation accept | PASS | — | PASS — `accepted`, `confirmDiagnostic=true` (EVIDENCE-006) | **PASS** |
| Elicitation decline | PASS | — | — | NOT TESTED |
| Elicitation cancel/dismiss | PASS | — | — | NOT TESTED |
| Elicitation timeout | PASS (incl. late response) | — | — | PARTIALLY VERIFIED |
| Elicitation from an App-initiated call | PASS (AppBridge harness) | S-8 risk | — | NOT TESTED |
| Workspace roots | PASS | S-4 | Advertised (EVIDENCE-002) | PARTIALLY VERIFIED |
| `${workspaceFolder}` interpolation in `env` | Placeholder handling PASS | S-10 | Variable present; value not shown (EVIDENCE-002) | NOT TESTED |
| Explicit workspace path | PASS | — | — | PARTIALLY VERIFIED |

## 4. Owner-reported evidence (PHASE 01 build, received 2026-12-04)

| ID | Observation | Confirms | Does not confirm |
|---|---|---|---|
| EVIDENCE-001 | Health tool executed; ready; all mutations disabled; agent reported the tool returned formatted text and reconstructed JSON | stdio start, discovery, execution, config valid | `structuredContent` delivery to the agent |
| EVIDENCE-002 | Protocol `2025-11-25`; client `cursor-vscode 1.0.0`; elicitation (form), MCP Apps, roots advertised; `LOCALIZATION_MCP_WORKSPACE` present | initialization, advertised capabilities | interpolated value, roots behavior, resolved repository |
| EVIDENCE-003 | App rendered; script running; `ui/initialize` PASS; initial tool result FAIL; checkbox and App→server PENDING; all UI elements displayed | rendering, handshake | root cause of the FAIL (analysed under FIX-001) |
| EVIDENCE-004 | Action result with 5 correct tenant/store pairs, 5 records, 10 values, `apiRequestSent:false` | payload mapping and counts | that the call originated from the app button |
| EVIDENCE-005 | Agent: `localization_probe_app_action` directly available; invoked successfully | app-only visibility not enforced in this session | cause |
| EVIDENCE-006 | Real Cursor dialog; accepted with `confirmDiagnostic=true`; no mutation | agent-initiated elicitation accept path | decline, cancel, timeout, app-initiated path, plan-bound authorization |

Interpretation of EVIDENCE-003 (PHASE 01 view code): the `[FAIL]` badge for the initial result was set **only inside** the `ontoolresult` handler, when the delivered params lacked `structuredContent.kind`. A FAIL therefore means a notification **was** delivered, without usable structured content. This matches S-5. The PHASE 01.1 view reports this case as `TEXT-ONLY` instead of FAIL and recovers through the correlated fallback.

## 5. Impact assessment

| Limitation | Read-only phases | Interactive review | Future authorization | Live mutation |
|---|---|---|---|---|
| Agent sees text, not structuredContent | None (text summaries suffice; server state stays authoritative) | None (view reads structured results of its own calls) | None (agent output is never trusted) | None |
| Native initial result without structuredContent | None | Mitigated by session-correlated state fetch (pending GUI verification) | None (state fetch is read-only; ID is not authorization) | None |
| App-only tools visible to agent | None | None | **None by design**: visibility is not an authorization boundary (COR-004); every mutation tool must enforce plan/state/confirmation checks regardless of caller | Remains blocked by BLK-001…007 |
| App-initiated elicitation (if it fails) | None | Execution from the UI would need the fallback in ARCHITECTURE §6.6 | BLK-007 remains open | Blocked |

## 5a. Runtime build mismatch (PHASE 01.1 retest, 2026-12-04)

Owner retest of the PHASE 01.1 build showed PHASE 01 behavior (version 0.1.0 / `PHASE 01`, no text footer, old view checks, 6 tools without `localization_probe_app_state`). Investigation evidence:

| Check | Result |
|---|---|
| Source and `dist/` | Contain PHASE 01.1 (phase label, state tool, footer, new view checks; no old check text) |
| `~/.cursor/mcp.json` `localization-mcp` entry | `node` (nvm 24.22.1) + `/…/i18n-mcp/dist/index.js` — correct entry point |
| Running processes | 3 × `node …/i18n-mcp/dist/index.js`, children of `Cursor Helper: mcp-process`, cwd `~`, **all started 09:11:33** — the mtime of `mcp.json`, before the 01.1 source edits (09:43) and the rebuild (10:21) |
| Fresh compiled server via SDK client | 7 tools incl. `localization_probe_app_state ["app"]`, `PHASE 01.1`, footer, new view |
| `localization_probe_app_state` missing but `localization_probe_app_action` present | Both carry identical `["app"]` visibility ⇒ visibility filtering cannot explain the difference; the old 6-tool registration does |
| `mcp_auth` | Synthesized by Cursor for an MCP server in "needs authentication" status (static: `cursor-mcp` `processStatusChanged`); not part of this server — consistent with the remote entry in the config |

**Root cause (confirmed):** Cursor kept serving from server processes started before the rebuild. Node loads code at start, so those processes run PHASE 01 code from memory (including the HTML they generate). The reconnect step did not replace them (whether the toggle was performed or Cursor reused the processes is not determinable from here). Cursor's tool/snapshot caches may additionally hold old tool lists, but the stale processes alone fully explain every observation.

**Prevention:** `localization_health` now reports `build.buildId` (content hash of the loaded code), `onDiskBuildId`, and `staleProcess: true` with a WARNING line when a newer build exists on disk; the app shows "Page served by … build <id>" and the build of the server state (ADR-032).

## 6. Observation log

| Date | Cursor | OS | Build | Step | Result | Source |
|---|---|---|---|---|---|---|
| 2026-12-04 | 3.31.11 | macOS 27.2.1 arm64 | PHASE 01 (0.1.0) | Connect + health | PASS | Owner (EVIDENCE-001) |
| 2026-12-04 | 3.31.11 | macOS | PHASE 01 | Capabilities | PASS (advertised) | Owner (EVIDENCE-002) |
| 2026-12-04 | 3.31.11 | macOS | PHASE 01 | App rendering / handshake / initial result | PASS / PASS / FAIL | Owner (EVIDENCE-003) |
| 2026-12-04 | 3.31.11 | macOS | PHASE 01 | Synthetic action result | Correct payload; origin unverified | Owner (EVIDENCE-004) |
| 2026-12-04 | 3.31.11 | macOS | PHASE 01 | App-only visibility | Exposed to agent | Owner (EVIDENCE-005) |
| 2026-12-04 | 3.31.11 | macOS | PHASE 01 | Agent-initiated elicitation accept | PASS | Owner (EVIDENCE-006) |
| 2026-12-04 | 3.31.11 | macOS | PHASE 01.1 on disk, PHASE 01 processes running | Retest | Old behavior observed; root cause: stale processes started 09:11:33 | Owner + process inspection |
| 2026-12-04 | 3.31.11 | macOS | PHASE 01.1 (0.1.1) | Updated build identity, native MCP App rendering, `ui/initialize`, **native structured initial tool result**, probe session correlation, readiness, interactive checkbox selection, App→server call | PASS (owner-confirmed) | Owner (PHASE 02 brief §2) |
| 2026-12-04 | 3.31.11 | macOS | PHASE 01.1 | Workspace: explicit argument and `LOCALIZATION_MCP_WORKSPACE` agreed on the Atlas repository; `roots/list` returned an error | Resolution PASS; native roots unverified | Owner |
| 2026-12-04 | 3.31.11 | macOS | PHASE 02 final hardening (0.2.0, build `7928f1c9f9f6`) | PHASE 02 manual Cursor smoke tests | PASS — owner-reported successful completion (no detailed logs supplied) | Owner (PHASE 03 brief §1) |
| 2026-12-04 | 3.31.11 (installed bundle, static reading) | macOS | — | Rule semantics: rule-type order alwaysApply → globs → description → manual; `.cursor/rules/**/*.mdc` and `AGENTS.md` loaded from directory + ancestors; `.cursorrules` at Git root as always-apply; `globs` comma split outside braces; CLAUDE.md gated by a third-party setting | Observed (not official documentation; official docs unreachable) — ADR-041, OD-036 | Claude Code, read-only |
| 2026-12-04 | 3.31.11 | macOS | PHASE 03 (0.3.0, build `a573a9f96a2a`) | PHASE 03 manual tests | PASS — owner-reported successful completion (no detailed logs supplied) | Owner (PHASE 03.1 brief §1) |
| 2026-12-06 | 3.31.11 | macOS | PHASE 03.1 (0.3.1, build `bd3f0eb4e6cb`) | PHASE 03.1 manual tests | PASS — owner-reported successful completion (no detailed logs; clipboard mechanism not reported, OD-043 open) | Owner (PHASE 04 brief §1) |
| — | — | — | PHASE 04 (0.4.0) | `MANUAL_SMOKE_TEST.md` PHASE 04 steps 1–9 | **Pending** (expected results verified with the SDK client on the compiled server, not in the Cursor GUI) | — |
| — | — | — | PHASE 04.1 (0.4.1) | `MANUAL_SMOKE_TEST.md` PHASE 04.1 steps 1–9; owner-executable read-only Atlas verification (BLK-008d) | **Pending** (expected results verified with the SDK client on the compiled server, build `a8690264a883`, not in the Cursor GUI) | — |
| — | — | — | PHASE 05 (0.5.0) | `MANUAL_SMOKE_TEST.md` PHASE 05 steps 1–12 | **Pending** (expected results verified with the SDK client on the compiled server, build `d11e73838478`, not in the Cursor GUI) | — |
| — | — | — | PHASE 06 (0.6.0) | `MANUAL_SMOKE_TEST.md` PHASE 06 steps 1–7 | **Pending** (expected results verified with the SDK client on the compiled server, build `cb9188f32ce6`, not in the Cursor GUI) | — |
| — | — | — | PHASE 09 (0.9.0) | `MANUAL_SMOKE_TEST.md` PHASE 09 steps 1–7 (operation record, retained JSON, status, recovery inspection, review section I) | **Pending** (expected results verified with the SDK client on the compiled server, build `37a45b888a68` — not in the Cursor GUI; app-originated calls to the operation tools are unverified) | — |
| — | — | — | PHASE 10 (0.10.0, build 4bdef80bfa6c) | `MANUAL_SMOKE_TEST.md` consolidated final smoke test (steps 0–5: health, scope/extraction, Agent keys + English, review edit/narrow/brands/tags/JSON/copy/URL/diff, decline/cancel/accept, operation + historical JSON, nothing written) | **Pending** (expected results verified only by AC-111…113 synthetic protocol tests and the compiled SDK client; no GUI evidence) |
| — | — | — | PHASE 11 (0.11.0, build 5feaca0be8b4) | `MANUAL_SMOKE_TEST.md` final installation + Cursor smoke test (install, print-only config helper, ⌘Q restart, health/build/prerequisites, one-prompt workflow, review, decline/cancel/accept, operation/historical JSON, nothing written) | **Pending** (installation and packaged server verified only with the official SDK client; no GUI evidence) |
| — | — | — | PHASE 08 (0.8.0) | `MANUAL_SMOKE_TEST.md` PHASE 08 steps 1–8 (source diff preview, review section H) | **Pending** (expected results verified with the SDK client on the compiled server, build `00d94946265f` — not in the Cursor GUI; the writer is never reachable from Cursor) | — |
| — | — | — | PHASE 07 (0.7.0) | `MANUAL_SMOKE_TEST.md` PHASE 07 steps 1–14 (real review, host confirmation) | **Pending** (expected results verified with the SDK client on the compiled server, build `ace51da26c70`, and with the official AppBridge/App harness — not in the Cursor GUI) | — |

## 7. PHASE 07 review compatibility matrix (synthetic evidence only)

Automated evidence proves our server and view logic with official SDK clients; it does **not** prove what Cursor displays. Every Cursor column is `NOT TESTED` until the owner runs `MANUAL_SMOKE_TEST.md` PHASE 07 with a restarted Cursor showing build `ace51da26c70`.

| Path | Server/view handling | Automated evidence | Cursor 3.31.11 |
|---|---|---|---|
| Native structured initial result | View adopts `structuredContent` (validated, session-bound) | AppBridge/App test AC-071; view unit tests | NOT TESTED (PHASE 01.1 probe: PASS for the probe view) |
| Text-only initial result | Exactly one `[localization-mcp review-session <uuid>]` marker → app-originated `localization_update_review {requestRevision: 1}` fetch; missing/multiple/foreign markers fail closed | View unit tests | NOT TESTED |
| App-originated update calls | Strict schema, increasing request revisions, stale/foreign results discarded | AC-071, AC-065, view unit tests | NOT TESTED (PHASE 01.1: App→server call PASS for the probe) |
| App-originated confirmation (host elicitation from an app call) | Same tool; dialog requested inside that call | AC-071 (test host answers) | NOT TESTED — S-8 suggests dialog placement may be unreliable (OD-031) |
| Agent-visible fallback | Agent calls `localization_confirm_review` with the IDs shown in the view; the host dialog answers | AC-067…070 (agent-style calls) | NOT TESTED (PHASE 01: agent-initiated elicitation accept PASS, EVIDENCE-006) |
| Elicitation unavailable | `unsupported`, no request sent | AC-068, raw-protocol compiled-server test | NOT TESTED |
| Decline / cancel / unticked | `declined` / `cancelled` / `accepted_unconfirmed`; nothing confirmed, no retry | AC-068 | NOT TESTED (S-8: Cursor maps failed provider responses to `decline`) |
| Timeout / disconnect | `timed_out` / `aborted` | AC-068 (timeout); unit mapping for closed connection and abort signal | NOT TESTED |
| Late answer (review changed while open) | `stale`; answer discarded | AC-069 | NOT TESTED |

BLK-007 stays open: a successful synthetic elicitation does not establish trusted confirmation behavior in Cursor.

## Activation candidate (v0.12.0) — execution dialogs

| Path | Server/view handling | Automated evidence | Cursor 3.31.11 |
|---|---|---|---|
| App-originated **Send** (direct POST) → host dialog | `localization_execute_api_submission`; dialog shows endpoint, brands, tags, record count, payload hash, upsert notice; accept → one attempt | AC-111 (official SDK test host, loopback API), AC-121…125 | NOT TESTED |
| Pasted response → host dialog | `localization_record_manual_response`; validated against the exact payload before the dialog | AC-126, AC-127 | NOT TESTED |
| App-originated **Replace source** → host dialog | `localization_execute_source_replacement`; dialog lists files, counts, writer policy | AC-111, AC-128…130 | NOT TESTED |
| Decline / cancel / no elicitation | nothing sent or written; single-use authorization not issued | AC-122, AC-129 | NOT TESTED |

Record owner observations here (Cursor version, OS, build id, accept/decline/cancel per dialog) after `MANUAL_SMOKE_TEST.md` "Final activation test". BLK-007 stays open until then.

## Native MCP prompt `localization` (PHASE 12.2)

| Item | Evidence | Cursor |
|---|---|---|
| prompts capability, prompts/list, prompts/get | Official SDK client in process + raw JSON-RPC against the compiled server (AC-142) | NOT TESTED in the GUI |
| Client implementation | Static, read-only look at the installed Cursor 3.34.8 bundle (2026-12-10): its MCP extension contains `listPrompts` / `getPrompt` / `prompts/get` calls | Suggests discovery support; how it is presented (e.g. `/localization`, server prefix) and whether invoking it starts the agent workflow are NOT verified |
| Clients without prompt support | Natural-language request (README "Daily use") | — |

Record the owner's observation here: Cursor version, where the prompt appears, exact syntax shown, and whether one invocation opened the review.
