# UI Specification — Localization MCP Review

The interactive localization review: a compact, single-column MCP Apps view in which the developer checks keys and English values, picks stores and tags, copies or sends the exact JSON payload and, after a confirmed response, replaces the static source texts.

Implementation: `src/ui/review-html.ts` (markup, CSS), `src/ui/page-shared.ts` (bundle loader, base styles, store helpers), `src/ui/review-view.ts` (runtime), `src/ui/review-logic.ts` (pure state logic), `src/payload/tags.ts`, `src/tools/review.ts` (server-owned review state), `src/tools/execution.ts` (execution tools). Tests: `tests/unit/review-view.test.ts`, `tests/unit/page-shared.test.ts`.

## 1. Principles

- **The server is the source of truth (REQ-UI-010).** The view holds no authoritative state. It renders what the server returns and sends validated changes. This covers entries, validation results, payload, counts, destination assessment, replacement diff, operation status and availability flags.
- **Compact by default (REQ-UI-016).** Before a request the view shows only the heading with the key count, the entries (key, TR, EN, selection), stores, tags, the JSON output with Copy, collapsed API settings and Send Request. Technical detail stays in the tools, in collapsed secondary sections or in a hidden diagnostics block.
- **No misleading states.** A result reads as success only when the server reports complete success. Partial, unknown, in-progress and not-sent outcomes are spelled out.
- **Inert page (REQ-UI-011).** The page embeds no repository data, loads no external resources, makes no network requests and never navigates. Every repository- or response-derived value is rendered as text.

## 2. Delivery

- **Resource.** `ui://localization-mcp/review` (`RESOURCE_MIME_TYPE`, `prefersBorder`). The server builds the HTML once with `buildReviewHtml()` and caches it.
- **Page construction.** The page has one inline module script made of three parts:
  - The official `App` class from `@modelcontextprotocol/ext-apps/app-with-deps`. `transformAppBundle` rewrites its trailing `export{…}` into a local binding and refuses bundles of an unexpected shape.
  - The pure helpers `REVIEW_PAGE_HELPERS` (stores, tags) and `REVIEW_FUNCTIONS` (review logic), inlined via `Function.prototype.toString()`. The unit-tested code is therefore the code the page runs.
  - The runtime `REVIEW_VIEW_SCRIPT`.
- **Review tools.**
  - `localization_open_review` (model, app) opens a session from the current revision of a fully revalidated translation draft and returns the state as `structuredContent`.
  - `localization_update_review` (app) applies validated changes.
  - `localization_confirm_review` (model, app) asks the host for the review confirmation.
  - Visibility is not a security boundary: every call revalidates server-owned state.
- **Initial state.**
  - The view adopts the native tool result's `structuredContent` once it validates as `kind: "localization-mcp/review"`.
  - If the host delivers only text, the view fetches the state with `localization_update_review` (request revision 1, no changes). It finds the session through exactly one `[localization-mcp review-session <uuid>]` marker; no marker or several distinct markers fail closed.
  - If no result arrives within 8 s, the view asks for the review to be reopened.
- **Hosts without MCP Apps (REQ-UI-009).** `localization_open_review` also returns a text summary. It lists the repository and branch, counts, draft status, brands, tags, mode, payload counts and review code, the confirmation status, how to call `localization_confirm_review` (`reviewSessionId`, `planId`, `expectedFingerprint`) and the session marker. The agent can then drive the same server-owned review through the model-visible tools; confirmations still come only from host dialogs. This text path serves compatibility and diagnostics and does not replace the interactive review.

### 2.1 Local Browser Review (REQ-UI-017, REQ-UI-018)

- **When.** The canonical workflow uses the native review when `localization_get_capabilities` reports MCP Apps (advertised or observed). Otherwise it calls `localization_open_browser_review`, which shows the same review in the developer's default browser. It also calls it when the developer says the native review did not appear (`reviewSessionId`). Selection never depends on the client's name.
- **Same page.** `buildBrowserReviewHtml(nonce)` uses the same markup, styles, helpers and view script. The only differences:
  - the inline browser bridge (`src/ui/browser-bridge.ts`) replaces the ext-apps bundle;
  - the inline style and script carry the per-response CSP nonce;
  - a **Close review** link appears in the header;
  - the body class `browser` centres the page with a maximum width of 760 px. The independent scroll areas keep their limits: entries 220 px, JSON and API response 160 px.
- **Connection.** The page reads the single-use link capability from the URL fragment, removes it from the address bar immediately, exchanges it once and loads the server-owned state. A new link opened in the same tab reloads the page.
- **What works.** Editing keys and English (validated automatically), occurrence selection, stores (none preselected, Select all / Clear all), tags, the exact server JSON with Copy, and API settings.
- **What does not.** **Send Request** stays disabled with "Sending from the browser review is not available yet. Copy the JSON instead." The API response, replacement, manual submission and status/recovery sections are not shown. The bridge refuses every tool except the review update.
- **Theme.** The browser's `prefers-color-scheme` (light/dark) applies; there is no host theme.
- **Clipboard.** Copy uses the browser clipboard API on the explicit click (127.0.0.1 is a secure context). If the copy fails, the JSON stays selectable for a manual copy and no success is claimed.
- **Close.** Close review revokes the browser session on the server and replaces the page with a short note. Closing the tab alone is not relied on: sessions also expire after idle time and an absolute lifetime.

## 3. Layout (DOM order)

| # | Element (id) | Visible | Contents |
|---|---|---|---|
| 1 | Heading "Localization" `#entries-count` `#status` | always | "N keys" or "N of M keys"; status "checking…" while anything is pending, or a short error |
| 2 | `#stale` | review STALE | "This review is out of date (the code changed). Ask the agent to open a new review." |
| 3 | `#left-out` | when relevant | "N detected texts could not be localized and are not included." / "Some changed text could not be detected automatically." |
| 4 | Entries `#entries-scroll` | always | Per occurrence: selection checkbox, key (editable, monospace), `TR` (read-only), `EN` (editable), inline error after an invalid edit. Excluded boundary occurrences follow as "Not included". Tooltip `path:line`. "More entries exist than shown." when the server capped the list |
| 5 | Stores `#brands` `#select-all` | always | Five registry brands by display name (tooltip `tenantId`/`storeId`), none selected by default, one Select all / Clear all toggle |
| 6 | Tags `#tags` `#tag-input` `#tag-add` | always | Removable chips (default `atlas`), compact input and `+`. `#tag-message` lists rejected fragments or "Add at least one tag." |
| 7 | JSON Output `#counts` `#copy` `#json` | always | Record count, Copy with status, exact server JSON in a read-only text area |
| 8 | `details#api-settings` | collapsed | Endpoint field, Reset, one status line: "Default URL." / "Authorized URL." / "This URL is not authorized for sending." |
| 9 | Send Request `#direct` `#direct-reasons` `#op-message` | always | Primary button, one explanation line, outcome of the last action |
| 10 | API Response `#api-response-section` | after a request | Headline, raw response + Copy Response, collapsed "Server check of each record (N)" |
| 11 | `#replace-section` | confirmed response | "Replace Static Texts…", diff review, "Confirm replacement (host dialog)" |
| 12 | `details#manual-section` "Manual submission" | settled JSON or pasteable operation | "Record export & copy JSON", paste field, "Check response" |
| 13 | `details#recovery-section` "Status & recovery" | operation exists | Operation lines, "Inspect status", "Inspect recovery", "Copy retained JSON", retained JSON, details |
| 14 | `#diagnostics` | hidden | Page/state build, review code, plan ID and fingerprint, confirmation status, `localization_confirm_review` arguments, separation dimensions, server warnings |

**Bounded areas (REQ-UI-015).**
- These areas scroll internally with `max-height` only, never a fixed height: entries and replacement diff files at 220px; JSON output, API response, server check, operation details and retained JSON at 160px. The paste field is 56–160px and can be resized vertically.
- Scroll areas are never nested, and their scrollbars are thin and theme-coloured. Headings, counts, Copy and the store, tag, URL and Send controls stay outside them.

**Wrapping.** `overflow-wrap: anywhere` prevents horizontal overflow. Keys, EN values and the endpoint are single-line text areas: they wrap, grow with their content and ignore Enter. JSON, responses and diffs use `pre-wrap`. Nothing is truncated to fit.

**Re-renders.** A re-render keeps the entries scroll offset, the focused key or EN field with its caret, and the JSON and response scroll offsets. Entries are rebuilt only when a new server state arrives.

## 4. Interactions

- **Entries.**
  - Turkish is read-only and never sent.
  - Key and EN edits are validated automatically, after an 800 ms pause or on blur. There is no Apply button.
  - A validation request carries only `candidateId`, `key` and `en` per edit, plus the expected draft revision. The server validates them like Agent proposals (`docs/KEY_TRANSLATION_POLICY.md`).
  - A value typed while an earlier one is being validated stays pending; it is never dropped.
  - An invalid edit marks the key field `aria-invalid` and shows one short message, for example "This key already exists in the repository. Choose a different key." Reason codes are in the tooltip.
  - Unticking an entry narrows the review (`keepCandidateIds`). Ticking can restore only occurrences from the original boundary. The selection never becomes empty: "At least one occurrence must stay selected."
- **Stores.** Brands toggle individually or all at once and are kept in registry order. With no store selected there is no payload: "Select at least one store."
- **Tags.**
  - Input is split on whitespace and commas; Enter, comma or `+` adds the tags.
  - Values are never rewritten. Rejected fragments are listed with their reason: control or invisible character, separator, too long, duplicate or too many.
  - Limits: 20 tags of 100 characters each, and 2000 characters of input.
- **JSON and Copy.**
  - The JSON appears only for the settled server state whose selection, tags, mode and endpoint equal what is displayed.
  - While any change, edit or request is pending, JSON, Copy and Send are withdrawn and the placeholder reads "Checking…".
  - Copy is clipboard only: it tries the clipboard API, then a selection copy. It shows "Copied" only when one of them succeeded; otherwise it shows "Not copied — select the text" and selects the text area.
  - Copy records, authorizes and sends nothing.
- **API settings.** The endpoint is plain text; the server evaluates its syntax and allowlisting. It changes the plan identity, never the JSON body. Reset restores the default.
- **Send Request.**
  - The button is enabled only when the JSON is settled and the server reports `directSubmission.enabled`.
  - When the view first becomes ready, it switches the review once to the direct-submission workflow. The body is identical in both workflows.
  - The explanation line says why sending is unavailable, for example:
    - "Sending is turned off in this computer's Localization MCP settings. Copy the JSON instead."
    - "This API URL is not authorized for sending. Reset it in API settings."
    - "This exact payload was already sent or exported; it is never sent twice."

    The server's reasons are in the tooltip.
  - Clicking runs four steps; each step stops with a plain message on refusal:
    1. `localization_confirm_review` opens host dialog 1. Only `accepted` or `already_confirmed` continues; for `unsupported` the message asks the agent to confirm and send.
    2. The view waits up to 10 s for the state to settle. It aborts if the plan ID or fingerprint changed.
    3. `localization_prepare_operation` is called with `planId` and `expectedFingerprint`, plus the replacement plan ID and fingerprint when a diff exists. An existing operation for the current plan is reused.
    4. `localization_execute_api_submission` is called with `operationId` and `expectedPayloadSha256` and opens host dialog 2.

    The two dialogs are never merged or skipped, and nothing is retried.
- **API Response.**
  - Shown only after an actual request: a direct submission that returned `SENT` or `NOT_SENT` with an API result, or a pasted response the server recorded. The result must belong to the current operation.
  - The headline shows success only for a complete confirmation. Otherwise it reads "Partial — NOT complete: …", "Nothing was sent. …" or "Outcome unknown — NOT a success …". The HTTP status is prefixed when known.
  - The raw response is shown exactly as received. Its label gives the byte size, or says why it is not shown: too large, not UTF-8, or no response.
  - The collapsed server check holds the normalized result: classification, status, counts, notes and every record state.
- **Replace Static Texts.**
  - Shown only when the current operation is `DIRECT_RESPONSE_CONFIRMED` or `MANUAL_RESPONSE_CONFIRMED`.
  - The toggle reveals the server-built diff for the settled state:
    - a summary of replacements, files, import/binding additions and blocked occurrences;
    - per file, the path and the exact diff as text. A truncated diff points to `localization_get_source_diff`;
    - "Not replaceable: path:line — detail" lines.
  - "Confirm replacement (host dialog)" is enabled only when the server reports `sourceReplacement.enabled`. It calls `localization_execute_source_replacement` with `operationId`, `replacementPlanId` and `expectedReplacementFingerprint`.
  - When replacement is unavailable, one line explains why: "Replacing source text is turned off in this computer's settings." (owner writer or state-directory policy) or "Not available: the code or the review changed." The full prerequisite reason (R1–R6, `src/replace/prerequisites.ts`) is in the tooltip.
- **Manual submission.**
  - "Record export & copy JSON" prepares the operation, then retrieves and copies the retained JSON (`localization_get_operation_payload`). Retrieval marks the operation exported, so these bytes are never submitted directly afterwards. The view then refreshes.
  - The paste field accepts up to 1,000,000 characters.
  - "Check response" is enabled when the server reports `manualResponse.enabled`: the operation is exported, partial or unknown. It calls `localization_record_manual_response` with `operationId`, `expectedPayloadSha256` and the text, which opens a host dialog.
- **Status & recovery.**
  - Lines for the newest operation prepared from this review's plans:
    - state with a verdict: only `COMPLETED` and confirmed responses read as success; unknown, partial, in-progress and recovery states read "NOT a success"; operations for an earlier payload are labelled historical;
    - response counts and origin;
    - replacement counts;
    - blockers.
  - Actions:
    - "Inspect status" calls `localization_get_operation_status`.
    - "Inspect recovery" calls `localization_inspect_recovery` (read-only).
    - "Copy retained JSON" uses an honest clipboard status with a selectable fallback.
  - Only the newest response for the same operation is shown.

## 5. State and revision model

- **Transitions and validation.** Every view transition goes through `reduceReview`. Every server snapshot passes `validateReviewState`; unknown shapes and foreign sessions are rejected.
- **Update requests.**
  - Local changes (selection, brands, tags, endpoint, mode, queued edits) are debounced for 400 ms and sent as one `localization_update_review` request with `requestRevision` = last sent + 1.
  - Only one request is in flight at a time.
  - The server applies only revisions newer than the last one it saw; stale or replayed requests are never applied.
- **Discarded results.** The view discards a result that is not for the request in flight, has a mismatched `appliedRequestRevision` or has an older `serverRevision`.
- **What the view sends.** It never sends Turkish values, paths, payloads or approval fields. Execution calls carry identifiers and expected hashes only.
- **Errors.** After a rejection or failure the previous state stays displayed and the view refreshes once. A second consecutive error stops automatic refreshes and asks for the review to be reopened.
- **Stale reviews.** When full revalidation fails because the source, profile, scope or draft changed, the server marks the review permanently STALE. It removes the plan, diff and confirmation and reports `stale.reasons`. The view shows the banner and sends no further updates.
- **Invalidation and refresh.** Any change, including an endpoint-only change, invalidates an earlier review confirmation. After every execution action or confirmation result the view refetches the authoritative state.

## 6. Host dialogs

All confirmations are host form elicitations (`src/review/confirmation.ts`, `src/tools/execution.ts`):
- Only `accept` with every required box ticked counts. A declined, cancelled, timed-out, unsupported or unticked answer confirms nothing.
- Nothing is retried automatically.
- No tool accepts an answer or approval as input.

| Dialog (tool) | Shows | Required boxes | Effect |
|---|---|---|---|
| Review confirmation (`localization_confirm_review`) | Review code, repository/branch, entries (key: TR → EN, first 12), brands with tenant/store, tags, records, body hash prefix, mode and endpoint (not sent here), source-diff summary, PARTIAL warning, dynamic-key risk, upsert notice | Reviewed exactly this plan; reviewed English and key names; PARTIAL acknowledgement when applicable | Review-only (`executionAuthorization: NOT_GRANTED`), bound to the frozen plan's binding digest, in memory, expiring (default 15 min); an answer for a review that changed meanwhile is discarded |
| API submission (`localization_execute_api_submission`) | `POST` endpoint, headers, brands, tags, records, payload SHA-256, upsert effect, sent exactly once, dynamic-key risk | Send exactly this JSON once; existing remote records are updated (upsert) | One attempt, never retried |
| Pasted response (`localization_record_manual_response`) | Operation, payload hash, records, brands, tags, confirmed/missing/mismatched counts | Submitted exactly this exported JSON; the text is that request's response | Records the response; sends nothing |
| Source replacement (`localization_execute_source_replacement`) | Diff ID, fingerprint, counts and files, associated payload and response, writer policy | Apply exactly this diff now; accept the writer policy | In-place write per file; no automatic rollback |

A review confirmation never authorizes an API request or a source write. Each execution step needs its own dialog, full revalidation and the owner activation policy (`docs/PRODUCTION_ACTIVATION.md`).

## 7. Rendering security

- **Text only.** Repository- and response-derived strings are assigned only through `textContent` or input `value`. The view code contains no `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval` or `new Function`. Server values written into the HTML (version, build ID, notice) are HTML-escaped.
- **Nothing external.** The page has exactly one `<script>`, with no `src`, no external `<link>` and no `<iframe>`. The inlined bundle escapes `</script` and `<!--`.
- **No network or navigation.** The view code uses no `fetch`, `XMLHttpRequest`, `WebSocket`, `sendBeacon`, `EventSource`, dynamic `import()`, `window.open` or `location` navigation.
- **No company hostname.** The page contains none; the default endpoint arrives as server state.

## 8. Theming and accessibility

- **Themes (REQ-UI-008).** Light and dark palettes are CSS variables that follow `prefers-color-scheme`. A host context `theme` of `"light"` or `"dark"` overrides them via `data-theme` on the document root.
- **Accessible names.** Every input and action has an accessible name, from `aria-label` or visible text. Include checkboxes and key/EN fields are named after their Turkish text.
- **Live regions.** Status, tags, copy status and action messages are `aria-live="polite"`. The stale banner is `role="alert"`, and invalid key fields carry `aria-invalid="true"`.
- **Native controls.** Status is conveyed by text, not colour alone. Controls are native buttons, checkboxes and text areas, so they are keyboard operable.
