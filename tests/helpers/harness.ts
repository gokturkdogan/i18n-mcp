import type { BrowserLauncher } from "../../src/browser/launch.js";
import type { Transport } from "../../src/api/client.js";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { resolve } from "node:path";
import { ConfigSchema } from "../../src/config/schema.js";
import type { LoadedConfig } from "../../src/config/load-config.js";
import type { GitRunner } from "../../src/git/git-runner.js";
import { createLogger, type LogSink } from "../../src/logging/logger.js";
import { createLocalizationServer } from "../../src/server/create-server.js";

export const PROJECT_ROOT = resolve(import.meta.dirname, "../..");

export type ClientCapabilitiesInput = ConstructorParameters<typeof Client>[1] extends infer O
  ? O extends { capabilities?: infer C }
    ? C
    : never
  : never;

export interface HarnessOptions {
  clientCapabilities?: ClientCapabilitiesInput;
  config?: Record<string, unknown>;
  loadedConfig?: LoadedConfig;
  env?: Record<string, string | undefined>;
  homedir?: string;
  setup?: (client: Client) => void;
  /** Inject a Git runner (e.g. isolated from the developer's Git config). */
  git?: GitRunner;
  /** Inject the API transport (activation tests: the real Node transport in its TEST-ONLY loopback mode). */
  transport?: Transport;
  /** The test client's self-reported clientInfo.name (default "test-client"). */
  clientName?: string;
  /** Browser launcher seam (default: records the request and never opens a real browser). */
  browserLauncher?: BrowserLauncher;
}

/**
 * In-process client/server pair over the SDK's InMemoryTransport.
 * The client here is a controlled TEST client; its behavior says nothing
 * about how Cursor behaves.
 */
export async function connectHarness(options: HarnessOptions = {}) {
  const logLines: string[] = [];
  const sink: LogSink = { write: (chunk: string) => logLines.push(chunk) };
  const logger = createLogger({ level: "debug", sink });
  const loadedConfig: LoadedConfig = options.loadedConfig ?? {
    ok: true,
    config: ConfigSchema.parse(options.config ?? {}),
    configPath: "/nonexistent/config.json",
    fileFound: false,
    appliedSources: ["defaults"],
    warnings: [],
  };
  const { server, observations, context } = createLocalizationServer({
    logger,
    loadedConfig,
    env: options.env ?? {},
    installDir: PROJECT_ROOT,
    homedir: options.homedir ?? "/nonexistent-home-for-tests",
    cwd: PROJECT_ROOT,
    ...(options.git ? { git: options.git } : {}),
    ...(options.transport ? { transport: options.transport } : {}),
    browserLauncher: options.browserLauncher ?? (() => Promise.resolve({ status: "FAILED" as const, detail: "tests never open a real browser" })),
  });
  const client = new Client({ name: options.clientName ?? "test-client", version: "0.0.0" }, { capabilities: options.clientCapabilities ?? {} });
  options.setup?.(client);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  // Like a real host: list tools first, so the SDK client validates every structuredContent against the
  // advertised outputSchema (strict JSON Schema, no additional properties) on each later call.
  await client.listTools();
  return {
    client,
    server,
    observations,
    /** In-process tool context (stores) for synthetic writer tests only. */
    context,
    logLines,
    close: async (): Promise<void> => {
      await client.close();
      await server.close();
    },
  };
}

export type ToolResult = Awaited<ReturnType<Client["callTool"]>>;

export function structured(result: ToolResult): Record<string, unknown> {
  const sc = (result as { structuredContent?: Record<string, unknown> }).structuredContent;
  if (!sc) throw new Error(`Tool result has no structuredContent: ${JSON.stringify(result)}`);
  return sc;
}
