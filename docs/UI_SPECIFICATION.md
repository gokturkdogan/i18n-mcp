# UI Specification — Localization MCP Review

| Field | Value |
|---|---|
| Document status | PHASE 00 draft. Required sections and behaviors **[OWNER]**; layout and interaction details **[PROVISIONAL]** |
| Last updated | 2026-12-09 (PHASE 09: §2a section I operation status and recovery) |
| Delivery | MCP Apps view (`ui://localization-mcp/review`) where the Cursor host renders it; text fallback otherwise (§6) |

## 1. Principles

- Compact, professional, developer-oriented. No decorative elements, animations or illustrations.
- **Server is the source of truth.** The view never computes payloads, diffs, counts or validation results itself; it renders what `review_get_state` / `review_update_plan` return. This guarantees that what the human sees is exactly what the server will execute.
- No misleading states: nothing is shown as successful until the server reports it; pending and unknown states are visually distinct from success.
- No network access from the view (CSP `connect-src 'none'`); no external fonts or assets.

## 2. Layout (top to bottom)

```
┌ Repository context ───────────────────────────────────────────────┐
│ repo-name · branch feature/x · HEAD a1b2c3d · Scope: working tree │
│ 4 changed files · 3 eligible · 7 candidates (2 manual review)      │
│ Rules: 3 sources (1 ambiguity) · Key index: partial (2 dynamic)    │
├ Target brands ────────────────────────────────────────────────────┤
│ [~] Select all                                                     │
│ [x] Beymen         t1/s1    [ ] Beymen Club  t1/s2                 │
│ [ ] Beymen Beauty  t1/s6    [ ] Network      t2/s3                 │
│ [x] Divarese       t2/s1                                           │
│ 2 brands · 5 keys · 10 records · 20 values                         │
├ Translation review (table) ───────────────────────────────────────┤
├ Request body preview (JSON, copy) ────────────────────────────────┤
├ Code replacement preview (unified diff per file) ─────────────────┤
├ Validation status ────────────────────────────────────────────────┤
├ [ Approve, Bulk Push & Replace ]   plan code 3f9a1c0e7b2d          │
└ Final result (after execution) ───────────────────────────────────┘
```

## 2a. Implemented review (PHASE 07) — authoritative for the current build

The PHASE 07 view `ui://localization-mcp/review` implements the sections below **without** diff preview, execution or a final-result section (PHASE 08+). Where this section and the PHASE 00 target (§2–§6) differ, this section describes the current build; the target remains the long-term design.

**Tools** (MCP_TOOL_CONTRACTS §0g): `localization_open_review` (agent + app) opens a review session from the CURRENT revision of a fully revalidated server-owned translation draft; `localization_update_review` (app; visibility is no security boundary) applies validated changes; `localization_confirm_review` (agent + app) asks the host for the review confirmation. The page embeds no data: it receives the server state as the tool result (native `structuredContent`) or, if a host delivers only text, fetches it by the session marker `[localization-mcp review-session <uuid>]` (one marker required; foreign or missing markers fail closed).

| Section | Contents and behavior |
|---|---|
| A. Repository context | Repository name (basename only — no absolute paths), branch, eligible changed files, boundary and selected occurrence counts, coverage (`COMPLETE`/`PARTIAL`) and warnings (PARTIAL extraction, incomplete key index, remote uniqueness NOT_CHECKED). |
| B. Entries | Per occurrence: candidate ID, path:line:column, component/purpose, **read-only Turkish** (never sent back), editable key and English, status (`LOCALLY_VALIDATED`/`REJECTED`/`UNRESOLVED`/`AWAITING_PROPOSAL`), reasons and review notes. Edits stay local until **Apply edits** (or are discarded); Apply sends only `candidateId`, `key`, `en` with the expected draft revision; the server validates them with the PHASE 05 validator (existing keys, duplicates, reservations, dynamic overlap, naming rules). A selection checkbox per occurrence narrows the review; excluded occurrences are listed and can be re-selected **only** from the review's original boundary; the selection can never be empty. |
| C. Brands | Five registry checkboxes (display name, `tenantId/storeId`) with tri-state **Select All**; no default brand. |
| D. Tags | Default chip `atlas`; input + **Add**/Enter; spaces/commas split; removable chips; rejected fragments listed with reasons (nothing rewritten). |
| E. Payload | Counts (keys × brands = records, language values), the exact server-built JSON (`plan.json`, not truncated, never generated in the view) and **Copy JSON Payload**. Copy and the JSON are withdrawn while any local change, edit or request is pending, so the visible body is always the settled server body. Copy reports success only when the clipboard API or a selection copy actually succeeded; otherwise the read-only text is selected for manual copying. |
| F. Endpoint | Below the JSON: URL input (default endpoint), method `POST`, **Reset to Default**, and status lines distinguishing entered value, syntax, allowlisting, "approved for live execution: no" and blockers. Optional in Manual Export (not part of the plan identity); in Direct API Submission it changes the plan fingerprint, never the body. |
| H. Source replacement preview (PHASE 08) | Server-built replacement plan for the current payload: eligibility, counts, plan ID and fingerprint, per affected file the exact localization-only unified diff in a `<pre>` (text only; existing localized expressions appear as unchanged context), binding/import additions marked as GIT_SCOPE_POLICY §8.4 additions, blocked occurrences with reasons and required edits, coverage restrictions and the execution blockers R1…R7. Withdrawn while any change or request is pending; rebuilt by the server after every change. The **Replace source text (disabled)** button is permanently disabled; a review confirmation never enables it. |
| I. Operation status and recovery (PHASE 09) | Compact lines for the newest operation prepared from one of this review's payload plans: state with an explicit verdict (only `COMPLETED` is a success; unknown, partial, in-progress and recovery states read "NOT a success"), synthetic/historical labels, remote records verified/failed/conflicts/unresolved of expected, source replacement status and file counts, recovery flag and blockers. Actions: **Copy retained JSON** (exact historical payload via `localization_get_operation_payload`; honest clipboard status with a selectable fallback; copying authorizes nothing), **Inspect status**, **Inspect recovery** (read-only details). Responses are shown only for the newest request of the current operation (sequence check). Production API and source write controls stay disabled. |
| G. Workflow and confirmation | Manual Export (primary) vs Direct API Submission (selectable for review, **visibly blocked** with reasons — no transport, BLK-001…007). Review code (derived from the binding digest), **Confirm review in host dialog**, outcome line, agent fallback hint, a permanently disabled source-replacement button, and the seven separated dimensions (structural validity, local key validation, translation semantic review, coverage acknowledgement, remote verification, review confirmation, execution authorization — always `NOT_GRANTED`). |

**Stale reviews (PHASE 08).** When full revalidation fails (source, profile, scope or draft changed), the server marks the review permanently STALE, removes plan, source diff and confirmation and returns `stale.reasons` as state; the page shows a STALE banner and sends no further updates. After two consecutive server errors the page stops automatic refreshes and asks to reopen the review.

**Request discipline.** Every update carries a strictly increasing `requestRevision`; the server rejects stale or replayed revisions, and the view discards results whose session, applied revision or server revision do not match the newest request (counted as "rejected results"). After a server rejection the view keeps the last valid state and refreshes it.

**Confirmation flow** (ARCHITECTURE §6.6): validate fully → freeze (binding digest + review code) → host form elicitation listing the review code, entries, brands, tags, record count, body hash, mode/endpoint and PARTIAL warning → only `accept` with every required box ticked confirms → late/changed reviews and stale evidence are discarded → revalidate → record a review-only confirmation (bounded lifetime). Declined, cancelled, timed-out, aborted, unsupported or unticked answers confirm nothing and are never retried automatically. If the view cannot reach the host dialog, the agent may call `localization_confirm_review` with the IDs shown in the view; the answer still comes only from the host dialog.

**Rendering safety.** All repository-derived strings are assigned as text (`textContent`/`value`); the page contains one inline module script, no external resources, no network APIs and no navigation (UI tests enforce this).

## 3. Sections

### 3.1 Repository context (REQ-WS-007)

Repository name and canonical root (truncated with full path on hover), active branch (or "detached HEAD"), short `HEAD`, scope mode ("Working tree vs HEAD"), changed file count, eligible file count, candidate counts by status, rules status (sources found, inferred vs explicit, ambiguities), key index status (`complete` / `partial` with reasons), API target (`mock` or endpoint ID + environment).

### 3.2 Target brands (REQ-UI-002, REQ-UI-003)

- Five independent checkboxes in registry order, each showing display name and `tenantId/storeId`.
- **Select All** tri-state:

| Selected | Select All state | Click effect |
|---|---|---|
| 0 | unchecked | select all 5 |
| 1–4 | indeterminate (`aria-checked="mixed"`) | select all 5 |
| 5 | checked | clear all |

- Default: none selected (every new session and every page load).
- Summary line: selected brand count, new key count, record count (`K × B`), language value count (`K × B × 2`), and the selected tenant/store pairs.
- Any change calls `review_update_plan`; the view disables approval until the new plan arrives; previous approval is invalid.

### 3.3 Translation review (REQ-UI-004)

One row per candidate (eligible and manual-review; excluded texts in a collapsible "Not included" list with reasons):

| Column | Content |
|---|---|
| Include | Checkbox (eligible only); manual-review rows are not includable. A per-file "exclude file" control excludes all of a changed file's candidates (REQ-GIT-012); exclusion only narrows scope |
| Location | Relative path + line/range (e.g. `src/pdp/AddToCart.tsx:42:12–42:23`) |
| Turkish | Original text, read-only, whitespace made visible on demand |
| English | Editable text field |
| Key | Editable text field |
| Rules | ✓ / ✗ with reason (key pattern, placeholder, formatting) |
| Uniqueness | ✓ / ✗ with collision source (file, definition/usage, other session, remote) |
| Eligibility | eligible / manual-review (reason) |

Edits are validated server-side on blur/submit through `review_update_plan`; invalid values show the server's reason code and block approval.

### 3.3a Tags and workflow (REQ-PAY-001, REQ-PAY-008)

- Tag input below the brands: type one or several tags separated by spaces or commas, press Enter or **Add**; tags appear as removable chips; default chip `atlas` (removable). Rejected fragments are listed with the reason; nothing is rewritten. With no tag the payload is "not ready" (provisional rule).
- Workflow choice: **Manual export** (endpoint unused) or **Direct API submission** (future; disabled until PHASE 06/07 prerequisites are met).

### 3.4 Request body preview (REQ-UI-005)

- Exact JSON body that will be sent, pretty-printed for display; the copy action copies the exact canonical JSON the server will send (provided by the server, not re-serialized by the view).
- Shows endpoint ID, environment and method. Header **names** only; no secret values ever reach the view.
- Empty state when no brand is selected: "Select at least one brand to generate the request body."
- **Copy JSON Payload** copies exactly the server-provided export text (the array itself). The view reports "copied" only when the clipboard API or a selection copy actually succeeded; otherwise it selects the read-only JSON text area for manual copying (host clipboard permissions are unverified; OD-043).
- Counts: logical keys, selected brands, records, language values, tags; labels distinguish schema validity, repository collision status and remote API status.
- **API endpoint** (below the JSON): editable URL field with the exact default, **Reset to Default Endpoint**, and a status line (empty / valid syntax / invalid with reasons · locally allowlisted · approved for live execution: no · HTTP warning). Changing the endpoint never changes the JSON body; in Direct mode it changes the plan fingerprint and invalidates a bound approval.
- Synthetic demonstration of these sections: `localization_open_payload_demo` (PHASE 03.1), with the notice "DIAGNOSTIC ONLY — NO API REQUESTS OR SOURCE MODIFICATIONS." and a permanently disabled submit button.

### 3.5 Code replacement preview (REQ-UI-005)

- Unified diff per file, generated by the server from the exact pre-image and post-image bytes, including any import/hook insertions.
- Line-ending and BOM preservation indicated per file.
- Candidates excluded or blocked show no diff.

### 3.6 Validation status

Checklist with pass / fail / not-applicable and a short reason:

| Check | Pass condition |
|---|---|
| Scope | Snapshot still valid (no HEAD/branch/file changes) |
| Rules | No unresolved ambiguity affecting included candidates |
| Key uniqueness | All included keys pass every uniqueness source; remote check status shown explicitly ("not available" counts as a live-mode blocker) |
| Translations | All included candidates have valid `en` |
| Brands | ≥ 1 selected |
| API readiness | Mock mode, or live mode with all prerequisites (`API_CONTRACT.md` §5.3) |
| Approval channel | Elicitation available in this host |

### 3.7 Approval and execution (REQ-UI-006)

- Primary button label: **Approve, Bulk Push & Replace**. In mock mode, the label is suffixed with "(mock API)" and a persistent banner states that no real API is called.
- Enabled only when every validation check passes and the view holds the current plan hash.
- Click → calls `review_approve_and_execute`; button changes to a non-success "Waiting for confirmation…" state; the host shows the elicitation confirmation; stages are then shown as they are reported (Submitting → Verifying → Replacing).
- Any modification to brands, candidates, translations, keys or a scope change notification resets the view to "needs approval".
- Double submission is prevented in the view (button disabled while in flight) and, authoritatively, on the server (single-use approval).

### 3.8 Final result (REQ-UI-007)

Grouped, with counts:

| Group | Content |
|---|---|
| Verified created records | key × brand (`tenantId/storeId`) |
| Failed records | key × brand + server message |
| Unknown outcome | key × brand + guidance to run recovery |
| Applied replacements | file:range → key |
| Unresolved replacements | file:range + reason (key not verified on all brands, file changed, write failed) |
| Recovery | manifest ID if one was written |

Overall status is exactly one of `Completed`, `Partially completed`, `Recovery required`, `Failed` — never "Success" when any group other than verified/applied is non-empty. A closing note reminds the developer to run their own formatter, linter, type-check and tests.

## 4. Accessibility

Keyboard operable; visible focus; proper labels for all inputs; `aria-checked="mixed"` for Select All; status conveyed by text, not color alone; diff and JSON regions are scrollable with accessible names.

## 5. Theming (REQ-UI-008)

Use host-provided style variables and theme (MCP Apps `useHostStyleVariables` / `useDocumentTheme` or equivalent, pending SDK choice OD-001). Fallback to `prefers-color-scheme`. Both light and dark verified manually in Cursor in PHASE 07.

## 6. Fallback (no MCP Apps rendering) (REQ-UI-009)

> **COR-005:** interactive review is mandatory. The final system must keep brand checkboxes, Select All, translation and key review, validation results, JSON preview, diff preview, explicit execution confirmation and final results. The text fallback below exists for compatibility and diagnostics and does **not** count as completing the interactive review requirement. If native MCP Apps are unreliable in Cursor, a safe interactive alternative (e.g. local browser review, `ARCHITECTURE.md` §6.4) must be proposed for owner approval; the text path is not a silent replacement.

1. `localization_open_review` returns the full review as Markdown: context, candidate table, the JSON body template, unified diffs, validation status.
2. The developer edits translations or keys by instructing the agent, which calls `localization_submit_translations` again (validated as usual); the review is re-rendered.
3. `localization_execute_with_confirmation` opens elicitation forms: brand booleans (none preselected) and, if within the form-size limit, candidate exclusions; then a confirmation dialog with the summary, plan code and the exact JSON body for the selected brands. If the body exceeds the dialog size limit (provisional 8 KiB), text-mode execution is refused and apps mode (or a smaller scope) is required — the human must always see the exact body before approving.
4. If elicitation is unavailable, mutation is disabled and the review is read-only (`ARCHITECTURE.md` §6.3).

The fallback's weaker review experience (summary in dialog, details in chat) is an owner decision (OD-003).

## 7. PHASE 10 note

No UI change. The PHASE 10 end-to-end test (AC-111) drives the production review page's server contract through the official MCP Apps `AppBridge`/`App` pair (native structured result, app-originated updates, Apply, narrowing, brands, tags, endpoint, source diff, confirmation). It is synthetic protocol evidence, not Cursor GUI evidence (BLK-007).

## 8. Activation UI (no redesign)

- Section G "Send to API (POST, host-confirmed)": enabled only when the server reports `directSubmission.enabled` (DIRECT mode, allowlisted destination with authorized transport, owner policy, current plan, no earlier send/export of this payload). Pressing it prepares the operation if needed and calls `localization_execute_api_submission`; the HOST dialog shows endpoint, method, brands, tags, record count, payload hash and the upsert effect.
- Section H "Replace source text (host-confirmed)": enabled only when `sourceReplacement.enabled` (complete confirmed response bound to the current diff, owner writer policy, durable records).
- Section I: "Prepare operation for the current payload", a bounded (1 MB) paste field + "Validate pasted response (host-confirmed)" enabled only when `manualResponse.enabled` (exported payload, no confirmed response yet), and response status lines (expected / confirmed / missing-mismatched / unresolved, outcome, origin).
- The view sends identifiers and expected hashes only; all response- and source-derived text is rendered with `textContent`. Native/fallback delivery, Cursor dialogs and clipboard remain owner-verified items (BLK-007).


## Review confirmation: dynamic key warning (OD-059, 2026-12-10)

When any planned key carries `UNBOUNDED_DYNAMIC_KEY_USAGE`, the host review-confirmation message adds one line "Dynamic keys: N key(s) (…) carry UNBOUNDED_DYNAMIC_KEY_USAGE — … a runtime collision with these new keys cannot be excluded locally. Local validation is not global uniqueness; the API would upsert an existing remote key." The review view already lists the item under the plan's review requirements. No new control, field or layout change.

## 10. Compact layout (owner, 2026-12-10)

- **Bounded areas** (`overflow-y: auto`, `overflow-x: hidden`, thin theme-coloured scrollbars, `max-height` only — small content takes only its own height): B entries `#entries-scroll` 220px; E JSON output `#json` 160px (a read-only text area that grows with its content up to 160px); I API response `#api-response` 160px. To keep the page from growing with the entry count, the H diff files (`#replacement-files`, 220px; diffs wrap instead of scrolling sideways) and the I status/recovery details (`#op-detail`, 160px) are bounded the same way. The retained-JSON area (`#op-json`) uses the JSON-output rule; the pasted-response input is 72–160px. Scroll areas are never nested.
- **Outside the scroll areas:** section headings, the entry count line (`#entries-count`), the JSON record counts, Copy JSON, Apply/Discard, store selection, tags, the API URL, Send, Confirm and Replace.
- **Wrapping:** `overflow-wrap: anywhere` on the page; keys, English values and the endpoint URL are single-line text areas that wrap (Enter adds no line break); JSON and API response use `pre-wrap`. Below 560px each entry is a compact card (checkbox, location and Turkish text; key, English and validation full width); the candidate ID moves to the location tooltip.
- **API response** is shown only after an actual request: a POST the server sent once, or a pasted response the server recorded. It shows the server-validated result (classification, HTTP status, counts, notes and every returned record state) as text — never cut to fit; the area scrolls.
- **Re-renders** keep the entries scroll offset, the focused key/English field and its caret, and the JSON/API scroll offsets. After "Copy retained JSON" the view refreshes the server state (the operation becomes EXPORTED, enabling the pasted-response input).

## 11. Compact everyday review (PHASE 12.1, ADR-097) — supersedes the default-visible structure of §2a/§8/§10

**Visible before a request (single column, compact spacing):** "Localization" + key count (and a short "checking…" or error status) · entries list (scrolls at 220px): selection checkbox, key (editable, wraps), TR (read-only), EN (editable, wraps), a short inline error only after an invalid edit · Stores: Beymen, Beymen Club, Beymen Beauty, Network, Divarese (names only, none selected by default) with one Select all / Clear all toggle · Tags: removable chips (default `atlas`) + compact input (Enter, comma or +) · JSON Output: record count, Copy, exact server JSON (scrolls at 160px) · "API settings" (collapsed: endpoint, Reset, one-line status) · Send Request + one line of plain explanation (e.g. "Sending is turned off in this computer's Localization MCP settings. Copy the JSON instead.").

**Shown only when relevant:** a one-line note "N detected texts could not be localized and are not included" / "Some changed text could not be detected automatically"; the stale banner; API Response (after a submission attempt or a recorded pasted response: plain headline — success only for a complete confirmation; Partial/Unknown/Nothing was sent spelled out — raw response as received with Copy Response, and a collapsed "Server check of each record"); "Replace Static Texts…" (after a complete confirmed response; shows the exact diff, then "Confirm replacement (host dialog)"); "Manual submission" (collapsed: Record export & copy JSON, paste the response, Check response); "Status & recovery" (collapsed, when an operation exists). Build/version, plan and review codes stay in a hidden diagnostics block.

**Behaviour:** key/EN edits are validated by the server automatically after an 800 ms pause or on blur; while any edit is unvalidated the JSON, Copy and Send are withdrawn. Copy is clipboard only (records and authorizes nothing). Send Request: review confirmation (host dialog) → settled unchanged plan → operation → API submission (host dialog); any refusal stops with a plain message. Scroll, focus and caret survive re-renders; §10's bounded-area and no-truncation rules stay in force.
