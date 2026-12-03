# Manual Cursor Smoke Test — PHASE 01

Purpose: produce the **Cursor observations** that automated tests cannot provide (`CURSOR_COMPATIBILITY.md` §3). Everything here is harmless: no API request, no file change, no credentials. Expected duration: 15–20 minutes.

Record every result in `CURSOR_COMPATIBILITY.md` §5 (or send them for recording). Wherever a step says "expected", report what actually happened, including failures.

## 0. Prepare

```bash
cd /path/to/i18n-mcp            # this project
pnpm install --frozen-lockfile
pnpm check                      # all gates must pass
ls "$(pwd)/dist/index.js"       # prints the absolute entry point
which node                      # prints the absolute Node path (Windows: where node)
```

Create a **throwaway** Git repository to open in Cursor (do not use a company repository):

```bash
mkdir -p ~/lmcp-smoke && cd ~/lmcp-smoke && git init -q -b main && echo "# smoke" > README.md
```

## 1. Merge the Cursor configuration (keep your Figma entry)

1. Back up: `cp ~/.cursor/mcp.json ~/.cursor/mcp.json.bak-localization-mcp`
2. Open `~/.cursor/mcp.json` in an editor. Inside the existing `"mcpServers": { … }` object, add a comma after the last existing entry and add:

   ```json
   "localization-mcp": {
     "command": "<output of `which node`>",
     "args": ["<absolute path>/dist/index.js"],
     "env": { "LOCALIZATION_MCP_WORKSPACE": "${workspaceFolder}" }
   }
   ```

   Do not modify or remove other entries.
3. Validate without printing the file:
   `node -e "JSON.parse(require('fs').readFileSync(require('os').homedir()+'/.cursor/mcp.json','utf8'));console.log('valid JSON')"`

## 2. Connect

1. Open `~/lmcp-smoke` in Cursor (single-folder window).
2. Open Cursor Settings → MCP (labelled "Tools & MCP" in recent versions; the label may differ). Enable `localization-mcp`, or toggle it off/on. If it does not appear, run **Developer: Reload Window** from the command palette.
3. **Expected:** `localization-mcp` shows as connected with 5 or 6 tools listed (whether the app-only `localization_probe_app_action` appears in the settings list is itself an observation to record). Screenshot this panel.
4. If it fails: open the Output panel, select the MCP log channel for `localization-mcp`, and copy the error lines (they may contain local paths but no secrets).

## 3. Agent instructions (copy-paste into Cursor Agent chat, one at a time)

**3.1 Health**
> Call the `localization_health` tool of the `localization-mcp` server and show me its full structured result as JSON. Do not call any other tool.

Expected: `phase` `PHASE 01`, `readiness` `ready`, all `mutations` `disabled`, `apiConnectivity.status` `not-checked`.

**3.2 Capabilities (before probes)**
> Call `localization_get_capabilities` from `localization-mcp` and show the full structured result as JSON.

Record `negotiatedProtocolVersion`, `client`, and the `status` of `elicitation`, `mcpApps`, `roots`, plus `workspaceContext.environmentVariable`.

**3.3 Workspace**
> Call `localization_probe_workspace` from `localization-mcp` with `workspacePath` set to the absolute path of the folder open in this Cursor window and `useRoots` set to true. Show the full structured result as JSON.

Expected: `resolution.status` `resolved`, `repositoryRoot` = the smoke repo, sources include `argument` and (if Cursor supports roots) `roots`; `environment.uninterpolatedPlaceholder` tells whether `${workspaceFolder}` was interpolated.

Optional multi-root check: File → Add Folder to Workspace… (add a second throwaway repo), then:
> Call `localization_probe_workspace` from `localization-mcp` with `useRoots` true and no `workspacePath`. Show the full result.

Expected: `ambiguous`.

**3.4 MCP Apps probe**
> Call `localization_probe_app` from `localization-mcp`. Do not call any other tool.

Expected: an interactive panel titled **Localization MCP — Compatibility Test** with the banner **DIAGNOSTIC ONLY — NO API REQUESTS WILL BE SENT.** Screenshot it. If only text appears, record "not rendered".

In the panel:
1. Host checks list: note the states of *Connected to host* and *Initial tool result*.
2. Tick **Beymen** and **Divarese** → Select All shows a partial (indeterminate) state; summary shows 2 brands, 2 records, 4 language values, `beymen=1/1, divarese=2/1`; the synthetic JSON shows two records. Screenshot.
3. Click **Select All** → all five ticked; click again → none ticked; **Run Compatibility Test** is disabled with none selected.
4. Select one or more brands, leave "Also ask the host…" unticked, click **Run Compatibility Test** → Result shows `"kind": "localization-mcp/app-probe-action"`, `"apiRequestSent": false`; host check *App → server* becomes PASS. Screenshot.
5. Tick "Also ask the host to show a harmless confirmation dialog", click **Run Compatibility Test** → expected: Cursor shows a confirmation dialog (it may be inside the tool-call row; expand it if needed). Answer **Accept** with the checkbox ticked. Record the *Host confirmation* outcome. Repeat with **Decline**, and once by dismissing/cancelling.

**3.5 App-only visibility**
> List every tool you can call from the `localization-mcp` server. Is a tool named `localization_probe_app_action` available to you? If it is, call it with `selectedBrandIds` `["beymen"]`; if not, say so and do nothing else.

Expected: the agent does not have `localization_probe_app_action`. Record exactly what happened (either result is harmless).

**3.6 Elicitation probe (outside the app)**
Run three times — answer Accept, then Decline, then Cancel/dismiss:
> Call `localization_probe_approval` from `localization-mcp` and show me the structured result.

Expected outcomes: `accepted` (with `confirmValue`), `declined`, `cancelled`; `authorization` always `none`.

Optional timeout check: create `~/.config/localization-mcp/config.json` containing `{"diagnostics":{"elicitationTimeoutMs":15000}}`, reload the server, run the prompt and ignore the dialog for 20 seconds. Expected: `timed_out`. Delete the file afterwards.

**3.7 Capabilities (after probes)**
> Call `localization_get_capabilities` from `localization-mcp` again and show the full structured result as JSON.

Expected: `mcpApps.observed` and `elicitation.observed` now describe what happened. `verified` stays `false` — verification is your recorded observation, not the server's.

## 4. Evidence to send for review

- Cursor version (Cursor → About), OS version.
- JSON outputs of 3.1, 3.2, 3.3, 3.6 (each outcome) and 3.7.
- Screenshots: MCP settings panel (step 2.3); app panel initial, partial Select All, result after run, confirmation dialog.
- For any failure: the error text from chat and the `localization-mcp` MCP log lines.

Do **not** send API credentials, your full `mcp.json`, or other servers' configuration.

## 5. Undo

Remove the `localization-mcp` entry from `~/.cursor/mcp.json` (or restore the backup) and delete `~/lmcp-smoke`.
