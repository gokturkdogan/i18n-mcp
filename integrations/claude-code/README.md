# Claude Code integration

One local stdio registration serves Claude Code in every IDE (Cursor, Visual Studio Code, JetBrains) and in the terminal. No custom extension, Skill or rule file is needed.

## Register (once per user)

From the installation directory:

```bash
node scripts/claude-code-config.mjs            # macOS shell
node scripts/claude-code-config.mjs --json     # claude mcp add-json form
```

The script prints one command with this installation's absolute Node.js executable and server entry (quoted for spaces), for example:

```bash
claude mcp add --scope user localization-mcp -- '/ABSOLUTE/PATH/TO/node' '/ABSOLUTE/PATH/TO/i18n-mcp/dist/index.js'
```

Run that command yourself. The script writes nothing. The user-scope entry is shared by every Claude Code on this Mac (CLI and the copies bundled with the Cursor and VS Code extensions; verified with 2.1.317 and 2.1.341). Company-managed Claude Code settings can restrict which MCP servers are allowed: if `/mcp` does not list `localization-mcp`, ask your administrator. The registration uses no workspace variable: Claude Code reports the open project through MCP roots, and the server resolves the Git repository from it.

**`claude` not on PATH?** The IDE extensions bundle their own Claude Code executable. The script lists the ones it finds (for example `~/.vscode/extensions/anthropic.claude-code-<version>/resources/native-binary/claude`). Run the same command with that full path. The JetBrains plugin runs the `claude` CLI in the IDE terminal, so install the CLI there.

## Use

- Restart the IDE (or the Claude Code session), then check that `/mcp` shows `localization-mcp` as connected.
- In your frontend repository, run the server's native prompt. Type `/` and pick the `localization` prompt of `localization-mcp` (shown as `/localization-mcp:localization` or `/mcp__localization-mcp__localization`, depending on the version). Natural language works too: *"Localize my current Git changes and open the Localization Review."*
- Claude Code does not render MCP Apps. The workflow therefore opens the **browser review**: the same compact review in your default browser on `127.0.0.1`. You can edit keys and English text, select stores and tags, and copy the exact JSON. After the one-time activation (`node scripts/activation-config.mjs`), **Send Request** sends the JSON once and localizes the source texts automatically after a verified response. A link that Claude shows in chat is view-only and can never send.

## Remove

```bash
claude mcp remove --scope user localization-mcp
```

Full installation, update and diagnostics: [docs/INSTALLATION.md](../../docs/INSTALLATION.md).
