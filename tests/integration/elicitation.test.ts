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

  it("accept with confirmDiagnostic=false is accepted_unconfirmed, never accepted (FIX-006)", async () => {
    const { sc } = await probe({ action: "accept", content: { confirmDiagnostic: false } });
    expect(sc).toMatchObject({ outcome: "accepted_unconfirmed", confirmValue: false, authorization: "none" });
  });

  it("accept with a wrongly typed confirmation field is invalid", async () => {
    const { sc } = await probe({ action: "accept", content: { confirmDiagnostic: "yes" } });
    expect(sc.outcome, JSON.stringify(sc)).toBe("invalid");
  });

  it("a response arriving after the timeout cannot turn a timed-out probe into accepted", async () => {
    let lateResponseSent = false;
    const h = await connectHarness({
      clientCapabilities: { elicitation: { form: {} } },
      config: { diagnostics: { elicitationTimeoutMs: 150 } },
      setup: (client) =>
        client.setRequestHandler("elicitation/create", async () => {
          await new Promise((r) => setTimeout(r, 400));
          lateResponseSent = true;
          return { action: "accept", content: { confirmDiagnostic: true } } as never;
        }),
    });
    close = h.close;
    const sc = structured(await h.client.callTool({ name: "localization_probe_approval", arguments: {} }));
    expect(sc.outcome).toBe("timed_out");
    await new Promise((r) => setTimeout(r, 500));
    expect(lateResponseSent).toBe(true);
    expect(h.observations.elicitations.map((e) => e.outcome)).toEqual(["timed_out"]);
  });

  it("concurrent pending confirmations are answered independently (no cross-resolution)", async () => {
    const h = await connectHarness({
      clientCapabilities: { elicitation: { form: {} } },
      setup: (client) =>
        client.setRequestHandler("elicitation/create", async (request) => {
          const message = (request.params as { message: string }).message;
          const probeId = /Probe ID: (\S+)/.exec(message)?.[1] ?? "";
          // The first request (by arrival) is answered LAST with decline; later ones immediately with accept.
          const first = seen.length === 0;
          seen.push(probeId);
          if (first) await new Promise((r) => setTimeout(r, 200));
          return (first ? { action: "decline" } : { action: "accept", content: { confirmDiagnostic: true } }) as never;
        }),
    });
    const seen: string[] = [];
    close = h.close;
    const [a, b] = await Promise.all([
      h.client.callTool({ name: "localization_probe_approval", arguments: {} }),
      h.client.callTool({ name: "localization_probe_approval", arguments: {} }),
    ]);
    const results = [structured(a), structured(b)];
    const byId = new Map(results.map((r) => [r.probeId as string, r.outcome]));
    expect(byId.get(seen[0] as string)).toBe("declined");
    expect(byId.get(seen[1] as string)).toBe("accepted");
  });

  it("cancelling the tool call while the dialog is pending yields aborted (FIX-006)", async () => {
    let requestSeen: () => void = () => undefined;
    const seen = new Promise<void>((r) => (requestSeen = r));
    const h = await connectHarness({
      clientCapabilities: { elicitation: { form: {} } },
      setup: (client) =>
        client.setRequestHandler("elicitation/create", () => {
          requestSeen();
          return new Promise<never>(() => undefined);
        }),
    });
    close = h.close;
    const controller = new AbortController();
    const call = h.client.callTool({ name: "localization_probe_approval", arguments: {} }, { signal: controller.signal });
    await seen;
    controller.abort();
    await expect(call).rejects.toThrow();
    await new Promise((r) => setTimeout(r, 100));
    expect(h.observations.elicitations.at(-1)?.outcome).toBe("aborted");
  });

  it("client disconnection while the dialog is pending yields a non-authorizing outcome", async () => {
    let requestSeen: () => void = () => undefined;
    const seen = new Promise<void>((r) => (requestSeen = r));
    const h = await connectHarness({
      clientCapabilities: { elicitation: { form: {} } },
      setup: (client) =>
        client.setRequestHandler("elicitation/create", () => {
          requestSeen();
          return new Promise<never>(() => undefined);
        }),
    });
    const call = h.client.callTool({ name: "localization_probe_approval", arguments: {} }).catch(() => undefined);
    await seen;
    await h.client.close();
    await call;
    await new Promise((r) => setTimeout(r, 100));
    expect(h.observations.elicitations.at(-1)?.outcome).toBe("aborted");
    await h.server.close();
  });

  it("app probe action can request a confirmation and reports its outcome without side effects", async () => {
    const h = await connectHarness({
      clientCapabilities: { elicitation: { form: {} } },
      setup: (client) => client.setRequestHandler("elicitation/create", () => Promise.resolve({ action: "decline" } as never)),
    });
    close = h.close;
    const { probeSessionId } = structured(await h.client.callTool({ name: "localization_probe_app", arguments: {} }));
    const sc = structured(
      await h.client.callTool({ name: "localization_probe_app_action", arguments: { probeSessionId, selectedBrandIds: ["network"], requestConfirmation: true } }),
    );
    expect(sc).toMatchObject({ confirmation: { outcome: "declined" }, apiRequestSent: false, repositoryModified: false });
    expect(h.observations.elicitations.at(-1)).toMatchObject({ source: "app-probe", outcome: "declined" });
  });
});
