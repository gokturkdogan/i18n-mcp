# Cursor Compatibility Matrix — Localization MCP

| Field | Value |
|---|---|
| Last updated | 2026-12-03 (PHASE 01) |
| Cursor version inspected | 3.31.11 (macOS 27.2.1, arm64) — owner's development machine |
| Manual GUI verification | **Not yet performed.** Procedure: `MANUAL_SMOKE_TEST.md` |

## 1. Evidence types

| Type | Meaning | Proves Cursor behavior? |
|---|---|---|
| **Automated (test client)** | Vitest run against our server with the official SDK client (`@modelcontextprotocol/client` 2.4.0), in-process or over stdio with the compiled server | No — proves our server's behavior only |
| **Static (Cursor bundle)** | Read-only inspection of the installed Cursor 3.31.11 application code (`extensions/cursor-mcp/dist/main.js`, `out/vs/workbench/workbench.desktop.main.js`) | No — shows intent/implementation, not runtime behavior |
| **Cursor observation** | The owner performed the step in Cursor's GUI and recorded the result | Yes |

Status values (per capability, for the **Cursor host**): `PASS`, `FAIL`, `UNSUPPORTED`, `NOT TESTED`, `BLOCKED`, `PARTIALLY VERIFIED`. `PARTIALLY VERIFIED` means automated and/or static evidence exists but no Cursor observation.

## 2. Static findings from Cursor 3.31.11 (not runtime verification)

| Finding | Location / detail |
|---|---|
| MCP client library | `cursor-mcp` extension pins `@modelcontextprotocol/sdk` **1.25.1** (package.json `overrides`) |
| Declared client capabilities | `{ elicitation: { form: {} }, roots: { listChanged: false }, extensions: { "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] } } }` |
| Supported protocol versions | Latest `2025-11-25`; also `2025-06-18`, `2025-03-26`, `2024-11-05`, `2024-10-07` |
| `roots/list` | A handler returns **all** open workspace folders as `file://` URIs (multi-root ⇒ several roots) |
| App-only tool filtering | Composer tool list keeps a tool only if `_meta.ui.visibility` is absent/empty or includes `"model"` |
| stdio spawn working directory | Global config: home directory, unless `cwd` is set; project config: the matching workspace folder |
| Path expansion in `cwd` | `~` and `.`-relative segments, relative to the **first** workspace folder |
| `${workspaceFolder}` | Cursor's bundled `mcp.json` JSON schema documents variable resolution for `envFile` ("supports variable resolution like `${workspaceFolder}/.env`"); interpolation inside `env`/`args` not confirmed |
| Non-JSON stdout | Client counts and skips non-JSON stdout lines (we emit none) |

These supersede the older community reports cited in PHASE 00 **for this Cursor version**, but every item still needs a GUI observation.

## 3. Capability matrix

| Capability | Required evidence | Automated (test client) | Static (Cursor 3.31.11) | Cursor observation | Status |
|---|---|---|---|---|---|
| Local stdio startup | Actual connection | PASS — compiled `dist/index.js` via SDK `StdioClientTransport` (`stdio.test.ts`) | stdio servers supported | — | PARTIALLY VERIFIED |
| MCP initialization | Negotiated protocol | PASS — negotiates `2025-11-25` | Client latest = `2025-11-25` | — | PARTIALLY VERIFIED |
| Tool discovery | Tool list result | PASS — 6 tools (`server.test.ts`) | — | — | NOT TESTED |
| Tool execution | Successful diagnostic invocation | PASS — `localization_health` etc. | — | — | NOT TESTED |
| Structured output | Observed result | PASS — `structuredContent` + `outputSchema` | — | — | NOT TESTED |
| MCP resources | Actual resource access | PASS — `resources/read` of `ui://localization-mcp/compatibility-probe` | Client declares UI extension | — | PARTIALLY VERIFIED |
| MCP Apps rendering | Visible interactive application | Page HTML parses as a valid ES module; official `App` class intact (`app-probe-html.test.ts`) | Extension declared | — | NOT TESTED |
| Checkbox interaction | Actual state update | Selection logic unit-tested (`probe-logic.test.ts`); not exercised in a browser | — | — | NOT TESTED |
| App-to-server call | Observed diagnostic result | PASS — `localization_probe_app_action` called by test client | — | — | NOT TESTED |
| App-only tool visibility | Host behavior | PASS — metadata `visibility: ["app"]` emitted | Composer filters non-`model` tools | — | PARTIALLY VERIFIED |
| Elicitation | Actual client dialog | Request emitted (form mode) | `elicitation: { form: {} }` declared; handler present | — | PARTIALLY VERIFIED |
| Elicitation accept | Observed response | PASS (test client) | — | — | NOT TESTED |
| Elicitation decline | Observed response | PASS (test client) | — | — | NOT TESTED |
| Elicitation cancel | Observed response | PASS (test client) | — | — | NOT TESTED |
| Elicitation timeout handling | Observed or automated test | PASS — server reports `timed_out` (test client never answers) | — | — | PARTIALLY VERIFIED |
| Workspace roots | Actual negotiated behavior | PASS — single root resolves; multi-root ⇒ ambiguous | `roots/list` handler returns all workspace folders | — | PARTIALLY VERIFIED |
| Explicit workspace path | Validated diagnostic result | PASS — temp repos incl. spaces/Turkish characters, nested, symlink, forbidden, invalid | — | — | PARTIALLY VERIFIED |
| `${workspaceFolder}` in `env` | Probe shows interpolated value | Placeholder detection tested | Documented for `envFile` only | — | NOT TESTED |

## 4. Impact if a capability fails in Cursor

| Capability | Impact | Proposed alternative |
|---|---|---|
| MCP Apps rendering | Interactive review (REQ-UI-001) cannot be native | Local browser review (ARCHITECTURE §6.4) for owner approval; text review remains diagnostic only (COR-005) |
| Elicitation | No trusted confirmation channel ⇒ BLK-007 stays; mutations stay disabled | Evaluate browser-based confirmation threat model (§6.4); no mutation until approved |
| App-only filtering | Agent could see/call app-only tools | Acceptable for safety (visibility is not authorization) but noted |
| Roots | Workspace must come from explicit path | `workspacePath` argument + optional `allowedRoots`; repository shown in plan |

## 5. Observation log

Record each manual run here (date, Cursor version, OS, tester, step, result, evidence reference).

| Date | Cursor | OS | Step | Result | Evidence |
|---|---|---|---|---|---|
| — | — | — | — | — | — |
