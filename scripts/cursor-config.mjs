#!/usr/bin/env node
// Prints the Cursor MCP configuration ENTRY for this installation (PHASE 11). It writes NOTHING: no Cursor
// configuration, no repository, no state. Merge the printed "localization-mcp" entry into ~/.cursor/mcp.json by hand,
// keeping every other server (e.g. Figma) unchanged. Diagnostics go to stderr; stdout carries only the JSON fragment.
//
//   node scripts/cursor-config.mjs                  # with LOCALIZATION_MCP_WORKSPACE=${workspaceFolder}
//   node scripts/cursor-config.mjs --no-workspace-env
import { existsSync, readFileSync, realpathSync } from "node:fs";
import process from "node:process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const MINIMUM_NODE = "22.12.0";
const installDir = realpathSync(resolve(dirname(fileURLToPath(import.meta.url)), ".."));
const entry = join(installDir, "dist", "index.js");
const node = realpathSync(process.execPath);
const problems = [];
const notes = [];

const cmp = (a, b) => {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i += 1) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
  return 0;
};
if (cmp(process.versions.node, MINIMUM_NODE) < 0) problems.push(`Node.js ${process.versions.node} is below the required ${MINIMUM_NODE}; run this script with the Node.js that Cursor should use.`);
if (!existsSync(entry)) problems.push(`${entry} does not exist: run "pnpm build" (source checkout) or reinstall the package.`);
if (/[/\\]\.nvm[/\\]/.test(node)) notes.push("This Node.js comes from nvm: the absolute path pins this exact version; after changing nvm versions, re-run this script and update the entry.");

let build = "unknown";
let version = "unknown";
try {
  version = JSON.parse(readFileSync(join(installDir, "package.json"), "utf8")).version;
  if (existsSync(entry)) build = (await import(pathToFileURL(join(installDir, "dist", "build-info.js")).href)).computeBuildId(join(installDir, "dist"));
} catch {
  // reported as "unknown"
}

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
