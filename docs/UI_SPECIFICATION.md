# UI Specification — Localization MCP Review

| Field | Value |
|---|---|
| Document status | PHASE 00 draft. Required sections and behaviors **[OWNER]**; layout and interaction details **[PROVISIONAL]** |
| Last updated | 2026-12-03 |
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
