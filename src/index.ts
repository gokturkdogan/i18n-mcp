#!/usr/bin/env node
import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { loadConfig } from "./config/load-config.js";
import { createLogger, redirectConsoleToLogger } from "./logging/logger.js";
import { createLocalizationServer } from "./server/create-server.js";
import { STARTUP_BUILD } from "./build-info.js";
import { nodePrerequisite } from "./diagnostics/prerequisites.js";
import { CURRENT_PHASE, SERVER_NAME, SERVER_VERSION } from "./version.js";

/**
 * stdio entry point. stdout carries only MCP protocol messages (via the SDK
 * transport); every log line goes to stderr.
 */

const logger = createLogger({ level: "info" });
redirectConsoleToLogger(logger);

let shuttingDown = false;
function exit(code: number): void {
  if (shuttingDown) return;
  shuttingDown = true;
  process.exitCode = code;
  // Allow pending stderr writes to flush.
  setImmediate(() => process.exit(code));
}

process.on("uncaughtException", (error) => {
  logger.error("uncaught exception", { error });
  exit(1);
});
process.on("unhandledRejection", (reason) => {
  logger.error("unhandled promise rejection", { error: reason });
  exit(1);
});

// Startup diagnostic (stderr only): an unsupported Node.js is reported clearly; localization_health repeats it with Git.
const node = nodePrerequisite();
if (node.status !== "SUPPORTED") logger.error("unsupported Node.js version", { node: node.version, minimum: node.minimum, executable: process.execPath });

const installDir = realpathSync(resolve(dirname(fileURLToPath(import.meta.url)), ".."));
const loadedConfig = loadConfig({ env: process.env, platform: process.platform, homedir: homedir() });
if (loadedConfig.ok) {
  logger.setLevel(loadedConfig.config.logLevel);
  for (const warning of loadedConfig.warnings) logger.warn(warning, { configPath: loadedConfig.configPath });
} else {
  logger.error("configuration invalid; diagnostic tools other than health/capabilities will refuse to run", {
    configPath: loadedConfig.configPath,
    message: loadedConfig.error.message,
    issues: loadedConfig.error.issues,
  });
}

const { server } = createLocalizationServer({
  logger,
  loadedConfig,
  env: process.env,
  installDir,
  homedir: homedir(),
  cwd: process.cwd(),
});

const transport = new StdioServerTransport();
transport.onerror = (error) => logger.error("transport error", { error });
server.server.onclose = () => {
  logger.info("connection closed; exiting");
  exit(0);
};

async function shutdown(signal: string): Promise<void> {
  logger.info("shutdown requested", { signal });
  try {
    await server.close();
  } catch (error) {
    logger.error("error during shutdown", { error });
  }
  exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

try {
  await server.connect(transport);
  logger.info("server started", { name: SERVER_NAME, version: SERVER_VERSION, phase: CURRENT_PHASE, buildId: STARTUP_BUILD.buildId, pid: process.pid, transport: "stdio", installDir, node: node.version, nodeExecutable: process.execPath, cwdUsedForResolution: false });
} catch (error) {
  logger.error("failed to start stdio transport", { error });
  exit(1);
}
