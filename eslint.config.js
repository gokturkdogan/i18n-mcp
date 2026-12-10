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
            { name: "node:http", message: "Network modules only in src/api/http-transport.ts (and node:http in the loopback review listener)." },
            { name: "node:https", message: "Network modules only in src/api/http-transport.ts." },
            { name: "node:net", message: "Network modules only in src/api/http-transport.ts." },
            { name: "node:tls", message: "Network modules only in src/api/http-transport.ts." },
            { name: "node:dns", message: "No DNS lookups: endpoint validation is syntax-only." },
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
  {
    // The ONE reviewed API transport module may use the built-in network modules. Every other server file keeps the
    // restriction above (static and compiled reachability tests enforce it too).
    files: ["src/api/http-transport.ts"],
    rules: { "no-restricted-imports": "off" },
  },
  {
    // The Local Browser Review listener may use node:http ONLY (loopback server; no outbound modules).
    files: ["src/browser/review-server.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            { name: "node:https", message: "The review listener is loopback HTTP only." },
            { name: "node:net", message: "The review listener is loopback HTTP only." },
            { name: "node:tls", message: "The review listener is loopback HTTP only." },
            { name: "node:dns", message: "No DNS lookups." },
          ],
        },
      ],
    },
  },
);
