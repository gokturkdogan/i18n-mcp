import { App } from "@modelcontextprotocol/ext-apps";
import { AppBridge } from "@modelcontextprotocol/ext-apps/app-bridge";
import { RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { afterEach, describe, expect, it } from "vitest";
import { classifyNativeToolResult, validateActionResult, validateProbeState } from "../../src/ui/probe-logic.js";
import { connectHarness, structured, type ToolResult } from "../helpers/harness.js";

/**
 * FIX-001 lifecycle reproduction with the OFFICIAL ext-apps host bridge
 * (AppBridge) and view class (App), wired in-process to the real server.
 * This models host behavior; it does not prove what Cursor does.
 */

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

async function setup(options: { registerHandlerBeforeConnect: boolean } = { registerHandlerBeforeConnect: true }) {
  const h = await connectHarness({ clientCapabilities: { extensions: { "io.modelcontextprotocol/ui": { mimeTypes: [RESOURCE_MIME_TYPE] } } } });
  const bridge = new AppBridge(h.client, { name: "test-host", version: "0.0.0" }, { serverTools: {} });
  const app = new App({ name: "probe-view", version: "0.0.0" }, {}, { autoResize: false });
  const received: unknown[] = [];
  const handler = (params: unknown) => received.push(params);
  if (options.registerHandlerBeforeConnect) app.ontoolresult = handler;
  const initialized = new Promise<void>((resolve) => (bridge.oninitialized = () => resolve()));
  const [hostSide, viewSide] = InMemoryTransport.createLinkedPair();
  await bridge.connect(hostSide);
  await app.connect(viewSide);
  await initialized;
  cleanups.push(async () => {
    await app.close();
    await bridge.close();
    await h.close();
  });
  return { h, bridge, app, received, handler };
}

const tick = () => new Promise((r) => setTimeout(r, 20));

async function openProbe(h: Awaited<ReturnType<typeof connectHarness>>): Promise<ToolResult> {
  return h.client.callTool({ name: "localization_probe_app", arguments: {} });
}

function textOf(result: ToolResult): string {
  return (result.content as Array<{ type: string; text?: string }>).map((c) => c.text ?? "").join("\n");
}

describe("MCP App initial result lifecycle (official AppBridge + App)", () => {
  it("spec-conformant host: structuredContent reaches a handler registered before connect()", async () => {
    const { h, bridge, received } = await setup();
    const result = await openProbe(h);
    await bridge.sendToolResult(result);
    await tick();
    expect(received).toHaveLength(1);
    const c = classifyNativeToolResult(received[0]);
    expect(c.channel).toBe("structured");
  });

  it("Cursor-style host (text-only result): the view recovers its session and fetches state through the fallback", async () => {
    const { h, bridge, app, received } = await setup();
    const result = await openProbe(h);
    const expectedId = structured(result).probeSessionId as string;
    // Cursor 3.31.11 (static reading) forwards a stored string; non-JSON text becomes { content: [{ type: "text", text }] }.
    await bridge.sendToolResult({ content: [{ type: "text", text: textOf(result) }] } as never);
    await tick();
    const c = classifyNativeToolResult(received[0]);
    expect(c).toEqual({ channel: "text-only", probeSessionId: expectedId });

    const fetched = await app.callServerTool({ name: "localization_probe_app_state", arguments: { probeSessionId: expectedId } });
    const state = validateProbeState(fetched.structuredContent);
    expect(state).toMatchObject({ ok: true, probeSessionId: expectedId });

    const action = await app.callServerTool({
      name: "localization_probe_app_action",
      arguments: { probeSessionId: expectedId, selectedBrandIds: ["beymen", "divarese"] },
    });
    expect(validateActionResult(action.structuredContent, expectedId, ["beymen", "divarese"])).toMatchObject({
      ok: true,
      summary: { records: 2, languageValues: 4 },
    });
    expect(h.observations.appStateFetches).toBe(1);
  });

  it("a handler registered after the notification misses it (the lifecycle class the view avoids)", async () => {
    const { h, bridge, app, received, handler } = await setup({ registerHandlerBeforeConnect: false });
    await bridge.sendToolResult((await openProbe(h)));
    await tick();
    app.ontoolresult = handler;
    await tick();
    expect(received).toHaveLength(0);
  });

  it("state fetch is isolated per session and fails closed for unknown or malformed IDs", async () => {
    const { h, app } = await setup();
    const a = structured(await openProbe(h)).probeSessionId as string;
    const b = structured(await openProbe(h)).probeSessionId as string;
    expect(a).not.toBe(b);
    const fa = await app.callServerTool({ name: "localization_probe_app_state", arguments: { probeSessionId: a } });
    const fb = await app.callServerTool({ name: "localization_probe_app_state", arguments: { probeSessionId: b } });
    expect((fa.structuredContent as { probeSessionId: string }).probeSessionId).toBe(a);
    expect((fb.structuredContent as { probeSessionId: string }).probeSessionId).toBe(b);
    for (const probeSessionId of ["aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", "latest", "*"]) {
      const r = await app.callServerTool({ name: "localization_probe_app_state", arguments: { probeSessionId } });
      expect(r.isError).toBe(true);
      expect(r.structuredContent).toMatchObject({ code: "PROBE_SESSION_NOT_FOUND" });
    }
    const action = await app.callServerTool({
      name: "localization_probe_app_action",
      arguments: { probeSessionId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", selectedBrandIds: ["beymen"] },
    });
    expect(action.isError).toBe(true);
  });

  it("app-initiated confirmation: the server's elicitation reaches the client during an app tool call", async () => {
    const h = await connectHarness({
      clientCapabilities: { elicitation: { form: {} }, extensions: { "io.modelcontextprotocol/ui": { mimeTypes: [RESOURCE_MIME_TYPE] } } },
      setup: (client) => client.setRequestHandler("elicitation/create", () => Promise.resolve({ action: "accept", content: { confirmDiagnostic: true } } as never)),
    });
    const bridge = new AppBridge(h.client, { name: "test-host", version: "0.0.0" }, { serverTools: {} });
    const app = new App({ name: "probe-view", version: "0.0.0" }, {}, { autoResize: false });
    const [hostSide, viewSide] = InMemoryTransport.createLinkedPair();
    await bridge.connect(hostSide);
    await app.connect(viewSide);
    cleanups.push(async () => {
      await app.close();
      await bridge.close();
      await h.close();
    });
    const id = structured(await openProbe(h)).probeSessionId as string;
    const r = await app.callServerTool({
      name: "localization_probe_app_action",
      arguments: { probeSessionId: id, selectedBrandIds: ["network"], requestConfirmation: true },
    });
    expect(r.structuredContent).toMatchObject({ probeSessionId: id, confirmation: { outcome: "accepted", authorization: "none" }, apiRequestSent: false });
    expect(h.observations.elicitations.at(-1)).toMatchObject({ source: "app-probe", outcome: "accepted" });
  });
});
