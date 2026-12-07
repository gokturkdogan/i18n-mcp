import type { ToolInfo } from "../diagnostics/capabilities.js";

/** The complete tool surface (PHASE 04). Every tool is read-only. */
export const TOOL_INFO: ToolInfo[] = [
  { name: "localization_health", visibility: ["model"] },
  { name: "localization_get_capabilities", visibility: ["model"] },
  { name: "localization_probe_workspace", visibility: ["model"] },
  { name: "localization_probe_approval", visibility: ["model"] },
  { name: "localization_probe_app", visibility: ["model", "app"] },
  { name: "localization_probe_app_state", visibility: ["app"] },
  { name: "localization_probe_app_action", visibility: ["app"] },
  { name: "localization_scan_git_scope", visibility: ["model"] },
  { name: "localization_get_git_scope", visibility: ["model"] },
  { name: "localization_validate_git_scope", visibility: ["model"] },
  { name: "localization_narrow_git_scope", visibility: ["model"] },
  { name: "localization_discover_repository", visibility: ["model"] },
  { name: "localization_get_repository_profile", visibility: ["model"] },
  { name: "localization_check_existing_keys", visibility: ["model"] },
  { name: "localization_validate_repository_profile", visibility: ["model"] },
  { name: "localization_open_payload_demo", visibility: ["model", "app"] },
  { name: "localization_payload_demo_update", visibility: ["app"] },
  { name: "localization_extract_static_texts", visibility: ["model"] },
  { name: "localization_get_extraction", visibility: ["model"] },
  { name: "localization_validate_extraction", visibility: ["model"] },
  { name: "localization_narrow_extraction", visibility: ["model"] },
];
