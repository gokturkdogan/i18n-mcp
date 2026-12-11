# Installation, Cursor Configuration, Update and Uninstall — Localization MCP

Short version for developers: `QUICK_START.md`. Owner acceptance: `OWNER_ACCEPTANCE.md`.

Procedure for a developer workstation. Local stdio only: no Docker, cloud hosting, local HTTP server, database, daemon, login, API key or extra AI service.

## 1. Prerequisites

| Item | Requirement |
|---|---|
| macOS | The only supported platform. Verified: Apple Silicon (arm64), macOS 27.2. Intel Macs are not verified; Windows and Linux are out of scope |
| Node.js | `>= 22.12.0` (`engines`; checked at startup and by `localization_health`) |
| pnpm | 10.28.2 (`packageManager`). If missing: `corepack enable pnpm` (Corepack ships with Node 22/24) |
| Git | `>= 2.54.0`. Every hardening option must be accepted, otherwise Git tools fail closed (`GIT_UNSUPPORTED`). Older versions are refused, never tolerated. Apple Git from current Xcode Command Line Tools reports e.g. `2.54.0 (Apple Git-157)`; older Command Line Tools may ship an older Git, so update them or install a current Git yourself (nothing is installed automatically) |
| Agent | Cursor Agent (MCP stdio, MCP Apps), or Claude Code (CLI or the extension bundled with Cursor / VS Code / JetBrains). No extra account, API key, Skill, rule file or extension |
| MCP SDK | `@modelcontextprotocol/server` 2.4.0, `@modelcontextprotocol/ext-apps` 2.0.4 |

Check: `sw_vers -productVersion`, `uname -m` (arm64), `node --version`, `pnpm --version`, `git --version`. The configuration helpers also report Node problems; `localization_health` reports the Node and Git the server actually uses. Cursor started from the Dock does **not** load your shell profile (nvm, PATH): the configuration therefore uses the absolute Node.js path, and Git must be found on the PATH Cursor gives the server — `localization_health` reports exactly which Git it found and whether it is supported.

## 2. Install

### 2a. From a source checkout

```bash
cd ~/Desktop/Projects/i18n-mcp        # wherever this directory lives
pnpm install --frozen-lockfile        # exact lockfile versions
pnpm build                            # or: pnpm check (typecheck + lint + build + all tests)
node scripts/cursor-config.mjs        # prints the Cursor entry; writes nothing
```

### 2b. From a local package (nothing is published)

On the build machine:
```bash
cd ~/Desktop/Projects/i18n-mcp && pnpm install --frozen-lockfile && pnpm build
pnpm pack --pack-destination ~/Desktop        # → ~/Desktop/localization-mcp-<version>.tgz
```
On the target machine (any directory; spaces are fine):
```bash
INSTALL="$HOME/Applications/Localization MCP/<version>"   # one directory per version (simple upgrade and rollback)
mkdir -p "$INSTALL" && tar -xzf ~/Desktop/localization-mcp-<version>.tgz -C "$INSTALL" --strip-components=1
cd "$INSTALL" && pnpm install --prod --frozen-lockfile --ignore-scripts   # runtime deps from the bundled lockfile
node scripts/cursor-config.mjs
```
`pnpm install --prod` fetches only the six pinned runtime packages (and their locked dependencies) from the configured npm registry; no development dependency, build or script runs. Verified for 0.12.0 in a directory whose path contains spaces and Turkish characters, from a foreign working directory, with the build ID unchanged (`c8a910e5dfba` after PHASE 13.3.1).

The package holds only `dist/**/*.js`, `package.json`, `pnpm-lock.yaml`, `README.md`, this document, `QUICK_START.md`, `PRODUCTION_ACTIVATION.md`, `THIRD_PARTY_NOTICES.md`, the config helper and two example files — no sources, tests, source maps, secrets or user paths (AC-115). Its `dist/` is byte-identical to the build, so the build ID is the same.

Never install anything into a frontend (target) repository, and never add MCP files or Cursor rules to it.

## 3. Configure Cursor

`node scripts/cursor-config.mjs` prints the entry with the resolved absolute paths (stdout) and the build ID it expects (stderr). Example shape (your paths differ — always use the printed ones):

```json
{
  "mcpServers": {
    "localization-mcp": {
      "command": "/ABSOLUTE/PATH/TO/node",
      "args": ["/ABSOLUTE/PATH/TO/i18n-mcp/dist/index.js"],
      "env": { "LOCALIZATION_MCP_WORKSPACE": "${workspaceFolder}" }
    }
  }
}
```

1. Open `~/.cursor/mcp.json` in an editor. **Add only the `"localization-mcp"` key** inside the existing `"mcpServers"` object; keep every other entry exactly as it is. Never replace the whole file. (If the file does not exist, the printed JSON is the complete file.)
2. Fully quit Cursor (**⌘Q**, not just closing the window) and reopen it.
3. In the Agent: *"Call localization_health."* Expected: `Localization MCP <version> — ready`, `Build: <the ID printed by the script> (compiled) · entry dist/index.js`, `34 tools registered`, `Prerequisites: Node … SUPPORTED · Git … SUPPORTED`, and **no** `STALE PROCESS` line.

**Workspace resolution** (never `process.cwd()`): sources are the tool argument `workspacePath` (absolute), `LOCALIZATION_MCP_WORKSPACE`, and MCP roots. An uninterpolated literal `${workspaceFolder}` is ignored (`localization_probe_workspace` shows `uninterpolatedPlaceholder: true`); argument and environment naming different repositories → `WORKSPACE_AMBIGUOUS`; an explicit source outside the host's roots → ambiguous; relative paths, the home directory and `/` are refused; several roots without an explicit source are never resolved by picking one. If health or the workspace probe shows the placeholder, remove the `env` block and let the Agent pass `workspacePath` (the absolute repository path) — the `localization` prompt does that when needed.

### Optional files

- Server config: `~/.config/localization-mcp/config.json` (see `localization-mcp.config.example.json`).
- Owner destinations file: `~/.config/localization-mcp/authorized-destinations.json`.

Manual JSON export needs neither.

### One-time activation (one-click Send Request)

Without activation the review works for editing, selecting and copying the exact JSON. To let **Send Request** send the JSON and localize the source texts automatically, run once:

```bash
node scripts/activation-config.mjs     # prints the commands; writes nothing
```

The printed commands create `~/.config/localization-mcp/config.json` (owner-only, 0600) with:

```json
{ "activation": { "stateDirectory": "ENABLED", "sourceWriter": "IN_PLACE" } }
```

- `stateDirectory` stores value-free operation records and lock files in `~/.config/localization-mcp/state/`.
- `sourceWriter` is `IN_PLACE` or `DISABLED`. `ATOMIC_SAME_DIRECTORY` is refused before any change, to protect file metadata (see `PRODUCTION_ACTIVATION.md`).
- Keep the file `chmod 600` and owned by you, otherwise the policy is ignored.
- Restart the IDE. Health then reports `Execution: one-click Send Request available`.

No IDE or client name has to be configured: `activation.executionHosts` from earlier builds is ignored. The internal endpoint needs the VPN; if it is unreachable, the result says nothing was sent and the source was not changed. No authentication is configured.

## 3a. Configure Claude Code (Cursor, VS Code, JetBrains, terminal)

One user-scope registration serves Claude Code everywhere. It uses no workspace variable, because Claude Code reports the open project through MCP roots.

```bash
node scripts/claude-code-config.mjs           # prints the command; writes nothing
# → claude mcp add --scope user localization-mcp -- '/ABSOLUTE/PATH/TO/node' '/ABSOLUTE/PATH/TO/i18n-mcp/dist/index.js'
```

1. Run the printed command once (`--json` prints the `claude mcp add-json` form). The user-scope entry is stored in `~/.claude.json` and is shared by every Claude Code on this Mac: the CLI, the copy bundled with the Cursor extension and the copy bundled with the VS Code extension (verified with the bundled 2.1.317 and 2.1.341). If `claude` is not on PATH, run the same command with one of the bundled paths the script lists. The JetBrains plugin uses the `claude` CLI in the IDE terminal, so install the CLI there.
   Company-managed Claude Code settings (`managed-settings.json`, `allowedMcpServers` / `deniedMcpServers`) can block user servers: if `/mcp` does not list `localization-mcp`, ask your administrator to allow a stdio server named `localization-mcp`. This server never changes such policies.
2. Restart the IDE or Claude Code session. `/mcp` must show `localization-mcp` connected. Claude Code 2.1.341 shows user servers as "Not checked (folder not trusted)" in `claude mcp list` until you have run `claude` once in that folder.
3. Use the native prompt (type `/` and pick the `localization` prompt of `localization-mcp`; depending on the version it is shown as `/localization-mcp:localization` or `/mcp__localization-mcp__localization`) or natural language. `prompts/list` exposing `localization` is protocol-verified with both bundled versions; the slash-menu text itself is not. The review opens in your default browser (Local Browser Review on `127.0.0.1`): edit, select stores/tags, copy the exact JSON, and — after the one-time activation — press **Send Request** once to send it and localize the source texts automatically. If the browser does not open, Claude shows a single-use **view-only** link (it can never send); ask Claude to open the review again.
4. Remove: `claude mcp remove --scope user localization-mcp`.

Details: `integrations/claude-code/README.md`.

## 4. First run and daily use

Run the manual verification (`MANUAL_SMOKE_TEST.md`) once on the synthetic fixture. Daily: open the frontend repository in your IDE and use the `localization` prompt or the natural-language prompt from `README.md`. When Send Request is activated, the review opens in your browser (one click sends and localizes); otherwise Cursor shows it in the chat and Claude Code in your browser (§3a).

## 5. Diagnostics (startup problems, stale processes)

| Symptom | Cause | Fix |
|---|---|---|
| Server red/absent in Cursor MCP settings; nothing in health | wrong `command` (Node path) or `args` (entry) | re-run `node scripts/cursor-config.mjs`; paths must be absolute and exist |
| Health build ≠ build printed by the script | Cursor still runs the previous process | quit Cursor completely (⌘Q) and reopen |
| `WARNING: STALE PROCESS — the build on disk (X) differs …` | rebuilt after Cursor started the server | full Cursor restart |
| `Prerequisites: … Git ? … UNAVAILABLE` / `UNSUPPORTED` | Git missing on Cursor's PATH, or older than 2.54.0 | install/upgrade Git; Git tools fail closed until then |
| `unsupported Node.js version` in the MCP log | `command` points to an old Node | point `command` to Node ≥ 22.12 |
| `WORKSPACE_NOT_SPECIFIED` / uninterpolated placeholder | `${workspaceFolder}` not interpolated, no roots | let the Agent pass `workspacePath`, or remove the `env` block |
| `WORKSPACE_AMBIGUOUS` | argument and env/roots disagree | open the intended repository as the single workspace folder |
| Health `degraded` + configuration invalid | invalid `config.json` | fix or remove it |
| "The default browser was asked to open the review … may still be starting" + view-only link | the browser had not connected within 4 s (e.g. cold start); not a failure | wait for the tab: it can send once it loads. Asking again right away launches no second tab. If no tab appears, use the view-only link (edit and copy only) |
| "The default browser could not be opened" | the OS launcher failed | check the default browser setting; use the view-only link meanwhile |
| "Too many browser reviews are open …" | at most 6 browser review sessions per server process; a tab closed without **Close review** keeps its place for up to 20 idle minutes (reopening the same review reuses its place) | press **Close review** in tabs you no longer need, or restart the IDE / session |
| Send Request disabled: "An earlier Send Request for this repository was interrupted …" or "… execution lock needs the owner's inspection" | a previous run ended mid-operation (process quit or crashed), or the lock evidence is unreadable; nothing was sent | owner recovery: `PRODUCTION_ACTIVATION.md` §F (inspect with `localization_inspect_recovery` first; never delete locks blindly) |
| Send Request disabled: "Another localization run is using this repository …" | a run in this or another IDE / Claude Code session holds the repository | wait until it finishes |

Inspect (never kill blindly) running server processes:
```bash
ps -axo pid,ppid,lstart,command | grep -F '/dist/index.js' | grep -v grep
```
Each Cursor window/session may run its own process; compare the start time with your last build. Prefer a full Cursor restart. Only if a listed process clearly belongs to this server (its command contains this installation's `dist/index.js`) and survives a Cursor quit, stop exactly that PID: `kill <PID>`. Never kill all Node.js processes. The server's own log lines (stderr, Cursor's MCP output panel) include `server started … buildId … node … nodeExecutable … installDir`.

## 6. Update

```bash
cd ~/Desktop/Projects/i18n-mcp        # or replace the package directory with a new extracted package
# get the new version (your Git workflow, or a new .tgz)
pnpm install --frozen-lockfile        # package install: pnpm install --prod --frozen-lockfile --ignore-scripts
pnpm build                            # source checkout only
node scripts/cursor-config.mjs        # note the new build ID; paths normally unchanged
```
Fully restart Cursor and confirm `localization_health` reports the new version and build ID without a stale warning. `~/.cursor/mcp.json` needs no change unless the paths changed (a different Node version, or a new per-version package directory).

Package installs with one directory per version: extract and install the new version next to the old one, then point the registration at it. Cursor: replace the two paths of the `localization-mcp` entry with the newly printed ones. Claude Code: `claude mcp remove --scope user localization-mcp`, then run the newly printed `add` command. **Rollback** is the same with the previous directory. Keep the previous directory until the new version is accepted; the owner configuration and state directory are shared and need no change. Your configuration, other MCP servers and target repositories are untouched. There are no automatic updates.

## 7. Uninstall

1. Remove the configuration entry: edit `~/.cursor/mcp.json` and delete **only** the `"localization-mcp"` key (keep all other servers); fully restart Cursor. For Claude Code: `claude mcp remove --scope user localization-mcp`.
2. Remove the installation directory (only it): e.g. `rm -rf "$HOME/Applications/Localization MCP"` for a package install, or delete the source checkout you created.
3. Optional — configuration: `~/.config/localization-mcp/config.json` and `authorized-destinations.json` (remove only if you no longer need them).
4. Optional — local state: `~/.config/localization-mcp/state/` exists only when `activation.stateDirectory` was enabled. Inspect it first; never delete unresolved operation records or locks without reviewing them (`PRODUCTION_ACTIVATION.md`).

Never delete the whole `~/.cursor` directory or `mcp.json`, other MCP entries, or any target repository.

## 8. Development commands

| Command | What it does |
|---|---|
| `pnpm build` | Cleans `dist/` and compiles `src/` |
| `pnpm dev` | Compiles in watch mode |
| `pnpm start` | `node dist/index.js` (stdio; waits for an MCP client) |
| `pnpm typecheck` / `pnpm lint` | Strict type check / ESLint |
| `pnpm test` | Builds `dist/` (global setup) and runs all Vitest tests (max 6 workers) |
| `pnpm check` | typecheck → lint → build → test |
| `pnpm cursor-config` | Same as `node scripts/cursor-config.mjs` |
| `pnpm claude-code-config` | Same as `node scripts/claude-code-config.mjs` |
| `pnpm pack --pack-destination <dir>` | Local package (never published) |

Tests create temporary Git repositories under the OS temp directory and block non-loopback network access. They never touch real repositories or the localization API.
