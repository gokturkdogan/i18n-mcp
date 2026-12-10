# Security Policy — Localization MCP

This document describes the security model and controls of the server as implemented. Requirement IDs (INV-/REQ-/AC-) refer to `PROJECT_REQUIREMENTS.md`.

## 1. Scope and assets

The Localization MCP is a local stdio MCP server started by the IDE's MCP client (Cursor Agent, or Claude Code in Cursor, VS Code, JetBrains or the terminal). It runs with the developer's privileges and reads one target Git repository. It may serve a temporary review page on 127.0.0.1 (Local Browser Review). Only when the owner has enabled it, from an owner-approved MCP Apps host, and after a human confirms in a host dialog, it sends one bulkupsert request and/or writes approved source edits.

| Asset | Why it matters |
|---|---|
| Remote localization records (all brands) | bulkupsert upserts: a wrong request overwrites live customer-facing text (INV-007). |
| Target repository working tree and Git index | The developer's uncommitted work; must not change outside authorized ranges (INV-003, INV-012). |
| Human confirmation integrity | The only gate between agent-generated proposals and a mutation (INV-006). |
| Developer machine | The server process has the developer's privileges. |

## 2. Trust boundaries

| Actor / input | Trust |
|---|---|
| Human developer answering a host dialog (elicitation) | Trusted only for the exact operation the dialog displays. |
| Cursor Agent and every tool argument | **Untrusted** (may be mistaken or prompt-injected). |
| Repository content (source, rules, docs, configs, Git metadata) | **Untrusted data.** |
| Owner config file and destinations file | Trusted only when owned by the current user and not group/world-writable, and after strict schema validation; cannot override compiled-in limits (brand registry, invariants). |
| Localization API responses (direct or pasted) | Untrusted; size-bounded and parsed strictly. |
| MCP Apps review view | Our code, but its messages arrive through the host and are validated like any tool call. |
| MCP client identity and capabilities (`clientInfo.name`, advertised capabilities) | **Self-reported** by the connecting process: used to choose a presentation and, with the owner's explicit list, as a precondition for execution — never as authentication. |
| Host dialog answers | Trusted only from an owner-approved execution host: some clients can answer elicitation automatically (e.g. Claude Code `Elicitation` hooks), so an answer alone does not prove a human saw the dialog. |
| Local browser, other local web pages and other local processes | **Untrusted.** Localhost is not an authorization boundary: the browser review listener admits only exact-Host, exact-Origin requests with a session token, and grants review/edit/export only. |

**Boundary:** the Agent can usually run terminal commands as the developer. A compromised Agent could bypass the MCP entirely (e.g. call the API or edit files directly); the MCP cannot prevent that. Its guarantee is narrower: **no mutation performed through the Localization MCP happens without a host-confirmed human decision on the exact operation**, and the MCP offers no path that makes a bypass easier. Keep the IDE's terminal-command approval enabled.

## 3. Threats and controls

| Threat | Controls | Ref |
|---|---|---|
| Path traversal, symlink escape | Canonical root; validated repository-relative paths; `lstat` on every component; `O_NOFOLLOW` opens with identity checks. | §4.1 |
| Command injection | Only `git`, via `execFile` with argument arrays and `shell: false`; allowlisted read-only subcommands; option guard. | §4.2 |
| Prompt injection via repository content | Content parsed as data and labelled untrusted; rules can only restrict; scope and authorization come from Git state and host dialogs only. | §4.4 |
| Agent-forged approval | No approval/force/state/success inputs; visibility is not a boundary; host dialog plus single-use, purpose-bound authorization. | §4.3, §4.9 |
| Unauthorized destination | Compiled-in owner default or owner-controlled destinations file; exact URL match; pinned DNS; refused address classes; no redirects or proxy. | §4.6 |
| Duplicate or replayed submission | Single-use authorization; payload ledger; write-ahead record; exactly one attempt, never retried. | §4.3, §4.7 |
| Overwriting existing keys | Repository-local key protection is mandatory before a plan exists; remote upsert never permits rewriting existing source expressions. | `KEY_TRANSLATION_POLICY.md` |
| Source changes after confirmation | Full revalidation, before-hash and slice checks immediately before each write; read-back verification. | §4.10 |
| Concurrent execution | In-process and cross-process repository locks in the private state directory. | §4.7 |
| Oversized or hostile input (DoS) | Bounds on files, Git output, rule files, API responses, sessions and candidates; timeouts on child processes and requests. | §4.2, §4.6 |
| stdio protocol corruption | stdout reserved for MCP; all logs to stderr. | §4.8 |
| Automated dialog answers (hooks, auto-accept) | Execution only for owner-approved MCP Apps hosts; Claude Code and unlisted clients are refused before any dialog or request. | §4.3 |
| Malicious web pages targeting the local review (CSRF, DNS rebinding, cross-origin reads, session guessing/replay) | Loopback-only listener; exact Host and Origin; custom-header session token; single-use fragment bootstrap; no CORS; strict CSP; review/edit/export routes only. | §4.13 |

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

- Exactly three tools can mutate: `localization_execute_api_submission`, `localization_record_manual_response`, `localization_execute_source_replacement`. They accept identifiers and expected hashes/fingerprints only — never URLs, bodies, paths, states or approval fields.
- Each runs only through `src/operation/executor.ts`, in this order: full revalidation of server-owned evidence; the owner activation policy (§4.7); repository locks; an accepted host dialog naming exactly what will happen; a single-use authorization of the matching purpose (`src/review/authorization.ts`: `API_SUBMISSION` can never be consumed as `SOURCE_REPLACEMENT` and vice versa; bound to session, plan fingerprint, binding digest and patch identity; expiring; never returned to the Agent or view); a write-ahead operation record; then exactly one attempt. Nothing is retried, rolled back or recovered with Git.
- A review confirmation comes only from the host elicitation answer for a frozen, fully revalidated plan. It is review-only (`executionAuthorization: NOT_GRANTED`), bound to the binding digest, invalidated by any change (including endpoint-only), expiring and in memory. Send Request in the view runs the review confirmation and then the separate API-submission dialog; they are never merged or skipped. Dialogs are never retried automatically.
- Declined, cancelled, timed-out, unsupported, malformed, late, cross-plan or cross-session answers fail closed.
- Never trusted as authorization: tool visibility (Cursor exposed an app-only tool to the agent), a claimed UI origin, boolean arguments, Agent statements, a review confirmation, the destinations file, an export, HTTP 2xx, operation records or manifests.
- **Execution host gate** (`src/operation/execution-host.ts`, checked first by the executor for API submission, pasted responses and source replacement — before any dialog, lock, authorization or request): the calling client must be listed in the owner policy `activation.executionHosts` (exact `clientInfo.name`; empty by default, so nothing can execute) AND advertise MCP Apps AND form elicitation. Claude Code advertises no MCP Apps and is therefore refused even if listed. Client identity and capabilities are self-reported; listing a host is an owner trust decision about that machine. The browser review has no execution route at all.
- Session IDs are server-generated correlation handles; unknown, malformed or expired IDs fail closed; there is no "latest session" fallback. Review request revisions must strictly increase.
- A pasted response (manual path) is recorded only after a host-confirmed origin statement and is parsed with the same strict parser as a direct response (`src/api/bulkupsert-response.ts`).

### 4.4 Untrusted repository content

- Source, configuration and resource files are parsed as data only (TypeScript parser, parse5, the official Vue SFC parser, JSON, a restricted frontmatter reader). Nothing is executed, imported, transpiled, compiled, rendered or evaluated; `nuxt.config.*` yields literal values only; `.nuxt/` output is never read or regenerated; runtime/remote message loaders are detected as code only and never fetched.
- Rule documents are untrusted: they can only restrict (e.g. a stricter key pattern) or block; they never relax invariants, scope, authorization or API safety. Instruction-like lines are reported as `securityFindings` and excluded from excerpts. Globs are matched without building regular expressions from repository text.
- Context sent to the Agent is bounded (sanitized excerpts, a few nearby keys, rule excerpts) and labelled as repository-derived data; there is no file-reading tool.
- The server never acts on instructions found in content: scope comes from Git state, authorization from host dialogs.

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
- Destinations (`src/api/destination.ts`) are entered ≠ syntax-valid ≠ allowlisted ≠ approved. Allowlisted means an exact canonical URL match with the compiled-in owner default (`src/payload/endpoint.ts`, the only company host string in `src/`) or an entry in the owner destinations file `<user config dir>/localization-mcp/authorized-destinations.json` (regular file, not a symlink, owned by the current user, not group/world-writable, ≤ 16 KiB, strict schema; fail closed otherwise). The file only narrows; approval is per execution via the host dialog.
- Plain HTTP is permitted only for the owner default and for destinations-file entries with `allowInsecureHttp: true`. Request contents (keys, Turkish and English values) then travel unencrypted on the internal network.
- Endpoint handling outside the transport is syntax-only (no DNS, connection or HEAD request). No other runtime network access: no telemetry, update checks or remote assets. The MCP SDK's transitive HTTP/SSE client libraries are never imported.
- API responses are untrusted: parsed strictly against the exact payload and rendered as text. The raw body is returned once in the execution tool's structured content (≤ 256 KiB displayed, otherwise only its size), never persisted and never placed in the text content read by the Agent.

### 4.7 Local state and persistence

- The owner activation policy is read only from the owner config file: `activation.stateDirectory` (`DISABLED` | `ENABLED`), `activation.sourceWriter` (`DISABLED` | `IN_PLACE` | `ATOMIC_SAME_DIRECTORY`), both default `DISABLED`, and `activation.executionHosts` (default empty). If the file is not owned by the current user or is group/world-writable, the policy is ignored and execution stays disabled. It is never a tool input and enables nothing by itself.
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

- `src/replace/writer.ts` is the only module with source-write primitives; only the executor imports it. Production source replacement requires `activation.sourceWriter: IN_PLACE`.
- Only `IN_PLACE` writes (same inode; permissions, owner, extended attributes and ACLs kept). `ATOMIC_SAME_DIRECTORY` is refused before any change (replacement gate, executor and writer), because an atomic replace would silently discard file metadata.
- Edits are exact spans with their expected original slice, inside the authorized range only (`REPLACEMENT_POLICY.md`). Keys reach source only when they match `^[A-Za-z0-9_][A-Za-z0-9_.:-]{0,254}$`, so a key cannot inject template or script syntax.
- The writer reads through the path guard, verifies before-hashes, slices and inode identity before opening the same file write-only without following links, writes in place, reads back and verifies, and reports any change to `.git` metadata. External edits are never overwritten.
- No retry, no automatic rollback, no preimage backup. Recovery (`src/operation/recovery.ts`) only classifies files from fresh evidence and recommends manual actions.

### 4.11 Review view and untrusted data

- The view embeds no repository data; all state comes from tool results. Repository-derived values, diffs and API responses are rendered with `textContent` only (no `innerHTML`, `eval`, `Function`, `document.write`).
- The view loads no external script, style or font and does not navigate. In MCP Apps it uses no `fetch`/XHR/WebSocket/beacon/EventSource and requests no CSP relaxation; the host sandbox stays in force. In the browser review, only the bridge (`src/ui/browser-bridge.ts`) makes same-origin `fetch` calls to the four review endpoints, under a nonce-based CSP with `connect-src 'self'`.
- The view sends only validated changes (candidate IDs, keys, English values, registry brand IDs, tags, endpoint to assess) — never Turkish values, paths, payloads or approval fields. Copy is clipboard-only; exporting authorizes nothing.

### 4.12 Distribution

- The package is built from the `package.json` `files` allowlist: no sources, tests, source maps, payloads, secrets, records or user paths; `private: true`, never published.
- `scripts/cursor-config.mjs` and `scripts/claude-code-config.mjs` only print a configuration snippet or registration command; nothing edits `~/.cursor/mcp.json`, Claude Code configuration, IDE settings, rules or target repositories.

### 4.13 Local Browser Review (loopback listener)

- **Purpose:** a presentation transport for hosts that cannot render MCP Apps. Review, edit and export only. It has no route to send a request, record a response, confirm a review or replace source text.
- **Listener** (`src/browser/review-server.ts`): built-in `node:http`, bound to `127.0.0.1` on an OS-assigned port (verified after `listen`). Never the wildcard address or a LAN address; no tunnel, proxy or firewall change. Started lazily for a review with entries, `unref`'d, stopped when no session or pending link needs it. Header, body (256 KiB), request-time and concurrency limits.
- **Admission** (`src/browser/request-guard.ts`), before any route runs:
  - exact `Host: 127.0.0.1:<port>`, which defeats DNS rebinding;
  - only five method + path pairs, with no query strings, encoded paths, file serving or generic tool endpoint;
  - POST requires the exact loopback `Origin` and `Content-Type: application/json`;
  - API reads refuse cross-site `Sec-Fetch-Site`;
  - no CORS headers, and `OPTIONS` is refused.
- **Response headers:** `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, COOP/CORP same-origin. The page gets a per-response nonce CSP (`default-src 'none'`, nonce scripts and styles, `connect-src 'self'`, `frame-ancestors 'none'`); there are no inline handlers or remote resources.
- **Credentials** (`src/browser/sessions.ts`):
  - **Bootstrap:** 32 random bytes, single use, short-lived (`review.browser.bootstrapTtlMs`). It travels only in the URL fragment, which is never sent to the server and is removed by the page immediately. Using it consumes it.
  - **Session token:** a separate 32 random bytes. It is kept in `sessionStorage` (origin- and tab-scoped) and sent only in the `x-lmcp-session` header, so cross-site pages can neither send nor read it and no cookie exists.
  - **Storage and lifetime:** only SHA-256 digests are stored. Sessions are bound to one review session (one repository, scope and draft), expire absolutely and when idle, are bounded in number and are revoked by Close review.
  - **Logs:** session tokens never appear in MCP tool output or logs. A review-only link (with its bootstrap) is returned to the agent only when the browser did not connect.
- **Server binding:** the update endpoint validates the same strict schema as `localization_update_review`. The review session comes from the session binding, never from the request. Request revisions must increase, and stale or replayed updates are rejected. The displayed and copied JSON is the server-built plan JSON.
- **Launcher** (`src/browser/launch.ts`): launches only a URL of the form `http://127.0.0.1:<this port>/review#b=<capability>`, validated completely, using a fixed launcher with an argument array and `shell: false`: `/usr/bin/open` (macOS), `%SystemRoot%\System32\rundll32.exe url.dll,FileProtocolHandler` (Windows), `xdg-open` (Linux). A successful launcher exit is not proof that a page opened. The browser's own bootstrap exchange is reported separately as `browserConnected`.
- **What the browser review does not prove:** a browser connection, a click or any JavaScript event property does not prove a human is present. Another process running as the same user (or a privileged automated agent) may be able to read a link from process arguments or tool output, or drive a local browser. MCP client identity and capability metadata are not credentials. The browser review therefore never weakens the execution contract (§4.3); it grants only what the review/edit/export routes allow.

## 5. Test guards

| Guard | Location |
|---|---|
| Network primitives only in the transport; no `fetch`; company host only in the endpoint constant; no write APIs outside the writer/state directory; only the executor reaches the writer and send function; processes only from the Git runner, never with a shell; only read-only Git subcommands; no approval-like tool input; read-only tools leave the repository and index unchanged | `tests/integration/side-effects.test.ts` |
| Compiled import graph from `dist/index.js`: execution modules reachable only through the executor; network, write and request primitives only in their modules; strict tools; only the three execution tools mutate; execution unavailable by default (SEC-REACH-001…003) | `tests/integration/production-reachability.test.ts` |
| Git hardening against hostile local configuration (filters via in-tree attributes, `.git/info/attributes`, `core.attributesFile`; process filters, textconv, external diff, fsmonitor, pager, hooks) with control tests | `tests/integration/git-runner-security.test.ts` |
| Transport address policy, pinning, redirects, bounds | `tests/integration/http-transport.test.ts` |
| State directory permissions and placement; writer safety | `tests/integration/state-dir.test.ts`, `tests/integration/replacement-writer.test.ts` |
| stdout/stderr discipline; logger redaction (REQ-SEC-003, REQ-SEC-004) | `tests/integration/stdio.test.ts`, `tests/unit/logger.test.ts` |
| Package contents | `tests/integration/package-install.test.ts` |
| Browser review: request admission, CSP/headers, sessions (single use, expiry, idle, revocation, bounds), launcher URL validation, execution host gate (AC-143…AC-148) | `tests/unit/browser-*.test.ts` |
| Browser review over the real loopback listener: Host/Origin/CSRF/content type, replay, expiry, oversized bodies, files and generic/mutation endpoints, no CORS, cross-session isolation, no secrets in tool output or logs; Claude Code-like client refused before any dialog or request | `tests/integration/browser-review.test.ts` |
| Global network block: any non-loopback `fetch` or TCP connection fails the test (AC-025); API tests use isolated loopback servers only | `tests/setup/network-guard.ts` |

## 6. Known limitations

- A compromised Agent with terminal access can bypass the MCP (§2).
- Portable Node.js cannot make check-then-open atomic: filesystem races by a local process with write access are detected (identity checks, re-reads, revalidation), not prevented. `O_NOFOLLOW` is unavailable on Windows.
- Ownership and permissions of the owner config and destinations file cannot be verified on Windows; there the activation policy and destinations file are refused (fail closed).
- Plain HTTP to the internal endpoint is unencrypted.
- Checksums detect accidental corruption only; a process running as the same user can rewrite records.
- In-memory state (review sessions, confirmations, authorizations, payload ledger, non-durable operation data) is lost on restart.
- A timed-out request has an unknown outcome and is not resent; there is no preimage backup, so lost original bytes cannot be restored by the MCP.
- An Agent may trigger a confirmation dialog unprompted; the answer still comes only from the host UI, which shows what will happen.
- Execution-host listing relies on self-reported client identity and capabilities; a process that impersonates a listed MCP Apps host on the same machine is not detected (owner trust decision).
- The browser review link (single use, short-lived, review-only) may be visible to the agent and, during launch, in the launcher's process arguments. Its use is reported, and it never grants execution.
- Browser launch is verified on macOS only; the Windows launcher's handling of URL fragments and Linux desktop environments are untested (a clickable link is the fallback).

## 7. Browser execution — proposed design (not implemented; needs owner approval)

The browser review cannot send or replace today. To enable it, the following design keeps the existing execution contract. A new trust decision is required because a browser click is not a host dialog.

1. **Separate authorizations:** review confirmation, API submission and source replacement each need their own browser-side approval of an exact, frozen object. None can be consumed as another (existing purpose-bound single-use store).
2. **What is bound:** each approval is bound to the browser session, the operation, the payload SHA-256, the destination canonical URL and, for replacement, the replacement fingerprint and per-file before-hashes. Any change (including endpoint-only) invalidates it.
3. **Approval challenge:** the server issues a single-use approval challenge only to the authenticated browser session. The challenge never appears in MCP tool output. It expires within minutes and is consumed atomically with the execution request (replay-safe). Concurrent tabs compete for the same single-use challenge, and only one wins.
4. **Revalidation and integrity:** full revalidation of Git scope, profile, extraction, draft and plan runs immediately before execution. The repository lock, durable write-ahead record, payload ledger, one attempt and no retry stay exactly as today. Partial and unknown outcomes keep their existing states; recovery stays inspection only.
5. **Host gate:** the execution-host gate would gain a separate owner switch for the browser channel (default off), because the browser channel is independent of the MCP client.

**Owner decisions required before implementation:**
- (a) Does an explicit click in a server-served loopback page, after the challenge above, count as human approval? The threat model is in §4.13: a same-user process or privileged agent could drive a browser.
- (b) Should browser execution also require an OS-level or out-of-band confirmation (e.g. a code shown in the page and typed into the IDE chat, or vice versa)? This mitigates agent-only automation but not a same-user process.
- (c) Is browser execution allowed for every MCP client, or only alongside an owner-approved host?
- (d) Windows: execution stays off until owner-only file checks have an ACL-based equivalent.
