# Production Activation Checklist — Localization MCP

| Field | Value |
|---|---|
| Last updated | 2026-12-09 (PHASE 11, v0.11.0) |
| Authority | Single authoritative list of what must be true before API submission and source replacement may be enabled. Details stay in the linked documents. |

**Technical phase completion is not production activation.** PHASE 00–11 deliver a locally installable server whose **manual JSON export** and **source diff preview** work today. Optional API submission, remote verification and scoped source replacement are required final product capabilities; they exist only as guarded foundations exercised by synthetic tests and stay **disabled** until every applicable item below is closed with real evidence and an explicit owner decision. Nothing here is enabled by configuration, environment variables or tool inputs.

## Current capability status

| Capability | Status |
|---|---|
| Local installation (source checkout or local package) | Ready — verified with the official SDK client, not in the Cursor GUI |
| Git scope → extraction → keys/English → review → exact JSON export | Ready for daily use (manual export) — Cursor GUI verification by the owner pending (A) |
| Source diff preview | Ready (read-only) — Cursor GUI pending (A) |
| Atlas compatibility | Not verified (B, BLK-008d deferred) |
| API submission | Disabled — B/C/D/F open |
| Remote verification | Disabled — C/F open (no read-back, no attribution) |
| Source replacement | Disabled — A/E open (+ remote verification) |

## A. Actual Cursor host verification (BLK-007)

Record results in `CURSOR_COMPATIBILITY.md` (owner-observed, with Cursor version and OS) using `MANUAL_SMOKE_TEST.md` (top section):

- [ ] MCP Apps review renders; native structured state or the text-marker fallback (which one) is delivered.
- [ ] Checkbox, Select All, tag chip add/remove, Apply, narrowing work by mouse and keyboard.
- [ ] Clipboard: which copy mechanism worked (or the page's honest "not available" message).
- [ ] Source diff section displays the exact diff.
- [ ] App-originated host confirmation dialog appears; **Accept, Decline and Cancel/close** each give the documented result; no automatic retry.
- [ ] If app-originated dialogs fail: the Agent-mediated fallback (`localization_confirm_review` from the Agent) works and the dialog is still the host's own (ADR-070).
- [ ] App-only tool visibility behaviour recorded (never a security boundary, ADR-037).

## B. Actual Atlas verification (BLK-008d — deferred by the owner; do not inspect Atlas before it is scheduled)

- [ ] vue-i18n / @nuxtjs/i18n mechanism recognized in the real profile.
- [ ] Existing key index coverage (incl. API-loaded messages: remote NOT_CHECKED) and dynamic key patterns.
- [ ] Actual applicable naming and binding rules (OD-053 behaviour on the real rule files).
- [ ] Real uncommitted Vue changes: candidates, exclusions and coverage reasons as expected.
- [ ] Source coordinates and source diffs exact on real files (BOM/CRLF/indentation).
- [ ] Remaining unsupported patterns listed and accepted.

## C. Real API contract (BLK-001…BLK-006, OD-040, OD-056)

The owner evidence checklist is `API_CONTRACT.md` §8 (not duplicated here). Every item needs real documentation or test-environment evidence from the API team:

- [ ] Authentication scheme and secret delivery (BLK-004).
- [ ] Create-only behaviour or conditional create; what happens when a key exists (BLK-001).
- [ ] Existing-key lookup endpoint (exact request/response) and the actual **uniqueness scope** (key alone? key × tenant? key × tenant × store?) (BLK-002).
- [ ] Atomic conflict protection under concurrent creators (BLK-001).
- [ ] Read-back of created records with values (BLK-002).
- [ ] **Creation attribution** to one specific submission (server receipt or client correlation id) (OD-056, ADR-079).
- [ ] Exact request and success/failure/partial response schemas incl. per-record results (BLK-003).
- [ ] Partial-success semantics; idempotency; timeout semantics (whether a timed-out request may still apply).
- [ ] `lastModifiedId` meaning (BLK-006, provisional `1`).
- [ ] Tag rules (OD-040).
- [ ] Plain-HTTP internal endpoint approval or HTTPS (BLK-005); authorized destinations (owner destinations file, OD-041).

No endpoint, field or response property may be invented to close an item; synthetic tests never count.

## D. Live transport (OD-051 — not implemented)

Minimum future work after C is closed: one reviewed transport module (built-in `node:http(s)`, pinned DNS resolution, no redirects, no proxy, response size/time bounds) injected into the existing `src/api/client.ts` (one attempt, no retry, conservative classification); the static no-network guard narrowed to exactly that module; a production caller gated by P1…P9 (`API_CONTRACT.md` §11) with a single-use `API_SUBMISSION` authorization bound to the exact plan and destination; owner approval of the transport.

## E. Production writer and recovery (OD-016, OD-052, OD-055, BLK-009)

- [ ] **OD-016:** authorize activation of the private state directory (`~/.config/localization-mcp/state/`) for company operation metadata (hashes, identifiers, outcomes — never values or source) and the retention policy.
- [ ] **OD-052:** production writer and crash-safety policy (recommendation ADR-086: in-place + write-ahead records + bounded preimage backup outside the repository).
- [ ] **OD-055:** authorize (or reject) a bounded, owner-only preimage backup.
- [ ] **BLK-009:** wire durable write-ahead records, the payload ledger and cross-process locks (ADR-083 foundation) into the production lifecycle; stale-lock procedure (manual, after inspection).
- [ ] Production replacement gate R1…R7 (`REPLACEMENT_POLICY.md` §9) satisfiable only by real evidence.

## F. Duplicate submission and attribution

- Receipt-bound creation evidence (ADR-079) and the identical-body payload ledger (ADR-080) prevent replaying **the same bytes** within one server process. They do **not** establish remote safety: changing tags, translations, brands or any other body field produces different bytes that the ledger does not relate to earlier submissions of the same keys.
- [ ] Before activation: verify protection against **overlapping keys** under the established API uniqueness scope (C), across MCP processes and after interrupted operations (BLK-009), using the API's own conflict semantics — never a local heuristic.
- No execution bypass exists or may be added (no force flag, environment switch or tool input).

## Activation procedure (when everything above is closed)

A separate, owner-approved activation phase with its own test plan; live calls only against the approved test environment; production remains disabled until the owner records the decision in `PHASE_STATUS.md`.
