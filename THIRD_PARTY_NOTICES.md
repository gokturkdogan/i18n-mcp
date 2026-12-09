# Third-party notices — Localization MCP

Localization MCP itself is internal software (`UNLICENSED`, not for publication). At run time it loads the open-source packages below (the production dependency tree of `pnpm-lock.yaml`, listed with `pnpm licenses list --prod`). Each installed package keeps its own license file under `node_modules/<package>/`; those texts apply. Some packages are installed only as transitive dependencies of the official MCP SDK (e.g. client/HTTP helpers) and are never imported by the server code (production reachability audit, AC-114).

| Package | Version | License |
|---|---|---|
| `@babel/helper-string-parser` | 7.29.17 | MIT |
| `@babel/helper-validator-identifier` | 7.29.17 | MIT |
| `@babel/parser` | 7.29.17 | MIT |
| `@babel/types` | 7.29.17 | MIT |
| `@modelcontextprotocol/client` | 2.4.0 | Apache-2.0 |
| `@modelcontextprotocol/core` | 2.4.0 | Apache-2.0 |
| `@modelcontextprotocol/ext-apps` | 2.0.4 | MIT |
| `@modelcontextprotocol/server` | 2.4.0 | Apache-2.0 |
| `@standard-schema/spec` | 1.1.0 | MIT |
| `@vue/compiler-core` | 3.5.47 | MIT |
| `@vue/compiler-dom` | 3.5.47 | MIT |
| `@vue/shared` | 3.5.47 | MIT |
| `cross-spawn` | 7.1.2 | MIT |
| `entities` | 7.0.1, 9.0.0 | BSD-2-Clause |
| `estree-walker` | 2.0.2 | MIT |
| `eventsource` | 3.0.7 | MIT |
| `eventsource-parser` | 3.1.1 | MIT |
| `isexe` | 2.0.0 | ISC |
| `jose` | 6.2.19 | MIT |
| `parse5` | 8.1.1 | MIT |
| `path-key` | 3.1.1 | MIT |
| `pkce-challenge` | 5.0.2 | MIT |
| `shebang-command` | 2.0.0 | MIT |
| `shebang-regex` | 3.0.0 | MIT |
| `source-map-js` | 1.3.0 | BSD-3-Clause |
| `typescript` | 6.0.3 | Apache-2.0 |
| `which` | 2.0.2 | ISC |
| `zod` | 4.6.7 | MIT |
