# Operations — Localization MCP (macOS)

Owner activation, safe execution, troubleshooting and recovery. Installation and IDE registration: [INSTALLATION.md](INSTALLATION.md). Security model: `SECURITY_POLICY.md`; acceptance procedures: `TESTING.md` (both in the source repository).

## Owner decisions in force

- **One click.** Send Request on the exact reviewed plan authorizes both the POST of the exact reviewed JSON and, only after a complete verified success response, the automatic localization of the bound source texts. There is no other confirmation, dialog, code, checkbox or button on this path.
- **Where the click happens.** Send Request runs in the review that the server opens in your default browser (`127.0.0.1`), the same for Cursor and for Claude Code in any IDE. A native Cursor review hands its Send Request to that browser review, because no channel inside the IDE can be told apart from the agent. No agent tool can send or write.
- **Accepted local threat model.** Ordinary local-user trust: a compromised operating system, a malicious same-user process, a compromised browser or automation that drives the browser is outside the assurance. A click is not cryptographic proof of a human.
- **macOS only.** On other operating systems the server keeps execution disabled (fail closed); this is not a supported configuration.

## A. One-time owner activation

```bash
node scripts/activation-config.mjs      # in the installation directory; prints the commands, writes nothing
```

Run the printed commands once. They create `~/.config/localization-mcp/config.json` (directory `0700`, file `0600`) with:

```json
{ "activation": { "stateDirectory": "ENABLED", "sourceWriter": "IN_PLACE" } }
```

Then fully restart the IDE or Claude Code session. `localization_health` must report `Execution: one-click Send Request available`.

- **Local metadata storage:** `stateDirectory: "ENABLED"` stores value-free operation records (identifiers, hashes, relative paths, outcomes; never payload values, source or secrets) and lock files in `~/.config/localization-mcp/state/` (`0700`/`0600`). Execution is refused without it.
- **Writer strategy:** `"IN_PLACE"` rewrites the same file, so permissions, group, extended attributes and ACLs are kept. Its limits are listed in §E. `"ATOMIC_SAME_DIRECTORY"` is refused before any change. `"DISABLED"` keeps Send Request off.
- **File permissions:** the config file must be owned by you and not group- or world-writable; otherwise the policy is ignored and Send Request stays off. The same applies to the destinations file.
- **Destinations:** the compiled-in default endpoint is always authorized. Other HTTP(S) destinations only via the owner destinations file `~/.config/localization-mcp/authorized-destinations.json` (`allowInsecureHttp: true` for plain HTTP). The default endpoint is internal and needs the company VPN.
- **Legacy setting:** `activation.executionHosts` from earlier builds is accepted but ignored with a warning. No IDE or client name needs to be configured.
- **Preimage backups** are not implemented; recovery is inspection only (§F).

Other settings (log level, timeouts, limits) are optional; see `localization-mcp.config.example.json`. An invalid configuration keeps the server up, but every tool except `localization_health` and `localization_get_capabilities` refuses to run until it is fixed or removed.

## B. Request readiness

Send Request is enabled only when all of these hold; otherwise it is disabled and the line under it names the reason:

- the activation policy is valid and the state directory is open (§A);
- the review is current (not STALE, §D) and has a payload plan: at least one entry and one store selected, every edit validated;
- the destination is authorized and the direct-submission gate passes (`API_CONTRACT.md` §7);
- a source diff exists for the plan and every selected occurrence can be localized automatically — if one cannot, untick it to send the rest;
- these exact payload bytes have not already been exported or submitted;
- no other run holds the repository lock and no interrupted run is waiting for inspection (§F).

## C. Safe API execution

- Do not press an enabled Send Request on real data unless you intend to submit it: it posts to the company localization service whenever the service is reachable and then edits the source files. A disconnected VPN is not a safety mechanism.
- The first real request needs separate, explicit owner approval and follows `TESTING.md` Part B (dedicated test key, one store, synthetic or approved repository).
- One click starts one server-owned run: validation → one POST → record-by-record response check → in-place source localization. The run continues if the tab closes; it is never restarted or retried.

| Result shown | Meaning | What to do |
|---|---|---|
| `Localization completed.` | Every record confirmed; the reviewed texts were localized | Review `git diff` and commit as usual |
| "API request not sent … Source files were not changed." | Nothing left the machine (VPN, destination, lock or freshness) | Fix the cause; a new review can be sent |
| "The API response was not a complete success. Source files were not changed." | Partial or unexpected response (`REMOTE_PARTIAL`) | Keep the raw response, check the records in the localization service, report |
| "The API result is uncertain and was not retried. Source files were not changed." | Timeout, HTTP error or unreadable response (`UNKNOWN_REMOTE` / `REMOTE_OUTCOME_UNKNOWN`): the records may or may not exist | Check them in the localization service before any new request |
| "API succeeded; source replacement was blocked. Nothing was re-sent." | The records exist; a file changed meanwhile or could not be written (`API_OK_SOURCE_NOT_CHANGED`) | Make the source edit by hand, or open a new review |
| Recovery required / interrupted | The run stopped between files or the process ended mid-run (`RECOVERY_REQUIRED`) | §F |

## D. Review lifecycle

**Stale review versus incomplete extraction** — two different situations:

- **STALE review.** Every update and every Send Request fully revalidates the evidence (Git scope, source text, repository profile, draft). When that evidence changed — for example you edited a file in the review, staged or reverted a change, or switched branches — the review becomes permanently STALE: the plan and source diff are dropped, the page shows "This review is out of date (the code changed). Ask the agent to open a new review.", and nothing can be sent from it. This is the intended fail-closed behaviour; ask the agent to run the workflow again.
- **PARTIAL extraction.** Some changed text could not be processed automatically (unsupported syntax, ambiguous occurrences, script literals) and is not in the review. The review shows a warning but stays usable; the texts that are in it can be sent. Localize the remaining texts by hand. Separately, if the agent had to leave out texts whose proposals it could not validate, it tells you how many.

If a review is unexpectedly STALE although nothing changed in the repository, record the stale reasons from the agent's `localization_open_browser_review`/`localization_open_review` result and report it: freshness checks are never relaxed to work around it.

**Browser sessions.** The review link carries a single-use, short-lived bootstrap; the page exchanges it once for a tab-scoped session. Sessions expire (absolute and idle limits) and end with **Close review**. At most six browser review sessions run per server process; a tab closed without Close review keeps its place for up to 20 idle minutes. Only the tab the server launched itself can send; a link shown by the agent is view-only. Everything is in memory and ends with the server process.

**Stale server process.** A rebuild or upgrade does not change a running server. Compare the build ID printed by the configuration helper (`node scripts/cursor-config.mjs` or `node scripts/claude-code-config.mjs`, stderr) with `localization_health`; a `WARNING: STALE PROCESS` line or a different build means the IDE still runs the previous process. Quit the IDE completely (⌘Q) and reopen it.

## E. Accepted risks

- **Upsert:** `bulkupsert` can overwrite an existing remote record with the same key, tenant and store. Repository-local key checks reduce this risk but cannot exclude keys that exist only remotely.
- **Not atomic:** API submission and source localization are not one transaction. If the source changes or a write fails after a successful response, the API result stays recorded and nothing is re-sent; the developer finishes the source change.
- **IN_PLACE writer:** there is no preimage backup and no rollback. A crash or I/O fault during one file's write can leave that file torn. When several files are planned, a crash between files leaves some localized and some not (`RECOVERY_REQUIRED`). Both are detected and reported, never repaired.
- **Repeat ledger:** the accidental-repeat ledger of exported bytes is in memory; a restart forgets it. It is never bypassed automatically.
- **Unknown API semantics:** error responses, partial success and timeout semantics of the real service are unknown, and the real two-language success response has not been observed. Such outcomes are reported as failed or uncertain, never retried, and never change the source.

## F. Recovery after an interrupted operation (inspection only)

If the MCP process ends (IDE quit, crash, `kill`) while a Send Request is running, the private state directory keeps a value-free record of that operation and the repository lock it held. The server never guesses about it, and never deletes, steals, expires or replaces the lock. It never resends the request or resumes the source localization.

**What you see:**
- **Review:** Send Request is disabled for that repository: "An earlier Send Request for this repository was interrupted. Nothing is sent until the owner resolves it (localization_inspect_recovery)." The tooltip names the operation.
- **Health:** `localization_health` lists the record under `storedOperations` (`INTERRUPTED`).
- **Other cases:** a lock of a process that still exists is shown as another run in progress (`ACTIVE_IN_OTHER_PROCESS`), however old it is — a living PID may be a reused one, so it is never treated as abandoned. Unreadable or mismatching evidence is `UNCERTAIN` and blocks the same way.

**Owner procedure — inspect first, never delete blindly:**
1. Ask the agent: *"Call localization_inspect_recovery for operation `<id>`"* (the ID is in the tooltip and in health). It reports the stored record (state, the step in progress, the remote outcome and what that proves), the repository lock (status, owner PID, since, lock file name) and, for each planned file, whether it matches the original, the expected result or neither. It changes nothing.
2. Make sure the lock really is abandoned. It must say `INTERRUPTED` (the recorded process does not exist on this Mac). Also check that no other IDE or Claude Code session is sending for this repository: `ps -axo pid,command | grep -F dist/index.js`. If it says `ACTIVE_IN_OTHER_PROCESS`, wait for that run to finish instead.
3. Resolve the operation:
   - **`SUBMISSION` in progress:** the remote outcome is **unknown**. The service may or may not have applied the records. Check them in the localization service before sending anything again. The source files were not changed by this operation.
   - **`REPLACEMENT` in progress:** the API had confirmed all records. Compare the planned files (step 1 and `git diff`). Finish or revert the half-done localization by hand; there is no automatic rollback.
   - **`UNCERTAIN`** (unreadable lock or record): inspect `~/.config/localization-mcp/state/locks/` and `…/operations/` by hand. Records hold identifiers, hashes, relative paths and outcomes only, never values or source.
4. Only then delete **exactly** the lock file named in step 1: `~/.config/localization-mcp/<lockFile>`. Keep the operation record as history; health then lists it as `UNRESOLVED_LOCK_RELEASED`. The next Send Request on that repository works again.

Never delete locks or records you have not inspected, never delete the whole state directory to "unblock" sending, and never resend an operation whose remote outcome is unknown before checking the remote records.

Evidence (synthetic repositories only): automated tests plant interrupted, live and malformed locks and check that Send Request is disabled, nothing is sent, lock and record stay byte-identical, nothing is resumed, and sending works again after the manual lock removal (`tests/integration/operational-hardening.test.ts`, AC-155); a lock holder killed with `SIGKILL` keeps its lock (`tests/integration/state-dir.test.ts`). A server process killed while its request was in flight was exercised in an earlier manual synthetic run (one request sent, source unchanged, record left `SUBMISSION_IN_PROGRESS`); that scenario is not part of the automated suite.

## G. Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| Server red or absent in the IDE's MCP list; no health | Wrong Node path (`command`) or entry (`args`) | Re-run the configuration helper; both paths must be absolute and exist |
| Health build differs from the helper's build, or `WARNING: STALE PROCESS` | The IDE still runs the previous process | Quit the IDE completely (⌘Q) and reopen (§D) |
| `Prerequisites: … Git … UNAVAILABLE` / `UNSUPPORTED` | Git missing on the IDE's `PATH`, or older than 2.54.0 | Install or upgrade Git; restart the IDE. Git tools fail closed until then |
| `unsupported Node.js version` in the MCP log | The registration points to an old Node | Point it to Node ≥ 22.12 (re-run the helper) |
| `WORKSPACE_NOT_SPECIFIED` / uninterpolated placeholder | `${workspaceFolder}` not interpolated and no roots | Let the agent pass `workspacePath`, or remove the `env` block |
| `WORKSPACE_AMBIGUOUS` | Argument and environment/roots disagree | Open the intended repository as the single workspace folder |
| Health `degraded`, configuration invalid | Invalid `config.json` | Fix or remove it |
| `/mcp` in Claude Code does not list `localization-mcp` | Registration missing, folder not trusted, or blocked by managed settings | [INSTALLATION.md](INSTALLATION.md) §5 |
| "… may still be starting" plus a view-only link | The browser had not connected within 4 s (e.g. cold start); not a failure | Wait for the tab: it can send once it loads. Asking again launches no second tab. If no tab appears, use the link to review and copy |
| "The default browser could not be opened" | The OS launcher failed | Check the default browser setting; use the view-only link meanwhile |
| "Too many browser reviews are open" | Six sessions per server process are in use | Press **Close review** in old tabs, or restart the IDE (§D) |
| Send Request disabled: "Another localization run is using this repository" | A run in this or another IDE/Claude Code session holds the repository | Wait until it finishes |
| Send Request disabled: "An earlier Send Request for this repository was interrupted" or "… execution lock needs the owner's inspection" | A previous run ended mid-operation, or the lock evidence is unreadable; nothing was sent | Owner recovery (§F) |
| Review "out of date" | The evidence changed (§D) | Ask the agent to open a new review |
| "API request not sent … not reachable" | VPN disconnected or destination unreachable; nothing was sent | Connect the VPN and ask the agent to open the review again |
| "Remote outcome unknown" | §C | Nothing is retried and your files are unchanged; check the remote records before sending again |

**Inspecting server processes** (never kill blindly):

```bash
ps -axo pid,ppid,lstart,command | grep -F '/dist/index.js' | grep -v grep
```

Each IDE window or session may run its own process; compare the start time with your last build or upgrade. Prefer a full IDE restart. Only if a listed process clearly belongs to this installation (its command contains this installation's `dist/index.js`) and survives an IDE quit, stop exactly that PID with `kill <PID>`. Never kill all Node.js processes, and never kill a process while its Send Request is running. The server's own log lines (stderr, the IDE's MCP output panel) include `server started … buildId … node … nodeExecutable … installDir`.

## H. Disabling one-click sending

Set `"sourceWriter": "DISABLED"` (or remove the `activation` block) in `~/.config/localization-mcp/config.json` and fully restart the IDE. Review, editing and Copy keep working; Send Request stays off. Keep `~/.config/localization-mcp/state/` until any unresolved operation has been inspected (§F).
