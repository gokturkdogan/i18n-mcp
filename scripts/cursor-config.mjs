#!/usr/bin/env node
// Prints the Cursor MCP configuration ENTRY for this installation. It writes NOTHING: no Cursor
// configuration, no repository, no state. Merge the printed "localization-mcp" entry into ~/.cursor/mcp.json by hand,
// keeping every other server (e.g. Figma) unchanged. Diagnostics go to stderr; stdout carries only the JSON fragment.
//
//   node scripts/cursor-config.mjs                  # with LOCALIZATION_MCP_WORKSPACE=${workspaceFolder}
//   node scripts/cursor-config.mjs --no-workspace-env
import process from "node:process";
import { resolveEntry } from "./mcp-entry.mjs";

const { entry, node, version, build, problems, notes } = await resolveEntry();

const server = { command: node, args: [entry] };
if (!process.argv.includes("--no-workspace-env")) server.env = { LOCALIZATION_MCP_WORKSPACE: "${workspaceFolder}" };
process.stdout.write(`${JSON.stringify({ mcpServers: { "localization-mcp": server } }, null, 2)}\n`);
process.stderr.write(
  [
    `localization-mcp ${version} · build ${build} (localization_health must report the same build after a full Cursor restart)`,
    `node: ${node} (${process.versions.node})`,
    `entry: ${entry}`,
    "Merge ONLY the \"localization-mcp\" entry into ~/.cursor/mcp.json; keep all other servers. Nothing was written.",
    ...notes.map((n) => `note: ${n}`),
    ...problems.map((p) => `PROBLEM: ${p}`),
    "",
  ].join("\n"),
);
process.exitCode = problems.length ? 1 : 0;
