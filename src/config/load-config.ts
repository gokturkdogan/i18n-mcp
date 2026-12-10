import { readFileSync, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { LOG_LEVELS } from "../logging/logger.js";
import { ConfigSchema, type Config } from "./schema.js";

/**
 * Configuration loading.
 *
 * Precedence, lowest to highest:
 *   1. built-in safe defaults (ConfigSchema defaults)
 *   2. the local config file (JSON)
 *   3. supported environment variables (LOCALIZATION_MCP_LOG_LEVEL)
 *   4. validated runtime tool inputs (only the workspace path; never configuration)
 *
 * Supported environment variables:
 *   LOCALIZATION_MCP_CONFIG     absolute path of the config file (overrides the default location)
 *   LOCALIZATION_MCP_LOG_LEVEL  error | warn | info | debug
 *   LOCALIZATION_MCP_WORKSPACE  candidate target repository path (read by the workspace probe, not here)
 *
 * No environment variable can enable API writes or source replacement.
 */

export const CONFIG_ENV = "LOCALIZATION_MCP_CONFIG";
export const LOG_LEVEL_ENV = "LOCALIZATION_MCP_LOG_LEVEL";
export const MAX_CONFIG_BYTES = 64 * 1024;

export type Env = Readonly<Record<string, string | undefined>>;

export interface ConfigContext {
  env: Env;
  platform: NodeJS.Platform;
  homedir: string;
}

export type LoadedConfig =
  | {
      ok: true;
      config: Config;
      configPath: string;
      fileFound: boolean;
      appliedSources: Array<"defaults" | "file" | "env">;
      warnings: string[];
    }
  | {
      ok: false;
      configPath: string | null;
      error: { code: "CONFIG_INVALID"; message: string; issues: string[] };
    };

/** Platform-appropriate per-user config path. Never inside a target repository. */
export function defaultConfigPath(ctx: ConfigContext): string {
  if (ctx.platform === "win32") {
    const appData = ctx.env.APPDATA && isAbsolute(ctx.env.APPDATA) ? ctx.env.APPDATA : join(ctx.homedir, "AppData", "Roaming");
    return join(appData, "localization-mcp", "config.json");
  }
  const xdg = ctx.env.XDG_CONFIG_HOME && isAbsolute(ctx.env.XDG_CONFIG_HOME) ? ctx.env.XDG_CONFIG_HOME : join(ctx.homedir, ".config");
  return join(xdg, "localization-mcp", "config.json");
}

function invalid(configPath: string | null, message: string, issues: string[] = []): LoadedConfig {
  return { ok: false, configPath, error: { code: "CONFIG_INVALID", message, issues } };
}

export function loadConfig(ctx: ConfigContext): LoadedConfig {
  const explicit = ctx.env[CONFIG_ENV];
  if (explicit !== undefined && explicit !== "" && !isAbsolute(explicit)) {
    return invalid(null, `${CONFIG_ENV} must be an absolute path.`);
  }
  const configPath = explicit ? explicit : defaultConfigPath(ctx);
  const appliedSources: Array<"defaults" | "file" | "env"> = ["defaults"];
  const warnings: string[] = [];

  let fileValue: unknown = {};
  let fileFound = false;
  // The owner activation policy is trusted only from a file owned by the current user and not group/world-writable
  // (same rule as the owner destinations file); otherwise it is ignored and execution stays DISABLED (fail closed).
  let ownerOnly = false;
  try {
    const stats = statSync(configPath);
    if (!stats.isFile()) return invalid(configPath, "Config path exists but is not a regular file.");
    if (stats.size > MAX_CONFIG_BYTES) return invalid(configPath, `Config file exceeds ${MAX_CONFIG_BYTES} bytes.`);
    if (ctx.platform !== "win32" && (stats.mode & 0o022) !== 0) {
      warnings.push("Config file is group- or world-writable; restrict it to the current user (chmod 600).");
    }
    const uid = typeof process.getuid === "function" ? process.getuid() : null;
    ownerOnly = ctx.platform !== "win32" && uid !== null && stats.uid === uid && (stats.mode & 0o022) === 0;
    const raw = readFileSync(configPath, "utf8");
    fileFound = true;
    try {
      fileValue = JSON.parse(raw);
    } catch (error) {
      return invalid(configPath, `Config file is not valid JSON: ${(error as Error).message}`);
    }
    if (fileValue === null || typeof fileValue !== "object" || Array.isArray(fileValue)) {
      return invalid(configPath, "Config file must contain a JSON object.");
    }
    appliedSources.push("file");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOENT") {
      return invalid(configPath, `Config file could not be read (${code ?? "unknown error"}).`);
    }
    if (explicit) return invalid(configPath, `${CONFIG_ENV} points to a file that does not exist.`);
  }

  const merged: Record<string, unknown> = { ...(fileValue as Record<string, unknown>) };
  const envLevel = ctx.env[LOG_LEVEL_ENV];
  if (envLevel !== undefined && envLevel !== "") {
    if (!(LOG_LEVELS as readonly string[]).includes(envLevel)) {
      return invalid(configPath, `${LOG_LEVEL_ENV} must be one of: ${LOG_LEVELS.join(", ")}.`);
    }
    merged.logLevel = envLevel;
    appliedSources.push("env");
  }

  const parsed = ConfigSchema.safeParse(merged);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`);
    return invalid(configPath, "Configuration failed validation.", issues);
  }
  const config = parsed.data;
  if (config.activation.executionHosts.length > 0) warnings.push("activation.executionHosts is no longer used and is ignored: sending runs only through Send Request in the browser review.");
  if (!ownerOnly && (config.activation.stateDirectory !== "DISABLED" || config.activation.sourceWriter !== "DISABLED")) {
    warnings.push("Owner activation policy IGNORED: the config file must be owned by the current user and not group- or world-writable (chmod 600); execution stays DISABLED.");
    config.activation = { stateDirectory: "DISABLED", sourceWriter: "DISABLED", executionHosts: [] };
  }
  return { ok: true, config, configPath, fileFound, appliedSources, warnings };
}

/** Exposed for documentation tests: the default (empty-file) configuration. */
export function defaultConfig(): Config {
  return ConfigSchema.parse({});
}
