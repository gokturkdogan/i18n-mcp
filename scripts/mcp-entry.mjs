// Shared by the configuration printers: resolves THIS installation's absolute Node.js executable and server entry,
// its version and build ID, and prerequisite problems. Reads only this installation; writes nothing.
import { existsSync, readFileSync, realpathSync } from "node:fs";
import process from "node:process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const MINIMUM_NODE = "22.12.0";

const cmp = (a, b) => {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i += 1) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
  return 0;
};

export async function resolveEntry() {
  const installDir = realpathSync(resolve(dirname(fileURLToPath(import.meta.url)), ".."));
  const entry = join(installDir, "dist", "index.js");
  const node = realpathSync(process.execPath);
  const problems = [];
  const notes = [];
  if (cmp(process.versions.node, MINIMUM_NODE) < 0) problems.push(`Node.js ${process.versions.node} is below the required ${MINIMUM_NODE}; run this script with the Node.js the IDE should use.`);
  if (!existsSync(entry)) problems.push(`${entry} does not exist: run "pnpm build" (source checkout) or reinstall the package.`);
  if (/[/\\]\.nvm[/\\]/.test(node)) notes.push("This Node.js comes from nvm: the absolute path pins this exact version; after changing nvm versions, re-run this script and update the registration.");
  let build = "unknown";
  let version = "unknown";
  try {
    version = JSON.parse(readFileSync(join(installDir, "package.json"), "utf8")).version;
    if (existsSync(entry)) build = (await import(pathToFileURL(join(installDir, "dist", "build-info.js")).href)).computeBuildId(join(installDir, "dist"));
  } catch {
    // reported as "unknown"
  }
  return { installDir, entry, node, version, build, problems, notes };
}
