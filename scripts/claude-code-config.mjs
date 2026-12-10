#!/usr/bin/env node
// Prints the Claude Code registration command for this installation. It writes NOTHING: no Claude Code configuration,
// no IDE setting, no repository. Run the printed command yourself (once, user scope). Diagnostics go to stderr; stdout
// carries only the command(s).
//
//   node scripts/claude-code-config.mjs             # POSIX shell (macOS / Linux)
//   node scripts/claude-code-config.mjs --powershell
//   node scripts/claude-code-config.mjs --json      # the add-json form
//
// No workspace variable is set: Claude Code reports the open project through MCP roots.
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { resolveEntry } from "./mcp-entry.mjs";

const posixQuote = (s) => `'${s.replace(/'/g, `'"'"'`)}'`;
const psQuote = (s) => `'${s.replace(/'/g, "''")}'`;

const { entry, node, version, build, problems, notes } = await resolveEntry();
const args = process.argv.slice(2);
const json = JSON.stringify({ type: "stdio", command: node, args: [entry] });
let out;
if (args.includes("--json")) out = `claude mcp add-json --scope user localization-mcp ${args.includes("--powershell") ? psQuote(json) : posixQuote(json)}`;
else if (args.includes("--powershell")) out = `claude mcp add --scope user localization-mcp -- ${psQuote(node)} ${psQuote(entry)}`;
else out = `claude mcp add --scope user localization-mcp -- ${posixQuote(node)} ${posixQuote(entry)}`;
process.stdout.write(`${out}\n`);

// IDE extensions bundle their own Claude Code executable and may not put `claude` on PATH: list what exists (read-only).
const bundled = [];
for (const dir of [join(homedir(), ".vscode", "extensions"), join(homedir(), ".cursor", "extensions")]) {
  try {
    for (const name of readdirSync(dir)) {
      if (!name.startsWith("anthropic.claude-code-")) continue;
      const bin = join(dir, name, "resources", "native-binary", process.platform === "win32" ? "claude.exe" : "claude");
      if (existsSync(bin)) bundled.push(bin);
    }
  } catch {
    // directory absent
  }
}
process.stderr.write(
  [
    `localization-mcp ${version} · build ${build} (localization_health must report the same build after a full IDE restart)`,
    `node: ${node}`,
    `entry: ${entry}`,
    "Run the command above once. It registers the server for your user in every project; it does not replace other servers.",
    "If `claude` is not on PATH, run the same command with the full path of an IDE-bundled Claude Code executable:",
    ...(bundled.length ? bundled.map((b) => `  ${b}`) : ["  (none found under ~/.vscode/extensions or ~/.cursor/extensions)"]),
    "Check: `claude mcp list` (or /mcp inside Claude Code) shows localization-mcp as connected. Remove: claude mcp remove --scope user localization-mcp",
    "Nothing was written.",
    ...notes.map((n) => `note: ${n}`),
    ...problems.map((p) => `PROBLEM: ${p}`),
    "",
  ].join("\n"),
);
process.exitCode = problems.length ? 1 : 0;
