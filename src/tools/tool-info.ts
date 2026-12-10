import type { ToolInfo } from "../diagnostics/capabilities.js";

/**
 * The complete tool surface. No tool sends an API request, writes a source file or mutates Git: sending and source
 * localization happen only through Send Request in the browser review (server-owned one-click execution).
 */
export const TOOL_INFO: ToolInfo[] = [
  { name: "localization_health", visibility: ["model"] },
  { name: "localization_get_capabilities", visibility: ["model"] },
  { name: "localization_probe_workspace", visibility: ["model"] },
  { name: "localization_scan_git_scope", visibility: ["model"] },
  { name: "localization_get_git_scope", visibility: ["model"] },
  { name: "localization_validate_git_scope", visibility: ["model"] },
  { name: "localization_narrow_git_scope", visibility: ["model"] },
  { name: "localization_discover_repository", visibility: ["model"] },
  { name: "localization_get_repository_profile", visibility: ["model"] },
  { name: "localization_check_existing_keys", visibility: ["model"] },
  { name: "localization_validate_repository_profile", visibility: ["model"] },
  { name: "localization_extract_static_texts", visibility: ["model"] },
  { name: "localization_get_extraction", visibility: ["model"] },
  { name: "localization_validate_extraction", visibility: ["model"] },
  { name: "localization_narrow_extraction", visibility: ["model"] },
  { name: "localization_prepare_translation_draft", visibility: ["model"] },
  { name: "localization_propose_translations", visibility: ["model"] },
  { name: "localization_get_translation_draft", visibility: ["model"] },
  { name: "localization_validate_translation_draft", visibility: ["model"] },
  { name: "localization_prepare_payload_plan", visibility: ["model"] },
  { name: "localization_get_payload_plan", visibility: ["model"] },
  { name: "localization_validate_payload_plan", visibility: ["model"] },
  { name: "localization_open_review", visibility: ["model", "app"] },
  { name: "localization_update_review", visibility: ["app"] },
  { name: "localization_confirm_review", visibility: ["model", "app"] },
  { name: "localization_open_browser_review", visibility: ["model", "app"] },
  { name: "localization_prepare_source_diff", visibility: ["model"] },
  { name: "localization_get_source_diff", visibility: ["model"] },
  { name: "localization_validate_source_diff", visibility: ["model"] },
  { name: "localization_prepare_operation", visibility: ["model"] },
  { name: "localization_get_operation_status", visibility: ["model"] },
  { name: "localization_get_operation_payload", visibility: ["model"] },
  { name: "localization_inspect_recovery", visibility: ["model"] },
  // Manual path only: records a pasted response after a host dialog (sends nothing, writes no source).
  { name: "localization_record_manual_response", visibility: ["model", "app"] },
];
