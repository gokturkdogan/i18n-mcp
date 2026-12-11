# Quick Start — Localization MCP (macOS)

For developers: install once, register once, then use the `localization` prompt in your frontend repository. Details and diagnostics are in `INSTALLATION.md`. You do not need to read the design documents.

## 1. Prerequisites (check once)

```bash
sw_vers -productVersion && uname -m   # macOS; arm64 = Apple Silicon (the verified platform)
node --version                        # v22.12.0 or newer (v24 verified)
git --version                         # 2.54.0 or newer — older Git is refused, never tolerated
pnpm --version                        # 10.28.2; if missing: corepack enable pnpm   (Corepack ships with Node 22/24)
```

- **Git older than 2.54.0:** update the Xcode Command Line Tools (System Settings → General → Software Update) or install a current Git yourself. Nothing is installed for you. After a restart, `localization_health` shows which Git the server found.
- Intel Macs, Windows and Linux are not supported or verified.
- You need no Claude account, API key, extension, Skill or rule file beyond what your IDE already uses.

## 2. Install the package

The owner gives you `localization-mcp-<version>.tgz`. Nothing is published to a registry.

```bash
VERSION=0.12.0
INSTALL="$HOME/Applications/Localization MCP/$VERSION"            # any directory; spaces and Unicode are fine
mkdir -p "$INSTALL" && tar -xzf ~/Downloads/localization-mcp-$VERSION.tgz -C "$INSTALL" --strip-components=1
cd "$INSTALL" && pnpm install --prod --frozen-lockfile --ignore-scripts   # 6 runtime packages from the bundled lockfile
```

The last command downloads the six pinned runtime packages once from your npm registry (public npm unless your machine is configured otherwise). The compiled server and the review page are already in the package: nothing is built, and no frontend is installed separately.

## 3. Register it (pick your agent)

Every helper below **prints** what to run and writes nothing.

**Cursor Agent**

```bash
node "$INSTALL/scripts/cursor-config.mjs"
```

Open `~/.cursor/mcp.json` and add **only** the printed `"localization-mcp"` entry inside `"mcpServers"`. Keep every other server. Quit Cursor with **⌘Q** and reopen it.

**Claude Code** (one registration for Cursor, VS Code, JetBrains and the terminal)

```bash
node "$INSTALL/scripts/claude-code-config.mjs"    # prints: claude mcp add --scope user localization-mcp -- '<node>' '<entry>'
```

Run the printed command once.
- **`claude` not on PATH** (IDE extensions bundle their own copy): run the same command with one of the bundled paths the helper lists.
- **JetBrains:** run it from the IDE terminal with the `claude` CLI.

Then restart the IDE or the Claude Code session. `/mcp` should show `localization-mcp` as connected.

## 4. One-time activation (enables Send Request)

```bash
node "$INSTALL/scripts/activation-config.mjs"     # prints mkdir/printf/chmod commands; run them once
```

This creates `~/.config/localization-mcp/config.json` (owner-only, `0600`) containing `{"activation":{"stateDirectory":"ENABLED","sourceWriter":"IN_PLACE"}}`. Restart the IDE or session.

Without activation you can still review and copy the JSON; Send Request stays off.

## 5. Check

Ask the agent: *"Call localization_health."* Expect:
- `Localization MCP <version> — ready`;
- the build ID that the helper printed;
- `34 tools registered`;
- Node and Git `SUPPORTED`;
- `Execution: one-click Send Request available`;
- **no** `STALE PROCESS` line.

## 6. Use

In your frontend repository, after writing Turkish static text:
- **Cursor:** type `/` and choose **localization**.
- **Claude Code:** type `/` and choose the `localization` prompt of `localization-mcp` (shown as `/localization-mcp:localization` or `/mcp__localization-mcp__localization`, depending on the version).
- **Any agent:** ask in plain language: *"Localize my current Git changes and open the Localization Review."*

The agent proposes keys and English texts. The server validates them, and the review opens in your default browser on `127.0.0.1`. There you:

1. check or edit keys and English (Turkish is the original text and read-only; untick texts you do not want);
2. tick the stores (none is ticked by default) and add tags (`atlas` is preset);
3. optionally press **Copy** (copies the exact JSON; it sends nothing);
4. press **Send Request once**.

The server sends the exact JSON once and checks the response record by record. Only after a complete success does it replace the reviewed texts in your files with the localized expressions. The review then shows `API: …`, `Source: …` and the final result. Nothing is retried. If the response is not a complete success, your files are not changed. Git is never touched: commit as usual.

If Send Request is disabled, the line under it says why. For example, a text that cannot be localized automatically → untick it.

## 7. Troubleshooting

| You see | Do |
|---|---|
| Build in health differs from the helper, or `STALE PROCESS` | Quit the IDE with ⌘Q and reopen it |
| Git `UNSUPPORTED` / `UNAVAILABLE` | Install Git ≥ 2.54.0 (step 1), restart the IDE |
| "… may still be starting" + a view-only link | Wait for the review tab: it can send once it loads (asking again opens no second tab). If none appears, use the link to review and copy |
| "The default browser could not be opened" | Check your default browser; use the view-only link to review and copy |
| "Too many browser reviews are open" | Press **Close review** in old review tabs, or restart the IDE (a tab closed without it frees its place after 20 idle minutes) |
| Send Request disabled: "Another localization run is using this repository" | Wait until the other run (this or another IDE session) finishes |
| "API request not sent … not reachable" | Connect the VPN and ask the agent to open the review again (nothing was sent) |
| Send Request disabled: "An earlier Send Request for this repository was interrupted" | Nothing was sent. Ask the owner, who inspects it (`localization_inspect_recovery`) and follows `PRODUCTION_ACTIVATION.md` §F |
| "Remote outcome unknown" | Nothing is retried and your files are unchanged. Ask the owner to check the remote records before sending again |

## 8. Upgrade, roll back, uninstall

- **Upgrade:** install the new version into its own directory (step 2 with the new `VERSION`). Re-run the helper of step 3: for Cursor, replace the two paths in the entry; for Claude Code, run `claude mcp remove --scope user localization-mcp` and then the printed `add` command. Restart and check the new build ID (step 5).
- **Roll back:** register the previous version's directory again, the same way, and restart.
- **Uninstall:**
  1. Delete only the `"localization-mcp"` entry from `~/.cursor/mcp.json`, and/or run `claude mcp remove --scope user localization-mcp`.
  2. Delete the install directory.
  3. Optionally delete `~/.config/localization-mcp/config.json`. Keep `~/.config/localization-mcp/state/` until the owner has checked it.
