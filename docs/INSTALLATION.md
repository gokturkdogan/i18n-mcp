# Installation — Localization MCP (macOS)

How to install Localization MCP, register it with Cursor or Claude Code, activate one-click sending, upgrade, roll back and uninstall. Activation details, troubleshooting and recovery: [OPERATIONS.md](OPERATIONS.md).

Localization MCP is a local stdio server. There is no Docker image, hosted service, daemon, database, login, API key or extra AI service, and nothing is installed into the frontend repositories you localize: no Skills, rules, commands or MCP files are needed there.

## 1. Quick start

For developers who received a package (`localization-mcp-<version>.tgz`):

1. Check the prerequisites (§2).
2. Install the package into its own directory (§3.2).
3. Register it with your agent: Cursor (§4) and/or Claude Code (§5). The helpers only **print** what to run; they write nothing.
4. Optional, once per Mac: activate one-click sending (§6). Without it you can still review and copy the exact JSON.
5. Restart the IDE and check `localization_health` (§7).
6. In your frontend repository, after writing Turkish static text, run the `localization` prompt (§7).

## 2. Prerequisites

| Item | Requirement |
|---|---|
| Operating system | **macOS only.** Apple Silicon (arm64) is the verified architecture; Intel Macs are not verified. Other operating systems are not supported. |
| Node.js | `>= 22.12.0` (`engines`; checked at startup and by `localization_health`) |
| pnpm | 10.28.2 (`packageManager`). If missing: `corepack enable pnpm` (Corepack ships with Node 22/24) |
| Git | `>= 2.54.0`. Every hardening option must be accepted, otherwise Git tools fail closed (`GIT_UNSUPPORTED`); older versions are refused, never tolerated. Update the Xcode Command Line Tools (System Settings → General → Software Update) or install a current Git yourself; nothing is installed for you. |
| Agent | Cursor Agent (MCP stdio, MCP Apps), or Claude Code (CLI, or the extension bundled with Cursor, VS Code or JetBrains). No extra account, API key, Skill, rule file or extension. |

```bash
sw_vers -productVersion && uname -m   # macOS; arm64 = Apple Silicon
node --version                        # v22.12.0 or newer
git --version                         # 2.54.0 or newer
pnpm --version                        # 10.28.2
```

An IDE started from the Dock does **not** load your shell profile (nvm, `PATH`). The registration therefore uses the absolute Node.js path, and Git must be found on the `PATH` the IDE gives the server; `localization_health` reports exactly which Node and Git the server uses.

## 3. Install

Use one directory per version: upgrades and rollbacks are then a registration change (§8).

### 3.1 From a source checkout (maintainers)

```bash
cd <your checkout of this repository>
pnpm install --frozen-lockfile        # exact lockfile versions
pnpm build                            # or: pnpm check (typecheck + lint + build + all tests)
```

The installation directory is the checkout itself; register `dist/index.js` as in §4/§5.

### 3.2 From a local package (developers)

The package is built from a checkout with `pnpm pack --pack-destination <dir>`; nothing is published to a registry. On the developer's Mac (any directory; spaces and Unicode in the path are fine):

```bash
VERSION=<version>                                                  # e.g. 0.12.0
INSTALL="$HOME/Applications/Localization MCP/$VERSION"
mkdir -p "$INSTALL" && tar -xzf ~/Downloads/localization-mcp-$VERSION.tgz -C "$INSTALL" --strip-components=1
cd "$INSTALL" && pnpm install --prod --frozen-lockfile --ignore-scripts
```

`pnpm install --prod` downloads only the six pinned runtime packages (and their locked dependencies) from your configured npm registry; no development dependency, build or install script runs. The compiled server and the review page are already in the package.

The package contains only `dist/**/*.js`, `package.json`, `pnpm-lock.yaml`, `README.md`, this document, `OPERATIONS.md`, `THIRD_PARTY_NOTICES.md`, the README images, the print-only helpers in `scripts/` and two example files — no sources, tests, source maps, secrets or user paths (AC-115, `tests/integration/package-install.test.ts`). Its `dist/` is byte-identical to the build, so the build ID is the same.

## 4. Register with Cursor

```bash
node "$INSTALL/scripts/cursor-config.mjs"     # prints the entry (stdout) and the expected build ID (stderr); writes nothing
```

The printed entry has this shape (your paths differ — always use the printed ones; `integrations/cursor/mcp.example.json` shows the same shape):

```json
{
  "mcpServers": {
    "localization-mcp": {
      "command": "/ABSOLUTE/PATH/TO/node",
      "args": ["/ABSOLUTE/PATH/TO/INSTALL/dist/index.js"],
      "env": { "LOCALIZATION_MCP_WORKSPACE": "${workspaceFolder}" }
    }
  }
}
```

| Field | Value | Why |
|---|---|---|
| `command` | Absolute path of the Node.js executable (`>= 22.12`) | A Dock-started IDE may not share your terminal's `PATH`; an absolute path also pins the Node version |
| `args` | Absolute path of `dist/index.js` in the installation directory | The compiled stdio entry point |
| `env.LOCALIZATION_MCP_WORKSPACE` | `${workspaceFolder}` | Optional. Whether Cursor interpolates it in a global configuration is unverified. An uninterpolated literal is ignored, never resolved; the Agent can always pass `workspacePath`. Omit it with `--no-workspace-env` |

1. Open `~/.cursor/mcp.json`. **Add only the `"localization-mcp"` key** inside the existing `"mcpServers"` object and keep every other server exactly as it is; never replace the whole file. (If the file does not exist, the printed JSON is the complete file.)
2. Quit Cursor completely (**⌘Q**, not just closing the window) and reopen it.
3. Check health (§7).

A project-level `.cursor/mcp.json` inside a frontend repository is neither required nor recommended. With a global configuration Cursor starts the server with the home directory as working directory; the server never uses its working directory to identify the target repository.

## 5. Register with Claude Code (Cursor, VS Code, JetBrains, terminal)

One user-scope registration serves every Claude Code on the Mac: the CLI and the copies bundled with the Cursor and VS Code extensions.

```bash
node "$INSTALL/scripts/claude-code-config.mjs"           # prints: claude mcp add --scope user localization-mcp -- '<node>' '<entry>'
node "$INSTALL/scripts/claude-code-config.mjs" --json    # prints the claude mcp add-json form
```

1. Run the printed command once. The entry is stored in your user-level Claude Code configuration. It uses no workspace variable: Claude Code reports the open project through MCP roots.
2. **`claude` not on `PATH`?** The IDE extensions bundle their own executable. The helper lists the ones it finds (for example `~/.vscode/extensions/anthropic.claude-code-<version>/resources/native-binary/claude`); run the same command with that full path. The JetBrains plugin runs the `claude` CLI in the IDE terminal, so install the CLI there.
3. Restart the IDE or the Claude Code session. `/mcp` must show `localization-mcp` as connected.
4. **Workspace trust.** Claude Code may list user servers as "Not checked (folder not trusted)" in `claude mcp list` until you have started `claude` once in that folder and accepted the trust prompt.
5. **Managed settings.** Company-managed Claude Code settings (`allowedMcpServers` / `deniedMcpServers`) can block user servers. If `/mcp` does not list `localization-mcp`, ask your administrator to allow a stdio server named `localization-mcp`. The server never changes such policies.

Claude Code does not render MCP Apps, so the review always opens in your default browser (Local Browser Review on `127.0.0.1`).

## 6. One-time activation (enables Send Request)

```bash
node "$INSTALL/scripts/activation-config.mjs"     # prints mkdir/printf/chmod commands; writes nothing
```

Run the printed commands once. They create `~/.config/localization-mcp/config.json` (owner-only, `0600`) with:

```json
{ "activation": { "stateDirectory": "ENABLED", "sourceWriter": "IN_PLACE" } }
```

Restart the IDE or session. What each setting means, the writer's limits and the permission requirements: [OPERATIONS.md](OPERATIONS.md) §A. No IDE or client name has to be configured, and no authentication is configured.

Optional owner files: `~/.config/localization-mcp/config.json` (all settings: `localization-mcp.config.example.json`) and `~/.config/localization-mcp/authorized-destinations.json` (additional API destinations). Copying the JSON needs neither.

## 7. Check and use

1. Run the helper again (`cursor-config.mjs` or `claude-code-config.mjs`) and note the build ID it prints on stderr.
2. Fully restart the IDE or MCP session.
3. Ask the agent: *"Call localization_health."* Expect `Localization MCP <version> — ready`, `Build: <the ID the helper printed> (compiled)`, `34 tools registered`, Node and Git `SUPPORTED`, and **no** `STALE PROCESS` line. After activation it also reports `Execution: one-click Send Request available`.

Daily use, in your frontend repository after writing Turkish static text:

- **Cursor:** type `/` and choose **localization**.
- **Claude Code:** type `/` and choose the `localization` prompt of `localization-mcp` (shown as `/localization-mcp:localization` or `/mcp__localization-mcp__localization`, depending on the version).
- **Any agent:** *"Localize my current Git changes and open the Localization Review."*

The agent proposes keys and English values; the server validates them and opens the review. There you check or edit keys and English (the Turkish text is read-only; untick texts you do not want), tick stores (none is ticked by default), adjust tags (`atlas` is preset), optionally press **Copy** (copies the exact JSON; sends nothing), and press **Send Request once**. The server sends the exact JSON once, checks the response record by record and, only after a complete success, replaces the reviewed texts in your files. Nothing is retried, and Git is never touched: commit as usual. When Send Request is disabled, the line under it says why.

Where the review appears: with activation, always in your default browser; without activation, natively in Cursor (MCP Apps) and in the browser for Claude Code. A link that the agent shows in chat is view-only and can never send.

**Workspace resolution** never uses the server's working directory. Sources are the `workspacePath` tool argument (absolute), `LOCALIZATION_MCP_WORKSPACE` and MCP roots. An uninterpolated `${workspaceFolder}` is ignored (`localization_probe_workspace` shows `uninterpolatedPlaceholder: true`); sources naming different repositories fail with `WORKSPACE_AMBIGUOUS`; relative paths, the home directory and `/` are refused; several roots without an explicit source are never resolved by picking one. If you see the placeholder, remove the `env` block and let the agent pass `workspacePath` — the `localization` prompt does that when needed.

**Capabilities.** `localization_get_capabilities` reports only what the client advertised or what the server observed; it never marks a capability verified. Whether the review, its buttons and host dialogs really work in your IDE is confirmed only by using them as described above: the review opens where expected, **Copy** copies the JSON, and Send Request either works or says why it is disabled.

Problems: [OPERATIONS.md](OPERATIONS.md) §G.

## 8. Upgrade and rollback

Updates are manual; there are no automatic updates or update checks.

1. Install the new version into its own directory (§3.2 with the new `VERSION`), or update your checkout and run `pnpm install --frozen-lockfile && pnpm build` (§3.1).
2. Re-run the helper and point the registration at the new directory. Cursor: replace the two paths of the `localization-mcp` entry with the newly printed ones. Claude Code: `claude mcp remove --scope user localization-mcp`, then run the newly printed `add` command.
3. Fully restart the IDE and check health (§7): new version, the newly printed build ID, no stale warning.

**Rollback** is the same procedure with the previous version's directory. Keep the previous directory until the new version is accepted. The owner configuration and state directory (`~/.config/localization-mcp/`) are shared between versions and need no change. Your other MCP servers and your repositories are untouched.

## 9. Uninstall

1. Remove the registration: delete **only** the `"localization-mcp"` key from `~/.cursor/mcp.json`, and/or run `claude mcp remove --scope user localization-mcp`. Restart the IDE.
2. Delete the installation directory (only it), or the source checkout you created.
3. Optional: delete `~/.config/localization-mcp/config.json` and `authorized-destinations.json` if you no longer need them.
4. Optional: `~/.config/localization-mcp/state/` exists only after activation. Inspect it first and never delete unresolved operation records or locks without the owner's review ([OPERATIONS.md](OPERATIONS.md) §F).

Never delete the whole `~/.cursor` directory or `mcp.json`, other MCP entries, or any target repository.
