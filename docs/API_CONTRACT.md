# Localization API Contract — Localization MCP

| Field | Value |
|---|---|
| Document status | PHASE 00 draft |
| Last updated | 2026-12-03 |
| Live API access during PHASE 00 | **None.** No request has been made to any localization endpoint. |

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
| `tag` | `["atlas"]` | Both supplied examples. | [PROVISIONAL] — meaning of `atlas` and whether it varies per repository/team is **[UNKNOWN]** (OD-006). |
| `endpointId` | `beymen-test` → URL in §1 | Owner-supplied. | Configured, allowlisted; live writes still disabled (§5.3). |

Both values are configuration, validated as: `lastModifiedId` integer ≥ 0; `tag` non-empty array of non-empty strings, each ≤ 64 chars (provisional bound). They are shown in the review UI and bound into the plan hash.

## 4. Payload generation [OWNER semantics, PROVISIONAL ordering]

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

## 6. Configuration and allowlist [PROVISIONAL]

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
