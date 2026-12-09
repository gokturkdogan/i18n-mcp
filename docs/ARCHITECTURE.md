# Architecture — Localization MCP

| Field | Value |
|---|---|
| Document status | PHASE 00 draft — all design elements here are **[PROVISIONAL]** unless labeled otherwise |
| Last updated | 2026-12-09 (PHASE 09 operation lifecycle, reconciliation, coordination, recovery inspection) |
| Requirements | `PROJECT_REQUIREMENTS.md` (INV/REQ/AC IDs referenced below) |
| Decisions | `DECISION_LOG.md` (ADR IDs) · Open items: `OPEN_DECISIONS.md` (OD/BLK IDs) |

## 1. Architectural drivers

1. **Safety over automation.** Every mutation (remote or local) is gated by a deterministic state machine and a human approval bound to an exact plan hash (INV-006, INV-007, INV-008).
2. **Deterministic server, generative agent.** The Cursor Agent produces translations and key proposals; the server never trusts them and validates everything deterministically (INV-011).
3. **Read widely, write narrowly.** Repository-wide reads for rules and keys; writes only to approved ranges in locked-scope files (INV-003).
4. **Host capabilities are verified, not assumed.** MCP Apps, elicitation and roots are optional and have known reliability issues in Cursor (§2). The design degrades to safe fallbacks and fails closed for mutations.
5. **Minimal surface.** Small number of session-oriented tools; no low-level mutation primitives exposed (INV-010).

## 2. Host and SDK capability findings (evidence as of 2026-12-03)

These are **research findings, not test results**. All must be confirmed empirically in PHASE 01 on the team's actual Cursor version (OD-002).

| Capability | Finding | Evidence quality | Design consequence |
|---|---|---|---|
| MCP TypeScript SDK | npm `latest`: `@modelcontextprotocol/sdk` **1.32.2** (v1 line, described by the SDK project as the maintenance line). v2 is published as split packages `@modelcontextprotocol/server` / `client` / `core` **2.4.0**. Earlier v2 documentation described v2 as beta. | npm registry queried directly (`npm view`, 2026-12-03); SDK docs via search summary | SDK line is an open decision (OD-001); decided by a PHASE 01 spike. |
| MCP Apps extension | Spec `io.modelcontextprotocol/ui`, status "Stable (2026-01-26)". npm `@modelcontextprotocol/ext-apps` `latest` **2.0.4** peers on v2 split packages (`@modelcontextprotocol/server ^2.0.0`) and `zod ^4.2`; `1.7.x` peers on `@modelcontextprotocol/sdk ^1.29.0`. Exports `./server`, `./react`, `./app-bridge`. | Spec text read directly; npm registry queried directly | Choice of ext-apps major is coupled to OD-001. |
| MCP Apps — tool visibility | `_meta.ui.visibility` `["app"]` hides a tool from the model: "Host MUST NOT include tools in the agent's tool list when their visibility does not include `"model"`". The spec does **not** define a marker that lets the server distinguish an app-originated `tools/call` from a model-originated one, and does not explicitly require hosts to reject model calls to app-only tools by name. | Spec text read directly | An app-only tool reduces but does not eliminate the risk of agent-initiated approval → approval needs a second, human-only factor (§6). |
| MCP Apps — fallback | "If host does not support MCP Apps, tool behaves as standard tool (text-only fallback)." "Tools MUST return meaningful content array even when UI is available." Servers SHOULD check `capabilities.extensions["io.modelcontextprotocol/ui"]`. | Spec text read directly | Every UI tool also returns a complete text review. |
| Cursor — MCP Apps | Announced in Cursor 2.6. Community bug reports describe MCP Apps views not rendering in later versions (reported regressions around 3.10–3.11). | Search-result summaries of Cursor forum posts; **not read directly** | UI must not be the only review path (REQ-UI-009). |
| Cursor — elicitation | Listed as supported in the Cursor 1.5 changelog (Aug 2025). Community reports: `elicitation/create` hanging (Windows 3.10.20; also reported failing on macOS 3.17.8) and Allow/Deny controls hidden unless the tool row is expanded. | Search-result summaries; **not read directly** | Elicitation is the preferred human-only approval factor but must be verified per Cursor version (BLK-007). |
| Cursor — roots | Community reports say Cursor advertises `roots` but `roots/list` returns "Method not found"; no ETA from Cursor. | Search-result summaries; **not read directly** | Roots cannot be the primary workspace resolution mechanism (§4.1). |
| Cursor official MCP docs | `https://cursor.com/docs/mcp` returned HTTP 308 to a different domain; not followed or read. | Direct fetch attempt | Config interpolation (e.g. `${workspaceFolder}`) and auto-run behavior are **unverified** (OD-004, OD-019). |
| **PHASE 01 update — installed Cursor 3.31.11 (static inspection)** | The bundled MCP client (`@modelcontextprotocol/sdk` 1.25.1) declares `elicitation: {form: {}}`, `roots: {listChanged: false}` with a `roots/list` handler returning all workspace folders, and `extensions["io.modelcontextprotocol/ui"]`; latest protocol `2025-11-25`; the composer filters out tools whose `_meta.ui.visibility` lacks `"model"`; global-config stdio servers are spawned with `cwd` = home directory. This supersedes the older community reports above for this version, but is **not runtime verification**. | Static reading of the installed application bundle | See `CURSOR_COMPATIBILITY.md` for the evidence-based matrix and manual test status. |
| **PHASE 01.1 update — owner observations + static root-cause analysis** | Owner-reported: rendering, handshake and agent-initiated elicitation accept work; the view received an initial tool result without usable `structuredContent`; app-only tool was available to the agent. Static: Cursor forwards a stored string of the tool result to the view (text-only in the observed path) and its composer visibility filter reads a field (`meta`) that several internal paths carry as `_meta`. | Owner GUI + static | Session-correlated state fetch (ADR-028); visibility documented as host limitation; see `CURSOR_COMPATIBILITY.md` §2–§5. |

## 3. System context

```
 Developer ──(chat / review UI / elicitation dialogs)──► Cursor IDE
                                                          │  Cursor Agent (existing model)
                                                          │  MCP client (stdio)
                                                          ▼
                                    ┌────────────────────────────────────────┐
                                    │ Localization MCP server (local Node)   │
                                    │  - session state (in memory)           │
                                    │  - local state dir (locks, recovery)   │
                                    └──────┬──────────────┬──────────────┬───┘
                     read-only git CLI     │   read/write │ approved     │ HTTP POST (allowlisted,
                     + read-only FS        │   ranges only│              │ live mode gated) or mock
                                           ▼              ▼              ▼
                                  Target repository (Git working tree)   Localization API (test)
```

Trust boundaries (detailed in `SECURITY_POLICY.md` §2): the Cursor Agent and all repository content are **untrusted inputs**; the human is trusted only through the approval channel (§6); the API is an external system with unknown semantics.

## 4. Components

Each component is a plain TypeScript module with a narrow function interface. No dependency-injection framework, plugin loader or event bus (INV-010).

### 4.1 Workspace Resolver (REQ-WS-*)

Resolution sources, in order of evaluation — **all present sources must agree** after canonicalization, otherwise the session is rejected (REQ-WS-003):

1. `repositoryPath` argument to `localization_start_session` (absolute path supplied by the agent, which knows the open workspace).
2. `LOCALIZATION_MCP_WORKSPACE` environment value from the MCP server configuration (e.g. populated by Cursor config interpolation if supported — OD-004).
3. MCP roots, only if the client advertises `roots` and `roots/list` succeeds with **exactly one** `file://` root.

If no source is present → reject with guidance. `process.cwd()` is never a source.

Validation pipeline: absolute path → `fs.realpath` → `git rev-parse --show-toplevel` (via the Git runner) → `realpath` again → must equal itself after canonicalization; must not equal/contain/be contained by the MCP install dir or state dir; optional `allowedRepositoryParents` allowlist from local config (OD-004). The resolved root, branch (`git symbolic-ref --short -q HEAD` or "detached"), and `HEAD` OID are bound into the scope snapshot and displayed to the human in every review surface (REQ-WS-007), so a wrong agent-supplied path is visible before approval.

### 4.2 Git Runner and Scope Engine (REQ-GIT-*) — implemented in PHASE 02

Modules: `src/git/git-runner.ts` (hardened runner), `src/scope/git-state.ts` (metadata parsing), `src/scope/path-policy.ts` (eligibility + safe reads), `src/scope/source-text.ts` (decoding/hashing), `src/scope/line-diff.ts` (ranges), `src/scope/scope-engine.ts` (collection + consistency), `src/scope/scope-store.ts` (snapshots, fingerprint, revalidation comparison, narrowing), `src/tools/git-scope.ts` (4 MCP tools). Workspace resolution reuses `src/workspace/workspace-probe.ts`.


A single module executes `git` with `child_process.execFile` (no shell), a fixed allowlist of read-only subcommands, hardened flags and environment. Scope semantics, exact commands and edge-case handling are specified in `GIT_SCOPE_POLICY.md`.

### 4.3 Repository Intelligence Engine (REQ-RULE-*) — implemented in PHASE 03

`src/intel/`: Git-enumerated discovery inventory (`inventory.ts`), rules discovery with host-observed Cursor rule semantics and bounded reference following (`rules.ts`, `glob.ts`), static framework/mechanism detection per application root (`frameworks.ts`), and an immutable server-owned **Repository Intelligence Profile** with provenance, applicability per changed file, explicit/ambiguous/semantic/inferred/conflicting rule evidence and coverage (`profile.ts`). Authoritative semantics: `REPOSITORY_INTELLIGENCE.md`.

Principles retained from PHASE 00: discovery is read-only and bounded; locations are candidates; natural-language rules are not enforced deterministically — only narrow explicit constraints are (ADR-006); everything else is passed on as repository-derived data with provenance. PHASE 00 drafts that are **superseded**: confidence thresholds for inference (inferred conventions are observational only, no thresholds — ADR-042) and a regex `keyPattern` field (no regular expressions are built from repository text). Blocking replacement when `translationAccess` is unknown (REQ-RULE-007) and an owner-maintained per-repository override (OD-020, OD-039) remain future decisions.

### 4.4 Existing Key Index (REQ-KEY-001…003, REQ-KEY-010…016) — implemented in PHASE 03

`src/intel/key-index.ts` (TypeScript-parser-based static analysis, never execution — ADR-040) and `src/intel/key-check.ts` (conflict checker). Enumeration uses the PHASE 02 hardened runner (`ls-files -z -v` + `status`), not `ls-files --others` (no new Git subcommand). Working-tree content is indexed with Git-state provenance; dynamic keys are patterns, never invented values; coverage is explicit and `NOT_FOUND_IN_REPOSITORY_INDEX` never means global or API uniqueness. A key overlapping a dynamic pattern is `UNCERTAIN`, which future generation must treat as unavailable. Details: `REPOSITORY_INTELLIGENCE.md` §6–§9.

### 4.5 Extraction Engine and framework adapters (REQ-EXT-*)

**Implemented in PHASE 04** (`src/extract/`, `src/tools/extraction.ts`): one standard HTML adapter (parse5), occurrence-aware matching, Git-range eligibility, immutable extraction snapshots.

**Implemented in PHASE 07:** `src/review/` — `session-store.ts` (bounded, expiring, server-owned review sessions: eligibility boundary, current extraction/draft/plan, selection, request/server revisions, confirmation), `confirmation.ts` (binding digest, review code, host form elicitation and outcome mapping), `authorization.ts` (single-use future execution authorization store; no production caller); `src/tools/review.ts` (open / update / confirm); `src/ui/review-logic.ts`, `review-view.ts`, `review-html.ts` (the real review page, ADR-024 construction). `createPlanForDraft` and `validatePlanFully` were extracted from the PHASE 06 tools without behavior change and are reused; narrowing reuses the PHASE 04 extraction narrowing and the PHASE 05 draft lifecycle (sticky invalidation releases reservations).

**Implemented in PHASE 06:** `src/payload/plan-store.ts` + `src/tools/payload-plan.ts` (immutable payload plans from validated drafts, exact JSON export, revalidation), `src/api/` — `contract.ts` (evidence table, execution gate P1…P9), `destination.ts` (destination levels, owner destinations file), `client.ts` (request construction and conservative classification over an injected transport), `remote.ts` (remote key verification interface). No network transport and no execution tool exist (ADR-067); the PHASE 03.1 builder and execution-plan identity are reused unchanged.

**Implemented in PHASE 05:** `src/draft/` — `evidence.ts` (bounded candidate context, applicable rules, HEAD-version key evidence through hardened `cat-file`), `validate.ts` (pure deterministic proposal validation reusing `checkKey` and the payload builder), `store.ts` (immutable revisioned drafts, sticky invalidation, same-session reservations), `model.ts`; `src/tools/drafts.ts` (prepare / propose / get / validate). The Cursor Agent is the semantic layer (key names, English); the server is the deterministic authority (`KEY_TRANSLATION_POLICY.md` §1). No AI-provider, translation or HTTP client exists.

**Implemented in PHASE 04.1:** `src/vue/sfc.ts` (shared Vue SFC parsing with `@vue/compiler-dom`: blocks, template AST, expression syntax trees as data), `src/extract/vue-adapter.ts` (`vue-sfc@1`: template occurrences into the same `Occurrence` model, unsupported regions, script-literal reporting, opaque block text as move evidence), engine adapter selection and `outcome`/`vue` reporting, `src/intel/nuxt.ts` (static `nuxt.config` facts, srcDir and alias resolution), vue-i18n recognition in `src/intel/key-index.ts` (scripts and SFCs, evidence-gated Nuxt auto-imports, runtime message loaders), message-source coverage in key checks, rule-interpretation corrections in `src/intel/rules.ts`. No new tools. Authoritative semantics: `EXTRACTION_POLICY.md`. The PHASE 00 adapter interface below remains the direction for future framework adapters (BLK-008, OD-044); the implemented adapter covers parsing, occurrence discovery and context classification, while matching, eligibility and snapshots are shared engine stages.

```
interface FrameworkAdapter {
  id: string                                   // e.g. "react-tsx"
  supports(path, profile): boolean
  parse(source): ParseResult | ParseError      // structured AST; error → file reported, no candidates
  textNodes(parse): TextNode[]                 // user-facing candidates with kind, range, raw/normalized text, context
  existingKeys(parse, profile): KeyRef[]       // for the key index
  planReplacement(node, key, profile): Patch | Unsupported   // range edits + required import/hook insertions
}
```

- No adapter is "supported" until implemented and tested against fixtures (REQ-EXT-002). The first adapter is chosen with the owner (OD-012). For TSX/JSX, the TypeScript compiler API is the provisional parser candidate because it is position-exact and already required by the toolchain; this is decided in PHASE 04.
- Eligibility is decided by node kind and attribute/call allowlists (e.g. JSX text, `placeholder`, `title`, `aria-label`, `alt`, configured toast/validation call sites), and exclusions (REQ-EXT-004). Ambiguous string literals (e.g. plain string constants not rendered directly) are **not** candidates unless an adapter rule proves user-facing use.
- Text containing mixed markup, embedded expressions, plural forms or interpolation is emitted as `manual-review` unless the adapter has a proven-safe transformation (REQ-EXT-006).
- Whitespace: adapters apply the framework's rendering semantics (e.g. JSX whitespace collapsing) to compute a normalized value for comparison, and keep the exact raw range for replacement.

### 4.6 Translation Orchestration and Uniqueness Engine (REQ-TR-*, REQ-KEY-004…006)

1. `localization_get_translation_task` returns, per candidate: `candidateId`, exact Turkish text, node kind (button, heading, placeholder…), component/function name, relative file path, ≤ N lines of surrounding non-secret markup, interpolation placeholders, applicable rule excerpts, key pattern constraints, and a sample of nearby existing keys **as style examples, explicitly marked "must not be reused"**.
2. The agent calls `localization_submit_translations` with `{ candidateId, en, key }[]`.
3. The server validates each item (REQ-TR-005): known `candidateId`; Turkish text unchanged (server-side value is authoritative, agent does not resubmit it as truth); `en` non-empty after trimming, no control characters, length bound; placeholder multiset equality between `tr` and `en`; key matches `keyPattern` when defined, length bound, allowed charset; key not in the rejection set (existing index, dynamic patterns, other plan keys, active reservations, remote lookup when available). Rejected items are returned with reasons for the agent to retry.
4. Accepted keys are **reserved** in the local state dir for the session duration (REQ-KEY-004 cross-session).
5. Key meaning is the agent's responsibility; the server rejects keys ending in purely numeric/random suffixes unless the profile permits them (REQ-KEY-006).
6. One new logical key per eligible occurrence, even for identical Turkish texts in the same plan (INV-004, REQ-KEY-009 — owner decision COR-002, OD-023 resolved).

MCP sampling is **not** used: its availability in Cursor is unverified and INV-011 is satisfied by the agent-orchestrated flow (ADR-007).

### 4.7 Brand Registry (REQ-BRAND-*)

A frozen, typed constant in source (see `BRAND_REGISTRY.md`). Not user-configurable at runtime. Implemented in PHASE 03.1: `src/brands/registry.ts` (single definition; diagnostics reuse it).

### 4.7a Payload builder, tag model and endpoint model — implemented in PHASE 03.1

`src/payload/`: `tags.ts` (dynamic tag model), `builder.ts` (the single pure `bulkupsert` payload builder and export text), `endpoint.ts` (default endpoint, syntax → compiled-in allowlist → live approval, never network), `plan-identity.ts` (execution-plan fingerprint). Semantics: `API_CONTRACT.md` §3.2, §4, §6. PHASE 06 must reuse the builder; there is no other payload generator (the compatibility probe's server action also uses it).

### 4.8 Plan Builder, Approval Gate and API Client

- **Plan Builder** produces the canonical plan (§5) from session state + review edits + brand selection, deterministically: identical inputs → identical plan bytes → identical plan hash. Its payload part is produced by the PHASE 03.1 builder; the plan fingerprint follows `plan-identity.ts`.
- **Approval Gate** implements §6.
- **API Client** has two implementations behind one interface: `MockLocalizationApi` (in-process, scriptable outcomes) and `HttpLocalizationApi` (live). Live is constructible only when every live-write prerequisite in `API_CONTRACT.md` §5.3 is satisfied by configuration **and** by code-level capability flags that exist only once the unknowns are resolved. Until then the live client refuses construction (fail-closed, REQ-API-006).

### 4.9 Replacement Engine (REQ-REP-*)

**Implemented in PHASE 08 (preview + synthetic writer; production replacement DISABLED):** `src/replace/` — `vue-binding.ts` (TypeScript-parser binding resolution), `planner.ts` (exact edits from original slices, structural self-verification, unified diff), `store.ts` (immutable fingerprinted replacement plans), `prerequisites.ts` (R1…R7 gate, BLOCKED-only), `writer.ts` (guarded in-place writer with NO production caller); `src/tools/source-diff.ts` (prepare / get / validate). Authoritative policy: `REPLACEMENT_POLICY.md`. Differences from the target steps below: no repository lock and no recovery manifest yet (PHASE 09); the writer stops at the first failure and reports per-file outcomes; the steps below remain the long-term design.


1. Acquire repository lock; re-run scope revalidation (`GIT_SCOPE_POLICY.md` §11).
2. For each file: read bytes; verify SHA-256 equals the snapshot hash bound to the approved plan; decode with detected encoding (UTF-8 with/without BOM; other encodings → file unsupported).
3. For each approved, fully verified candidate: verify the exact original text at its range; apply the adapter's precomputed patch (range replacement + approved import/hook insertions). Patches are applied from the end of the file backwards so offsets stay valid.
4. Write in place (same inode, preserving mode) — no temp files inside the target repository (ADR-012).
5. Verify: re-read; resulting bytes equal the approved post-image; adapter re-parse succeeds; changed-path set (per `GIT_SCOPE_POLICY.md` §4) ⊆ locked scope set.
6. The MCP never runs the repository's formatter, linter, type-checker or tests (ADR-014); the final report recommends the developer run them.

The approved post-image for every file is computed **before** approval and shown as the code diff, so the human approves the exact bytes that will be written.

### 4.10 Execution Recorder and Recovery Store (REQ-REC-*)

**Implemented in PHASE 09 (records, no production mutation):** `src/operation/` — `model.ts` (states and the transition table, §7a), `store.ts` (bounded in-memory operations with frozen identity and the exact retained payload), `reconcile.ts` (per-record verification), `coordinator.ts` (in-process repository coordination), `manifest.ts` (strict checksummed recovery manifests behind a `ManifestStore` interface — memory-only in production), `recovery.ts` (read-only recovery inspection), `lifecycle.ts`; `synthetic-executor.ts` is a TEST-ONLY harness (no production importer) that drives the PHASE 06 client and the PHASE 08 writer through the lifecycle. Tools: `src/tools/operations.ts`. Differences from the target below: no durable journal or manifest (OD-016/OD-042 pending), no `localization_recover` mutation (recovery is inspection only), no cross-process lock (BLK-009).


- Every state transition, request, response summary and per-record verification result is appended to a session journal in the local state dir **before** the next side effect (write-ahead), so a crash leaves a reconstructible state.
- Recovery manifest = plan hash + verified records + pending patches + file pre-image hashes. No credentials, no headers.
- `localization_recover` reads manifests for the current repository, re-verifies remote state (when a verification mechanism exists), re-verifies file hashes, and proposes completing **only** the original plan's pending replacements. Completing them requires a fresh human approval of the recovery plan.

### 4.11 Review UI and Reporter

- **Current build (PHASE 07):** dependency-free inline module page `ui://localization-mcp/review` built from the same pure functions that are unit-tested (Function.prototype.toString inlining, ADR-024); text rendering only; no network, no navigation. Server state arrives as `structuredContent` or via the session-marker fallback. See `UI_SPECIFICATION.md` §2a.
- Target design: MCP Apps view (React, bundled into a single HTML resource with a restrictive CSP and no network access — `connect-src 'none'`). Communicates only through the host bridge. See `UI_SPECIFICATION.md`.
- Text reporter produces the equivalent Markdown review and final report for the fallback path and for the model-visible `content` of every tool result.

## 5. Core data model

### 5.1 Identifiers

| Identifier | Definition |
|---|---|
| `sessionId` | Random 128-bit ID (not security-bearing). |
| `repoId` | SHA-256 of canonical root path (local identity for locks/state). |
| `candidateId` | `sha256(relPath \0 startOffset \0 endOffset \0 nodeKind \0 sha256(rawText))`, truncated for display. |
| `scopeHash` | SHA-256 of the canonical scope snapshot. |
| `planHash` | SHA-256 of the canonical plan (§5.3). |

### 5.2 Scope snapshot

See `GIT_SCOPE_POLICY.md` §9.

### 5.3 Canonical plan and plan hash

```
Plan {
  schemaVersion
  repository: { root, repoId, branch, headOid }
  scopeHash
  apiTarget: { mode: "mock" | "live", endpointId }   // endpointId refers to allowlisted config entry; no secrets
  workflowMode: "MANUAL_EXPORT" | "DIRECT_API_SUBMISSION"  // PHASE 03.1
  scopeId, profileId                                   // server-owned Git scope and repository profile (PHASE 02/03)
  endpoint                                             // exact canonical destination (DIRECT only; PHASE 03.1)
  tags: string[]                                       // selected tags (PHASE 03.1)
  payloadSha256                                        // identity of the exact export text (PHASE 03.1)
  sourcePatchId                                        // identity of the proposed patch
  brands: BrandId[]                                    // registry order
  candidates: [{ candidateId, relPath, range, tr, en, key, nodeKind }]   // sorted by relPath, start offset
  payload: BulkUpsertItem[]                            // exact bytes to send, see API_CONTRACT §4
  patches: [{ relPath, preImageSha256, postImageSha256, unifiedDiff }]
  excluded: [{ candidateId, reason }]
}
```

Serialization uses a canonical JSON scheme (sorted keys, no insignificant whitespace, UTF-8; RFC 8785 JCS or an equivalent documented subset). `planHash = sha256(canonicalJson(plan))`. The UI and fallback display the first 12 hex characters as the human-visible **plan code**.

PHASE 03.1 implements the identity part as `computePlanFingerprint` (`src/payload/plan-identity.ts`): SHA-256 over the canonical JSON of workflow mode, scope and profile identities, entries (keys, tr, en), brands, tags, payload SHA-256, endpoint (DIRECT mode only) and patch identity. A future approval is bound to it; any change — including only the endpoint — invalidates it (REQ-PAY-007). Full scope and profile revalidation remain mandatory at every execution boundary; quick freshness checks never authorize irreversible operations.

## 6. Human approval design (REQ-APR-*, INV-006)

### 6.1 What does not count as approval (REQ-APR-007, COR-004)

- Any tool argument (`approved=true`, `confirm`, plan hash alone, etc.).
- Agent-generated approval strings, or any token the agent can obtain or generate.
- Agent chat messages or instructions; repository content.
- Unverified claims that a call originated from the UI; client-side approval flags.
- A successful MCP tool invocation of any kind.
- **MCP Apps tool visibility.** Hiding a tool from the model (`visibility: ["app"]`) reduces accidental agent use but is **not** an authorization boundary: the server cannot prove that a human initiated the call.
- Cursor's own per-tool-call "Run" confirmation: it may be disabled (auto-run) and confirms agent-chosen arguments, not the plan (OD-019).

### 6.2 Preferred approval flow (owner-approved direction, COR-004; verification pending BLK-007)

1. The developer reviews the interactive MCP Apps review.
2. The developer selects target brands.
3. The developer reviews the exact payload and patch.
4. The developer initiates execution from the review UI (app-only tool `review_approve_and_execute`).
5. The server sends an `elicitation/create` (form mode) request; the **host** presents an explicit human confirmation dialog showing repository, branch, brands, key/record counts, API target and plan code.
6. The server accepts only an `accept` response to **that exact pending elicitation request** (correlated by JSON-RPC request ID on the open connection), with the required confirmation field valid, received before timeout, while the plan hash is unchanged.
7. Only then may the execution engine (future phases) proceed.

Any other outcome — elicitation unsupported, `decline`, `cancel`, timeout, malformed content, transport loss, plan change while pending — fails closed; the plan stays `REVIEW_READY` (or becomes `INVALIDATED`).

Residual trust assumption, stated explicitly: the elicitation dialog is rendered by the host, and its response is produced by host UI code, not by the model. This assumption is what PHASE 01 manual testing must check in the team's Cursor version (BLK-007 stays open until then). Even when verified, it relies on the host's integrity; the server cannot cryptographically prove a human clicked.

### 6.3 Fail-closed matrix

| MCP Apps | Elicitation | Behavior |
|---|---|---|
| works | works | Full UI review + elicitation confirmation (preferred). |
| not available | works | Text review is available for compatibility/diagnostics only; it does **not** satisfy the interactive review requirement (COR-005). Execution requires an owner-approved interactive alternative. |
| works | not available | Mutations **disabled** (visibility is not authorization). |
| not available | not available | Mutations **disabled**. Read-only analysis and text report only. |

### 6.4 Alternative under evaluation: local browser review (not implemented)

If native MCP Apps prove unreliable in Cursor, a local browser-based review served by the MCP process may be proposed (OD-003). Threat model and required verification before it could be accepted:

| Threat | Why loopback/browser/token alone is insufficient | Required mitigation |
|---|---|---|
| Agent (with terminal access) calls the loopback endpoint directly (`curl`) | A loopback address and a URL token are reachable by any local process, including agent-run commands | Approval must not be completable by an HTTP request alone; it must still be bound to a host-presented elicitation or another channel the agent cannot drive |
| Token leakage via tool output, logs or the URL shown in chat | The agent sees anything printed to chat | Never print approval tokens; token delivered only out-of-band (e.g. opened directly in the browser by the server) |
| Other local users/processes, DNS rebinding, CSRF from other browser tabs | Loopback servers are reachable from browser pages | Bind `127.0.0.1` only, random port, `Host`/`Origin` checks, per-session CSRF token, short lifetime |
| Permanent background process | Conflicts with INV-001/INV-010 spirit | Server only while a review is open; stops after decision or timeout |

No browser server is implemented in PHASE 01.

### 6.5a Implemented in PHASE 07 — review confirmation (review-only) and the execution authorization foundation

PHASE 07 implements §6.2 steps 1–6 for a **review confirmation**, not for execution: `localization_confirm_review` (visible to agent and app; the answer never comes from its input) fully revalidates the review's current plan, freezes it (binding digest over session, server revision, repository, scope, profile, extraction, draft revision, candidate IDs, keys, Turkish and English values, brands with tenant/store, tags, body hash, mode, destination and policy digest, coverage and review requirements; review code = first 8 hex characters), asks the host for a form elicitation that shows the review code and the reviewed content, and records a confirmation only for `accept` with every required box ticked (plus the PARTIAL acknowledgement when coverage is PARTIAL), when the review has not changed while the dialog was open and a second full revalidation succeeds. Outcomes: `accepted`, `accepted_unconfirmed`, `declined`, `cancelled`, `timed_out`, `aborted`, `unsupported`, `invalid`, `unknown`, plus `stale`, `already_confirmed`, `in_progress`, `no_current_plan`. Nothing is retried automatically. Any review change (keys, English, selection, brands, tags, mode, endpoint) increments the server revision and invalidates the confirmation (kept in a bounded history with the reason); confirmations expire (`review.confirmationTtlMs`) and live only in memory.

A review confirmation **never** authorizes an API request, a source replacement or another plan; `executionAuthorization` is always `NOT_GRANTED`. `src/review/authorization.ts` fixes the future single-use semantics (grant only with a READY gate — a state the current gate type cannot reach — and an exact source patch identity; consume once; binding/expiry/revocation checks) but has no production caller. The §6.6 agent-mediated fallback is implemented as the same tool: the view shows the IDs; the agent may call it; the host dialog produces the answer. Whether Cursor displays the dialog for app-originated and agent-originated calls is **not verified** (BLK-007, OD-031; synthetic protocol tests only).

### 6.5 Approval properties (future phases)

- Stored server-side as `{ planHash, approvedAt, channel, consumed: false }` in memory and journal.
- Single use: consumed atomically on transition to `API_SUBMITTING`.
- Invalidated by: any plan change (new hash), scope revalidation failure, session timeout (configurable, provisional 15 min), server restart (approvals are not restored from disk).

### 6.6 Fallback if App-initiated confirmation is unreliable in Cursor (implemented for review confirmation in PHASE 07 via `localization_confirm_review`; Cursor behavior unverified — OD-031)

PHASE 01 evidence: Cursor shows a real dialog for **agent-initiated** elicitation (EVIDENCE-006). Static reading suggests Cursor routes dialogs via the current agent tool-call context (CURSOR_COMPATIBILITY S-8), so **app-initiated** elicitation may not display reliably. If RETEST-06 confirms that, the proposed fallback is:

1. The developer completes the interactive review in the MCP App (brands, translations, keys, payload, patch) — the review stays interactive (COR-005).
2. The view asks the server to **freeze** the reviewed plan: the server stores an immutable plan with its plan hash and plan code; the view shows the plan code.
3. The view tells the developer to ask the agent to "confirm plan `<code>`". The agent calls an agent-visible confirmation tool with only the plan code.
4. That tool, inside the agent-initiated call, issues the host elicitation showing repository, branch, brands, counts, API target and the plan code; the developer compares the code with the one in the view.
5. Only an `accept` with the confirmation field `true`, for that exact pending elicitation, while the frozen plan is unchanged and unexpired, transitions the plan to `APPROVED` (single use).

Required trust properties: the agent can only reference a frozen plan, never supply or alter its content (any change produces a new hash and invalidates the freeze); the plan code shown in the dialog is generated by the server; a confirmation for one plan cannot approve another; decline/cancel/timeout/abort leave the plan unapproved; the trusted-host assumption (§6.2) still applies. Residual risk: the agent could trigger the confirmation request for a frozen plan without the developer asking; this is acceptable only because the host dialog — not the agent — produces the answer and the dialog identifies the exact plan.

### 6.7 Future approval binding (restated from the PHASE 01.1 brief §12)

A future approval binds: repository identity and canonical root; Git state and scope snapshot; exact candidate identities; selected brands; keys; original Turkish values; English translations; exact API destination; exact request payload; exact source patch; immutable plan identity and integrity hash; the confirmation request identity; single-use execution state. Any relevant change invalidates it; the server revalidates plan and scope before any mutation. A generic confirmation not tied to the exact pending plan is insufficient. The MCP does not prevent operations performed outside its own execution boundary (e.g. an agent with terminal access). None of this is implemented before PHASE 06/07 (RM-02).

### 6.8 Workflows (REQ-PAY-008, owner, PHASE 03.1 brief §11)

**Manual Export:** review keys/values → select brands → enter tags → generate and copy the JSON → the developer may submit it independently → externally created records are verified through the future reconciliation mechanism (PHASE 09) → a separately approved, verified Git-scoped replacement (PHASE 08). Generating or copying JSON never replaces source text.

**Direct API Submission:** review keys/values → select brands and tags → select the allowlisted endpoint → review the exact payload and code diff → trusted human approval bound to the plan fingerprint (PHASE 07) → full revalidation of plan, scope and profile → submission by the future client (PHASE 06) → verification for every selected brand → scoped replacement (PHASE 08) → the exact submitted payload remains retrievable (PHASE 09).

There is no force-replace option and no bypass based on an unverified claim that a payload was submitted manually.

## 7. Execution state machine (REQ-APR-004)

Refinement of the owner's suggested states (owner-approval needed for the refinement — listed in `PHASE_STATUS.md`):

| State | Entered when | Allowed next |
|---|---|---|
| `CREATED` | Session object created | `SCOPE_LOCKED`, `FAILED` |
| `SCOPE_LOCKED` | Workspace validated, scope snapshot taken | `ANALYZED`, `FAILED` |
| `ANALYZED` | Profile, key index and candidates computed | `TRANSLATION_PENDING`, `COMPLETED` (no candidates), `FAILED` |
| `TRANSLATION_PENDING` | Translation task issued | `VALIDATED`, `INVALIDATED` |
| `VALIDATED` | All non-excluded candidates have valid `en` + key | `REVIEW_READY`, `INVALIDATED` |
| `REVIEW_READY` | Plan built (≥1 candidate, ≥1 brand) and all checks pass | `REVIEW_READY` (edit → new plan), `APPROVED`, `INVALIDATED` |
| `APPROVED` | Trusted approval for current `planHash` | `API_SUBMITTING`, `INVALIDATED` |
| `API_SUBMITTING` | Approval consumed; request in flight | `API_VERIFYING`, `API_OUTCOME_UNKNOWN` |
| `API_VERIFYING` | Response received; per-record verification | `API_VERIFIED`, `API_PARTIAL`, `API_OUTCOME_UNKNOWN` |
| `API_VERIFIED` | All records verified | `REPLACING` |
| `API_PARTIAL` | Some keys fully verified, some not | `REPLACING` (fully verified keys only), `RECOVERY_REQUIRED` |
| `API_OUTCOME_UNKNOWN` | Timeout/interruption/unparseable response | `RECOVERY_REQUIRED` |
| `REPLACING` | Applying patches | `COMPLETED`, `PARTIALLY_COMPLETED`, `RECOVERY_REQUIRED` |
| `COMPLETED` | All approved keys verified and replaced | terminal |
| `PARTIALLY_COMPLETED` | Some keys verified+replaced, others unresolved and reported | terminal (recovery possible) |
| `RECOVERY_REQUIRED` | Remote state unknown, or verified keys not yet replaced | via `localization_recover` → new recovery plan → approval |
| `FAILED` | Error before any mutation | terminal |
| `INVALIDATED` | Pre-mutation plan/scope invalidated | terminal for that plan; a new session or re-analysis is required |

Transitions are implemented in one module with an explicit table; any undefined transition throws and is journaled.

## 7a. Implemented operation lifecycle (PHASE 09) — supersedes §7 for the current build

States: `PREPARED`, `EXPORTED`, `AWAITING_REMOTE_VERIFICATION`, `SUBMISSION_IN_PROGRESS`, `REMOTE_OUTCOME_UNKNOWN`, `REMOTE_PARTIAL`, `REMOTE_CONFLICT`, `REMOTE_VERIFIED`, `AWAITING_REPLACEMENT_APPROVAL`, `REPLACEMENT_IN_PROGRESS`, `COMPLETED`, `RECOVERY_REQUIRED`, `BLOCKED`, `STALE`, `CANCELLED`. Terminal (inspection only): `COMPLETED`, `REMOTE_CONFLICT`, `RECOVERY_REQUIRED`, `BLOCKED`, `STALE`, `CANCELLED`.

| From | To (required server-produced evidence) |
|---|---|
| PREPARED | EXPORTED (export observed: exact JSON returned) · SUBMISSION_IN_PROGRESS (API_SUBMISSION authorization consumed) · REMOTE_CONFLICT (pre-submission check found an existing record) · STALE (full revalidation failed) · BLOCKED · CANCELLED |
| EXPORTED | AWAITING_REMOTE_VERIFICATION (reconciliation unsupported/clear) · REMOTE_VERIFIED / REMOTE_PARTIAL / REMOTE_CONFLICT / REMOTE_OUTCOME_UNKNOWN (reconciliation outcome) · CANCELLED. **Never** a direct submission (duplicate) and never STALE (a possibly submitted payload keeps its record; only `sourceEvidence` becomes STALE). |
| AWAITING_REMOTE_VERIFICATION | REMOTE_VERIFIED / REMOTE_PARTIAL / REMOTE_CONFLICT / REMOTE_OUTCOME_UNKNOWN (reconciliation) |
| SUBMISSION_IN_PROGRESS | AWAITING_REMOTE_VERIFICATION (applied or partially applied per response — never verification) · REMOTE_CONFLICT (contract: existing records, nothing applied) · BLOCKED (not sent / nothing applied) · REMOTE_OUTCOME_UNKNOWN (unknown, timeout, interruption) |
| REMOTE_OUTCOME_UNKNOWN | REMOTE_VERIFIED / REMOTE_PARTIAL / REMOTE_CONFLICT (reconciliation of the ORIGINAL payload only) |
| REMOTE_PARTIAL | REMOTE_VERIFIED / REMOTE_CONFLICT (later complete reconciliation) |
| REMOTE_VERIFIED | AWAITING_REPLACEMENT_APPROVAL (bound replacement plan fully revalidated) · COMPLETED (no replacement requested) · BLOCKED |
| AWAITING_REPLACEMENT_APPROVAL | REPLACEMENT_IN_PROGRESS (SOURCE_REPLACEMENT authorization consumed) · BLOCKED |
| REPLACEMENT_IN_PROGRESS | COMPLETED (writer COMPLETE) · RECOVERY_REQUIRED (writer PARTIAL, torn write or interruption) · BLOCKED (failed before any write) |

`SUBMISSION_IN_PROGRESS` and `REPLACEMENT_IN_PROGRESS` are each entered at most once per operation (no retry, no residual request). Only server code calls `transition()`; no tool accepts a state, success flag, remote result or authorization. Operations reachable through production tools can only become `PREPARED`, `EXPORTED`, `AWAITING_REMOTE_VERIFICATION` or `STALE`: every other transition needs evidence that no production path can produce while BLK-001…007 and BLK-009 are open. Synthetic evidence marks an operation `SYNTHETIC_TEST` permanently (`productionEligible` false). A completed or historical operation never becomes an authorization.

**PHASE 10 additions (ADR-079…083).** Entering `SUBMISSION_IN_PROGRESS` additionally requires that no operation exported or submitted the same payload bytes (bounded payload ledger, fail closed when full). Reconciliation attributes creation only through this operation's submission receipt. The executor saves the in-progress record before any mutation (failure → `BLOCKED`, nothing sent/written) and records, never throws, a failed save after a transition. The owner-local state-directory foundation (durable manifests, cross-process hard-link locks) exists but is not used by the running server (BLK-009).

## 7b. Local installation and distribution (PHASE 11, ADR-087/088)

One process per Cursor MCP session: Cursor starts `node <install>/dist/index.js` over stdio with the absolute Node.js path from `~/.cursor/mcp.json`. The installation directory is either the source checkout or an extracted local `pnpm pack` tarball (runtime dependencies installed from the bundled lockfile). The process never uses its working directory to identify a repository; the target repository comes only from `workspacePath`, `LOCALIZATION_MCP_WORKSPACE` or MCP roots (§4.1). Build identity = SHA-256 over the loaded `dist/**/*.js` (identical for checkout and package); `localization_health` compares it with the build on disk (stale-process warning) and reports Node.js/Git prerequisites. No daemon, supervisor, auto-update, HTTP listener or hosted component exists.

## 7c. Activation lifecycle and execution path (activation milestone, ADR-089…094) — supersedes §7a where they differ

States (13): PREPARED, EXPORTED, SUBMISSION_IN_PROGRESS, REMOTE_OUTCOME_UNKNOWN, REMOTE_PARTIAL, DIRECT_RESPONSE_CONFIRMED, MANUAL_RESPONSE_CONFIRMED, REPLACEMENT_IN_PROGRESS, COMPLETED, RECOVERY_REQUIRED, BLOCKED, STALE, CANCELLED (removed: AWAITING_REMOTE_VERIFICATION, REMOTE_VERIFIED, AWAITING_REPLACEMENT_APPROVAL, REMOTE_CONFLICT).

| From | To (server evidence) |
|---|---|
| PREPARED | EXPORTED (export) · SUBMISSION_IN_PROGRESS (host-confirmed, single-use API_SUBMISSION consumed) · STALE · BLOCKED · CANCELLED |
| EXPORTED | MANUAL_RESPONSE_CONFIRMED / REMOTE_PARTIAL (pasted response analysed + origin host-confirmed) · CANCELLED |
| SUBMISSION_IN_PROGRESS | DIRECT_RESPONSE_CONFIRMED (complete success response) · REMOTE_PARTIAL (incomplete) · REMOTE_OUTCOME_UNKNOWN (non-2xx, isSuccess false, malformed, timeout, redirect, interruption) · BLOCKED (not sent) |
| REMOTE_OUTCOME_UNKNOWN | MANUAL_RESPONSE_CONFIRMED / REMOTE_PARTIAL (developer-pasted response after an independent resubmission) |
| REMOTE_PARTIAL | MANUAL_RESPONSE_CONFIRMED |
| DIRECT_/MANUAL_RESPONSE_CONFIRMED | REPLACEMENT_IN_PROGRESS (host-confirmed, single-use SOURCE_REPLACEMENT consumed) — a stale source only blocks the replacement, the state and JSON are kept |
| REPLACEMENT_IN_PROGRESS | COMPLETED · RECOVERY_REQUIRED · BLOCKED (failed before any write) |

Execution path: tool (`src/tools/execution.ts`) → `src/operation/executor.ts` → (`src/api/client.ts` → `src/api/http-transport.ts`) or `src/replace/writer.ts`. Preconditions in order: gate (allowlisted destination with authorized transport, owner contract) → owner policy (`activation`, ADR-093) → accidental-repeat ledger → in-process + cross-process lock → full revalidation → host dialog → single-use authorization → write-ahead durable record → one attempt → response analysis (`src/api/bulkupsert-response.ts`).

## 8. Concurrency

- **Implemented (PHASE 09):** in-process `RepositoryCoordinator` keyed by the canonical Git common directory: explicit acquisition with a random owner token, release only with that token, no expiry, no stealing, no files. Cross-process coordination is NOT implemented (BLK-009; it needs the OD-016 state directory). The target design below remains the plan.
- One active mutating execution per repository: exclusive lock file `state/<repoId>/execution.lock` created with `O_EXCL`, containing PID and start time; stale-lock detection checks the PID is alive and requires human confirmation to break.
- Key reservations: `state/<repoId>/reservations.json` updated under the same lock; reservations expire with their session.
- Within a process, tool calls for one session are serialized (a per-session promise queue).

## 9. Local state and configuration

| Item | Location (provisional — OD-016, OD-020) | Permissions |
|---|---|---|
| Configuration | `~/.config/localization-mcp/config.json` (overridable by `LOCALIZATION_MCP_CONFIG`) | 0600 recommended, warned if group/world-writable |
| Secrets (if required) | Environment variables referenced by name in config; never stored in config | — |
| State root | `~/.localization-mcp/state/<repoId>/` (journals, reservations, locks, recovery manifests) | dir 0700, files 0600 |

Nothing is written inside the target repository except approved source patches. Nothing is written inside the MCP installation directory at runtime.

Configuration is validated with a strict schema at startup and at session start (unknown keys rejected). Invalid configuration → server stays up, all sessions refuse to start with a precise error.

## 10. Target source layout

PHASE 01 created only the foundation subset (`server/`, `config/`, `logging/`, `git/` (read-only runner), `workspace/` (diagnostic), `diagnostics/`, `tools/`, `ui/` (probe), `security/`); the actual layout is listed in `INSTALLATION.md` §4. Folders below for later engines are created only in their phases.

```
src/
  server/        stdio entry, tool registration, capability detection
  workspace/     workspace resolver, path guard
  git/           git runner (allowlisted, hardened), scope engine, snapshot
  intelligence/  rule discovery, localization profile, key index
  extraction/    adapter interface, adapters/<framework>/
  translation/   task builder, validation, uniqueness, reservations
  brands/        registry (typed constant)
  plan/          canonical plan, hashing, diff rendering
  approval/      approval gate, elicitation flow
  api/           client interface, mock, live (gated), config schema
  execution/     state machine, executor, replacement, journal, recovery
  ui/            MCP Apps view (React), built into a single HTML resource
  report/        text reporter
test/            unit + integration (temp git repos, mock API)
```

## 11. Technology stack (provisional, verified in PHASE 01)

| Concern | Candidate | Status |
|---|---|---|
| Runtime | Node.js `>=22.12.0` (local machine has 24.22.1) | Decided PHASE 01 (ADR-020) |
| Package manager | pnpm 10.28.2 (`packageManager` field) | [OWNER] |
| Module format | ESM (`"type": "module"`, `module: NodeNext`) | Decided PHASE 01 (ADR-020) |
| MCP SDK | `@modelcontextprotocol/server` 2.4.0 (+ `@modelcontextprotocol/client` 2.4.0 for tests) | Decided PHASE 01 (ADR-019) |
| MCP Apps | `@modelcontextprotocol/ext-apps` 2.0.4 (server helpers + inlined official `App` bundle) | Decided PHASE 01 (ADR-019, ADR-024) |
| Schemas | Zod 4.6.7 | Decided PHASE 01 |
| Tests | Vitest 5.1.2 | [OWNER] tool |
| Lint / types | ESLint 10 + typescript-eslint 8.74, TypeScript 6.0.3 | Decided PHASE 01 (ADR-021) |
| TS/JSX parsing | TypeScript compiler API (parser only) | Decided PHASE 03 (ADR-040); used for key analysis and Vue `<script>` literal detection; no JSX extraction adapter yet |
| HTML parsing | parse5 8.1.1 | Decided PHASE 04 (ADR-049) |
| Vue SFC / template parsing | `@vue/compiler-dom` 3.5.47 (`parse` only) | Decided PHASE 04.1 (ADR-055) |
| Final review UI | PHASE 07: no UI framework — dependency-free inline module page built from unit-tested pure functions (ADR-069) | [PROVISIONAL] |

Exact versions are pinned in `package.json` and `pnpm-lock.yaml`.

## 12. Logging

- stderr only, structured single-line JSON, levels `error|warn|info|debug`, default `info`.
- Never logged: secret values, full request headers, full file contents. Text values of candidates are logged only at `debug`.
- MCP `notifications/message` logging to the client may mirror `warn`/`error` summaries.

## 13. Sources

- MCP Apps specification (read 2026-12-03): https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/2026-01-26/apps.mdx
- MCP TypeScript SDK docs: https://ts.sdk.modelcontextprotocol.io/
- npm registry (`npm view`, 2026-12-03): `@modelcontextprotocol/sdk`, `@modelcontextprotocol/server`, `@modelcontextprotocol/ext-apps`, `zod`, `vitest`
- Cursor 2.6 MCP Apps announcement: https://forum.cursor.com/t/cursor-2-6-mcp-apps-and-team-marketplaces-for-plugins/153479
- MCP Apps rendering regression report: https://forum.cursor.com/t/mcp-apps-stopped-rendering-in-3-10-20-worked-in-3-9-16/165167
- Cursor 1.5 changelog (elicitation): https://cursor.com/changelog/1-5
- Elicitation hang report: https://forum.cursor.com/t/mcp-elicitation-create-hangs-agent-on-windows-in-cursor-3-10-20-but-works-on-macos/165391
- Elicitation Allow/Deny visibility report: https://forum.cursor.com/t/mcp-elicitation-allow-deny-is-often-not-visible-unless-mcp-tool-row-is-expanded/172829
- Roots `roots/list` report: https://forum.cursor.com/t/mcp-client-does-not-support-roots-list/77248
