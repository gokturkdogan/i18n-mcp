#!/usr/bin/env node
// Prints the one-time macOS commands that enable one-click Send Request (owner activation policy). It writes NOTHING:
// run the printed commands yourself. The policy file must be owned by you and not group/world-writable, otherwise the
// server ignores it. Daily use never touches this file again.
//
//   node scripts/activation-config.mjs
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import process from "node:process";

const base = process.env.XDG_CONFIG_HOME && process.env.XDG_CONFIG_HOME.startsWith("/") ? process.env.XDG_CONFIG_HOME : join(homedir(), ".config");
const dir = join(base, "localization-mcp");
const file = join(dir, "config.json");
const q = (s) => `'${s.replace(/'/g, `'"'"'`)}'`;
const policy = { activation: { stateDirectory: "ENABLED", sourceWriter: "IN_PLACE" } };

if (process.platform !== "darwin") process.stderr.write("note: macOS is the only supported platform; on other systems the server keeps execution disabled.\n");
if (existsSync(file)) {
  process.stderr.write(`${file} already exists. Nothing was printed to run: add this "activation" block to it by hand (keep the rest), then keep it owner-only (chmod 600):\n`);
  process.stdout.write(`${JSON.stringify(policy, null, 2)}\n`);
  process.exitCode = 0;
} else {
  process.stdout.write(
    [
      `mkdir -p ${q(dir)} && chmod 700 ${q(dir)}`,
      `( umask 077 && printf '%s\\n' ${q(JSON.stringify(policy, null, 2))} > ${q(file)} )`,
      `chmod 600 ${q(file)}`,
      "",
    ].join("\n"),
  );
  process.stderr.write(
    [
      "Run the commands above once, then fully restart the IDE (or the Claude Code session).",
      'localization_health must then report "Execution: one-click Send Request available".',
      "What it enables: Send Request in the review sends the reviewed JSON once and localizes the source texts in place after a complete verified response.",
      "Private records and locks are kept in ~/.config/localization-mcp/state (no localization values, no source). Nothing was written.",
      "",
    ].join("\n"),
  );
}
