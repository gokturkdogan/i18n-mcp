import { describe, expect, it } from "vitest";
import { createLogger, redact, REDACTED } from "../../src/logging/logger.js";
import { LocalizationMcpError, toToolErrorResult } from "../../src/errors.js";

function capture() {
  const lines: string[] = [];
  return { lines, logger: createLogger({ level: "debug", sink: { write: (c: string) => lines.push(c) } }) };
}

describe("logger (REQ-SEC-003, REQ-SEC-004)", () => {
  it("writes one JSON object per line to the provided sink and respects the level", () => {
    const { lines, logger } = capture();
    logger.info("hello", { a: 1 });
    logger.setLevel("warn");
    logger.info("suppressed");
    logger.warn("kept");
    expect(lines).toHaveLength(2);
    const first = JSON.parse(lines[0] as string) as Record<string, unknown>;
    expect(first).toMatchObject({ level: "info", msg: "hello", a: 1 });
  });

  it("redacts sensitive keys and registered secret values", () => {
    const { lines, logger } = capture();
    logger.addSecretValues(["s3cr3t-value"]);
    logger.info("token is s3cr3t-value", { authorization: "Bearer abc", nested: { apiKey: "k", ok: "visible s3cr3t-value" } });
    const out = lines.join("");
    expect(out).not.toContain("s3cr3t-value");
    expect(out).not.toContain("Bearer abc");
    expect(out).toContain(REDACTED);
    expect(out).toContain("visible");
  });

  it("redacts inside errors and arrays", () => {
    const value = redact({ list: [{ password: "p" }], error: new Error("failed with s3cr3t") }, ["s3cr3t"]);
    expect(JSON.stringify(value)).not.toMatch(/"p"|s3cr3t/);
  });
});

describe("structured tool errors", () => {
  it("keeps known error codes and hides internal error details", () => {
    const { lines, logger } = capture();
    const known = toToolErrorResult(new LocalizationMcpError("WORKSPACE_INVALID", "bad path"), logger, "t");
    expect(known.isError).toBe(true);
    expect(known.structuredContent).toMatchObject({ code: "WORKSPACE_INVALID", message: "bad path", retryable: false });

    const internal = toToolErrorResult(new Error("secret internals at /private/stack"), logger, "t");
    expect(internal.structuredContent).toMatchObject({ code: "INTERNAL_ERROR" });
    expect(JSON.stringify(internal)).not.toContain("secret internals");
    expect(lines.join("")).toContain("secret internals");
  });
});
