# Localization API Contract — Localization MCP

| Field | Value |
|---|---|
| Document status | PHASE 00 draft; payload, tag and endpoint sections updated in PHASE 03.1; destination policy, client foundation, response classification, remote verification interface and payload plans added in PHASE 06 (§6, §8–§11) |
| Last updated | 2026-12-08 |
| Live API access | **None** (through PHASE 03.1). No request, connectivity check or DNS lookup has been made to any localization endpoint. |

This document separates what the owner has **confirmed** from what is **unknown**. Unknown behavior must never be filled in by assumption in code, tests or documentation.

## 1. Endpoint [API-CONFIRMED]

| Property | Value |
|---|---|
| Environment | Internal **test** environment |
| URL | `http://test.internal.api.beymen.com/localization-api/api/Localization/bulkupsert` |
| Method | `POST` |
| Headers | `accept: */*`, `Content-Type: application/json` |
| Authentication | None present in the supplied examples. Whether it is required in any environment is **[UNKNOWN]** (U-API-11). |
| Transport | Plain HTTP — no transport encryption (see `SECURITY_POLICY.md` §4.6, BLK-005). |
| Production endpoint | Not supplied. Must not be discovered, guessed or derived. |

## 2. Request body schema [API-CONFIRMED]

The body is a JSON **array** of items:

| Field | Type | Notes |
|---|---|---|
| `key` | string | New localization key. |
| `storeId` | integer | From the brand registry. |
| `tenantId` | integer | From the brand registry. |
| `lastModifiedId` | integer | See §3. |
| `tag` | array of strings | See §3. |
| `values` | array of `{ value: string, languageCode: string }` | Required language codes: `tr`, `en` [OWNER]. |

MCP-side validation rules [PROVISIONAL], applied before any request is built:

- Each item has exactly two `values` entries: one `languageCode: "tr"`, one `languageCode: "en"`, in that order. Order is a deterministic MCP convention; whether the API cares is **[UNKNOWN]**.
- `value` strings are non-empty after trimming; `tr` equals the candidate's original Turkish text byte-for-byte (as decoded UTF-8).
- `(key, tenantId, storeId)` is unique within a payload.
- `(tenantId, storeId)` must be one of the five registry pairs (`BRAND_REGISTRY.md`).
- Field order in serialized JSON: `key, storeId, tenantId, lastModifiedId, tag, values` (matching the owner examples; for deterministic plan hashing and readable previews).

### 2.1 Canonical illustrative example [API-CONFIRMED shape]

One key replicated across all five brands. The key `productDetailDiscover` is **fictional** and must never be submitted as a live record.

```json
[
  { "key": "productDetailDiscover", "storeId": 1, "tenantId": 1, "lastModifiedId": 1, "tag": ["atlas"],
    "values": [ { "value": "Keşfet", "languageCode": "tr" }, { "value": "Discover", "languageCode": "en" } ] },
  { "key": "productDetailDiscover", "storeId": 2, "tenantId": 1, "lastModifiedId": 1, "tag": ["atlas"],
    "values": [ { "value": "Keşfet", "languageCode": "tr" }, { "value": "Discover", "languageCode": "en" } ] },
  { "key": "productDetailDiscover", "storeId": 6, "tenantId": 1, "lastModifiedId": 1, "tag": ["atlas"],
    "values": [ { "value": "Keşfet", "languageCode": "tr" }, { "value": "Discover", "languageCode": "en" } ] },
  { "key": "productDetailDiscover", "storeId": 3, "tenantId": 2, "lastModifiedId": 1, "tag": ["atlas"],
    "values": [ { "value": "Keşfet", "languageCode": "tr" }, { "value": "Discover", "languageCode": "en" } ] },
  { "key": "productDetailDiscover", "storeId": 1, "tenantId": 2, "lastModifiedId": 1, "tag": ["atlas"],
    "values": [ { "value": "Keşfet", "languageCode": "tr" }, { "value": "Discover", "languageCode": "en" } ] }
]
```

## 3. Provisional configuration values

| Setting | Provisional default | Evidence | Status |
|---|---|---|---|
| `lastModifiedId` | `1` | Latest owner-supplied multi-store example uses `1`. | [PROVISIONAL] — **discrepancy:** the first supplied example used `0`. Semantics (user ID? audit actor? optimistic-concurrency version?) are **[UNKNOWN]** (U-API-14, OD-005, BLK-006). Must not be interpreted by the MCP. |
| `tag` | `["atlas"]` (default selection only) | Both supplied examples; owner requirement (PHASE 03.1) that users choose one or several tags. | **Dynamic per session** (§3.2). Meaning of `atlas` remains **[UNKNOWN]** (OD-006). |
| `endpointId` | `beymen-test` → URL in §1 | Owner-supplied. | Configured, allowlisted; live writes still disabled (§5.3). |

`lastModifiedId` is the builder constant `PROVISIONAL_LAST_MODIFIED_ID = 1` (src/payload/builder.ts); the `0` in the first example remains an unresolved contract question (BLK-006). Tags and `lastModifiedId` are shown in the review UI and bound into the plan fingerprint.

### 3.2 Tag model [OWNER requirement; validation PROVISIONAL] (src/payload/tags.ts)

- Input text is split on whitespace and commas; fragments are trimmed (explicit whitespace class), empty fragments ignored, exact duplicates removed (case-sensitive, reported). Casing, underscores, hyphens and every other character are preserved; values are never rewritten.
- Rejected (reported, not repaired): control and invisible-format characters (incl. U+FEFF, bidi controls), a tag containing whitespace or a comma (prevents `["atlas,cop_locales"]`), more than 100 characters, more than 20 tags, input text over 2 000 characters.
- At least one tag is required for a ready-to-export payload — a **provisional product rule, not a verified API requirement** (OD-040). No API naming rule is assumed.
- The selection is per demo/review session; nothing is shared between sessions or repositories.

## 4. Payload generation [OWNER semantics, PROVISIONAL ordering] — implemented in PHASE 03.1 (src/payload/builder.ts)

The single builder `buildBulkUpsertPayload({ entries, brandIds, tags, lastModifiedId? })` is pure and deterministic: entries in input order (future: candidate order), brands in registry order regardless of selection order; exact field names and order; fresh arrays per record; no input mutation. Rejected with reasons (never repaired or truncated): no entries/brands, unknown brand, invalid tags, empty or whitespace-surrounded keys, control/invisible characters or unpaired surrogates in keys, duplicate logical keys, missing/blank `tr` or `en`, control characters other than tab/line breaks or unpaired surrogates in values, duplicate `(key, tenantId, storeId)`; duplicate brand IDs and tags are removed and reported. Limits [PROVISIONAL]: 1 000 entries, key ≤ 512, value ≤ 4 000 characters, serialized payload ≤ 4 MiB. Output: the payload, its export text and SHA-256, counts (`logicalKeys`, `brands`, `records = K × B`, `languageValues = records × 2`, `tags`, `bytes`) and `validity { schema: VALID, repositoryCollision: NOT_CHECKED_BY_BUILDER, remoteApi: NOT_CHECKED }`. Keys are never normalized; repository/remote uniqueness is not established by the builder.

### 4.1 Manual Export Mode [OWNER]

The export text is the JSON array itself: `JSON.stringify(payload, null, 2)` (UTF-8, no wrapper, no metadata, no trailing newline); its SHA-256 is the payload identity. Export needs no endpoint, connectivity, authentication or approval and authorizes nothing. A schema-valid export is not repository- or API-verified; the UI labels the three separately. Retention of executed payloads: PHASE 09 (OD-042).

### 4.2 Ordering and batching

- Records = approved logical keys × selected brands (REQ-API-005).
- Total language values = records × 2.
- Ordering: by candidate order (relPath, start offset), then by brand registry order (`beymen`, `beymen-club`, `beymen-beauty`, `network`, `divarese`).
- One request per plan, unless a maximum batch size becomes known (U-API-10, OD-011). If splitting is ever needed, the plan must say so explicitly and the human approves the split, because multi-request plans are not atomic.

## 5. `bulkupsert` safety

### 5.1 Why this is critical

An operation named "upsert" may **update** an existing record with the same `(key, tenantId, storeId)` — or with a different, unknown uniqueness scope. The repository key index (`ARCHITECTURE.md` §4.4) cannot see keys that exist only in the remote service, so a key that looks new locally may already exist remotely. Sending it could silently overwrite production-relevant texts in other applications that share the service. This would violate INV-007.

A read-before-write check reduces but does not eliminate the risk: another actor could create the same key between the read and the write (time-of-check/time-of-use). Only an API-side create-only or conditional-create mechanism eliminates it.

### 5.2 Unknown API behavior [UNKNOWN]

| ID | Unknown | Why it matters |
|---|---|---|
| U-API-01 | Existing-key lookup endpoint (by key, tenant, store) | Remote uniqueness check (REQ-KEY-008); verification (INV-008). |
| U-API-02 | API-side uniqueness scope (key only? key+tenant? key+tenant+store? per tag?) | Defines what "already exists" means. |
| U-API-03 | Create-only capability (separate create endpoint or flag) | Only full mitigation of overwrite risk. |
| U-API-04 | Conflict behavior when a record exists (overwrite, merge values, reject, ignore) | Determines overwrite impact. |
| U-API-05 | Atomic conditional creation (e.g. If-None-Match, version precondition) | TOCTOU mitigation. |
| U-API-06 | Concurrency behavior for simultaneous writes | Multi-developer safety. |
| U-API-07 | Successful response schema (status code, body, per-item results) | Item-level success detection (REQ-API-008). |
| U-API-08 | Failure response schema | Error reporting. |
| U-API-09 | Partial-success response schema (is the batch atomic?) | Partial success handling (REQ-REC-001). |
| U-API-10 | Maximum bulk request size (items/bytes) | Batching (OD-011). |
| U-API-11 | Authentication and authorization requirements per environment | Secret handling (OD-009). |
| U-API-12 | Idempotency support (idempotency keys, safe repeats) | Retry/recovery safety. |
| U-API-13 | Timeout behavior; whether a timed-out request may still commit | Unknown-outcome handling. |
| U-API-14 | `lastModifiedId` semantics | Correct value; possible concurrency role. |

Additional observations needing owner confirmation: whether values are cached by consumers (affecting verification timing), whether `languageCode` values are case-sensitive, and whether the test environment is shared with other teams.

No response schema, lookup endpoint or error format is defined in this project until the owner supplies it. The mock API (§7) is **our test double**, not a description of the real API.

### 5.3 Live-write prerequisites (fail-closed) — [BLOCKER BLK-001…006]

Live submission stays disabled in code until **all** of the following are true and recorded as approved in `DECISION_LOG.md`:

1. **Overwrite safety:** either (a) a create-only / conditional-create mechanism exists (U-API-03/05), or (b) an existing-key lookup exists (U-API-01) **and** the owner explicitly accepts, in writing, the residual race risk of check-then-upsert for the test environment.
2. **Verification:** a reliable per-record verification mechanism exists (lookup endpoint or item-level response) (U-API-01/07/09). Without it INV-008 cannot be satisfied.
3. **Response contract** for success, failure and partial success is documented (U-API-07/08/09).
4. **Authentication** requirements are documented and secrets can be supplied via environment variables (U-API-11).
5. **Network policy** for plain HTTP is confirmed by the owner (BLK-005).
6. **`lastModifiedId` semantics** are confirmed (U-API-14).
7. The endpoint is an exact match in the allowlist, and the destination is the test environment.

### 5.4 Behavioral rules (apply in all modes)

- Never send unconditional upserts as a fallback when a safer mechanism fails or is unavailable (REQ-API-007).
- Never delete, roll back or overwrite remote records, including during recovery.
- HTTP 2xx alone ≠ success; success requires item-level confirmation (REQ-API-008).
- Timeout, connection reset, or unparseable response → `API_OUTCOME_UNKNOWN` for every record in that request; no automatic retry; recovery must reconcile via lookup first (REQ-API-009).
- No redirects are followed (`redirect: "error"`).
- Request timeout is configured (provisional 30 s); response body size is bounded.
- Records already verified are never resent; a recovery plan may submit only records proven absent.

## 6. Endpoint model (PHASE 03.1, src/payload/endpoint.ts) and future configuration

- Default: the exact owner URL of §1 (`DEFAULT_LOCALIZATION_ENDPOINT`; the only occurrence of the host in `src/`, enforced by a static test).
- The editable value is assessed in four separate steps: **input** (may be empty in manual export) → **syntax** (absolute `http`/`https` with `//`, host present; rejected: other schemes, embedded credentials incl. a bare `@`, fragments, whitespace, control/invisible characters, backslashes, > 2 048 characters; canonical WHATWG form reported, `canonicalDiffersFromInput` flagged; warnings for plain HTTP and query strings) → **local allowlist** (compiled-in; in PHASE 03.1 only the default; no tool input, repository content, configuration file or agent can extend it; PHASE 06 adds the owner-controlled destinations file, §6.2) → **approved for live execution** (always `false`: no execution tool, BLK-001…007).
- Validation is pure parsing: no DNS lookup, connection, HEAD request or connectivity check.
- Future request contract: `POST`, headers `accept: */*` and `Content-Type: application/json`, body = the export text. The future client (PHASE 06) must block redirects, never forward credentials, re-validate the destination against the allowlist at execution time and bind it into the plan fingerprint.

### 6.2 Destination authorization (PHASE 06, resolves OD-041 at the foundation level; `src/api/destination.ts`)

| Level | Meaning | Source |
|---|---|---|
| entered | text the developer supplied (`endpoint` of `localization_prepare_payload_plan`; future review UI field); empty/unused in MANUAL_EXPORT | tool input |
| syntax-valid | §6 validation | pure parsing |
| allowlisted | exact canonical URL (scheme, host, port, path, query) equals the compiled-in owner default OR an entry of the **owner destinations file** `<user config dir>/localization-mcp/authorized-destinations.json` | compiled-in / owner file |
| approved for live execution | trusted human approval that displays and binds the exact destination to the exact plan | PHASE 07 — never in PHASE 06 |

Owner destinations file (no rebuild needed to add a legitimate destination): `{ "version": 1, "destinations": [{ "url": "<canonical URL>", "allowInsecureHttp": false, "note": "…" }] }`, ≤ 20 entries, ≤ 16 KiB, regular file (not a symlink), owned by the current user, not group/world-writable (`chmod 600`), unknown fields rejected, URLs must be written canonically; plain `http://` needs `"allowInsecureHttp": true` and is still blocked for execution until BLK-005. On platforms where ownership/permissions cannot be verified the file is rejected (fail closed). It is located outside every repository and is never read from repository content; tool input cannot edit it. **Limitation:** the Cursor agent can run terminal commands, so a mutable file is a narrowing filter, never trusted authorization — the PHASE 07 approval must show and bind the destination. Exact URLs only (no host or prefix wildcards), so an internal host is authorized for one path, not for the internal network. A future live transport must additionally refuse redirects, credential forwarding, proxies and destination substitution, and pin one DNS resolution per request while refusing metadata/unspecified/link-local addresses (`forbiddenResolvedAddress`). Any change of the destination or the file digest makes a DIRECT plan stale.

### 6.1 Earlier configuration sketch [PROVISIONAL, PHASE 00]

```jsonc
// ~/.config/localization-mcp/config.json  (illustrative shape, no secrets)
{
  "api": {
    "mode": "mock",                       // "mock" | "live"; "live" is rejected while prerequisites are unmet
    "endpoints": {
      "beymen-test": {
        "url": "http://test.internal.api.beymen.com/localization-api/api/Localization/bulkupsert",
        "environment": "test",
        "allowInsecureHttp": false,        // must be explicitly set true after BLK-005 is resolved
        "authHeaderEnv": null              // name of an env variable holding a secret, if required (OD-009)
      }
    },
    "activeEndpoint": "beymen-test",
    "lastModifiedId": 1,
    "tag": ["atlas"],
    "timeoutMs": 30000
  }
}
```

Validation: the URL must parse; scheme/host/port/path must exactly equal an entry in a **compiled-in** allowlist (so editing the config alone cannot point the MCP at an arbitrary or production host); `environment` must be `test` (production is not supported until separately approved); `http:` requires `allowInsecureHttp: true`.

## 7. Mock API [PROVISIONAL — our test double]

- In-process implementation of the client interface, plus an optional local HTTP mock bound to `127.0.0.1` for integration tests of the HTTP client.
- Scriptable per-record outcomes: `created`, `already-exists`, `rejected`, `timeout`, `server-error`, `malformed-response`, `partial`.
- Maintains an in-memory record store to simulate lookup/verification.
- Mock behavior is configurable to reflect whichever real contract is eventually confirmed; until then tests exercise the MCP's fail-closed logic across all plausible behaviors.

## 8. Evidence status of the API contract (PHASE 06; superseded in part by §13 — the authoritative table is `API_CONTRACT_EVIDENCE` in `src/api/contract.ts`)

| Requirement | Status | Evidence / blocker |
|---|---|---|
| Method | KNOWN (owner) | `POST` |
| Headers | KNOWN (owner) | `accept: */*`, `Content-Type: application/json`; nothing else is sent (no invented auth header) |
| Body shape | KNOWN (owner examples) | JSON array of `{ key, storeId, tenantId, lastModifiedId, tag[], values[{ value, languageCode }] }` |
| Authentication | UNKNOWN | BLK-004 |
| Required vs optional fields, limits, response schema, per-record results, partial success, timeouts | UNKNOWN | BLK-003 |
| `lastModifiedId` semantics | UNKNOWN | BLK-006 (provisional `1`) |
| Tag semantics | UNKNOWN | OD-040 |
| Create vs update vs both; atomic create-only; idempotency | UNKNOWN | BLK-001 (never inferred from the name "bulkupsert") |
| Existing-key lookup, remote uniqueness scope, read-back | UNKNOWN | BLK-002 |
| Plain-HTTP internal endpoint acceptable | UNKNOWN | BLK-005 |

Supported only by synthetic tests (never evidence of real behavior): response classification with an invented per-record schema, remote lookups, transports.

**Owner checklist — evidence required before any live execution:** (1) authentication scheme per environment and how a secret is supplied; (2) required/optional request fields and payload limits (records, bytes); (3) exact success, failure and partial-success response schemas incl. per-record results; (4) whether bulkupsert creates, updates or both, and the behavior when a key exists; (5) an atomic create-only / conditional-create mechanism (or a written owner decision on residual risk per §5.3); (6) an existing-key lookup per key and tenant/store, and the uniqueness scope; (7) read-back/verification of created records; (8) timeout, retry and idempotency semantics; (9) `lastModifiedId` semantics; (10) tag semantics and limits; (11) owner/security confirmation for plain HTTP (BLK-005) or an HTTPS endpoint; (12) the authorized destinations (test/production) and who may approve them.

## 9. Client foundation (PHASE 06, `src/api/client.ts`)

- `prepareRequest(plan, destination)` takes the plan's exact JSON bytes (never re-serialized) and verifies their SHA-256 against the plan; `sendBulkUpsert(request, transport, { timeoutMs, maxResponseBytes, contract })` sends exactly ONE `POST` with exactly the two owner headers through an **injected** transport, aborts on timeout, bounds the response size, rejects redirects and destination substitution, and never retries (`retryPermitted: false`, `attempts: 1`).
- **No network transport exists in production code** (static guard: no `node:http/https/net/tls/dns` import, no `fetch`), the client is not exposed as an MCP tool, and nothing calls it outside tests (ADR-067). A live Node.js transport (no new dependency) is added only after the blockers of §8 are resolved and the owner approves (OD-051).

## 10. Response classification (PHASE 06)

| Situation | Without an established contract (current) | With an established contract |
|---|---|---|
| 2xx | `SUCCESS_STATUS_UNVERIFIED`, outcome UNKNOWN (never verified creation) | per-record: all created → `VERIFIED_SUCCESS`; some → `PARTIAL_SUCCESS`; existing → `REMOTE_KEY_CONFLICT` (new keys required); none → `REJECTED`; mismatching records → `MALFORMED_RESPONSE` |
| 400/422, 401/403, 409, 429, 5xx | `REJECTED` / `AUTHENTICATION_OR_AUTHORIZATION_FAILURE` / `REMOTE_KEY_CONFLICT` / `RATE_LIMITED` / `SERVER_FAILURE`, all outcome UNKNOWN | as defined by the contract (5xx stays UNKNOWN) |
| 3xx, other final URL, oversized or unparsable body | `REDIRECT_REJECTED`, `DESTINATION_MISMATCH`, `RESPONSE_TOO_LARGE`, `MALFORMED_RESPONSE` — outcome UNKNOWN | same |
| timeout / failure after sending | `TIMEOUT` / `UNKNOWN_OUTCOME` — may have been applied; never resent | same |
| failure provably before sending | `NOT_SENT` | same |

`replacementEligible` is true only for `VERIFIED_SUCCESS` under an ESTABLISHED (non-synthetic) contract — the PHASE 08 prerequisite. No deletion, rollback or automatic resubmission ever happens; reconciliation is PHASE 09.

## 11. Remote verification interface and payload plans (PHASE 06)

- `RemoteKeyVerifier` (`src/api/remote.ts`): checks every key × selected tenant/store (and any broader scope a real contract defines); any existing key → `EXISTS` with conflicts (a NEW compliant key is required; never reuse or update); missing rows → `UNKNOWN`; only `NOT_CHECKED` exists in production code. `VERIFIED_ABSENT` alone never authorizes an upsert (time-of-check/time-of-use) — an atomic create-only guarantee is required (gate P6). bulkupsert is never an existence check.
- Payload plans (`src/payload/plan-store.ts`, `src/tools/payload-plan.ts`): built only from a fully revalidated, LOCALLY_VALIDATED translation draft at its current revision; brands from the fixed registry (no default, no tenant/store input); tags validated (default `["atlas"]`) and applied to every record; the single builder produces the exact body (records = keys × brands, values = records × 2); body SHA-256; PHASE 03.1 execution-plan fingerprint (mode, entries, brands, tags, body hash, endpoint for DIRECT only — an endpoint-only change changes the identity); destination assessment; remote `NOT_CHECKED`; review requirements (semantic naming/translation review, partial-extraction acknowledgement); live-execution gate with prerequisites P1…P9 (always BLOCKED; P8 trusted approval cannot be supplied). Plans are immutable, bounded (`payloadPlans.maxPlans`, `ttlMs`), superseded by a newer plan of the same draft and permanently stale after any evidence, draft-revision, body or destination change. Manual export needs no endpoint, connectivity or approval and returns the JSON array as its own text content.

## 12. Reconciliation and direct-submission verification (PHASE 09, `src/operation/`)

- **Per-record verification.** Every operation tracks every key × selected tenant/store of its EXACT retained payload: `NOT_CHECKED`, `NOT_FOUND_BEFORE_CREATION`, `EXISTING_KEY_CONFLICT`, `CREATION_CONFIRMED`, `VALUES_VERIFIED`, `MISSING_AFTER_SUBMISSION`, `VALUE_MISMATCH`, `UNKNOWN_OUTCOME`, `UNSUPPORTED_VERIFICATION`. `VALUES_VERIFIED` requires a read-back that attributes creation to THIS request body (SHA-256) and returns exactly the planned Turkish and English values; matching values alone are `UNKNOWN_OUTCOME` (no overwrite proof); a pre-existing record is a conflict (never reused or overwritten); rows for unrequested targets are ignored and reported. Tag and `lastModifiedId` semantics are NOT verified (OD-040, BLK-006); the uniqueness scope must come from the real contract.
- **Outcomes.** `VERIFIED` (all records), `PARTIAL` (some definitively missing or mismatched — never complete), `CONFLICT`, `UNKNOWN`, `UNSUPPORTED` (no read-back). Only `VERIFIED` under an `ESTABLISHED_CONTRACT` read-back with create-only semantics is production-eligible; synthetic read-backs never are.
- **Manual export.** Exporting marks the operation `EXPORTED`; the MCP cannot observe submission. Reconciliation needs a future read-back contract (BLK-002) and uses the original payload identity — no duplicate bulkupsert, no residual request, no "mark as verified" action, no uploaded-response trust. Until then the operation waits in `AWAITING_REMOTE_VERIFICATION` with `UNSUPPORTED_VERIFICATION` records and replacement stays blocked.
- **Direct submission foundation (synthetic only).** Sequence: operation PREPARED and DIRECT → repository coordination → pre-submission uniqueness read-back (conflict → `REMOTE_CONFLICT`, nothing sent) → established create-only required → single-use `API_SUBMISSION` authorization consumed → exact body sent once through the PHASE 06 client → conservative classification recorded → read-back of every record. HTTP 2xx is never creation; timeouts and lost responses are `REMOTE_OUTCOME_UNKNOWN`; nothing is retried, resent, deleted or modified remotely. No live transport exists (OD-051); the harness exists only in tests.

### 12.1 Creation attribution and duplicate protection (PHASE 10, ADR-079, ADR-080)

- **Attribution.** A read-back row verifies a record only when it names the exact body SHA-256 **and** the remote-issued receipt that the operation recorded from its own single submission response (`ResponseContract.parse(...).receipt`). Matching values or a matching body hash alone are reusable evidence — the same bytes may have been submitted by another attempt, another operation or a developer using the exported JSON — and yield `UNKNOWN_OUTCOME` ("identical body bytes from a DIFFERENT submission", "no submission receipt"). The real API's receipt or correlation mechanism is unknown (**OD-056**, BLK-002/BLK-003); the synthetic contract invents one for tests only. Consequence: timed-out submissions and manual exports are not automatically verifiable today.
- **Duplicate protection.** Payload bytes that any operation EXPORTED or SUBMITTED are recorded in a bounded ledger; a direct submission of those bytes is refused by the state machine — also for a new operation or a superseding plan (e.g. an endpoint-only change, which keeps the body). A full ledger refuses every submission. Memory-only (BLK-009).
- **Synthetic request evidence (PHASE 10 §13).** The harness test asserts one request with method `POST`, the exact destination, exactly the owner headers (`accept: */*`, `Content-Type: application/json`) and the exact immutable body; redirect, destination mismatch, timeout, oversized, malformed, authentication failure, conflict, partial and HTTP-2xx-without-contract classifications are covered by `tests/unit/api-client.test.ts` and the PHASE 09/10 lifecycle tests. None of it is real API evidence.

## 13. Activation contract (owner decisions, 2026-12-09 — authoritative; supersedes §8 items and §12.1 attribution)

**Request** (`src/api/client.ts`, sent only by the executor through `src/api/http-transport.ts`, once):

```
POST http://test.internal.api.beymen.com/localization-api/api/Localization/bulkupsert   (default; editable; must be allowlisted)
accept: */*
Content-Type: application/json
(no authentication header — VPN connectivity is sufficient)

[ { "key": "...", "storeId": 1, "tenantId": 1, "lastModifiedId": 0, "tag": ["atlas", "cop_locales"],
    "values": [ { "value": "<tr>", "languageCode": "tr" }, { "value": "<en>", "languageCode": "en" } ] } ]
```
The body is the exact immutable JSON of the payload plan (single builder). Records = logical keys × selected brands; language values = records × 2. Brands only from the registry (Beymen 1/1, Beymen Club 1/2, Beymen Beauty 1/6, Network 2/3, Divarese 2/1).

**Semantics:** bulkupsert UPSERTS — an existing remote record with the same key, tenantId and storeId is updated (accepted by the owner). No existence check before, no read-back after, no create-only or attribution mechanism. Repository-local key protection is unchanged: the MCP still proposes only new, previously unused repository keys.

**Success response** (owner example; `src/api/bulkupsert-response.ts`):
```json
{ "data": { "upsertedDataList": [ { "key": "deneme125", "storeId": 1, "tenantId": 2, "createTime": "0001-01-01T00:00:00",
    "lastModifiedId": 0, "tags": ["cop_locales"], "values": [ { "value": "deneme", "languageCode": "tr", "id": "6b19…" } ],
    "id": "6b19…" } ] }, "isSuccess": true }
```
A response CONFIRMS the operation only if: HTTP 2xx (direct) · valid JSON · `isSuccess === true` · `data.upsertedDataList` is an array · exactly one returned record per expected key × tenantId × storeId (order irrelevant) · no unexpected record · the TR and EN values per `languageCode` equal the payload · returned `tags` (when present) equal the requested `tag` set. `id`, value ids, `createTime` (a default date is accepted) and `lastModifiedId` are kept as metadata only; nothing distinguishes created from updated records.

**Failure classes** (no error schema was supplied, none is invented): non-2xx → UNKNOWN (401/403: check destination/VPN; 429; 5xx); `isSuccess: false` → UNKNOWN; malformed / missing list / malformed entry → UNKNOWN; missing, duplicate, unexpected, value- or tag-mismatching records, or a missing language → PARTIAL (never complete); timeout, disconnect after connect, redirect (never followed), destination mismatch, oversized response → UNKNOWN; DNS failure / connection refused before connecting → NOT_SENT (VPN hint). Nothing is ever retried automatically.

**Evidence limitations (honest):** the owner example returned only Turkish for its record; how the service answers a TR + EN request is unverified. A response without the EN value is reported as `LANGUAGE_NOT_RETURNED` (coverage limitation; PARTIAL), never filled in and never followed by another request. Two-language responses in tests are synthetic. The first real request is the owner-approved test in `MANUAL_SMOKE_TEST.md`.

**Manual submissions:** after exporting the exact JSON and submitting it with an independently authorized client, the developer may paste the response; it is validated with the same parser against the operation's immutable payload and recorded only after the developer confirms its origin in a host dialog (`MANUAL_RESPONSE_CONFIRMED` — owner-provided evidence, not an authenticated server response).

