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

If the MCP process ends (IDE quit, crash, `kill`) while a Send Request is running, the private state directory keeps a value-free record of that operation and the repository lock it held. Verified with a synthetic run (process killed while the request was in flight):
- exactly one request had left;
- the source files were unchanged;
- the record stayed `SUBMISSION_IN_PROGRESS`;
- the lock stayed.

A restarted server never guesses. The next Send Request on that repository is refused with `repository lock not acquired (HELD: operation <id>, process NOT_RUNNING) … remove a stale lock manually`, and nothing is sent. Send Request itself still looks enabled until it is clicked. `localization_inspect_recovery` only knows operations of the running process.

Owner procedure:
1. Make sure no IDE or Claude Code session uses the server for that repository. `ps -axo pid,command | grep -F dist/index.js`: the PID in the lock record must not be running.
2. Inspect the records:
   ```bash
   ls -l ~/.config/localization-mcp/state/operations ~/.config/localization-mcp/state/locks
   ```
   Each record holds the operation state, identifiers, hashes and relative paths (no values).
3. State `SUBMISSION_IN_PROGRESS`: the remote outcome is **unknown**. Check the records in the localization service before anything is sent again (an upsert repeats harmlessly only if the values are identical). The source files were not changed.
4. State `REPLACEMENT_IN_PROGRESS` or `RECOVERY_REQUIRED`: the API had confirmed. Compare the planned files with `git diff`. Finish or revert those edits by hand; there is no automatic rollback.
5. Then delete **only** that lock file (`~/.config/localization-mcp/state/locks/<name>.lock`). Keep the operation records as history. The next Send Request works again.

