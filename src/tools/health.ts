import { z } from "zod";
import { currentBuildStatus } from "../build-info.js";
import { gitPrerequisite, nodePrerequisite } from "../diagnostics/prerequisites.js";
import { CURRENT_PHASE, MUTATION_STATUS, SERVER_NAME, SERVER_TITLE, SERVER_VERSION } from "../version.js";
import { guarded, textAndStructured, type ToolContext } from "./context.js";

export const HEALTH_TOOL = "localization_health";

const HealthOutput = z.object({
  server: z.object({ name: z.string(), title: z.string(), version: z.string() }),
  transport: z.literal("stdio"),
  runtime: z.object({ node: z.string(), platform: z.string(), arch: z.string() }),
  phase: z.string(),
  readiness: z.enum(["ready", "degraded"]),
  configuration: z.object({
    status: z.enum(["valid", "invalid"]),
    path: z.string().nullable(),
    fileFound: z.boolean(),
    warnings: z.array(z.string()),
    error: z.string().optional(),
  }),
  mutations: z.object({
    localizationApi: z.literal("disabled"),
    sourceReplacement: z.literal("disabled"),
    gitMutation: z.literal("disabled"),
    reason: z.string(),
  }),
  apiConnectivity: z.object({ status: z.literal("not-checked"), reason: z.string() }),
  prerequisites: z.object({
    node: z.object({ version: z.string(), minimum: z.string(), status: z.enum(["SUPPORTED", "UNSUPPORTED"]) }),
    git: z.object({ version: z.string().nullable(), minimum: z.string(), status: z.enum(["SUPPORTED", "UNSUPPORTED", "UNAVAILABLE"]), detail: z.string() }),
  }),
  build: z.object({
    version: z.string(),
    phase: z.string(),
    buildId: z.string(),
    onDiskBuildId: z.string(),
    staleProcess: z.boolean(),
    mode: z.enum(["compiled", "source"]),
    entryPoint: z.string(),
    installDirName: z.string(),
    startedAt: z.string(),
    pid: z.int(),
    registeredToolCount: z.int(),
  }),
});

export function registerHealthTool(ctx: ToolContext): void {
  ctx.server.registerTool(
    HEALTH_TOOL,
    {
      title: "Localization MCP health",
      description:
        "Read-only. Reports server identity, runtime, phase, configuration status and that all mutations are disabled. Makes no network request.",
      inputSchema: z.strictObject({}),
      outputSchema: HealthOutput,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    () =>
      guarded(ctx, HEALTH_TOOL, async () => {
        const cfg = ctx.loadedConfig;
        const node = nodePrerequisite();
        const git = await gitPrerequisite(ctx.git, ctx.installDir);
        const prerequisitesOk = node.status === "SUPPORTED" && git.status === "SUPPORTED";
        const build = currentBuildStatus();
        const structured: z.infer<typeof HealthOutput> = {
          server: { name: SERVER_NAME, title: SERVER_TITLE, version: SERVER_VERSION },
          transport: "stdio",
          runtime: { node: process.version, platform: process.platform, arch: process.arch },
          phase: CURRENT_PHASE,
          readiness: cfg.ok && prerequisitesOk ? "ready" : "degraded",
          configuration: cfg.ok
            ? { status: "valid", path: cfg.configPath, fileFound: cfg.fileFound, warnings: cfg.warnings }
            : { status: "invalid", path: cfg.configPath, fileFound: false, warnings: [], error: cfg.error.message },
          mutations: { ...MUTATION_STATUS },
          apiConnectivity: {
            status: "not-checked",
            reason: "The server contains no network transport and makes no network requests (API client foundation only, no production caller). Live writes are blocked by BLK-001…BLK-007 and BLK-009.",
          },
          prerequisites: { node, git },
          build: { version: SERVER_VERSION, phase: CURRENT_PHASE, ...build, registeredToolCount: ctx.registeredTools.length },
        };
        const text = [
          `${SERVER_TITLE} ${SERVER_VERSION} (${CURRENT_PHASE}) — ${structured.readiness}`,
          `Build: ${build.buildId} (${build.mode}) · entry ${build.entryPoint} in ${build.installDirName} · pid ${build.pid} started ${build.startedAt} · ${ctx.registeredTools.length} tools registered`,
          ...(build.staleProcess
            ? [`WARNING: STALE PROCESS — the build on disk (${build.onDiskBuildId}) differs from the code this process loaded (${build.buildId}). Restart the MCP server.`]
            : []),
          `Transport: stdio · Node ${process.version} · ${process.platform}/${process.arch}`,
          `Prerequisites: Node ${node.version} (minimum ${node.minimum}) ${node.status} · Git ${git.version ?? "?"} (minimum verified ${git.minimum}) ${git.status}${git.status === "SUPPORTED" ? "" : ` — ${git.detail}`}`,
          `Configuration: ${structured.configuration.status}${cfg.ok ? "" : ` — ${cfg.error.message}`}`,
          "Mutations: localization API DISABLED · source replacement DISABLED · Git mutation DISABLED",
          "API connectivity: not checked (the diagnostic foundation makes no requests)",
        ].join("\n");
        return textAndStructured(text, structured);
      }),
  );
}
