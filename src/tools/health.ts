import { z } from "zod";
import { currentBuildStatus } from "../build-info.js";
import { gitPrerequisite, nodePrerequisite } from "../diagnostics/prerequisites.js";
import { GIT_MUTATION, SERVER_NAME, SERVER_TITLE, SERVER_VERSION } from "../version.js";
import { writerPolicyUsable } from "../replace/prerequisites.js";
import { storedOperationsReport } from "../operation/interrupted.js";
import { OPERATION_STATES } from "../operation/model.js";
import { activationPolicy, guarded, textAndStructured, type ToolContext } from "./context.js";
import { executionEnv } from "./execution.js";

export const HEALTH_TOOL = "localization_health";

const HealthOutput = z.object({
  server: z.object({ name: z.string(), title: z.string(), version: z.string() }),
  transport: z.literal("stdio"),
  runtime: z.object({ node: z.string(), platform: z.string(), arch: z.string() }),
  readiness: z.enum(["ready", "degraded"]),
  configuration: z.object({
    status: z.enum(["valid", "invalid"]),
    path: z.string().nullable(),
    fileFound: z.boolean(),
    warnings: z.array(z.string()),
    error: z.string().optional(),
  }),
  mutations: z.object({
    localizationApi: z.enum(["one-click", "disabled"]),
    sourceReplacement: z.enum(["one-click", "disabled"]),
    gitMutation: z.literal("disabled"),
    reason: z.string(),
  }),
  activation: z.object({ stateDirectory: z.enum(["DISABLED", "ENABLED"]), stateDirectoryStatus: z.string(), sourceWriter: z.enum(["DISABLED", "IN_PLACE", "ATOMIC_SAME_DIRECTORY"]) }),
  apiConnectivity: z.object({ status: z.literal("not-checked"), reason: z.string() }),
  storedOperations: z
    .object({
      available: z.boolean(),
      inProgressTotal: z.int(),
      inProgress: z.array(z.object({ operationId: z.string(), repositoryName: z.string(), inProgress: z.enum(["SUBMISSION", "REPLACEMENT"]), state: z.enum(OPERATION_STATES), updatedAt: z.string(), classification: z.enum(["ACTIVE_IN_THIS_SERVER", "ACTIVE_IN_OTHER_PROCESS", "INTERRUPTED", "UNCERTAIN", "UNRESOLVED_LOCK_RELEASED"]) })),
      corrupt: z.int(),
      problem: z.string().nullable(),
    })
    .describe("Read-only: operation records left in progress in the owner state directory (earlier or other server processes) and unreadable records. Nothing is resumed, resent or unlocked automatically."),
  prerequisites: z.object({
    node: z.object({ version: z.string(), minimum: z.string(), status: z.enum(["SUPPORTED", "UNSUPPORTED"]) }),
    git: z.object({ version: z.string().nullable(), minimum: z.string(), status: z.enum(["SUPPORTED", "UNSUPPORTED", "UNAVAILABLE"]), detail: z.string() }),
  }),
  build: z.object({
    version: z.string(),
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
        "Read-only. Reports server identity, build, runtime, configuration status and whether execution is available under the owner activation policy. Makes no network request.",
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
        const policy = activationPolicy(ctx);
        const apiAvailable = cfg.ok && ctx.stateDir !== null;
        const writer = writerPolicyUsable(policy.sourceWriter);
        const srcAvailable = apiAvailable && writer.ok;
        const build = currentBuildStatus();
        const stored = storedOperationsReport(executionEnv(ctx));
        const structured: z.infer<typeof HealthOutput> = {
          server: { name: SERVER_NAME, title: SERVER_TITLE, version: SERVER_VERSION },
          transport: "stdio",
          runtime: { node: process.version, platform: process.platform, arch: process.arch },
          readiness: cfg.ok && prerequisitesOk ? "ready" : "degraded",
          configuration: cfg.ok
            ? { status: "valid", path: cfg.configPath, fileFound: cfg.fileFound, warnings: cfg.warnings }
            : { status: "invalid", path: cfg.configPath, fileFound: false, warnings: [], error: cfg.error.message },
          mutations: { localizationApi: srcAvailable ? "one-click" : "disabled", sourceReplacement: srcAvailable ? "one-click" : "disabled", gitMutation: GIT_MUTATION, reason: srcAvailable ? "Send Request in the browser review sends the exact reviewed JSON once and, after a complete verified response, localizes the source texts automatically. No agent-callable tool sends or writes." : `Disabled by the owner activation policy or its prerequisites: ${ctx.stateDirProblem ?? (writer.ok ? "unknown" : writer.detail)}.` },
          activation: { stateDirectory: policy.stateDirectory, stateDirectoryStatus: ctx.stateDir ? "OPEN" : ctx.stateDirProblem ?? "unavailable", sourceWriter: policy.sourceWriter },
          apiConnectivity: {
            status: "not-checked",
            reason: "Health never contacts the API. The endpoint is reached only by Send Request in the browser review (VPN required for the internal endpoint).",
          },
          storedOperations: stored,
          prerequisites: { node, git },
          build: { version: SERVER_VERSION, ...build, registeredToolCount: ctx.registeredTools.length },
        };
        const text = [
          `${SERVER_TITLE} ${SERVER_VERSION} — ${structured.readiness}`,
          `Build: ${build.buildId} (${build.mode}) · entry ${build.entryPoint} in ${build.installDirName} · pid ${build.pid} started ${build.startedAt} · ${ctx.registeredTools.length} tools registered`,
          ...(build.staleProcess
            ? [`WARNING: STALE PROCESS — the build on disk (${build.onDiskBuildId}) differs from the code this process loaded (${build.buildId}). Restart the MCP server.`]
            : []),
          `Transport: stdio · Node ${process.version} · ${process.platform}/${process.arch}`,
          `Prerequisites: Node ${node.version} (minimum ${node.minimum}) ${node.status} · Git ${git.version ?? "?"} (minimum verified ${git.minimum}) ${git.status}${git.status === "SUPPORTED" ? "" : ` — ${git.detail}`}`,
          `Configuration: ${structured.configuration.status}${cfg.ok ? (cfg.warnings.length ? ` — WARNING: ${cfg.warnings.join(" ")}` : "") : ` — ${cfg.error.message}`}`,
          `Execution: one-click Send Request ${srcAvailable ? `available (API once + automatic ${policy.sourceWriter} source localization)` : "DISABLED"} · source writer ${srcAvailable ? policy.sourceWriter : policy.sourceWriter === "ATOMIC_SAME_DIRECTORY" ? "REFUSED (ATOMIC_SAME_DIRECTORY cannot preserve file metadata; use IN_PLACE)" : "DISABLED"} · Git mutation DISABLED`,
          `Owner activation policy: stateDirectory ${policy.stateDirectory}${ctx.stateDir ? " (open)" : ` (${ctx.stateDirProblem ?? "unavailable"})`} · sourceWriter ${policy.sourceWriter}`,
          ...(stored.inProgressTotal || stored.corrupt || stored.problem
            ? [`Stored operations: ${stored.inProgressTotal} left in progress (${stored.inProgress.map((o) => `${o.operationId} ${o.inProgress} ${o.classification}`).join("; ")})${stored.corrupt ? ` · ${stored.corrupt} unreadable record(s)` : ""}${stored.problem ? ` · ${stored.problem}` : ""} — inspect with localization_inspect_recovery; nothing is resumed automatically (PRODUCTION_ACTIVATION.md §F)`]
            : []),
          "API connectivity: not checked by health",
        ].join("\n");
        return textAndStructured(text, structured);
      }),
  );
}
