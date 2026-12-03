# Installation and Development — Localization MCP

Status: PHASE 01 diagnostic foundation. The server exposes read-only diagnostic tools only.

## 1. Requirements

| Tool | Version | Notes |
|---|---|---|
| Node.js | `>= 22.12.0` | Required by the toolchain (Vitest 5); the MCP SDK itself needs `>= 20`. Developed on 24.22.1. |
| pnpm | 10.28.2 (pinned via `packageManager`) | `corepack enable` or a global pnpm install |
| Git | any recent version | Used read-only by the workspace probe |
| Cursor | see `CURSOR_COMPATIBILITY.md` | Only for manual host verification |

No remote Git provider, cloud service, container, database or AI API key is required.

## 2. Local installation (from a local directory)

```bash
cd /path/to/i18n-mcp
pnpm install --frozen-lockfile
pnpm build
```

The compiled entry point is `dist/index.js` (absolute path: `<project>/dist/index.js`). Then merge the Cursor entry as described in `integrations/cursor/README.md`.

### Optional configuration

Defaults are safe; a config file is optional. Location (first match wins):

1. `LOCALIZATION_MCP_CONFIG` (absolute path)
2. macOS/Linux: `$XDG_CONFIG_HOME/localization-mcp/config.json`, else `~/.config/localization-mcp/config.json`
3. Windows: `%APPDATA%\localization-mcp\config.json`

Start from `localization-mcp.config.example.json`. Precedence: defaults < config file < `LOCALIZATION_MCP_LOG_LEVEL` < validated tool inputs (workspace path only). Unknown keys are rejected. An invalid config does not crash the server: `localization_health` reports `degraded` and the other probes refuse to run. There is no setting that enables API writes or source changes.

## 3. Development commands

| Command | What it does |
|---|---|
| `pnpm build` | Cleans `dist/` and compiles `src/` with `tsc` |
| `pnpm dev` | `tsc --watch` (restart the MCP server in Cursor to pick up changes) |
| `pnpm start` | Runs `node dist/index.js` (stdio; waits for an MCP client on stdin) |
| `pnpm typecheck` | Strict type check of `src/` and `tests/` |
| `pnpm lint` | ESLint (type-aware); forbids `console` and network imports in `src/` |
| `pnpm test` | Builds `dist/` (global setup) and runs all Vitest tests |
| `pnpm test:watch` | Vitest watch mode |
| `pnpm check` | typecheck → lint → build → test (all quality gates) |

Tests create temporary Git repositories under the OS temp directory and block non-loopback network access. They never touch real frontend repositories or the localization API.

## 4. Project layout

```
src/
  index.ts                 stdio entry: config, logger, server, transport, shutdown
  version.ts               identity, phase, mutation status (constants)
  errors.ts                typed error codes, structured tool errors
  config/                  schema (Zod) and loader (precedence, location)
  logging/logger.ts        stderr JSON logger, redaction, console redirection
  git/git-runner.ts        hardened read-only git (rev-parse, symbolic-ref)
  security/paths.ts        path helpers
  workspace/               workspace identification and validation
  diagnostics/             capability evidence, observations, elicitation probe, brand fixture
  ui/                      MCP Apps probe page (HTML assembly, view script, pure logic)
  server/create-server.ts  McpServer creation and tool registration
  tools/                   one module per diagnostic tool
tests/
  unit/ integration/ helpers/ setup/
integrations/cursor/       Cursor configuration example
```
