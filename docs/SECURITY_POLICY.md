# Security Policy — Localization MCP

This document describes the security model and controls of the server as implemented. Requirement IDs (INV-/REQ-/AC-) refer to `PROJECT_REQUIREMENTS.md`.

## 1. Scope and assets

The Localization MCP is a local stdio MCP server started by the IDE's MCP client (Cursor, or Claude Code in Cursor, VS Code, JetBrains or the terminal). It runs with the developer's privileges and reads one target Git repository. It may serve a temporary review page on 127.0.0.1 (Local Browser Review). Only when the owner has enabled it, and only after one Send Request click in a browser review the server launched itself, it sends one bulkupsert request with the exact reviewed JSON and — after a complete verified response — writes the bound source edits. macOS is the only officially supported operating system; Windows and Linux are out of scope (their existing fail-closed behavior is kept, not claimed as support).

| Asset | Why it matters |
|---|---|
| Remote localization records (all brands) | bulkupsert upserts: a wrong request overwrites live customer-facing text (INV-007). |
| Target repository working tree and Git index | The developer's uncommitted work; must not change outside authorized ranges (INV-003, INV-012). |
| Human confirmation integrity | The only gate between agent-generated proposals and a mutation (INV-006). |
| Developer machine | The server process has the developer's privileges. |

## 2. Trust boundaries

| Actor / input | Trust |
|---|---|
| Human developer clicking Send Request in a server-launched (EXECUTE) browser session | Trusted for exactly the reviewed plan the click's single-use capability is bound to: one POST of that JSON and the automatic replacement of its bound source texts (owner decision; ordinary local-user trust, see below). |
| Human developer answering a host dialog (elicitation) | Used only to record a pasted manual response and for the optional review-only confirmation; never authorizes a send or a source write. |
| Host Agent (Cursor Agent or Claude Code) and every tool argument | **Untrusted** (may be mistaken or prompt-injected). |
| Repository content (source, rules, docs, configs, Git metadata) | **Untrusted data.** |
| Owner config file and destinations file | Trusted only when owned by the current user and not group/world-writable, and after strict schema validation; cannot override compiled-in limits (brand registry, invariants). |
| Localization API responses (direct or pasted) | Untrusted; size-bounded and parsed strictly. |
| MCP Apps review view | Our code, but its messages arrive through the host and are validated like any tool call. |
| MCP client identity and capabilities (`clientInfo.name`, advertised capabilities) | **Self-reported** by the connecting process: used only to choose a presentation — never as authentication and never as a precondition for execution (browser execution is independent of the MCP client). |
| Host dialog answers | Some clients can answer elicitation automatically (e.g. Claude Code `Elicitation` hooks), so an answer alone does not prove a human saw the dialog. Dialog answers therefore never authorize a send or a source write. |
| Local browser, other local web pages and other local processes | **Untrusted.** Localhost is not an authorization boundary: the browser review listener admits only exact-Host, exact-Origin requests with a session token; only an EXECUTE session presenting its single-use capability for the current plan can start an execution. |

**Boundary:** the Agent can usually run terminal commands as the developer. A compromised Agent could bypass the MCP entirely (e.g. call the API or edit files directly); the MCP cannot prevent that. Its guarantee is narrower: **no API request or source write performed through the Localization MCP happens without a Send Request click on the exact reviewed plan in a browser session the server launched**, no MCP tool can send or write, and the MCP offers no path that makes a bypass easier. Keep the IDE's terminal-command approval enabled.

**Accepted threat model (owner decision):** ordinary local-user trust. A compromised operating system, a malicious process running as the same user, a compromised browser, or privileged automation that can drive the browser is outside the assurance. The server does not claim proof of physical human interaction and does not use `event.isTrusted`.

## 3. Threats and controls

| Threat | Controls | Ref |
|---|---|---|
| Path traversal, symlink escape | Canonical root; validated repository-relative paths; `lstat` on every component; `O_NOFOLLOW` opens with identity checks. | §4.1 |
| Command injection | Only `git`, via `execFile` with argument arrays and `shell: false`; allowlisted read-only subcommands; option guard. | §4.2 |
| Prompt injection via repository content | Content parsed as data and labelled untrusted; rules can only restrict; scope comes from Git state and execution authorization from the Send Request click only. | §4.4 |
| Agent-forged approval | No tool sends or writes; no approval/force/state/success inputs; visibility is not a boundary; the click capability exists only in browser-only responses of an EXECUTE session (never in MCP output) and is single-use and bound to the exact plan. | §4.3, §4.9, §4.13 |
| Unauthorized destination | Compiled-in owner default or owner-controlled destinations file; exact URL match; pinned DNS; refused address classes; no redirects or proxy. | §4.6 |
| Duplicate or replayed submission | Single-use click capability (duplicate or concurrent clicks start one run); one running execution per review; single-use internal authorization; payload ledger; write-ahead record; exactly one attempt, never retried. | §4.3, §4.7 |
| Overwriting existing keys | Repository-local key protection is mandatory before a plan exists; remote upsert never permits rewriting existing source expressions. | `KEY_TRANSLATION_POLICY.md` |
| Source changes after the click | Full revalidation before sending and again before writing (a developer edit during the request blocks the replacement; the API result is kept, nothing re-sent); before-hash and slice checks immediately before each write; read-back verification. | §4.3, §4.10 |
| Concurrent execution | In-process and cross-process repository locks in the private state directory. | §4.7 |
| Oversized or hostile input (DoS) | Bounds on files, Git output, rule files, API responses, sessions and candidates; timeouts on child processes and requests. | §4.2, §4.6 |
| stdio protocol corruption | stdout reserved for MCP; all logs to stderr. | §4.8 |
| Automated dialog answers (hooks, auto-accept) | Dialogs never authorize a send or write; no tool sends or writes, whichever client calls it. | §4.3 |
| Agent opening a send-capable browser | The agent can ask the server to open the browser review, but the send-capable (EXECUTE) bootstrap goes only to the OS browser launcher; the agent receives at most a view-only link. The click itself must happen in the browser. | §4.13 |
| Malicious web pages targeting the local review (CSRF, DNS rebinding, cross-origin reads, session guessing/replay) | Loopback-only listener; exact Host and Origin; custom-header session token; single-use fragment bootstrap; single-use plan-bound execution capability; no CORS; strict CSP; six fixed routes. | §4.13 |

## 4. Controls

### 4.1 Filesystem

- The target root is canonical (`realpath` of the Git top level) and must not equal, contain or be inside the MCP installation directory.
- Files are enumerated from Git, never by walking directories. Repository-relative paths are validated (no absolute paths, `..`, `.git`, control characters); containment uses `path.relative`, so sibling-prefix paths (`/a/repo` vs `/a/repo-backup`) are rejected.
- Every path component is `lstat`-checked (no symlinked files or directories); files are opened with `O_NOFOLLOW | O_NONBLOCK` where available and the descriptor's inode/device/size is verified (`src/scope/path-policy.ts`).
- Secret/credential files (`.env*`, keys, certificates, credential files) are classified by path and never opened. Nested repositories and submodules are never entered; references outside the repository are never followed.
- All repository reads go through the path guard; source writes only through the writer (§4.10). The MCP never creates, deletes or renames repository files.
- A scope snapshot, a `VALID` validation or a narrowed scope never constitutes authorization.

### 4.2 Process execution and Git

- Besides the default-browser launcher (§4.13), the only child process is `git`, run by `src/git/git-runner.ts` with `execFile`, argument arrays, `shell: false`, a sanitized environment allowlist, `maxBuffer` limits and timeouts.
- Allowlisted subcommands (all read-only): `rev-parse`, `symbolic-ref`, `status`, `diff-index`, `cat-file`, `check-ignore`, `ls-files`, `config`, `version`; `config`, `ls-files` and `version` accept exactly one argument list each. Options that could write files, run helpers, redirect the repository or inject configuration are rejected before `--`.
- Every call: `--no-optional-locks`, no pager, no lazy fetch, `protocol.allow=never`, fsmonitor/untracked cache off, no external diff or textconv, global/system attribute files disabled.
- `status` and `diff-index` additionally require the empty tree as attribute source **and** neutralization of every configured filter driver (the attribute source alone is bypassed by `.git/info/attributes` and `core.attributesFile`). Porcelain `git diff` is never used (it rewrote `.git/index`).
- A minimum Git version and feature probe run before the first call; an unsupported Git fails closed with `GIT_UNSUPPORTED`. Hardening is never weakened for older Git; prerequisite diagnostics only report.
- The MCP never runs package scripts, installs, formatters, linters, test runners or any binary from the target repository. Recovery never runs Git (`reset`, `checkout`, `restore`, `stash`, `clean`, `add`, `commit` are not allowlisted).
- Details: `GIT_SCOPE_POLICY.md` §4.

### 4.3 Execution authorization

- **Owner decision (one-click):** one Send Request click on the exact reviewed plan authorizes both (1) one POST of the exact reviewed JSON and (2) the automatic replacement of the bound source texts after a COMPLETE verified success response. No review-confirmation dialog, API dialog, replacement dialog or button, out-of-band code or checkbox exists on this path. Superseded by this decision: the host-dialog execution tools (`localization_execute_api_submission`, `localization_execute_source_replacement`) were removed, and the execution-host gate no longer exists (`activation.executionHosts` is still accepted in the config but ignored with a warning).
- **No MCP tool sends or writes.** `localization_record_manual_response` (manual path) only records a pasted response after a host dialog; it sends and writes nothing.
- **Click proof** (`src/tools/browser-review.ts`, `src/browser/sessions.ts`): the execute route accepts only an EXECUTE browser session (§4.13) that presents its current execution capability. The capability is bound to `executionBinding` (`src/tools/one-click-state.ts`: SHA-256 over review session ID, server revision, plan ID, plan fingerprint, plan body SHA-256, replacement plan ID, replacement fingerprint and endpoint) and is consumed atomically — also when it turns out to be stale or expired. Any review change (including endpoint-only) changes the binding and refuses the click; nothing is sent.
- **Server-side checks after the click** (`src/tools/one-click.ts`): the binding is re-checked against the current review; a preflight (`oneClickBlockers`) requires a current Direct-mode plan, an operation not beyond `PREPARED`, direct-submission gate P1–P8 (allowlisted destination, durable records, …), a usable `IN_PLACE` writer policy, an `ELIGIBLE` source diff (predictable replacement blockers block Send before anything is sent) and payload bytes never exported or submitted; then full revalidation of plan and source diff.
- **Execution** runs only through `src/operation/executor.ts`: the owner activation policy (§4.7); repository locks; revalidation; an internal single-use authorization of the matching purpose (`src/review/authorization.ts`: `API_SUBMISSION` can never be consumed as `SOURCE_REPLACEMENT` and vice versa; granted and consumed immediately; never returned to the Agent or view); a write-ahead operation record; then exactly one attempt. The replacement starts only after a `CONFIRMED` outcome and revalidates the source diff again first. Nothing is retried, rolled back or recovered with Git. The run is server-owned, continues when the tab closes and is never restarted automatically; review updates are refused while it runs (`EXECUTION_IN_PROGRESS`).
- **Review confirmation** (`localization_confirm_review`) remains as an optional tool outside the normal flow and UI: a host elicitation for a frozen, fully revalidated plan; review-only (`executionAuthorization: NOT_GRANTED`); invalidated by any change; expiring; never retried automatically.
- Declined, cancelled, timed-out, unsupported, malformed, late, cross-plan or cross-session dialog answers fail closed.
- Never trusted as authorization: tool visibility (Cursor exposed an app-only tool to the agent; app-callable tools are agent-callable), a claimed UI origin, boolean arguments, Agent statements, host dialog answers, a review confirmation, the destinations file, an export, HTTP 2xx, operation records or manifests.
- **Native MCP Apps review:** a channel the agent cannot imitate cannot be established there (visibility is not a boundary, app-callable tools are agent-callable, no dialogs are allowed on this path), so its Send Request only hands the same review session to the browser (`localization_open_browser_review { reviewSessionId }`), where the developer clicks Send Request.
- Session IDs are server-generated correlation handles; unknown, malformed or expired IDs fail closed; there is no "latest session" fallback. Review request revisions must strictly increase.
- A pasted response (manual path) is recorded only after a host-confirmed origin statement and is parsed with the same strict parser as a direct response (`src/api/bulkupsert-response.ts`). No path replaces source after a pasted response.

### 4.4 Untrusted repository content

- Source, configuration and resource files are parsed as data only (TypeScript parser, parse5, the official Vue SFC parser, JSON, a restricted frontmatter reader). Nothing is executed, imported, transpiled, compiled, rendered or evaluated; `nuxt.config.*` yields literal values only; `.nuxt/` output is never read or regenerated; runtime/remote message loaders are detected as code only and never fetched.
- Rule documents are untrusted: they can only restrict (e.g. a stricter key pattern) or block; they never relax invariants, scope, authorization or API safety. Instruction-like lines are reported as `securityFindings` and excluded from excerpts. Globs are matched without building regular expressions from repository text.
- Context sent to the Agent is bounded (sanitized excerpts, a few nearby keys, rule excerpts) and labelled as repository-derived data; there is no file-reading tool.
- The server never acts on instructions found in content: scope comes from Git state, execution authorization from the Send Request click.

### 4.5 Secrets

- The API is called without authentication; requests carry only fixed `accept` and `Content-Type` headers. No credentials exist in code, config examples, docs or tests.
- The logger redacts sensitive keys and registered secret values (`[REDACTED]`) in everything it writes.
- Secret/credential files are never opened (§4.1), so their content never reaches tool results, the view or the Agent.
- Durable records hold no localization values, JSON bodies, source contents, environment or credentials.

### 4.6 Network

- Outbound network primitives exist only in `src/api/http-transport.ts` (built-in `node:http`/`node:https`, no dependency). It is constructed only by the server wiring and used only by the executor (§4.3). The only inbound listener is the Local Browser Review (§4.13).
- POST only; embedded URL credentials refused; DNS resolved once and the connection pinned to that address, with the connected peer verified; Host header and TLS SNI carry the authorized host name.
- Refused addresses: metadata, link-local, unspecified, multicast and loopback. Private ranges are allowed (the internal endpoint). The `allowLoopback` option is TEST-ONLY and never set in `src/`.
- Fresh agent per request (no keep-alive, no environment proxy); redirects are never followed (a 3xx is rejected); response body bounded by `api.maxResponseBytes`; request bounded by `api.timeoutMs`; exactly one attempt. A timeout is an `UNKNOWN` outcome (the request may have been applied) and is never resent.
- Destinations (`src/api/destination.ts`) are entered ≠ syntax-valid ≠ allowlisted ≠ approved. Allowlisted means an exact canonical URL match with the compiled-in owner default (`src/payload/endpoint.ts`, the only company host string in `src/`) or an entry in the owner destinations file `<user config dir>/localization-mcp/authorized-destinations.json` (regular file, not a symlink, owned by the current user, not group/world-writable, ≤ 16 KiB, strict schema; fail closed otherwise). The file only narrows; approval is per execution via the Send Request click, whose binding includes the endpoint.
- Plain HTTP is permitted only for the owner default and for destinations-file entries with `allowInsecureHttp: true`. Request contents (keys, Turkish and English values) then travel unencrypted on the internal network.
- Endpoint handling outside the transport is syntax-only (no DNS, connection or HEAD request). No other runtime network access: no telemetry, update checks or remote assets. The MCP SDK's transitive HTTP/SSE client libraries are never imported.
- API responses are untrusted: parsed strictly against the exact payload and rendered as text. The raw body is shown only in the browser review (browser-only response field; ≤ 256 KiB displayed, otherwise only its size), kept in memory per review session, never persisted and never placed in MCP tool output.

### 4.7 Local state and persistence

- The owner activation policy is read only from the owner config file: `activation.stateDirectory` (`DISABLED` | `ENABLED`), `activation.sourceWriter` (`DISABLED` | `IN_PLACE` | `ATOMIC_SAME_DIRECTORY`), both default `DISABLED`. `activation.executionHosts` is still accepted but ignored (configuration warning). If the file is not owned by the current user or is group/world-writable, the policy is ignored and execution stays disabled. It is never a tool input and enables nothing by itself.
- `src/operation/state-dir.ts` is the only module besides the writer with write primitives, and writes only inside the private state directory (default `~/.config/localization-mcp/state/`): directories 0700, files 0600, symlinks and group/other permissions refused, owned by the current user, never inside a target repository; temp-file → fsync → rename writes.
- Without an enabled state directory, durable records and cross-process locks are unavailable and every execution is refused.
- Manifests are strict, checksummed, size-bounded and path-validated, and contain identifiers, hashes, relative paths, states and timestamps only. A corrupt or tampered manifest is reported, never trusted; a record never authorizes anything.
- The in-progress record is saved before any mutation; a failed save after a transition is reported on the operation, never thrown over it.
- The payload ledger (SHA-256 of every exported or submitted body, per process) refuses direct submission of bytes that were already exported or submitted; when full, every further submission is refused.
- Locks never expire and are never removed automatically; recovery is inspection only (§4.10).

### 4.8 stdio hygiene

- stdout carries only MCP protocol messages; `console` is forbidden by lint (`no-console`); the logger writes structured lines to stderr.
- Uncaught exceptions and unhandled rejections are logged (redacted) to stderr; tool errors are reported without exposing secrets.

### 4.9 Tool inputs

- Every tool input schema is strict (`z.strictObject`); unknown arguments are rejected, never stripped. All outputs are schema-validated.
- No tool accepts an approval, force, state, success, remote-result, command, patch or authorization input. No generic HTTP, shell, file-write or patch tool exists.
- Inputs that select data accept server-owned identifiers; caller-supplied paths, ranges, content, offsets, Turkish values, tenant/store IDs, headers or bodies are rejected. Brands are selected only by registry ID.
- `_meta.ui.visibility` is not a security boundary: every tool enforces state, plan integrity, scope and confirmation server-side, whoever calls it.

### 4.10 Source writes

- `src/replace/writer.ts` is the only module with source-write primitives; only the executor imports it, and only a one-click run reaches it. Production source replacement requires `activation.sourceWriter: IN_PLACE`.
- Only `IN_PLACE` writes (same inode; permissions, owner, extended attributes and ACLs kept). `ATOMIC_SAME_DIRECTORY` is refused before any change (replacement gate, executor and writer), because an atomic replace would silently discard file metadata.
- Edits are exact spans with their expected original slice, inside the authorized range only (`REPLACEMENT_POLICY.md`). Keys reach source only when they match `^[A-Za-z0-9_][A-Za-z0-9_.:-]{0,254}$`, so a key cannot inject template or script syntax.
- The writer reads through the path guard, verifies before-hashes, slices and inode identity before opening the same file write-only without following links, writes in place, reads back and verifies, and reports any change to `.git` metadata. External edits are never overwritten.
- No retry, no automatic rollback, no preimage backup. Recovery (`src/operation/recovery.ts`) only classifies files from fresh evidence and recommends manual actions.

### 4.11 Review view and untrusted data

- The view embeds no repository data; all state comes from tool results. Repository-derived values, diffs and API responses are rendered with `textContent` only (no `innerHTML`, `eval`, `Function`, `document.write`).
- The view loads no external script, style or font and does not navigate. In MCP Apps it uses no `fetch`/XHR/WebSocket/beacon/EventSource and requests no CSP relaxation; the host sandbox stays in force. In the browser review, only the bridge (`src/ui/browser-bridge.ts`) makes same-origin `fetch` calls to the five API endpoints, under a nonce-based CSP with `connect-src 'self'`.
- The view sends only validated changes (candidate IDs, keys, English values, registry brand IDs, tags, endpoint to assess) and, for Send Request, only the server-issued single-use capability — never Turkish values, paths, payloads or approval fields. Copy is clipboard-only; exporting authorizes nothing.

### 4.12 Distribution

- The package is built from the `package.json` `files` allowlist: no sources, tests, source maps, payloads, secrets, records or user paths; `private: true`, never published.
- `scripts/cursor-config.mjs` and `scripts/claude-code-config.mjs` only print a configuration snippet or registration command; nothing edits `~/.cursor/mcp.json`, Claude Code configuration, IDE settings, rules or target repositories.

### 4.13 Local Browser Review (loopback listener)

- **Purpose:** the review presentation for hosts without MCP Apps and the **only execution channel**: Send Request in an EXECUTE session starts the one-click run (§4.3). It has no route to record a response, confirm a review or replace source text directly.
- **Listener** (`src/browser/review-server.ts`): built-in `node:http`, bound to `127.0.0.1` on an OS-assigned port (verified after `listen`). Never the wildcard address or a LAN address; no tunnel, proxy or firewall change. Started lazily for a review with entries, `unref`'d, stopped when no session or pending link needs it and no execution is running. Header, body (256 KiB), request-time and concurrency limits.
- **Admission** (`src/browser/request-guard.ts`), before any route runs:
  - exact `Host: 127.0.0.1:<port>`, which defeats DNS rebinding;
  - only six method + path pairs (page, session, state, update, execute, close), with no query strings, encoded paths, file serving or generic tool endpoint;
  - POST requires the exact loopback `Origin` and `Content-Type: application/json`;
  - API reads refuse cross-site `Sec-Fetch-Site`;
  - no CORS headers, and `OPTIONS` is refused.
- **Response headers:** `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, COOP/CORP same-origin. The page gets a per-response nonce CSP (`default-src 'none'`, nonce scripts and styles, `connect-src 'self'`, `frame-ancestors 'none'`); there are no inline handlers or remote resources.
- **Credentials** (`src/browser/sessions.ts`):
  - **Bootstrap:** 32 random bytes, single use, short-lived (`review.browser.bootstrapTtlMs`). It travels only in the URL fragment, which is never sent to the server and is removed by the page immediately. Using it consumes it.
  - **Session token:** a separate 32 random bytes. It is kept in `sessionStorage` (origin- and tab-scoped) and sent only in the `x-lmcp-session` header, so cross-site pages can neither send nor read it and no cookie exists.
  - **Access scope:** `EXECUTE` sessions come only from a bootstrap that `localization_open_browser_review` passes solely to the OS browser launcher (never in tool output or logs). `REVIEW` (view-only) sessions come from a separate link that the tool returns only when the launched browser did not connect; they can review, edit and copy, never send.
  - **Execution capability** (EXECUTE sessions only): 32 random bytes, at most one active per session (a new one replaces the old), bound to the current plan binding (§4.3), valid for 10 minutes (bounded by the session), only its digest stored. It is delivered only in the browser-only `browser` field of the state/update responses, never in MCP output. `POST /api/review/execute` consumes it atomically: a wrong, old, stale-plan or expired value is refused (and consumed even when stale), so duplicate or concurrent clicks yield exactly one `202`.
  - **Storage and lifetime:** only SHA-256 digests are stored. Sessions are bound to one review session (one repository, scope and draft), expire absolutely and when idle, are bounded in number and are revoked by Close review. At the limit, a new link may replace only the least recently seen session of the SAME review, and never one with more authority (a view-only link never replaces an EXECUTE session; the new session's scope comes only from its own link), and never while that review's execution runs. Sessions of other reviews are never revoked to make room.
  - **Output and logs:** session tokens, execution capabilities and the EXECUTE bootstrap never appear in MCP tool output or logs. The only credential in tool output is the view-only (REVIEW) link, returned when the launched browser did not connect.
- **Server binding:** the update endpoint validates the same strict schema as `localization_update_review`. The review session comes from the session binding, never from the request. Request revisions must increase, and stale or replayed updates are rejected. The displayed, copied and sent JSON is the server-built plan JSON.
- **Launcher** (`src/browser/launch.ts`): launches only a URL of the form `http://127.0.0.1:<this port>/review#b=<capability>`, validated completely, using a fixed launcher with an argument array and `shell: false`: `/usr/bin/open` on macOS (the supported OS; the code also has fixed launchers for other platforms, which are out of scope). A successful launcher exit is not proof that a page opened. The browser's own bootstrap exchange is reported separately as `browserConnected`.
- **What the browser review does not prove:** a browser connection, a click or any JavaScript event property does not prove a human is present; `event.isTrusted` is not used. Another process running as the same user, a compromised browser or privileged automation may be able to read the EXECUTE link from the launcher's process arguments or drive the browser. The owner accepted this as outside the assurance (§2). MCP client identity and capability metadata are not credentials.

## 5. Test guards

| Guard | Location |
|---|---|
| Network primitives only in the transport; no `fetch`; company host only in the endpoint constant; no write APIs outside the writer/state directory; only the executor reaches the writer and send function, and only the one-click service starts `submitDirect`/`replaceSource`; processes only from the Git runner, never with a shell; only read-only Git subcommands; no approval-like tool input; read-only tools leave the repository and index unchanged | `tests/integration/side-effects.test.ts` |
| Compiled import graph from `dist/index.js`: execution modules reachable only through the executor, whose importers are the one-click service and the manual-response tool; the one-click service imported only by the browser review adapter; network, write and request primitives only in their modules; 34 strict tools; no tool sends or writes, only the manual-response tool records; execution unavailable by default (SEC-REACH-001…003) | `tests/integration/production-reachability.test.ts` |
| Git hardening against hostile local configuration (filters via in-tree attributes, `.git/info/attributes`, `core.attributesFile`; process filters, textconv, external diff, fsmonitor, pager, hooks) with control tests | `tests/integration/git-runner-security.test.ts` |
| Transport address policy, pinning, redirects, bounds | `tests/integration/http-transport.test.ts` |
| State directory permissions and placement; writer safety | `tests/integration/state-dir.test.ts`, `tests/integration/replacement-writer.test.ts` |
| stdout/stderr discipline; logger redaction (REQ-SEC-003, REQ-SEC-004) | `tests/integration/stdio.test.ts`, `tests/unit/logger.test.ts` |
| Package contents | `tests/integration/package-install.test.ts` |
| Browser review: request admission, CSP/headers, sessions (single use, expiry, idle, revocation, bounds), launcher URL validation, execution capabilities only for EXECUTE sessions, single-use and plan-bound (AC-145, AC-146, AC-148, AC-154) | `tests/unit/browser-*.test.ts` |
| Browser review over the real loopback listener: Host/Origin/CSRF/content type, replay, expiry, oversized bodies, files and generic endpoints, no CORS, cross-session isolation, no secrets in tool output or logs; a Claude Code-like client has no tool that sends or writes (AC-143…AC-148) | `tests/integration/browser-review.test.ts` |
| One-click execution: exact JSON sent once and source localized automatically without any dialog; duplicate/concurrent/replayed/foreign clicks and view-only links never send twice or at all; plan-bound capabilities; failure and unknown outcomes change no source; preflight blockers keep Send disabled; developer edit during the request blocks the stale replacement; writer faults reported, never retried (AC-150…AC-154) | `tests/integration/one-click.test.ts` |
| Global network block: any non-loopback `fetch` or TCP connection fails the test (AC-025); API tests use isolated loopback servers only | `tests/setup/network-guard.ts` |

## 6. Known limitations

- A compromised Agent with terminal access can bypass the MCP (§2).
- Portable Node.js cannot make check-then-open atomic: filesystem races by a local process with write access are detected (identity checks, re-reads, revalidation), not prevented. `O_NOFOLLOW` is unavailable on Windows.
- macOS is the only supported OS. Ownership and permissions of the owner config and destinations file cannot be verified on Windows; there the activation policy and destinations file are refused (fail closed), which is kept but not claimed as support.
- Plain HTTP to the internal endpoint is unencrypted.
- Checksums detect accidental corruption only; a process running as the same user can rewrite records.
- In-memory state (review sessions, browser sessions and capabilities, one-click progress, confirmations, authorizations, payload ledger, non-durable operation data) is lost on restart.
- A timed-out request has an unknown outcome and is not resent; there is no preimage backup, so lost original bytes cannot be restored by the MCP.
- An Agent may trigger a host dialog unprompted (manual-response recording, optional review confirmation); the answer still comes only from the host UI, and no dialog authorizes a send or write.
- The Send Request click is not proof of physical human interaction. A malicious same-user process, compromised browser or privileged automation that can drive the browser (or read the EXECUTE link from the launcher's process arguments during launch) is outside the assurance (owner decision, §2).
- The view-only browser link (single use, short-lived) may be visible to the agent; it never grants execution.

## 7. Browser execution — implemented design and owner decisions

Owner decisions taken:

- **A click is the approval.** One Send Request click in a server-launched (EXECUTE) browser session, on the exact reviewed plan, authorizes the one POST and the automatic source replacement after a complete verified response.
- **No out-of-band code**, no additional dialog, checkbox or OS-level confirmation.
- **Browser execution is independent of the MCP client identity**; the execution-host gate was removed (`activation.executionHosts` is ignored with a warning).
- **Windows (and Linux) are out of scope**; macOS is the only supported OS.

Implemented design (details in §4.3 and §4.13; flow in `ARCHITECTURE.md` §9):

1. **Channel:** only an EXECUTE session — created from a bootstrap handed solely to the OS browser launcher — can obtain an execution capability; the agent gets at most a view-only link. The native MCP Apps review hands off to the browser.
2. **Binding:** the capability is bound to the review session, server revision, payload plan (ID, fingerprint, body SHA-256), source diff (ID, fingerprint) and endpoint. Any change, including endpoint-only, refuses the click.
3. **Single use:** one active capability per session, 10-minute lifetime, digest-only storage, delivered only to the page, consumed atomically; duplicate and concurrent clicks start exactly one run.
4. **Revalidation and integrity:** preflight (including predictable replacement blockers) and full revalidation before sending; a fresh source revalidation before writing. The repository locks, durable write-ahead record, payload ledger, internal purpose-bound single-use authorizations, one attempt and no retry are unchanged. Partial and unknown outcomes keep their existing states; recovery stays inspection only.
