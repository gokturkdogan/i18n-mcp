# Installation, Cursor Configuration, Update and Uninstall — Localization MCP

Status: v0.11.0 (PHASE 11). Authoritative procedure for a developer workstation. Local stdio only: no Docker, cloud hosting, local HTTP server, database, daemon, login, API key or extra AI service.

## 1. Prerequisites

| Item | Declared | Actually verified | Not verified |
|---|---|---|---|
| macOS | supported platform | macOS 27.2.1 (arm64, Apple M4 Pro) | other macOS versions, Intel |
| Node.js | `>= 22.12.0` (`engines`, checked at startup and by `localization_health`) | 24.22.1 (nvm) | 22.x at runtime |
| pnpm | 10.28.2 (`packageManager`) | 10.28.2 | others |
| Git | `>= 2.54.0` (minimum verified, OD-032); every hardening option must be accepted, else Git tools fail closed (`GIT_UNSUPPORTED`) | 2.54.0 | older versions are refused, never tolerated |
| Cursor | MCP stdio + MCP Apps + form elicitation | 3.31.11 on macOS (owner, PHASE 01.1/02: health, app probe, elicitation accept) | the PHASE 07–11 review in the GUI (BLK-007) |
| MCP protocol | `@modelcontextprotocol/server` 2.4.0, ext-apps 2.0.4 | Cursor negotiated `2025-11-25` | — |
| Windows / Linux | not claimed | — | everything |

Check: `node --version`, `pnpm --version`, `git --version`. Cursor started from the Dock does **not** load your shell profile (nvm, PATH): the configuration therefore uses the absolute Node.js path, and Git must be found on the PATH Cursor gives the server — `localization_health` reports exactly which Git it found and whether it is supported.

## 2. Install

### 2a. From this directory (recommended for the owner)

```bash
cd ~/Desktop/Projects/i18n-mcp
pnpm install --frozen-lockfile        # exact lockfile versions
pnpm typecheck && pnpm build          # or: pnpm check (also lint + 642 tests, ~6–7 min)
node scripts/cursor-config.mjs        # prints the Cursor entry; writes nothing
```

### 2b. From a local package (for a teammate; nothing is published)

On the build machine:
```bash
cd ~/Desktop/Projects/i18n-mcp && pnpm install --frozen-lockfile && pnpm build
pnpm pack --pack-destination ~/Desktop        # → ~/Desktop/localization-mcp-0.11.0.tgz (~290 KB)
```
On the target machine (any directory; spaces are fine):
```bash
INSTALL="$HOME/Applications/Localization MCP"
mkdir -p "$INSTALL" && tar -xzf ~/Desktop/localization-mcp-0.11.0.tgz -C "$INSTALL" --strip-components=1
cd "$INSTALL" && pnpm install --prod --frozen-lockfile --ignore-scripts   # runtime deps from the bundled lockfile (~58 MB)
node scripts/cursor-config.mjs
```
The package holds only `dist/**/*.js`, `package.json`, `pnpm-lock.yaml`, `README.md`, this document, `PRODUCTION_ACTIVATION.md`, `THIRD_PARTY_NOTICES.md`, the config helper and two example files — no sources, tests, source maps, synthetic test harness, secrets or user paths (AC-115). Its `dist/` is byte-identical to the build, so the build ID is the same.

Never install anything into a frontend (target) repository, and never add MCP files or Cursor rules to it.

## 3. Configure Cursor

`node scripts/cursor-config.mjs` prints the entry with the resolved absolute paths (stdout) and the build ID it expects (stderr). Example shape (macOS with nvm; your paths differ — always use the printed ones):

```json
{
  "mcpServers": {
    "localization-mcp": {
      "command": "/ABSOLUTE/PATH/TO/.nvm/versions/node/v24.22.1/bin/node",
      "args": ["/ABSOLUTE/PATH/TO/i18n-mcp/dist/index.js"],
      "env": { "LOCALIZATION_MCP_WORKSPACE": "${workspaceFolder}" }
    }
  }
}
```

1. Open `~/.cursor/mcp.json` in an editor. **Add only the `"localization-mcp"` key** inside the existing `"mcpServers"` object; keep every other entry (e.g. Figma) exactly as it is. Never replace the whole file. (If the file does not exist, the printed JSON is the complete file.)
2. Fully quit Cursor (**⌘Q**, not just closing the window) and reopen it.
3. In the Agent: *"Call localization_health."* Expected: `Localization MCP 0.11.0 (PHASE 11) — ready`, `Build: <the ID printed by the script> (compiled) · entry dist/index.js`, `38 tools registered`, `Prerequisites: Node … SUPPORTED · Git … SUPPORTED`, mutations DISABLED, **no** `STALE PROCESS` line.

**Workspace resolution** (never `process.cwd()`): sources are the tool argument `workspacePath` (absolute), `LOCALIZATION_MCP_WORKSPACE`, and MCP roots. An uninterpolated literal `${workspaceFolder}` is ignored (`localization_probe_workspace` shows `uninterpolatedPlaceholder: true`); argument and environment naming different repositories → `WORKSPACE_AMBIGUOUS`; an explicit source outside the host's roots → ambiguous; relative paths, the home directory and `/` are refused; several roots without an explicit source are never resolved by picking one. Whether Cursor interpolates `${workspaceFolder}` in a **global** `env` is still unverified (CURSOR_COMPATIBILITY S-10): if health/probe shows the placeholder, remove the `env` block and let the Agent pass `workspacePath` (the absolute repository path) — the one-prompt workflow does that when needed.

Optional server config (`~/.config/localization-mcp/config.json`, see `localization-mcp.config.example.json`) and the owner destinations file (`~/.config/localization-mcp/authorized-destinations.json`). Manual JSON export needs neither.

**Owner activation policy (v0.12.0):** direct API submission and source replacement are offered only when you set, in `config.json` (owner-only permissions):
```json
{ "activation": { "stateDirectory": "ENABLED", "sourceWriter": "IN_PLACE" } }
```
`stateDirectory` stores value-free operation records and lock files in `~/.config/localization-mcp/state/`; `sourceWriter` is `IN_PLACE` or `DISABLED` (`ATOMIC_SAME_DIRECTORY` is refused before any change — metadata safety; see `PRODUCTION_ACTIVATION.md` A). Keep the file `chmod 600` and owned by you, otherwise the policy is ignored. Merge command: `MANUAL_SMOKE_TEST.md` step 5. Every send and every replacement still asks for your confirmation in a Cursor dialog. The internal endpoint needs the VPN; if it is unreachable the tool reports "nothing was sent — check the VPN". No authentication is configured.

## 4. First run and daily use

Run the consolidated smoke test (`MANUAL_SMOKE_TEST.md`, top section) once on the synthetic fixture. Daily: open the frontend repository in Cursor and use the one prompt from `README.md`.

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

Inspect (never kill blindly) running server processes:
```bash
ps -axo pid,ppid,lstart,command | grep -F '/dist/index.js' | grep -v grep
```
Each Cursor window/session may run its own process; compare the start time with your last build. Prefer a full Cursor restart. Only if a listed process clearly belongs to this server (its command contains this installation's `dist/index.js`) and survives a Cursor quit, stop exactly that PID: `kill <PID>`. Never kill all Node.js processes. The server's own log lines (stderr, Cursor's MCP output panel) include `server started … buildId … node … nodeExecutable … installDir`.

## 6. Update

```bash
cd ~/Desktop/Projects/i18n-mcp        # or replace the package directory with a new extracted package
# get the new version (owner: your own Git workflow; teammates: a new .tgz)
pnpm install --frozen-lockfile        # package install: pnpm install --prod --frozen-lockfile --ignore-scripts
pnpm build                            # source checkout only
node scripts/cursor-config.mjs        # note the new build ID; paths normally unchanged
```
Fully restart Cursor and confirm `localization_health` reports the new version and build ID without a stale warning. `~/.cursor/mcp.json` needs no change unless the paths changed (e.g. a different Node version). Your configuration, other MCP servers and target repositories are untouched. There are no automatic updates.

## 7. Uninstall

1. Remove the configuration entry: edit `~/.cursor/mcp.json` and delete **only** the `"localization-mcp"` key (keep Figma and all other servers); fully restart Cursor.
2. Remove the installation directory (only it): e.g. `rm -rf "$HOME/Applications/Localization MCP"` for a package install, or delete the source checkout you created.
3. Optional — Localization MCP configuration: `~/.config/localization-mcp/config.json` and `authorized-destinations.json` (owner files; remove only if you no longer need them).
4. Optional — local state: `~/.config/localization-mcp/state/` is **not created by this version** (persistence is not activated). If it ever exists, inspect it first; never delete unresolved operation records or locks without reviewing them (`PRODUCTION_ACTIVATION.md` E).

Never delete the whole `~/.cursor` directory or `mcp.json`, other MCP entries, or any target repository.

## 8. Development commands

| Command | What it does |
|---|---|
| `pnpm build` | Cleans `dist/` and compiles `src/` (the synthetic test harness is excluded) |
| `pnpm start` | `node dist/index.js` (stdio; waits for an MCP client) |
| `pnpm typecheck` / `pnpm lint` | Strict type check / ESLint |
| `pnpm test` | Builds `dist/` (global setup) and runs all Vitest tests (max 6 workers) |
| `pnpm check` | typecheck → lint → build → test |
| `pnpm cursor-config` | Same as `node scripts/cursor-config.mjs` |
| `pnpm pack --pack-destination <dir>` | Local package (never published) |

Tests create temporary Git repositories under the OS temp directory and block non-loopback network access. They never touch real repositories or the localization API.
