import type { ToolInfo } from "../diagnostics/capabilities.js";

/** The complete diagnostic tool surface (PHASE 01.1). All tools are diagnostic and read-only. */
export const TOOL_INFO: ToolInfo[] = [
  { name: "localization_health", visibility: ["model"] },
  { name: "localization_get_capabilities", visibility: ["model"] },
  { name: "localization_probe_workspace", visibility: ["model"] },
  { name: "localization_probe_approval", visibility: ["model"] },
  { name: "localization_probe_app", visibility: ["model", "app"] },
  { name: "localization_probe_app_state", visibility: ["app"] },
  { name: "localization_probe_app_action", visibility: ["app"] },
];
