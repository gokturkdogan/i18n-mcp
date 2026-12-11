# Production Activation Checklist — Localization MCP

| Field | Value |
|---|---|
| Authority | Single list of what must be true before Send Request is used on real company data. Details stay in the linked documents. |
| Platform | **macOS only** (Apple Silicon verified). Windows and Linux are out of scope; there the server keeps execution disabled. |

The product implements the complete workflow: Git scope → extraction → new keys → TR/EN → review → stores/tags → exact JSON → **one Send Request click** → one POST → record-by-record response verification → **automatic source localization** of exactly the reviewed texts → final result. It is verified with automated tests against **isolated loopback test servers and synthetic repositories only**. Nothing has been sent to a real company host and no company source has been changed.

## Owner decisions in force

- **One click.** Send Request authorizes both the POST of the exact reviewed JSON and, only after a complete verified success response, the automatic localization of the bound source texts. There is no other confirmation, dialog, code or button on this path.
- **Where the click happens.** Send Request runs in the review that the server opens in your default browser (`127.0.0.1`). This works the same for Claude Code in any IDE and for Cursor. A native Cursor review hands its Send Request to that browser review, because no channel inside the IDE can be told apart from the agent. No agent tool can send or write.
- **Accepted local threat model.** Ordinary local-user trust: a compromised OS, a malicious same-user process, a compromised browser or automation that drives the browser is outside the assurance. A click is not cryptographic proof of a human (`SECURITY_POLICY.md`).

## Current status

| Capability | Status |
|---|---|
| Review, edit, store/tag selection, exact JSON, Copy | Ready |
| One-click Send Request (POST once, verify, localize source) | Implemented; **available only after the activation below** |
| Bulkupsert response verification | Implemented for the owner-supplied success shape; the TR+EN response shape is unverified against the real service |
| Pasted-response recording (manual path) | Implemented (host dialog); records only — no source localization follows |
| Claude Code (bundled 2.1.317 / 2.1.341) with the installed package: handshake, 34 tools, `localization` prompt, roots, default-browser launch | Protocol-observed (isolated configuration; not a GUI check) |
| Real IDE GUI behaviour (Cursor Agent, Cursor / VS Code / JetBrains with Claude Code) | Not human-verified yet (`OWNER_ACCEPTANCE.md`) |
| Atlas compatibility | Unverified (deferred) |

## A. One-time activation (macOS)

```bash
node scripts/activation-config.mjs      # prints the commands; writes nothing
```

Run the printed commands once. They create `~/.config/localization-mcp/config.json` with:

```json
{ "activation": { "stateDirectory": "ENABLED", "sourceWriter": "IN_PLACE" } }
```

Then fully restart the IDE or Claude Code session. `localization_health` must report `Execution: one-click Send Request available`.

- [ ] **Local metadata storage:** `stateDirectory: "ENABLED"` stores value-free operation records (identifiers, hashes, relative paths, outcomes; never payload values, source or secrets) and lock files in `~/.config/localization-mcp/state/` (0700/0600).
- [ ] **Writer strategy:** `"IN_PLACE"`. The same file is rewritten, so permissions, group, extended attributes and ACLs are kept. Limits: there is no preimage backup and no rollback. A crash or I/O fault during one file's write can leave that file torn. When several files are planned, a crash between files leaves some localized and some not (`RECOVERY_REQUIRED`). Both are detected and reported, never repaired (§F). `"ATOMIC_SAME_DIRECTORY"` is refused before any change. `"DISABLED"` keeps Send Request off.
- [ ] The config file must be owned by you and not group/world-writable (`chmod 600`); otherwise the policy is ignored and Send Request stays off.
- [ ] `activation.executionHosts` from earlier builds is no longer used (ignored with a warning). No IDE or client name needs to be configured.
- [ ] **Preimage backups:** not implemented; recovery stays inspection-only.
- [ ] Optional: other HTTP destinations only via the owner destinations file (`authorized-destinations.json`, `allowInsecureHttp: true` for plain HTTP).

## B. Real IDE verification

Using `OWNER_ACCEPTANCE.md` (or the longer `MANUAL_SMOKE_TEST.md`), record the IDE and Claude Code versions and the macOS version:

- [ ] The review opens, either natively in Cursor or in the browser. Check entries, automatic validation, stores, tags, Copy JSON and API settings.
- [ ] The browser opens by itself. If it does not, the agent shows a view-only link, which can never send.
- [ ] Send Request shows progress, freezes the review while running, and shows the final API and source result.

## C. Owner-approved real API test (first real request)

The complete plan, with expected bytes and results, is in `OWNER_ACCEPTANCE.md` §B. It needs separate explicit approval.

- [ ] Use a dedicated test key (e.g. `zzActivationTest.smoke.bestSeller`) on one test store, in a synthetic fixture repository, with the VPN connected.
- [ ] One Send Request. Record the real response: complete success, record coverage, and **whether both TR and EN are returned**.
  - If only TR is returned, the response is not complete by design: no source change happens. Record it, and do not change the parser without a decision.
- [ ] Confirm the fixture's source was localized exactly as reviewed and that Git (HEAD, index) is unchanged.
- [ ] Optional: observe a failure response (e.g. an unauthorized destination) to document the error schema.

## D. Atlas (deferred, only when the owner requests it)

Real Vue/Nuxt mechanism recognition, key index, naming/binding rules, real changes, coordinates, unsupported patterns.

## E. Remaining risks accepted by the owner

- **Upsert:** upsert can overwrite an existing remote record with the same key/tenant/store. Repository-local key checks reduce this risk but cannot exclude keys that exist only remotely.
- **API vs. source failures:** API submission and source localization are not one atomic transaction. If the source changes or a write fails after a successful response, the API result stays recorded and nothing is re-sent; the developer finishes or repeats the source change.
- **Repeat ledger:** the accidental-repeat ledger is in memory (a restart forgets exported bytes). It is never bypassed automatically.
- **Unknown API semantics:** error responses, partial success and timeout semantics are unknown. Such outcomes are reported as failed or uncertain, are never retried, and never change the source.

## F. Recovery after an interrupted operation (inspection only)

If the MCP process ends (IDE quit, crash, `kill`) while a Send Request is running, the private state directory keeps a value-free record of that operation and the repository lock it held. The server never guesses about it, and never deletes, steals, expires or replaces the lock. It never resends the request or resumes the source localization.

**What you see:**
- **Review:** Send Request is disabled for that repository: "An earlier Send Request for this repository was interrupted. Nothing is sent until the owner resolves it (localization_inspect_recovery)." The tooltip names the operation.
- **Health:** `localization_health` lists the record under `storedOperations` (`INTERRUPTED`).
- **Other cases:**
  - A lock of a process that still exists is shown as another run in progress (`ACTIVE_IN_OTHER_PROCESS`), however old it is. A living PID may also be a reused one, so it is never treated as abandoned.
  - Unreadable or mismatching evidence is `UNCERTAIN`, and it blocks the same way.

**Owner procedure — inspect first, never delete blindly:**
1. Ask the agent: *"Call localization_inspect_recovery for operation `<id>`"* (the ID is in the tooltip and in health). It reports:
   - the stored record: state, which step was in progress, remote outcome and what that proves;
   - the repository lock: status, owner PID, since, lock file name;
   - each planned file: matches original / matches expected result / matches neither.

   It changes nothing.
2. Make sure the lock really is abandoned. It must say `INTERRUPTED` (the recorded process does not exist on this Mac). Also check that no other IDE or Claude Code session is sending for this repository: `ps -axo pid,command | grep -F dist/index.js`. If it says `ACTIVE_IN_OTHER_PROCESS`, wait for that run to finish instead.
3. Resolve the operation:
   - **`SUBMISSION` in progress:** the remote outcome is **unknown**. The service may or may not have applied the records. Check them in the localization service before sending anything again. The source files were not changed by this operation.
   - **`REPLACEMENT` in progress:** the API had confirmed all records. Compare the planned files (step 1 and `git diff`). Finish or revert the half-done localization by hand; there is no automatic rollback.
   - **`UNCERTAIN`** (unreadable lock or record): inspect `~/.config/localization-mcp/state/locks/` and `…/operations/` by hand. Records hold identifiers, hashes, relative paths and outcomes only, never values or source.
4. Only then delete **exactly** the lock file named in step 1: `~/.config/localization-mcp/<lockFile>`. Keep the operation record as history; health then lists it as `UNRESOLVED_LOCK_RELEASED`. The next Send Request on that repository works again.

Verified with synthetic runs:
- **Process killed while the request was in flight:** exactly one request had left, the source files were unchanged, and the record stayed `SUBMISSION_IN_PROGRESS`.
- **Planted interrupted locks:**
  - Send Request was disabled, even for a capability issued earlier, and nothing was sent.
  - The lock and record stayed byte-identical.
  - After the manual lock removal, sending worked again.
