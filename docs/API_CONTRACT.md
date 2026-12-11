# Localization API Contract — Localization MCP

This document describes the `bulkupsert` localization API contract as the server implements it. The authoritative machine-readable evidence table is `API_CONTRACT_EVIDENCE` in `src/api/contract.ts`; this document explains it. Behavior that the owner has not supplied is listed as a limitation (§9) and is never filled in by assumption in code, tests or documentation.

During development no request is ever sent to a real localization host; tests use isolated loopback servers only.

## 1. Endpoint and transport

| Property | Value |
|---|---|
| Default destination | The owner default endpoint, a compiled-in constant (`DEFAULT_LOCALIZATION_ENDPOINT` in `src/payload/endpoint.ts`): a plain-HTTP internal test-environment URL whose path ends in `/bulkupsert`. It is the only company host string allowed in `src/` (static test). |
| Method | `POST` |
| Headers | Exactly `accept: */*` and `Content-Type: application/json` (`REQUEST_HEADERS` in `src/api/client.ts`); the transport adds only `Host` and `Content-Length`. |
| Authentication | None: no header, API key or token. VPN connectivity to the internal network is sufficient. |
| Transport security | Plain HTTP is accepted only for an authorized destination (§1.1); any other destination needs HTTPS. |

Network primitives exist only in `src/api/http-transport.ts` (built-in Node.js `http`/`https`, no dependency). For each request it:

- sends only `POST` to the exact authorized URL; refuses other schemes and embedded credentials before sending;
- resolves DNS once and pins the connection to that address; the connected peer must equal it; `Host` and TLS SNI carry the authorized host name;
- refuses metadata, link-local, unspecified, multicast and loopback addresses (private addresses are allowed; the `allowLoopback` option is test-only and never set in `src/`);
- uses a fresh agent (no keep-alive, no environment proxy), never follows redirects, bounds the response body and never retries;
- reports errors before the socket connected as `BEFORE_SEND` (provably nothing sent) and everything later as `AFTER_SEND`.

Timeout and response bound come from the owner config: `api.timeoutMs` (default 30 000 ms, 1 000–120 000) and `api.maxResponseBytes` (default 1 MiB, 16 KiB–16 MiB).

### 1.1 Destination levels (`src/api/destination.ts`, `src/payload/endpoint.ts`)

Four levels, never conflated:

| Level | Meaning |
|---|---|
| entered | Text supplied by the developer (unused in manual export). |
| syntax-valid | Absolute `http`/`https` URL with `//` and a host; rejected: other schemes, embedded credentials (incl. a bare `@`), fragments, whitespace, control/invisible characters, backslashes, more than 2 048 characters. The canonical WHATWG form is reported; plain HTTP and query strings produce warnings. Pure parsing: no DNS lookup, connection or HEAD request. |
| allowlisted | The exact canonical URL (scheme, host, port, path, query) equals the compiled-in owner default **or** an entry of the owner destinations file. No wildcards; tool input, repository content and the agent cannot extend the allowlist. |
| approved | Only per execution: the developer's Send Request click on the exact reviewed plan, whose single-use capability is bound to the endpoint (§7.2). |

Owner destinations file: `<user config dir>/localization-mcp/authorized-destinations.json`, shape `{ "version": 1, "destinations": [{ "url": "<canonical URL>", "allowInsecureHttp": false, "note": "…" }] }`. It must be a regular file (not a symlink), owned by the current user, not group/world-writable, at most 16 KiB and 20 entries; unknown fields are rejected and URLs must be written canonically. A plain-HTTP entry requires `"allowInsecureHttp": true`. On platforms where ownership and permissions cannot be verified the file is rejected (fail closed). It is read outside every repository and needs no rebuild to edit. Because the agent can run terminal commands, the file is a narrowing filter, never an approval.

The canonical destination is bound into the plan fingerprint for direct submission (`src/payload/plan-identity.ts`): an endpoint-only change, or a change of the destinations file digest, makes a direct plan stale.

## 2. Request body

The body is produced only by `buildBulkUpsertPayload` in `src/payload/builder.ts` and sent as the plan's exact JSON bytes (never re-serialized; the SHA-256 is re-checked before sending). It is a JSON **array**; field names and order are fixed:

| Field | Type | Value |
|---|---|---|
| `key` | string | The localization key, never normalized or rewritten. |
| `storeId` | integer | From the brand registry. |
| `tenantId` | integer | From the brand registry. |
| `lastModifiedId` | integer | Always `0`. |
| `tag` | array of strings | The selected tags, identical for every record. |
| `values` | array | Exactly `[{ "value": <tr>, "languageCode": "tr" }, { "value": <en>, "languageCode": "en" }]`, in that order. |

Illustrative record (fictional key, never submitted):

```json
[
  {
    "key": "productDetailDiscover",
    "storeId": 1,
    "tenantId": 1,
    "lastModifiedId": 0,
    "tag": ["atlas"],
    "values": [
      { "value": "Keşfet", "languageCode": "tr" },
      { "value": "Discover", "languageCode": "en" }
    ]
  }
]
```

Generation rules:

- One record per logical entry × selected brand; entries in input order, brands in registry order regardless of selection order. Records = keys × brands; language values = records × 2.
- Export text = `JSON.stringify(payload, null, 2)`: UTF-8, no wrapper, no trailing newline; its SHA-256 is the payload identity.
- Rejected with reasons (never repaired or truncated): no entries or brands, unknown brand, invalid tags, empty key, key with surrounding whitespace, control/invisible characters or unpaired surrogates in keys, duplicate logical key, missing/blank `tr` or `en`, values with unpaired surrogates or control characters other than tab/line breaks, duplicate `(key, tenantId, storeId)`. Duplicate brand IDs and tags are removed and reported.
- Local limits (no API limit is known): 1 000 entries, key ≤ 512 characters, value ≤ 4 000 characters, serialized payload ≤ 4 MiB.
- The builder establishes schema validity only (`validity: { schema: VALID, repositoryCollision: NOT_CHECKED_BY_BUILDER, remoteApi: NOT_CHECKED }`).

### 2.1 Tags (`src/payload/tags.ts`)

- Developer-entered strings; several are allowed. Default selection `["atlas"]`.
- Input text is split on whitespace and commas; surrounding whitespace is trimmed, empty fragments ignored, exact duplicates removed (case-sensitive, reported). Casing, underscores, hyphens and all other characters are preserved.
- Rejected (reported, not repaired): control or invisible-format characters (incl. U+FEFF), a tag containing whitespace or a comma, more than 100 characters, more than 20 tags, input text over 2 000 characters.
- At least one tag is required (a local product rule, not a known API requirement).

## 3. Brands (brand registry) [OWNER]

The five brands below are the complete, authoritative set. No brand may be added, removed or remapped without an owner decision. The runtime values live only in the frozen constant `BRANDS` in `src/brands/registry.ts` (the diagnostic views reuse the same object); `tests/unit/payload-model.test.ts` compares it with this table, so code and document cannot drift.

| Order | Brand ID | Display name | tenantId | storeId |
|---:|---|---|---:|---:|
| 1 | `beymen` | Beymen | 1 | 1 |
| 2 | `beymen-club` | Beymen Club | 1 | 2 |
| 3 | `beymen-beauty` | Beymen Beauty | 1 | 6 |
| 4 | `network` | Network | 2 | 3 |
| 5 | `divarese` | Divarese | 2 | 1 |

"Order" is the display and payload order (the owner's listing order) [PROVISIONAL].

**Identity rules** (REQ-BRAND-001…003):

- Internal identity: `brandId` (unique, stable). API identity: the composite pair `(tenantId, storeId)`.
- **`storeId` alone is never an identifier.** `beymen` and `divarese` both have `storeId = 1`, under tenants `1` and `2`. Any lookup, deduplication, verification or reporting keyed by `storeId` alone is a defect.
- Brands are selected by `brandId` only; `tenantId` and `storeId` are taken from the registry and never accepted as tool input or entered by developers. Mappings are never generated or inferred. The registry is a typed constant in source, not runtime configuration, so neither a config file nor the agent can alter it. There is no default brand.
- Tests enforce: five entries; unique `brandId`s; unique `(tenantId, storeId)` pairs; exact values as above.

**Multi-brand expansion.** Each approved logical key produces exactly one record per selected brand, each with both `tr` and `en` values. Replicating one logical key across brands is intentional and not a duplicate-key error (REQ-KEY-007); duplicate detection applies to `(key, tenantId, storeId)` within the payload and to `key` across different candidates.

| Quantity | Formula |
|---|---|
| Selected brand count | `B` |
| New logical key count | `K` |
| Total request records | `K × B` (REQ-API-005) |
| Total language values | `K × B × 2` |

Examples: `K = 3, B = 1` → 3 records, 6 values. `K = 3, B = 5` → 15 records, 30 values. `B = 0` → submission disabled. These counts are shown in the review (REQ-UI-003).

**Verification granularity.** A logical key counts as created only when its record is verified for **every** selected `(tenantId, storeId)` pair (INV-008); per-brand results are reported individually.

## 4. Semantics

- **Upsert.** `bulkupsert` creates a record or updates an existing remote record with the same `key`, `tenantId` and `storeId`. The owner accepts this; the review states it next to Send Request ("Existing remote keys are updated (upsert)").
- **No remote lookup.** Remote key existence is never checked: every key × tenant/store is reported as `NOT_CHECKED` (`notChecked` in `src/api/remote.ts`). There is no read-back, create-only guarantee or creation attribution. `bulkupsert` is never used as an existence check.
- **Repository-local key protection stays mandatory.** The server still proposes only keys that are new to the repository; a remote upsert never permits rewriting existing source expressions.

## 5. Response and evidence

The success response is parsed only by `analyzeBulkUpsertResponse` in `src/api/bulkupsert-response.ts`, for both direct submissions and pasted manual responses, always against the operation's exact immutable payload:

```json
{
  "data": {
    "upsertedDataList": [
      {
        "key": "…", "storeId": 1, "tenantId": 1, "createTime": "…", "lastModifiedId": 0,
        "tags": ["atlas"],
        "values": [ { "value": "…", "languageCode": "tr", "id": "…" } ],
        "id": "…"
      }
    ]
  },
  "isSuccess": true
}
```

A response **confirms** the payload only if: it is valid UTF-8 JSON; `isSuccess === true`; `data.upsertedDataList` is an array of well-formed records; there is exactly one returned record per expected `key × tenantId × storeId` (order irrelevant) and no unexpected record; per record the `tr` and `en` values equal the payload; and the returned `tags` (when present) equal the requested `tag` set. The request field is `tag`, the response field is `tags`. `id`, value ids, `createTime` (a default date is accepted) and `lastModifiedId` are metadata only; nothing distinguishes created from updated records. This documented success response is sufficient persistence evidence.

Per-record states: `CONFIRMED`, `MISSING_IN_RESPONSE`, `DUPLICATE_IN_RESPONSE`, `VALUE_MISMATCH`, `TAG_MISMATCH`, `LANGUAGE_NOT_RETURNED`. A record returned without one of the requested languages is a coverage limitation (`LANGUAGE_NOT_RETURNED`): never filled in and never followed by another request.

Analysis outcomes: `CONFIRMED` (every record confirmed, none unexpected), `INCOMPLETE` (success response, some records unproven), `NOT_SUCCESS` (`isSuccess: false`), `MALFORMED` (anything else).

## 6. Submission outcomes (`src/api/client.ts`)

Every submission is exactly one attempt (`attempts: 1`, `retryPermitted: false`); nothing is ever resent automatically, even though the API upserts.

| Situation | Classification | Mutation outcome |
|---|---|---|
| 2xx, analysis `CONFIRMED` | `UPSERT_CONFIRMED` | `CONFIRMED` |
| 2xx, analysis `INCOMPLETE` | `INCOMPLETE_RESPONSE` | `PARTIAL` |
| 2xx, `isSuccess: false` | `NOT_SUCCESS` | `UNKNOWN` |
| 2xx, malformed body | `SUCCESS_STATUS_MALFORMED_RESPONSE` | `UNKNOWN` |
| 401/403 (hint: check destination and VPN) | `AUTHENTICATION_OR_AUTHORIZATION_FAILURE` | `UNKNOWN` |
| 429 | `RATE_LIMITED` | `UNKNOWN` |
| 5xx | `SERVER_FAILURE` | `UNKNOWN` |
| other 4xx | `REJECTED` | `UNKNOWN` |
| 3xx (never followed) | `REDIRECT_REJECTED` | `UNKNOWN` |
| response from another URL | `DESTINATION_MISMATCH` | `UNKNOWN` |
| response over `maxResponseBytes` | `RESPONSE_TOO_LARGE` | `UNKNOWN` |
| timeout | `TIMEOUT` | `UNKNOWN` |
| transport failure during/after sending, other status | `UNKNOWN_OUTCOME` | `UNKNOWN` |
| failure provably before sending, or body hash mismatch | `NOT_SENT` | `NOT_SENT` (connectivity errors add a VPN hint) |

`UNKNOWN` means the request may have been applied. No error-response schema is invented: a non-success response never proves that nothing was applied. Operation states follow the outcome: `CONFIRMED` → `DIRECT_RESPONSE_CONFIRMED`, `PARTIAL` → `REMOTE_PARTIAL`, `UNKNOWN` → `REMOTE_OUTCOME_UNKNOWN`, `NOT_SENT` → `BLOCKED`. Only `CONFIRMED` leads to the automatic source replacement; every other outcome leaves source files unchanged. The raw response body is shown as untrusted text only in the browser review (never in MCP tool output) and kept in memory only.

## 7. Direct submission

### 7.1 Gate P1–P8 (`evaluateExecutionGate` in `src/api/contract.ts`)

A payload plan may be offered for direct submission (`READY`) only when every prerequisite is satisfied; otherwise it is `BLOCKED` with reasons:

| ID | Prerequisite |
|---|---|
| P1 | Current authoritative payload plan (not stale, superseded or expired). |
| P2 | Full Git scope, profile, extraction and draft revalidation. |
| P3 | Valid same-session key reservations. |
| P4 | No unresolved repository-local key conflicts (draft `LOCALLY_VALIDATED`). |
| P5 | Owner API contract established: every evidence row marked `requiredForExecution` is `KNOWN_FROM_OWNER`. |
| P6 | Workflow mode `DIRECT_API_SUBMISSION` with an allowlisted destination and authorized transport. |
| P7 | Durable operation records and cross-process lock enabled (`activation.stateDirectory` in the owner config). |
| P8 | Verified request body (rebuilt body hash matches the plan). |

`READY` is not an authorization.

### 7.2 Execution

Direct submission happens only through **Send Request** in the browser review (one-click; `ARCHITECTURE.md` §9, `SECURITY_POLICY.md` §4.3). No MCP tool sends a request. The click consumes a single-use capability bound to the exact reviewed plan (plan ID, fingerprint, body SHA-256), source diff and endpoint; the server then re-checks that binding, runs the preflight (including gate P1–P8 and the replacement prerequisites, so predictable replacement blockers disable Send Request before anything is sent), fully revalidates, and the executor applies the owner activation policy, repository locks, an internal single-use `API_SUBMISSION` authorization and a write-ahead record before sending the exact retained body once. No dialog is shown: the owner decided that the click authorizes the request. Only `src/operation/executor.ts` calls `sendBulkUpsert`. After a `CONFIRMED` outcome the same run replaces the bound source texts automatically (`REPLACEMENT_POLICY.md` §13).

**Payload ledger** (`src/operation/store.ts`): the SHA-256 of every payload body that any operation exported or submitted is recorded in a bounded ledger that outlives operation expiry. A direct submission of bytes already exported (they may have been submitted manually) or submitted is refused, also for a new operation or a superseding plan with an identical body. A full ledger refuses every submission. Each operation can enter submission at most once. The ledger is memory-only and does not survive a restart.

## 8. Manual flow

1. The developer exports the operation's exact JSON (`localization_get_operation_payload`); the operation becomes `EXPORTED`. Export needs no endpoint, connectivity or approval and authorizes nothing. An exported operation is never submitted directly.
2. The developer submits that JSON with an independently authorized client.
3. Optionally, the developer pastes the response into `localization_record_manual_response` (input: `operationId`, `expectedPayloadSha256`, `responseJson` up to 1 000 000 characters). The server sends nothing; it analyses the text with the same parser (§5), refuses responses that are not a success response for this payload or match none of its records, then asks the developer in a host dialog to confirm that they submitted exactly this JSON and that the text is that request's unedited response. Only then is it recorded: `CONFIRMED` → `MANUAL_RESPONSE_CONFIRMED`, `INCOMPLETE` → `REMOTE_PARTIAL`. Recording writes nothing, and no path replaces source after a pasted response.

A pasted response is accepted in states `EXPORTED`, `REMOTE_OUTCOME_UNKNOWN` and `REMOTE_PARTIAL`. It is owner-provided evidence, not an independently authenticated server response.

## 9. Contract evidence and limitations

`API_CONTRACT_EVIDENCE` uses three statuses: `KNOWN_FROM_OWNER`, `NOT_REQUIRED`, `UNKNOWN`.

| Status | Items |
|---|---|
| `KNOWN_FROM_OWNER` (required for execution) | method `POST`; the two headers; body shape; no authentication; `lastModifiedId` 0; developer-entered tags; upsert semantics; plain HTTP for the exact authorized internal destination; success response shape as sufficient evidence |
| `NOT_REQUIRED` | existing-key lookup; remote key uniqueness verification; atomic create-only guarantee; separate read-back; creation attribution to one submission |
| `UNKNOWN` (does not block; limits what a response proves) | error/failure response schema; response shape for a TR + EN request; partial-success behavior; timeout semantics; payload size and record-count limits |

Current limitations:

- **Error responses:** no schema is known; every non-success response is classified conservatively (`UNKNOWN`/`PARTIAL`), never as success.
- **Two-language responses:** the owner example returned only the Turkish value for its record. How the service answers a TR + EN request is unverified; a response missing a language yields `LANGUAGE_NOT_RETURNED` (`PARTIAL`). Two-language responses in tests are synthetic.
- **Partial success:** unknown whether a batch is atomic; incomplete responses are `PARTIAL`, never complete.
- **Timeouts:** a timed-out request may have been applied; the outcome is `UNKNOWN` and is never retried automatically.
- **Limits:** only the local builder limits (§2) apply; the API's own limits are unknown. One request per plan; no batching.
- **Synthetic evidence:** responses produced by test fixtures never establish API behavior.
