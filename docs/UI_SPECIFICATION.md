# UI Specification — Localization MCP Review

The interactive localization review is one compact, single-column page, shown natively as an MCP Apps view or in the developer's browser as the Local Browser Review. In it the developer checks keys and English values, picks stores and tags, and copies the exact JSON payload. One click on **Send Request** sends that JSON once and, after a complete verified response, localizes the corresponding static source texts automatically. Sending happens only in the browser review; the native view hands the same review over to it.

Implementation:
- `src/ui/review-html.ts`: markup and CSS.
- `src/ui/page-shared.ts`: bundle loader, base styles, store helpers.
- `src/ui/review-view.ts`: runtime.
- `src/ui/review-logic.ts`: pure state logic.
- `src/ui/browser-bridge.ts`: the browser bridge.
- `src/payload/tags.ts`: tags.
- `src/tools/review.ts`: server-owned review state.
- `src/tools/browser-review.ts` and `src/tools/one-click.ts`: browser review and one-click execution.

Tests: `tests/unit/review-view.test.ts`, `tests/unit/page-shared.test.ts`, `tests/unit/browser-bridge.test.ts`, `tests/integration/browser-review.test.ts`, `tests/integration/one-click.test.ts`.

## Screenshots

<table>
  <tr>
    <td align="center" width="25%"><img src="assets/review-demo.gif" alt="Animated walkthrough of the review" width="210"><br><sub><b>Walkthrough</b></sub></td>
    <td align="center" width="25%"><img src="assets/review-light.png" alt="Review, light theme" width="210"><br><sub>Light</sub></td>
    <td align="center" width="25%"><img src="assets/review-dark.png" alt="Review, dark theme" width="210"><br><sub>Dark</sub></td>
    <td align="center" width="25%"><img src="assets/review-api-response.png" alt="Response checked record by record" width="210"><br><sub>Response check</sub></td>
  </tr>
</table>

<sub>Real review page and compiled server on a synthetic repository; the API response shown is a synthetic illustration.</sub>

## 1. Principles

- **The server is the source of truth (REQ-UI-010).** The view holds no authoritative state. It renders what the server returns and sends validated changes. This covers entries, validation results, payload, counts, destination assessment, Send Request availability, execution progress and result, operation status and availability flags.
- **Compact by default (REQ-UI-016).** Before a request the view shows only these: the heading with the key count, the entries (key, TR, EN, selection), stores, tags, the JSON output with Copy, collapsed API settings and Send Request. Technical detail stays in the tools, in collapsed secondary sections or in a hidden diagnostics block.
- **One click (owner decision).** Send Request needs no confirmation dialog, checkbox or second button. The review has no replacement section. Copy JSON stays non-mutating.
- **No misleading states.** A result reads as success only when the server reports complete success. Partial, unknown, in-progress and not-sent outcomes are spelled out.
- **Inert page (REQ-UI-011).** The page embeds no repository data, loads no external resources and never navigates. Every repository- or response-derived value is rendered as text. Only the browser bridge makes requests, and only to its own loopback listener.

## 2. Delivery

- **Resource.** `ui://localization-mcp/review` (`RESOURCE_MIME_TYPE`, `prefersBorder`). The server builds the HTML once with `buildReviewHtml()` and caches it.
- **Page construction.** The page has one inline module script made of three parts:
  - The official `App` class from `@modelcontextprotocol/ext-apps/app-with-deps`, or the browser bridge in the browser review. `transformAppBundle` rewrites the bundle's trailing `export{…}` into a local binding and refuses bundles of an unexpected shape.
  - The pure helpers `REVIEW_PAGE_HELPERS` (stores, tags) and `REVIEW_FUNCTIONS` (review logic), inlined via `Function.prototype.toString()`. The unit-tested code is therefore the code the page runs.
  - The runtime `REVIEW_VIEW_SCRIPT`.
- **Review tools.**
  - `localization_open_review` (model, app) opens a session from the current revision of a fully revalidated translation draft. It returns the state as `structuredContent`.
  - `localization_update_review` (app) applies validated changes.
  - `localization_open_browser_review` (model, app) shows the same review in the browser. The native view's Send Request calls it.
  - `localization_confirm_review` (model, app) is an optional review-only confirmation. The view does not use it.
  - Visibility is not a security boundary: every call revalidates server-owned state.
- **Initial state.**
  - The view adopts the native tool result's `structuredContent` once it validates as `kind: "localization-mcp/review"`.
  - If the host delivers only text, the view fetches the state with `localization_update_review` (request revision 1, no changes). It finds the session through exactly one `[localization-mcp review-session <uuid>]` marker; no marker or several distinct markers fail closed.
  - If no result arrives within 8 s, the view asks for the review to be reopened.
- **Hosts without MCP Apps (REQ-UI-009).** `localization_open_review` also returns a text summary. It lists the repository and branch, counts, draft status, brands, tags, mode, payload counts and review code, the confirmation status and the session marker. The canonical workflow opens the browser review for such hosts. The text path serves compatibility and diagnostics only, and it never sends.

### 2.1 Local Browser Review (REQ-UI-017, REQ-UI-018)

- **When.** The canonical workflow opens the browser review in two cases: when `localization_health` reports `mutations.localizationApi: "one-click"` (sending is enabled on this computer), or when `localization_get_capabilities` does not report MCP Apps (advertised or observed). Otherwise it opens the native review. The native review's Send Request also opens it (`reviewSessionId`), and the agent calls it when the developer says the native review did not appear. Selection never depends on the client's name.
- **Same page.** `buildBrowserReviewHtml(nonce)` uses the same markup, styles, helpers and view script. The only differences:
  - the inline browser bridge (`src/ui/browser-bridge.ts`) replaces the ext-apps bundle;
  - the inline style and script carry the per-response CSP nonce;
  - a **Close review** link appears in the header;
  - the body class `browser` centres the page with a maximum width of 760 px. The independent scroll areas keep their limits: entries 220 px, JSON and API response 160 px;
  - the Manual submission and Status & recovery sections are hidden.
- **Connection.** The page reads the single-use link capability from the URL fragment, removes it from the address bar immediately, exchanges it once and loads the server-owned state. A new link opened in the same tab reloads the page.
- **Send-capable vs view-only.**
  - The browser launched by `localization_open_browser_review` opens a link that never appears in tool output. Its session is **EXECUTE**: Send Request works there.
  - If the launched browser connects only after the tool's 4-second observation window (slow start), the agent says the browser was asked to open the review and may still be starting; the tab that opens is still send-capable, and asking again while that launch is pending launches no second tab.
  - A link that the agent can see (`url`, returned when the launched browser did not connect) opens a **VIEW-ONLY** (REVIEW) session. That session can edit, select and copy, but Send Request stays disabled: "This review link can only view and copy. Ask the agent to open the review again to send."
- **Repository busy or interrupted.** Send Request is disabled when the repository's execution lock is held: "Another localization run is using this repository. Send Request is available again when it finishes." (active run), "An earlier Send Request for this repository was interrupted. Nothing is sent until the owner resolves it (localization_inspect_recovery)." or "This repository's execution lock needs the owner's inspection (localization_inspect_recovery). Nothing is sent." The full reason is in the hint's tooltip.
- **What works.** Editing keys and English (validated automatically), occurrence selection, stores (none preselected, Select all / Clear all), tags, the exact server JSON with Copy, API settings, and Send Request in an EXECUTE session (§4). The bridge forwards only review updates, Send Request and read-only state polls; it refuses every tool call except the review update.
- **Theme.** The browser's `prefers-color-scheme` (light/dark) applies; there is no host theme.
- **Clipboard.** Copy uses the browser clipboard API on the explicit click (127.0.0.1 is a secure context). If the copy fails, the JSON stays selectable for a manual copy and no success is claimed.
- **Close.** Close review revokes the browser session on the server and replaces the page with a short note. A running Send Request continues on the server. Closing the tab alone is not relied on: sessions also expire after idle time and an absolute lifetime.

## 3. Layout (DOM order)

| # | Element (id) | Visible | Contents |
|---|---|---|---|
| 1 | Heading "Localization" `#entries-count` `#status` | always | "N keys" or "N of M keys"; status "checking…" while anything is pending, or a short error. Browser: Close review link |
| 2 | `#stale` | review STALE | "This review is out of date (the code changed). Ask the agent to open a new review." |
| 3 | `#left-out` | when relevant | "N detected texts could not be localized and are not included." / "Some changed text could not be detected automatically." |
| 4 | Entries `#entries-scroll` | always | Per occurrence: selection checkbox, key (editable, monospace), `TR` (read-only), `EN` (editable), inline error after an invalid edit. Excluded boundary occurrences follow as "Not included". Tooltip `path:line`. "More entries exist than shown." when the server capped the list |
| 5 | Stores `#brands` `#select-all` | always | Five registry brands by display name (tooltip `tenantId`/`storeId`), none selected by default, one Select all / Clear all toggle |
| 6 | Tags `#tags` `#tag-input` `#tag-add` | always | Removable chips (default `atlas`), compact input and `+`. `#tag-message` lists rejected fragments or "Add at least one tag." |
| 7 | JSON Output `#counts` `#copy` `#json` | always | Record count, Copy with status, exact server JSON in a read-only text area |
| 8 | `details#api-settings` | collapsed | Endpoint field, Reset, one status line: "Default URL." / "Authorized URL." / "This URL is not authorized for sending." |
| 9 | Send Request `#direct` `#direct-reasons` `#op-message` | always | Primary button; one hint line (availability, hand-off or progress); outcome of the last action |
| 10 | API Response `#api-response-section` | after a run or a recorded pasted response | Final result list `#final-result` ("API: …", "Source: …", final message), raw response + Copy Response, collapsed "Server check of each record (N)" |
| 11 | `details#manual-section` "Manual submission" | native only; settled JSON or pasteable operation | "Record export & copy JSON", paste field, "Check response" |
| 12 | `details#recovery-section` "Status & recovery" | native only; operation exists | Operation lines, "Inspect status", "Inspect recovery", "Copy retained JSON", retained JSON, details |
| 13 | `#diagnostics` | hidden | Page/state build, review code, plan ID and fingerprint, confirmation status, review and plan IDs, separation dimensions, server warnings |

The former replacement section ("Replace Static Texts…", diff review, "Confirm replacement") no longer exists. Source localization is automatic after a complete verified response.

**Bounded areas (REQ-UI-015).**
- These areas scroll internally with `max-height` only, never a fixed height:
  - entries: 220px;
  - JSON output, API response, server check, operation details and retained JSON: 160px.

  The paste field is 56–160px and can be resized vertically.
- Scroll areas are never nested, and their scrollbars are thin and theme-coloured. Headings, counts, Copy and the store, tag, URL and Send controls stay outside them.

**Wrapping.** `overflow-wrap: anywhere` prevents horizontal overflow. Keys, EN values and the endpoint are single-line text areas: they wrap, grow with their content and ignore Enter. JSON and responses use `pre-wrap`. Nothing is truncated to fit.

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
- **Send Request — availability.**
  - The button is enabled only when the JSON is settled, the server reports `directSubmission.enabled` and no run is in progress.
  - The server computes `directSubmission` with the one-click preflight (`docs/MCP_TOOL_CONTRACTS.md` §5.7). In the browser it is also disabled for view-only sessions.
  - When the view first becomes ready, it switches the review once to the direct-submission workflow. The body is identical in both workflows.
  - The hint line when sending is available:
    - browser: "On success, the corresponding source texts will be localized automatically. Existing remote keys are updated (upsert).";
    - native: "Send Request continues in your browser, where one click sends the JSON; on success the source texts are localized automatically."
  - Otherwise the hint line says why sending is unavailable, for example:
    - "N texts cannot be localized automatically. Untick them to send." (blocked occurrences: the source diff is not ELIGIBLE);
    - "Automatic source localization is not available in this computer's settings. Copy the JSON instead.";
    - "Sending is turned off in this computer's Localization MCP settings. Copy the JSON instead.";
    - "This API URL is not authorized for sending. Reset it in API settings.";
    - "This exact payload was already sent or exported; it is never sent twice.";
    - "This review link can only view and copy. Ask the agent to open the review again to send."

    The server's reasons are in the tooltip.
- **Send Request in the browser (EXECUTE session): one click.**
  1. The click posts only the single-use capability that the server issued for exactly the plan on screen (bridge `executeOneClick`). The capability is dropped from the page after use. Nothing else is sent: no IDs, hashes, payload or approval field.
  2. If the server refuses (403 view-only; 409 already used, expired, the plan changed, a run in progress or a preflight reason), `#op-message` shows its message, nothing is sent, and the view refreshes the state once.
  3. If the server accepts (202), the view only polls the read-only state (GET every 750 ms) until `execution.running` is false. Polling never starts or repeats anything.
  4. While the run is in progress:
     - the hint line shows the server's progress message ("Validating localization…", "Sending request…", "Localizing source files…");
     - Send Request is disabled;
     - the inputs are frozen and dimmed (entries, stores, Select all, tag input and `+`, endpoint, Reset, Copy Response);
     - the server refuses review updates (`EXECUTION_IN_PROGRESS`).

  The run belongs to the server. Closing the page does not stop it, and nothing is retried.
- **Send Request in the native review (MCP Apps): hand-off.** The click calls `localization_open_browser_review { reviewSessionId }`. `#op-message` then reads one of these:
  - "Continued in your browser: click Send Request there to send and localize." (the browser connected);
  - "Your browser did not open. Ask the agent to open the review in the browser.";
  - "The review could not be opened in your browser."

  The native view itself never sends.
- **API Response (result).**
  - Shown after a finished run that reached the API or failed (`execution` not running), or after a pasted response the server recorded (native) for the current operation.
  - Final result list `#final-result`:
    - "API: …", the server summary, e.g. "20/20 records successfully upserted.", "API response not complete: 4/6 records confirmed (…)", "Remote outcome unknown (…); not retried." or "API request not sent: …";
    - "Source: …", e.g. "N static text(s) localized across M file(s).", "Source files were not changed.", "Source replacement blocked: …" or "Source replacement incomplete: …; inspect recovery";
    - the final message, coloured only as a secondary cue: "Localization completed." reads as success; everything else is spelled out as not complete.
  - The raw response is shown exactly as received. Its label gives the byte size, or says it is not shown (too large) or that no body was received. Copy Response copies it.
  - The collapsed server check lists each record (`key @ tenant/store: STATE — detail`, at most 500 lines).
  - For a pasted response (native), the headline shows success only for a complete confirmation. Otherwise it reads "Partial — NOT complete: …", "Nothing was sent. …" or "Outcome unknown — NOT a success …". The HTTP status is prefixed when known.
- **Manual submission (native only).**
  - "Record export & copy JSON" prepares the operation, then retrieves and copies the retained JSON (`localization_get_operation_payload`). Retrieval marks the operation exported, so these bytes are never sent by Send Request afterwards. The view then refreshes.
  - The paste field accepts up to 1,000,000 characters.
  - "Check response" is enabled when the server reports `manualResponse.enabled`: the operation is exported, partial or unknown. It calls `localization_record_manual_response` with `operationId`, `expectedPayloadSha256` and the text, which opens a host dialog.
  - A recorded response is evidence only: no source localization follows it.
- **Status & recovery (native only).**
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
- **Discarded results.** The view discards a result that is not for the request in flight, has a mismatched `appliedRequestRevision` or has an older `serverRevision`. A progress poll result (`poll-result`) with an older `serverRevision` is also discarded.
- **What the view sends.** It never sends Turkish values, paths, payloads or approval fields. Send Request carries only the server-issued capability (browser) or the review session ID (native hand-off). The manual path carries identifiers and expected hashes only.
- **Errors.** After a rejection or failure the previous state stays displayed and the view refreshes once. A second consecutive error stops automatic refreshes and asks for the review to be reopened.
- **Stale reviews.** When full revalidation fails because the source, profile, scope or draft changed, the server marks the review permanently STALE. It removes the plan, diff and confirmation and reports `stale.reasons`. The view shows the banner and sends no further updates.
- **Binding and invalidation.**
  - A Send Request capability is bound to the review revision, plan, body hash, source diff and endpoint that were shown. Any later change makes it unusable, and the server issues a new one with the next state.
  - Any change, including an endpoint-only change, also invalidates an earlier review confirmation.
  - After every action the view refetches the authoritative state.

## 6. Host dialogs

Send Request opens **no** dialog: the click on the exact reviewed plan in the send-capable browser review is the authorization (owner decision). The former review-confirmation, API-submission and source-replacement dialogs of Send Request are superseded.

The remaining host form elicitations (`src/review/confirmation.ts`, `src/tools/execution.ts`) neither send nor write:
- Only `accept` with every required box ticked counts. A declined, cancelled, timed-out, unsupported or unticked answer confirms nothing.
- Nothing is retried automatically.
- No tool accepts an answer or approval as input.

| Dialog (tool) | Shows | Required boxes | Effect |
|---|---|---|---|
| Pasted response (`localization_record_manual_response`) | Operation, payload hash, records, brands, tags, confirmed/missing/mismatched counts | Submitted exactly this exported JSON; the text is that request's response | Records the response; sends nothing; no source change |
| Review confirmation (`localization_confirm_review`, optional, not used by the view) | Review code, repository/branch, entries (key: TR → EN, first 12), brands with tenant/store, tags, records, body hash prefix, mode and endpoint (not sent here), source-diff summary, PARTIAL warning, dynamic-key risk, upsert notice | Reviewed exactly this plan; reviewed English and key names; PARTIAL acknowledgement when applicable | Review-only (`executionAuthorization: NOT_GRANTED`), bound to the frozen plan's binding digest, in memory, expiring (default 15 min); an answer for a review that changed meanwhile is discarded |

A review confirmation never authorizes an API request or a source write, and Send Request neither requires nor consumes one. Owner activation policy: `docs/PRODUCTION_ACTIVATION.md`.

## 7. Rendering security

- **Text only.** Repository- and response-derived strings are assigned only through `textContent` or input `value`. The view code contains no `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval` or `new Function`. Server values written into the HTML (version, build ID, notice) are HTML-escaped.
- **Nothing external.** The page has exactly one `<script>`, with no `src`, no external `<link>` and no `<iframe>`. The inlined bundle escapes `</script` and `<!--`.
- **No network or navigation in the view.**
  - The view code uses none of: `fetch`, `XMLHttpRequest`, `WebSocket`, `sendBeacon`, `EventSource`, dynamic `import()`, `window.open` or `location` navigation.
  - In the browser review only the bridge makes requests. They are same-origin calls to the listener's fixed endpoints, with the session token in a custom header, no cookies, no caching, no redirects and no referrer.
- **No company hostname.** The page contains none; the default endpoint arrives as server state.

## 8. Theming and accessibility

- **Themes (REQ-UI-008).** Light and dark palettes are CSS variables that follow `prefers-color-scheme`. A host context `theme` of `"light"` or `"dark"` overrides them via `data-theme` on the document root.
- **Accessible names.** Every input and action has an accessible name, from `aria-label` or visible text. Include checkboxes and key/EN fields are named after their Turkish text.
- **Live regions.** Status, tags, copy status, action messages and the final result are `aria-live="polite"`. The stale banner is `role="alert"`, and invalid key fields carry `aria-invalid="true"`.
- **Native controls.** Status is conveyed by text, not colour alone. Controls are native buttons, checkboxes and text areas, so they are keyboard operable.
