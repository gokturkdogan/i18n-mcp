import { afterEach, describe, expect, it } from "vitest";
import { connectHarness, structured } from "../helpers/harness.js";

/**
 * Elicitation probe against a CONTROLLED TEST CLIENT. These tests prove the
 * server's handling of each outcome; they say nothing about Cursor's dialog,
 * which must be verified manually (BLK-007 stays open).
 */

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await close?.();
  close = undefined;
});

type Reply = { action: string; content?: Record<string, unknown> } | "hang";

async function probe(reply: Reply | null, config: Record<string, unknown> = {}) {
  const h = await connectHarness({
    clientCapabilities: reply === null ? {} : { elicitation: { form: {} } },
    config,
    setup: (client) => {
      if (reply === null) return;
      client.setRequestHandler("elicitation/create", () =>
        reply === "hang" ? new Promise<never>(() => undefined) : Promise.resolve(reply as never),
      );
    },
  });
  close = h.close;
  const result = await h.client.callTool({ name: "localization_probe_approval", arguments: {} });
  return { h, result, sc: structured(result) };
}

describe("localization_probe_approval (test client)", () => {
  it("reports unsupported and sends no request when the client lacks elicitation", async () => {
    const { sc, h } = await probe(null);
    expect(sc).toMatchObject({ outcome: "unsupported", authorization: "none", mutationPathExists: false });
    expect(h.observations.elicitations.at(-1)?.outcome).toBe("unsupported");
  });

  it("reports accepted with the confirmation value", async () => {
    const { sc } = await probe({ action: "accept", content: { confirmDiagnostic: true } });
    expect(sc).toMatchObject({ outcome: "accepted", confirmValue: true, authorization: "none" });
  });

  it("reports declined", async () => {
    expect((await probe({ action: "decline" })).sc).toMatchObject({ outcome: "declined", confirmValue: null });
  });

  it("reports cancelled", async () => {
    expect((await probe({ action: "cancel" })).sc).toMatchObject({ outcome: "cancelled" });
  });

  it("reports invalid when accepted content does not match the requested schema", async () => {
    const { sc } = await probe({ action: "accept", content: { somethingElse: "yes" } });
    expect(sc.outcome, JSON.stringify(sc)).toBe("invalid");
  });

  it("reports invalid for an unrecognized action", async () => {
    const { sc } = await probe({ action: "approve-everything" });
    expect(sc.outcome, JSON.stringify(sc)).toBe("invalid");
  });

  it("reports timed_out when the client never answers", async () => {
    const { sc } = await probe("hang", { diagnostics: { elicitationTimeoutMs: 200 } });
    expect(sc).toMatchObject({ outcome: "timed_out", authorization: "none" });
  });

  it("app probe action can request a confirmation and reports its outcome without side effects", async () => {
    const h = await connectHarness({
      clientCapabilities: { elicitation: { form: {} } },
      setup: (client) => client.setRequestHandler("elicitation/create", () => Promise.resolve({ action: "decline" } as never)),
    });
    close = h.close;
    const sc = structured(
      await h.client.callTool({ name: "localization_probe_app_action", arguments: { selectedBrandIds: ["network"], requestConfirmation: true } }),
    );
    expect(sc).toMatchObject({ confirmation: { outcome: "declined" }, apiRequestSent: false, repositoryModified: false });
    expect(h.observations.elicitations.at(-1)).toMatchObject({ source: "app-probe", outcome: "declined" });
  });
});
