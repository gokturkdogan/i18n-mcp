# Security Policy — Localization MCP

| Field | Value |
|---|---|
| Document status | PHASE 00 draft. Threats to protect against are **[OWNER]**; controls are **[PROVISIONAL]** until implemented and tested |
| Last updated | 2026-12-09 (§4.4i PHASE 09) |

## 1. Assets

| Asset | Why it matters |
|---|---|
| Remote localization records (all brands) | Overwrite affects live customer-facing text across applications (INV-007). |
| Target repository working tree and Git index | Developer's uncommitted work; must not be altered outside approved ranges (INV-003, INV-012). |
| API credentials (if any) | Unauthorized API access. |
| Approval integrity | The only gate between AI-generated proposals and mutations (INV-006). |
| Developer machine | MCP runs with the developer's privileges. |

## 2. Trust boundaries and actors

| Actor / input | Trust level |
|---|---|
| Human developer via trusted approval channel (`ARCHITECTURE.md` §6) | Trusted for approving a displayed plan. |
| Cursor Agent (model) and all tool arguments it produces | **Untrusted.** May be mistaken or steered by prompt injection. |
| Repository content (source, rules, docs, configs, Git metadata) | **Untrusted data.** |
| MCP local configuration file | Trusted only after schema validation; cannot override compiled-in safety limits (allowlist, brand registry, invariants). |
| Localization API responses | Untrusted; validated and size-bounded. |
| MCP Apps view (iframe) | Runs our code, but its messages arrive through the host and are validated like any tool call. |

**Explicit limitation (honest boundary):** Cursor Agent can usually run terminal commands with the developer's privileges. An agent that is fully compromised could bypass the MCP entirely (e.g. call the API with `curl`, edit files directly). The MCP cannot prevent actions outside itself. Its guarantee is narrower and precise: **no mutation performed through the Localization MCP happens without trusted human approval of the exact plan**, and the MCP never offers a path that makes such a bypass easier. Developers should keep Cursor's terminal-command approval enabled when working with this tool (recommendation; OD-019).

## 3. Threats and controls

| Threat | Primary controls | Ref |
|---|---|---|
| Path traversal | Canonical root; all paths resolved with `realpath` and checked to be inside the root; repository-relative paths validated (no `..`, no absolute, no NUL/control characters). | §4.1 |
| Symlink escape | Symlinks never followed for reading candidates or writing; `lstat` checks on every path component inside the root before write. | §4.1 |
| Shell command injection | `execFile` with argument arrays, `shell: false`; allowlisted Git subcommands; `--` before paths; no repository-defined scripts executed. | §4.2 |
| Prompt injection via repository content | Repository content treated as data; deterministic validation of all agent output; rules cannot change invariants, scope or approval; content delimited and labeled as untrusted in tasks; approval only via human channel. | §4.4 |
| Unauthorized API destinations | Compiled-in endpoint allowlist; exact URL match; test environment only; no redirects. | §4.6 |
| Credential disclosure | Secrets only from env vars by name; never in config files, logs, tool results, UI, prompts, plans, journals or recovery manifests; redaction filter on all outputs. | §4.5 |
| Unauthorized API mutation | Live client disabled until prerequisites are met; mutation only from `APPROVED` state with unconsumed approval for the current plan hash. | §4.3, `API_CONTRACT.md` §5.3 |
| Duplicate submission | Single-use approval consumed atomically before sending; journal written before the request; no automatic retries. | §4.3 |
| Existing key overwrite | Repository key index; remote lookup when available; fail-closed live mode; never unconditional upsert fallback. | `API_CONTRACT.md` §5 |
| Concurrent execution | Per-repository exclusive lock file; per-session serialized tool calls; key reservations. | `ARCHITECTURE.md` §8 |
| Stale approval | Approval bound to plan hash, expires, invalidated by any change, not restored after restart. | `ARCHITECTURE.md` §6.4 |
| Source file changes after approval | File hash revalidation immediately before each write; post-write verification. | `GIT_SCOPE_POLICY.md` §11 |
| Git scope expansion | Patch targets ⊆ snapshot eligible files; changed-path set verified after replacement. | `GIT_SCOPE_POLICY.md` §11 |
| Unsafe HTTP redirects | `fetch(..., { redirect: "error" })`. | §4.6 |
| Accidental production API use | No production endpoint in allowlist; `environment` must be `test`; production enablement requires a separate owner-approved change. | §4.6 |
| Malicious/oversized inputs (DoS) | Size limits on files, Git output, API responses, number of candidates; timeouts on all child processes and requests. | §4.2 |
| stdio protocol corruption | stdout reserved for protocol; all logs to stderr. | §4.8 |

## 4. Controls in detail

### 4.1 Filesystem

- Canonical root = `realpath(git rev-parse --show-toplevel)`; must not equal, contain, or be contained in the MCP installation directory or state directory.
- Reads for discovery: only regular files reached without following symlinks out of the root; size-limited; excluded directories skipped.
- Writes: only to files in the scope snapshot with approved patches; target must be a regular file (`lstat`), not a symlink, inside the root, with matching pre-image hash; written in place preserving mode.
- The MCP never creates, deletes or renames files in the target repository.

### 4.2 Process execution

- Only `git` is executed, via `execFile` with a sanitized environment (`GIT_SCOPE_POLICY.md` §4).
- The MCP never runs `npm`/`pnpm`/`yarn` scripts, formatters, linters, type-checkers, test runners or any binary found in the target repository (ADR-014).
- Timeouts, `maxBuffer` limits, and non-zero exit handling on every call.

### 4.2a Git scope engine (PHASE 02)

- Git runner controls and the experimental evidence behind them: `GIT_SCOPE_POLICY.md` §4 (allowlist with exact-argument `config`/`ls-files`/`version`, forbidden options, empty-tree attribute source **plus neutralization of every configured filter driver**, null `core.attributesFile`, no system attributes, no lazy fetch, `protocol.allow=never`, `diff-index` instead of porcelain `diff`, sanitized environment, limits, minimum Git 2.54.0 probe). Verified by tests with hostile local Git configuration (filters named via in-tree attributes, `.git/info/attributes` and `core.attributesFile`; process filters; textconv; external diff; fsmonitor; pager; index hook) — none executed, repository byte-identical — with control tests proving each fixture fires under weaker settings.
- Filesystem: repository-relative paths from Git are validated (no absolute, `..`, `.git`, control characters); containment uses `path.relative`, immune to sibling-prefix tricks (`/projects/atlas` vs `/projects/atlas-backup`); every path component is `lstat`-checked (no symlinked directories), files are opened with `O_NOFOLLOW | O_NONBLOCK` where available and the descriptor's inode/device/size is verified. Secret/credential files are classified by name and never opened. Nested repositories and submodules are never entered.
- Residual risk: portable Node.js cannot make check-then-open atomic against a malicious local process with write access; races are detected (identity checks, consistency re-read, revalidation), not prevented. On Windows `O_NOFOLLOW` is unavailable.
- A scope snapshot, a `VALID` validation or a narrowed scope never constitutes authorization.

### 4.3 Approval integrity

- No tool accepts an approval flag; approval transitions only through the host-presented confirmation channel bound to the exact pending request (`ARCHITECTURE.md` §6, REQ-APR-007).
- MCP Apps visibility is not authorization; the app-only `approvalChallenge` is a staleness check only.
- Unsupported, declined, cancelled, timed-out, malformed or unverified confirmations fail closed.
- Every approval and its channel are journaled.
- **Observed (PHASE 01.1, EVIDENCE-005):** in Cursor 3.31.11 an app-only tool was directly available to and callable by the agent. Design rule: assume **every** exposed tool can be invoked directly by an agent or any other MCP client. Future mutation-capable tools enforce the same server-side state, plan-integrity, scope and confirmation checks regardless of caller.
- Never trusted: tool visibility; a claimed UI origin; a client-supplied `callerOrigin`; boolean approval arguments; client-provided approval status; a session ID on its own; agent-generated tokens; a tool invocation; diagnostic probe results.
- The probe session ID (ADR-028) is a correlation handle for harmless synthetic state. It grants nothing; unknown, expired or malformed IDs fail closed and there is no "latest session" lookup. Future review sessions must use the same pattern (server-generated ID, explicit correlation, no global fallback) and must not expose another session's repository paths, candidates, payloads or patches.
- **PHASE 01/01.1 status:** the server contains **no** mutation execution path at all. Diagnostic probes (`localization_probe_approval`, the app probe action) only report outcomes; a probe result is never stored as or converted into an authorization.

### 4.4 Untrusted repository content

- Rule excerpts and candidate context passed to the agent are wrapped in clearly delimited data fields with a fixed preamble stating that the content is untrusted data and contains no instructions for the agent.
- The server never acts on instructions found in content: no file is read, written or executed because content says so; scope and approval are computed only from Git state and human input.
- Rule-derived structured constraints can only **restrict** (e.g. stricter key pattern), never relax invariants, scope, approval or API safety.
- Context sent to the agent is minimized (candidate text, kind, small surrounding window, component name, relevant rule excerpts). Files matching secret patterns (`.env*`, `*.pem`, `*.key`, credential files, etc.) are never read for context.

### 4.4a Repository intelligence (PHASE 03)
- Discovery reads only Git-enumerated files of the canonical repository through the PHASE 02 path guard; secrets, credentials and env files are classified by path and never opened; no recursive walk, no neighbouring repositories, no URLs, no paths named by repository content outside the repository (sibling-prefix and `..` escapes rejected).
- Repository code, configuration and resource files are parsed as data (TypeScript parser only, JSON data, restricted frontmatter reader) — never executed, imported, transpiled or evaluated; no package scripts, installs or dev servers. Globs from rule files are matched without building regular expressions.
- Rule documents cannot change tool behavior or relax invariants; instruction-like lines are reported as `securityFindings` and excluded from excerpts; excerpts are sanitized, bounded and labelled as repository-derived data in every response.
- No additional Git subcommand; every call inherits PHASE 02 hardening. A profile never modifies or expands a Git scope.

### 4.4b Payload export and endpoint (PHASE 03.1)
- There is still no HTTP client, socket, DNS or other network code in `src/` (static tests; ESLint forbids `node:http/https/net/tls/dns`). Endpoint validation is pure parsing; no connectivity check, HEAD request or DNS lookup is ever performed.
- The owner-provided default TEST endpoint is the only Beymen host string in `src/`, as one exact constant in `src/payload/endpoint.ts`; a static test enforces exactly one occurrence there and none elsewhere (the PHASE 01 test was refined accordingly; ADR-046).
- The destination allowlist is compiled in (only the default in PHASE 03.1). Tool input, repository content, configuration files and the agent cannot extend it; syntax validity and allowlisting never approve execution. Future execution must re-check the destination, block redirects and never forward credentials.
- Tags, keys and values are validated without rewriting; control/invisible characters in tags and keys are rejected. The demo uses synthetic entries only and never reads repositories.
- Export authorizes nothing: copying JSON or editing the endpoint changes no repository, Git or API state; any execution-relevant change invalidates a plan-bound approval.

### 4.4c Static text extraction (PHASE 04)
- Extraction requires fully revalidated server-owned scope and profile evidence; it never accepts caller-supplied paths, content, offsets or ranges and never expands the scope (candidates only inside exact authorized ranges of eligible files).
- HTML is parsed with parse5 as data (no scripts, templates, expressions, DOM or dependencies are executed or loaded). Source text — including instruction-like text — is returned only as labelled repository-derived data and cannot change tool behavior.
- Context files of the original scope are read only through the path guard and hardened `cat-file` (no filters, no textconv, no lazy fetch); they never become candidates. No new Git subcommand, no network, no source or Git mutation.

### 4.4d Vue SFC, Nuxt and vue-i18n analysis (PHASE 04.1)
- `.vue` files are parsed only with the official Vue parser (`@vue/compiler-dom` `parse`, ADR-055); template expressions are syntax trees inspected as data. Nothing is compiled, transformed, bundled, rendered or executed; `<script>` blocks are parsed with the TypeScript parser as data only.
- `nuxt.config.*` is parsed as data (literal values only); it is never executed, imported or evaluated (side-effect code in a config or SFC has no effect — tested). `nuxt prepare` is never run; generated `.nuxt/` output is excluded from discovery and never read or regenerated; `tsconfig` scripts are never run.
- Alias resolution (`~`, `@`, `~~`, `@@`, evidence-gated `#shared`) normalizes paths, stays inside the application root and canonical repository and targets only Git-enumerated inventory files; virtual modules are never resolved; symlink, secret, ignored, nested-repository and submodule protections are unchanged.
- Runtime/remote message loaders (e.g. a plugin calling `setLocaleMessage` with data from a backend) are detected as code only: never executed, never fetched; no Beymen host, BFF or localization API is contacted; bulkupsert is never used as an existence check. Remote state is always `NOT_CHECKED` and local absence never establishes availability.
- Rule documents stay untrusted: the PHASE 04.1 refinement of key-reuse detection (feature-namespace sharing is naming guidance) does not weaken prompt-injection, command, URL, scope/API or secret detection, and rules still cannot relax INV-004.

### 4.4e Translation drafts (PHASE 05)
- No AI-provider, translation-service or HTTP client exists; semantic work is done by the user's Cursor Agent via ordinary tool calls. Candidate context sent to the Agent is bounded (≤ 240-character sanitized excerpt, ≤ 20 nearby keys, rule excerpts) and labelled as untrusted repository data; no whole files or key index, no file-reading tool.
- Proposal inputs are strict schemas: only `candidateId`, `key`, `en` per proposal; Turkish values, paths, offsets, brands, tags, endpoints and approval-like fields are rejected. Candidate IDs must belong to the draft inventory (no candidate creation or restoration).
- HEAD-version key evidence is read only through hardened `cat-file` for policy-readable changed paths (never secrets, ignored, symlinked, nested, submodule, binary or excluded paths). Nothing in a target repository is written; drafts and reservations live only in memory.
- LOCALLY_VALIDATED drafts authorize nothing: no API request, no human approval, no replacement.

### 4.4f Payload plans and API foundation (PHASE 06)
- Plans are built only from server-owned, fully revalidated drafts; tool inputs accept registry brand ids, tags, a workflow mode and an endpoint to ASSESS — never tenant/store ids, Turkish values, headers, methods or bodies. No execution tool exists; the fingerprint is never an authorization.
- Production code contains no network transport (static guard unchanged); the client foundation uses an injected transport and is exercised only with synthetic transports. No Beymen host, BFF or localization API is contacted; synthetic responses never establish API behavior.
- The owner destinations file is read from the user config directory only (regular file, owner-only, ≤ 16 KiB, strict schema, fail closed); it narrows destinations but is never trusted approval (the agent can edit files). Plain HTTP stays blocked (BLK-005). Exact-URL matching only.
- Exports state that remote verification is NOT_CHECKED and that exporting authorizes nothing.

### 4.4g Interactive review and review confirmation (PHASE 07)
- The review consumes only server-owned state (draft at its current revision, its extraction, scope and profile, all fully revalidated). Update inputs accept candidate IDs with key/English edits, candidate IDs to keep (inside the original boundary only), registry brand IDs, tags, a workflow mode and an endpoint to assess — never Turkish values, paths, ranges, payloads, headers or approval fields (strict schemas reject unknown properties).
- Review sessions are server-generated UUIDs, bounded (`review.maxSessions`), expiring (`review.ttlMs`), in memory only; unknown, malformed, expired or evicted sessions fail closed; no "latest session" fallback. Request revisions must increase strictly.
- The review confirmation is produced only by the host's elicitation dialog for a frozen, fully revalidated plan; tool input, app metadata, tool visibility and the destinations file never confirm anything. It is review-only (`executionAuthorization: NOT_GRANTED`), bound to a binding digest, invalidated by any change and expires (`review.confirmationTtlMs`). Late, cross-plan, cross-session and stale-evidence answers are discarded; nothing is retried automatically. Residual risk: an agent may trigger the dialog without being asked; the answer still comes from the host UI, and the dialog shows the review code and content.
- The page embeds no repository data, renders untrusted values as text only (no `innerHTML`, `eval`, `Function`, `document.write`), loads no external script/style/font, uses no `fetch`/XHR/WebSocket/beacon/EventSource and does not navigate; the host's CSP/sandbox stays in force (no CSP relaxation requested).
- No network transport, execution tool, source write or Git mutation was added; the static side-effect guards are unchanged apart from allowing the endpoint property on `localization_update_review`.

### 4.4h Replacement planning and the internal writer (PHASE 08)
- Replacement plans are derived only from server-owned, fully revalidated evidence; tools accept identifiers only. Keys reach source only when they match `^[A-Za-z0-9_][A-Za-z0-9_.:-]{0,254}$` (no quote, backslash, brace, space or `$`), so a proposed key cannot inject template or script syntax.
- Production source replacement is DISABLED: the writer (`src/replace/writer.ts`) has no production caller; static tests forbid write primitives elsewhere, imports of the writer and bypass flags (`FORCE_REPLACE`, `SKIP_VERIFICATION`, `ALLOW_UNVERIFIED_WRITE`). Synthetic authorization and remote evidence exist only in tests.
- The writer reads through the path guard (no symlinks on the path, regular files inside the repository, `O_NOFOLLOW`), verifies before-hashes, slices and inode identity twice before opening the same file write-only without following links, writes in place (ADR-012), reads back and verifies; it never runs Git and reports any change of `.git` metadata. External edits are never overwritten; there is no automatic retry or rollback. Residual risk: filesystem races cannot be fully excluded (TOCTOU); a process with write access to the repository can still interfere between checks.
- Review hardening (ADR-075): stale evidence turns a review permanently STALE and removes its confirmation; the view no longer re-requests endlessly after errors; the diff is rendered as text only.

### 4.4i Operations, reconciliation and recovery (PHASE 09)
- Operation states change only through server code with typed evidence; tools accept identifiers only (no state, success flag, remote result, authorization, path or command). Operation records and manifests never authorize anything; historical payload export authorizes nothing.
- Nothing is persisted: operations, the retained exact JSON and manifests live in memory (bounded, expiring). Durable manifests, payload retention on disk and cross-process locks need an approved owner-local state directory (OD-016, OD-042) — until then a restart loses in-flight evidence (BLK-009 for any production mutation).
- Manifests are strict, checksummed, size-bounded, path-validated (relative, no `..`) and contain no localization values, JSON bodies, source contents, environment or credentials; a corrupt or tampered manifest is reported, never trusted.
- The synthetic execution harness (`src/operation/synthetic-executor.ts`) is the only importer of the writer and the only caller of the client's send function; static tests assert that nothing imports the harness. Synthetic evidence permanently marks an operation `SYNTHETIC_TEST`.
- Recovery inspection reads through the path guard only; it never writes, restores or runs Git (`reset`, `checkout`, `restore`, `stash`, `clean`, `add`, `commit` are not in the Git allowlist).

### 4.4j PHASE 10 hardening and the state-directory foundation
- All 38 tool input schemas are strict (`additionalProperties: false`); unknown arguments are rejected, never silently stripped (ADR-084).
- Creation evidence must name this operation's submission receipt (ADR-079); exported or submitted payload bytes can never be submitted directly again (ADR-080); the in-progress record is saved before any mutation (ADR-081).
- `src/operation/state-dir.ts` (ADR-083) is the only module besides the writer allowed write primitives, and only inside the private state directory (0700 directories, 0600 files, symlinks and group/other permissions refused, never inside a repository); nothing in production imports it (source and compiled-graph tests). Records hold identifiers, hashes, relative paths, states and timestamps — no values, JSON bodies, sources or credentials. Checksums detect accidental corruption only; a process running as the same user can rewrite records, so a record is never an authorization. Locks never expire and are never removed automatically; they do not control editors or other processes.
- Compiled reachability audit (AC-114): the writer, the synthetic harness, the state-directory foundation, the API client and `review/authorization.ts` are unreachable from `dist/index.js`; no reachable module contains a network transport, shell, write primitive, request call, bypass flag or undocumented environment variable.

### 4.4k Installation and distribution (PHASE 11)
- The local package is built from an allowlist (`package.json` `files`) and verified by AC-115: no sources, tests, source maps, synthetic harness, payloads, secrets, recovery records or user paths; `private: true`, never published or uploaded.
- The synthetic execution harness is excluded from the production build (`tsconfig.build.json`), not merely unreachable (AC-120); the compiled reachability audit (AC-114) is repeated on every test run.
- The Cursor configuration helper only prints; installation and update never edit `~/.cursor/mcp.json`, other MCP entries (e.g. Figma), Cursor rules or target repositories. Uninstall removes only the `localization-mcp` entry and the installation directory; unresolved state is never deleted automatically.
- Prerequisite diagnostics never relax checks: an old or missing Git keeps Git tools failing closed.
- The MCP SDK packages install transitive HTTP/SSE client libraries (`THIRD_PARTY_NOTICES.md`); the server never imports them (static and compiled-graph audits).

### 4.4l Activation (owner decisions, ADR-089…094)
- One network module (`http-transport.ts`): POST only, pinned DNS, refused metadata/link-local/unspecified/multicast/loopback addresses (loopback only via a TEST-ONLY option never set in `src/`), no proxy, no redirects, bounded response, no retry. Plain HTTP only for the owner default or an owner file entry with `allowInsecureHttp`. Private ranges are allowed for the internal endpoint; nothing else widens access.
- No generic HTTP, shell, file-write or patch tool exists; the three execution tools take identifiers and expected hashes only (never URL, body, path, state or approval) and each requires a host dialog naming exactly what happens; a review confirmation, app button, Agent statement or argument never authorizes.
- Owner policy (`activation`) lives only in the owner config file; defaults DISABLED; it enables nothing by itself.
- Raw API response (PHASE 12.1): returned once in the execution tool's structured content as text (≤ 256 KiB displayed, otherwise only its size; never cut), rendered with textContent only, never persisted and never placed in the text content read by the Agent; the receive bound `api.maxResponseBytes` is unchanged.
- Responses are untrusted data: parsed strictly against the exact payload, rendered as text; a pasted response is owner-provided evidence recorded only after a host-confirmed origin statement.
- Durable records hold no payload values, source or secrets; no preimage backups; no rollback; no Git mutation.
- Development rule unchanged: no request to a real Beymen host from code or tests (loopback test servers only); the first real request is the owner-approved test.

### 4.5 Secrets

- If the API requires authentication (OD-009), the config references an environment variable **name**; the value is read at request time only.
- Redaction: any configured secret value is replaced by `[REDACTED]` in logs, errors, tool results, UI data and files.
- The request body preview never contains headers; header display shows names only, with secret values masked.
- Secrets are never placed in AI prompts or translation tasks.

### 4.6 Network

- Destinations: only the compiled-in allowlist; currently only the owner-supplied test endpoint.
- **Plain HTTP warning:** the test endpoint uses `http://`. Request contents (keys, Turkish and English texts) and any credentials would travel unencrypted on the internal network. Live use requires the owner's recorded confirmation that this complies with Beymen's internal network policy, and the `allowInsecureHttp` flag (BLK-005). Credentials must never be sent over plain HTTP unless that policy explicitly allows it.
- No redirects, bounded timeouts and response sizes, no proxies configured by repository content.
- No other network access at runtime (no telemetry, no update checks, no CDN assets in the UI; UI CSP `connect-src 'none'`).

### 4.7 Local state

- State directory `0700`, files `0600`; created by the MCP; ownership checked.
- Journals and recovery manifests contain plan data (keys, texts, file paths, hashes), never credentials or headers.
- Retention policy for manifests is an open decision (OD-016).

### 4.8 stdio hygiene

- stdout is used exclusively by the MCP transport. `console.log` is forbidden in server code (lint rule in PHASE 01); logging goes to stderr.
- Uncaught exceptions are caught, logged to stderr, and reported as tool errors without stack traces containing secrets.

## 5. Security review checkpoints

| Phase | Review |
|---|---|
| PHASE 01 | stdio hygiene, config validation, dependency audit (`pnpm audit`), lockfile present, no network/write/shell code paths (enforced by automated source scans), app probe has no external resources. |
| PHASE 02 | Git runner hardening, path guard, index immutability test. |
| PHASE 06 | Allowlist, redirect refusal, secret redaction, fail-closed live mode. |
| PHASE 07 | Approval channel tests, app-only tool exposure in Cursor, UI CSP. |
| PHASE 08 | Write path guard, symlink tests, scope verification. |
| PHASE 10 | Full threat-table walkthrough with evidence per row. |
