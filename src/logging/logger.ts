import { format } from "node:util";

/**
 * Structured stderr logger (REQ-SEC-004). stdout is reserved for the MCP
 * protocol; this module never writes to stdout.
 */

export const LOG_LEVELS = ["error", "warn", "info", "debug"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export type LogFields = Record<string, unknown>;

export interface Logger {
  error(message: string, fields?: LogFields): void;
  warn(message: string, fields?: LogFields): void;
  info(message: string, fields?: LogFields): void;
  debug(message: string, fields?: LogFields): void;
  setLevel(level: LogLevel): void;
  /** Registers literal secret values that must never appear in log output. */
  addSecretValues(values: readonly string[]): void;
}

export interface LogSink {
  write(chunk: string): unknown;
}

const SENSITIVE_KEY = /(secret|token|password|passwd|authorization|api[-_]?key|cookie|credential|private[-_]?key)/i;
export const REDACTED = "[REDACTED]";

/** Recursively redacts sensitive keys and registered secret values. Exported for tests. */
export function redact(value: unknown, secrets: readonly string[], depth = 0): unknown {
  if (depth > 8) return "[TRUNCATED]";
  if (typeof value === "string") {
    let out = value;
    for (const secret of secrets) {
      if (secret.length >= 4) out = out.split(secret).join(REDACTED);
    }
    return out;
  }
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redact(value.message, secrets, depth + 1),
      stack: typeof value.stack === "string" ? redact(value.stack, secrets, depth + 1) : undefined,
    };
  }
  if (Array.isArray(value)) return value.map((item) => redact(item, secrets, depth + 1));
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(value)) {
      out[key] = SENSITIVE_KEY.test(key) ? REDACTED : redact(inner, secrets, depth + 1);
    }
    return out;
  }
  return value;
}

export function createLogger(options: { level?: LogLevel; sink?: LogSink } = {}): Logger {
  let threshold = LOG_LEVELS.indexOf(options.level ?? "info");
  const sink: LogSink = options.sink ?? process.stderr;
  const secrets: string[] = [];

  const emit = (level: LogLevel, message: string, fields?: LogFields): void => {
    if (LOG_LEVELS.indexOf(level) > threshold) return;
    const record = {
      ts: new Date().toISOString(),
      level,
      msg: redact(message, secrets),
      ...(fields ? (redact(fields, secrets) as LogFields) : {}),
    };
    let line: string;
    try {
      line = JSON.stringify(record);
    } catch {
      line = JSON.stringify({ ts: record.ts, level, msg: record.msg, note: "fields not serializable" });
    }
    sink.write(`${line}\n`);
  };

  return {
    error: (m, f) => emit("error", m, f),
    warn: (m, f) => emit("warn", m, f),
    info: (m, f) => emit("info", m, f),
    debug: (m, f) => emit("debug", m, f),
    setLevel: (level) => {
      threshold = LOG_LEVELS.indexOf(level);
    },
    addSecretValues: (values) => {
      secrets.push(...values.filter((v) => v.length > 0));
    },
  };
}

/**
 * Defense in depth: route any console output (e.g. from a dependency) to the
 * logger so it can never corrupt the stdio protocol stream.
 */
export function redirectConsoleToLogger(logger: Logger): void {
  const toLogger =
    (level: "info" | "warn" | "error" | "debug") =>
    (...args: unknown[]): void => {
      logger[level]("console output redirected to stderr", { output: format(...args) });
    };
  /* eslint-disable no-console -- deliberately replacing console methods so nothing can reach protocol stdout */
  console.log = toLogger("info");
  console.info = toLogger("info");
  console.debug = toLogger("debug");
  console.warn = toLogger("warn");
  console.error = toLogger("error");
  console.trace = toLogger("debug");
  /* eslint-enable no-console */
}
