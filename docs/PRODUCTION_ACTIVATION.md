# Production Activation Checklist — Localization MCP

| Field | Value |
|---|---|
| Authority | Single authoritative list of what must be true before API submission and source replacement are used on real company data. Details stay in the linked documents. |

The activation candidate implements the complete workflow: Git scope → extraction → new keys → TR/EN → review → brands/tags → exact JSON → **host-confirmed POST** → bulkupsert response validation → **separately host-confirmed source replacement** → retained JSON. It is verified with automated tests against **isolated loopback test servers and synthetic repositories only**. Nothing has been sent to a real Beymen host, and no company source has been changed.

## Current status

| Capability | Status |
|---|---|
| Manual JSON export, diff preview, pasted-response validation | Implemented; ready for daily use after the Cursor smoke test |
| Direct API submission (host-confirmed, once) | Implemented; **available only after the owner enables `activation.stateDirectory`**; first real use = owner-approved real API test below |
| Bulkupsert response validation | Implemented for the owner-supplied success shape; TR+EN response shape unverified against the real service |
| Source replacement (host-confirmed, once) | Implemented; **available only after the owner chooses `activation.sourceWriter`** (and enables the state directory) |
| Actual Cursor host behaviour (dialogs, app buttons, clipboard) | Unverified |
| Atlas compatibility | Unverified (deferred) |

## A. Owner decisions (in `~/.config/localization-mcp/config.json`, never via the Agent)

```json
{ "activation": { "stateDirectory": "ENABLED", "sourceWriter": "IN_PLACE", "executionHosts": ["<client name>"] } }
```

- [ ] **Execution hosts:** `executionHosts` lists the exact MCP `client.name` values (as reported by `localization_get_capabilities` in that IDE) that may send or replace. It is empty by default, so nothing executes. A listed client must also advertise MCP Apps and form elicitation. Claude Code never qualifies (no MCP Apps; its dialog answers can come from hooks). Client identity is self-reported: list only hosts you trust on this machine.

- [ ] **Local metadata storage:** `stateDirectory: "ENABLED"` accepts storing value-free operation records (identifiers, hashes, relative paths, outcomes — never payload values, source or secrets) and lock files in `~/.config/localization-mcp/state/` (0700/0600). Required for direct submission and source replacement.
- [ ] **Writer strategy:** `"IN_PLACE"` (the same file is rewritten, so permissions, group, extended attributes and ACLs are kept, a crash during one file's write can leave that file torn — detected, reported, never repaired). `"ATOMIC_SAME_DIRECTORY"` is accepted by the schema but **every replacement is refused before any change** (it would silently discard metadata the server cannot inspect). Leave `"DISABLED"` to keep source writes off.
- [ ] The config file must be owned by you and not group/world-writable (`chmod 600`); otherwise the policy is ignored and execution stays DISABLED.
- [ ] **Preimage backups:** not authorized and not implemented; recovery stays inspection-only.
- [ ] Optional: other HTTP destinations only via the owner destinations file (`authorized-destinations.json`, `allowInsecureHttp: true` for plain HTTP).

Restart Cursor after editing; `localization_health` shows the policy.

## B. Actual Cursor host verification

Using `MANUAL_SMOKE_TEST.md` (record the Cursor version and OS):
- [ ] Review renders (native or fallback); entries, automatic validation, stores, tags, Copy JSON, API settings, Send Request.
- [ ] Host dialogs for review confirmation, **POST** and **source replacement**: Accept, Decline, Cancel each behave as documented; nothing is sent or written without Accept.
- [ ] Agent-mediated fallback when app-originated dialogs fail.

## C. Owner-approved real API test (first real request)

- [ ] A dedicated test key (e.g. `zzActivationTest.smoke.check`) on one selected test store, exact JSON and destination shown before sending, VPN connected.
- [ ] Observe the real response: complete success, record coverage, and **whether the response returns both TR and EN**. If only TR is returned, the operation is PARTIAL by design (coverage limitation) — record it; do not change the parser without a decision.
- [ ] Observe a failure response (optional, e.g. wrong destination) to document the error schema.

## D. Source replacement first on a synthetic fixture

- [ ] Replace on the synthetic fixture (`MANUAL_SMOKE_TEST.md`) with the chosen writer; confirm existing localization expressions and unrelated bytes are unchanged.

## E. Atlas (— deferred, only when the owner requests it)

Real Vue/Nuxt mechanism recognition, key index, naming/binding rules, real changes, coordinates, unsupported patterns.

## F. Remaining risks accepted by the activation decisions

- Upsert can overwrite an existing remote record with the same key/tenant/store; repository-local key checks reduce but cannot exclude keys that exist only remotely.
- The accidental-repeat ledger is in memory (a restart forgets exported bytes); upsert makes a repeated identical body idempotent in effect, but never automatic.
- Error responses, partial success and timeout semantics are unknown: such outcomes stay UNKNOWN/PARTIAL and block replacement.
