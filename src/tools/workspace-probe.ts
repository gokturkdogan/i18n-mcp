import { z } from "zod";
import { SdkError, SdkErrorCode } from "@modelcontextprotocol/server";
import { probeWorkspace, WORKSPACE_ENV, type RootsInfo } from "../workspace/workspace-probe.js";
import { guarded, requireValidConfig, textAndStructured, type ToolContext } from "./context.js";

export const WORKSPACE_PROBE_TOOL = "localization_probe_workspace";

const Input = z.object({
  workspacePath: z
    .string()
    .min(1)
    .max(4096)
    .optional()
    .describe("Absolute path of the candidate target repository (e.g. the folder open in Cursor). Never resolved against the server's cwd."),
  useRoots: z.boolean().default(true).describe("Also ask the client for its MCP roots (roots/list) when advertised."),
});

export function registerWorkspaceProbeTool(ctx: ToolContext): void {
  ctx.server.registerTool(
    WORKSPACE_PROBE_TOOL,
    {
      title: "Probe workspace identification",
      description:
        "Read-only diagnostic. Validates how the target repository would be identified (explicit path, LOCALIZATION_MCP_WORKSPACE, MCP roots). Runs only `git rev-parse`/`git symbolic-ref`; does not scan source files and modifies nothing.",
      inputSchema: Input,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    (args) =>
      guarded(ctx, WORKSPACE_PROBE_TOOL, async () => {
        const config = requireValidConfig(ctx);
        const roots = args.useRoots ? await fetchRoots(ctx, config.diagnostics.rootsTimeoutMs) : { status: "not-requested" as const, uris: [] };
        const report = await probeWorkspace(args.workspacePath, {
          git: ctx.git,
          installDir: ctx.installDir,
          homedir: ctx.homedir,
          allowedRoots: config.workspace.allowedRoots,
          cwd: ctx.cwd,
          envValue: ctx.env[WORKSPACE_ENV],
          roots,
        });
        const lines = [
          `Resolution: ${report.resolution.status}${report.resolution.code ? ` [${report.resolution.code}]` : ""} — ${report.resolution.message}`,
        ];
        if (report.resolution.repositoryRoot) lines.push(`Repository root: ${report.resolution.repositoryRoot} (sources: ${report.resolution.sources?.join(", ") ?? "-"})`);
        for (const c of report.candidates) {
          lines.push(
            `- ${c.source}: ${c.status}${c.reasonCode ? ` [${c.reasonCode}]` : ""} ${c.input}` +
              (c.repositoryRoot ? ` → root ${c.repositoryRoot}${c.branch ? ` @ ${c.branch}` : c.headState === "unborn" ? " (unborn HEAD)" : " (detached)"}` : "") +
              (c.reason ? ` — ${c.reason}` : ""),
          );
        }
        lines.push(`Roots: ${report.roots.status} (${report.roots.uris.length})`);
        lines.push(`Env ${WORKSPACE_ENV}: ${report.environment.present ? (report.environment.uninterpolatedPlaceholder ? "present, NOT interpolated" : "present") : "absent"}`);
        lines.push(`process.cwd() = ${report.processCwd.path} (never used for resolution)`);
        return textAndStructured(lines.join("\n"), report as unknown as Record<string, unknown>);
      }),
  );
}

async function fetchRoots(ctx: ToolContext, timeoutMs: number): Promise<RootsInfo> {
  const low = ctx.server.server;
  if (low.getClientCapabilities()?.roots === undefined) return { status: "not-advertised", uris: [] };
  const at = new Date().toISOString();
  try {
    const result = await low.listRoots(undefined, { timeout: timeoutMs });
    const uris = result.roots.map((r) => r.uri);
    ctx.observations.roots = { status: "ok", count: uris.length, at };
    return { status: "ok", uris };
  } catch (error) {
    const timedOut = error instanceof SdkError && error.code === SdkErrorCode.RequestTimeout;
    ctx.observations.roots = { status: timedOut ? "timeout" : "error", count: 0, at };
    return { status: timedOut ? "timeout" : "error", uris: [], error: error instanceof Error ? error.message : String(error) };
  }
}
