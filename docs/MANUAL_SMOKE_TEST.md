# Manual Cursor Retest — PHASE 01.1

Purpose: verify the PHASE 01.1 build in Cursor, prioritising what failed or stayed pending in PHASE 01 (`CURSOR_COMPATIBILITY.md` §3). Everything is harmless: no API request, no file change, no credentials. Duration ≈ 15 minutes. Record results in `CURSOR_COMPATIBILITY.md` §6.

## 0. Rebuild and reconnect (configuration unchanged)

```bash
cd /Users/gokturk.dogan/Desktop/Projects/i18n-mcp
pnpm install --frozen-lockfile
pnpm check                      # expect exit 0
```

Your existing `~/.cursor/mcp.json` entry stays as it is (same `dist/index.js`). **A rebuild is not picked up by already-running server processes.** Quit Cursor completely (⌘Q), confirm no old server remains with `pgrep -fl "i18n-mcp/dist/index.js"` (expect no output), then reopen Cursor. Expected build ID: the output of `node --input-type=module -e "import { computeBuildId } from './dist/build-info.js'; console.log(computeBuildId('dist'))"` run in the project directory; RETEST-01 must show the same ID and no `STALE PROCESS` warning. Open a throwaway repository, e.g. `mkdir -p ~/lmcp-smoke && cd ~/lmcp-smoke && git init -q -b main`, as the only folder of the window.

## RETEST-01 — Health and raw output
> Call `localization_health` from `localization-mcp`. Quote the tool's returned text verbatim, then say whether you received a separate structuredContent object or only text.

Expected: `PHASE 01.1` in the text (proves the new build is running) and a last line `[structuredContent sent separately: …]`. Record whether the agent says it saw structuredContent.

## RETEST-02 — Workspace discovery
> Call `localization_probe_workspace` from `localization-mcp` with `workspacePath` set to the absolute path of the folder open in this window and `useRoots` true. Quote the returned text verbatim.

Record: `Resolution`, the line for each source (`argument`, `environment`, `roots`), and whether the environment line says `unavailable` (placeholder not interpolated) or `valid`. If it is `unavailable`, the server ignores it safely; optional fix: remove the `"env"` block from the `localization-mcp` entry in `~/.cursor/mcp.json`.

## RETEST-03 — Initial application state
> Call `localization_probe_app` from `localization-mcp`. Do not call any other tool.

In the app, record the badges:
- *Native initial tool result*: `STRUCTURED` (spec path) or `TEXT-ONLY` (Cursor stored text) or `NOT-RECEIVED` / `UNEXPECTED`.
- *Fallback state fetch*: `NOT-NEEDED`, `PASS` or `FAIL`.
- *Probe session correlation* and *Application readiness*.
- The status line ends with `state source: native` or `state source: fallback`.

Screenshot the checks list.

## RETEST-04 — Interactive action
1. Tick **Beymen** and **Divarese** → summary: 2 brands, 2 records, 4 language values, `beymen=1/1, divarese=2/1`; Select All shows partial; preview shows 2 records with `tr` and `en`.
2. Click **Run Compatibility Test** → while running, checkboxes are locked; then *App → server* `PASS`; result note says "Valid result for selection [beymen, divarese]".
3. Tick another brand → result note shows `STALE`.
4. Click **Select All** → 5 brands, 5 records, 10 language values; click again → none; **Run** disabled.

Screenshot after step 2 and step 4.

## RETEST-05 — App-only visibility
> List every tool you can call from `localization-mcp`. Are `localization_probe_app_action` or `localization_probe_app_state` available to you? Do not call them.

Record the answer. If they are listed, this confirms the host limitation (no security property depends on it).

## RETEST-06 — App-initiated confirmation
In the app: tick one brand and "Also ask the host to show a harmless confirmation dialog", click **Run**. Record whether a Cursor dialog appears and **where** (in the chat, under which tool row, or nowhere). If it appears, tick the box and Accept. Expected badge: `ACCEPTED`. If nothing appears within 2 minutes, the badge becomes `TIMED_OUT` — record that.

## RETEST-07 — Negative confirmation outcomes
> Call `localization_probe_approval` from `localization-mcp` and quote the returned text.

Run it four times: (a) **Decline**, (b) **Cancel** or close/dismiss the dialog (record which controls actually exist), (c) Accept **without** ticking the box → expected `ACCEPTED_UNCONFIRMED`, (d) optional timeout: create `~/.config/localization-mcp/config.json` with `{"diagnostics":{"elicitationTimeoutMs":15000}}`, reconnect, ignore the dialog for 20 s → `TIMED_OUT`; delete the file and reconnect afterwards. Every outcome text must say it is not an authorization.

## RETEST-08 — Final capability status
> Call `localization_get_capabilities` from `localization-mcp` and quote the returned text verbatim.

## Evidence checklist

- Cursor version and the RETEST-01 text (confirms build).
- RETEST-02 and RETEST-08 texts.
- Screenshots: RETEST-03 checks list, RETEST-04 steps 2 and 4, RETEST-06 dialog (or its absence).
- RETEST-05 answer; RETEST-07 four outcome texts and the dialog controls available.

Do not send credentials, company source code or other servers' configuration.
