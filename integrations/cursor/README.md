# Cursor integration

`mcp.example.json` shows the **one entry** to merge into your Cursor MCP configuration. Do not replace your existing file — other servers (for example a Figma MCP entry) must stay as they are.

## Entry fields

| Field | Value | Why |
|---|---|---|
| `command` | Absolute path of the Node.js executable (`>= 22.12`) | Cursor launched from the Dock/Start menu may not have the same `PATH` as your terminal (notably with nvm). An absolute path removes that uncertainty and pins the Node version. Find it with `which node` (macOS/Linux) or `where node` (Windows). |
| `args` | Absolute path of `dist/index.js` in this project | The compiled stdio entry point (created by `pnpm build`). |
| `env.LOCALIZATION_MCP_WORKSPACE` | `${workspaceFolder}` | **Experimental (OD-004).** Whether Cursor interpolates `${workspaceFolder}` in `env` for a global config is unverified; Cursor's own config schema documents variable resolution for `envFile`. `localization_probe_workspace` reports whether the value arrived interpolated. You can omit this key. |

Notes:

- With a global configuration, Cursor starts stdio servers with the home directory as working directory. The server never uses its working directory to identify the target repository.
- Windows: use JSON-escaped backslashes or forward slashes, e.g. `"command": "C:\\Program Files\\nodejs\\node.exe"`, `"args": ["C:/Users/<you>/Projects/i18n-mcp/dist/index.js"]`.
- No credentials are needed or accepted in PHASE 01.

## Where the file lives

- Global (all projects): `~/.cursor/mcp.json` (Windows: `%USERPROFILE%\.cursor\mcp.json`).
- A project-level `.cursor/mcp.json` inside a frontend repository is **not** required and not recommended: the MCP is installed independently of the repositories it processes.

Step-by-step merge and verification: [docs/MANUAL_SMOKE_TEST.md](../../docs/MANUAL_SMOKE_TEST.md).
