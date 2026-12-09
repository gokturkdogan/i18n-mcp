// @ts-check
import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist/**", "coverage/**", "node_modules/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: { allowDefaultProject: ["eslint.config.js", "scripts/*.mjs"] },
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    // Server code: stdout is reserved for the MCP protocol (REQ-SEC-004).
    files: ["src/**/*.ts"],
    rules: {
      "no-console": "error",
      "no-restricted-imports": [
        "error",
        {
          paths: [
            { name: "node:http", message: "No network access in PHASE 01 (REQ-API-006)." },
            { name: "node:https", message: "No network access in PHASE 01 (REQ-API-006)." },
            { name: "node:net", message: "No network access in PHASE 01 (REQ-API-006)." },
            { name: "node:tls", message: "No network access before PHASE 06 (REQ-API-006)." },
            { name: "node:dns", message: "No DNS lookups: endpoint validation is syntax-only (PHASE 03.1)." },
          ],
        },
      ],
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/consistent-type-imports": "error",
    },
  },
  {
    files: ["eslint.config.js", "scripts/*.mjs"],
    ...tseslint.configs.disableTypeChecked,
  },
);
