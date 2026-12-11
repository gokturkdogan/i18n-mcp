# Contributing to Localization MCP

Read [AGENTS.md](AGENTS.md) first: it is the binding engineering governance for humans and coding agents. This file covers the practical workflow.

## Development setup (macOS)

Prerequisites: macOS, Node.js `>=22.12.0`, pnpm 10.28.2 (`corepack enable pnpm`), Git `>=2.54.0`.

```bash
pnpm install --frozen-lockfile
pnpm check
```

To run the server from your checkout in an IDE, follow [docs/INSTALLATION.md](docs/INSTALLATION.md) §3 (source checkout). Never point a development build at real company data without the owner's explicit approval.

## Commands

| Command | What it does |
|---|---|
| `pnpm build` | Cleans `dist/` and compiles `src/` |
| `pnpm dev` | Compiles in watch mode |
| `pnpm start` | `node dist/index.js` (stdio; waits for an MCP client) |
| `pnpm typecheck` / `pnpm lint` | Strict type check / ESLint |
| `pnpm test` | Builds `dist/` (global setup) and runs all Vitest tests (max 4 workers) |
| `pnpm check` | typecheck → lint → build → test (the required quality gate); unattended: `caffeinate -ims pnpm check`, so that macOS does not sleep during the run ([docs/TESTING.md](docs/TESTING.md) §1) |
| `pnpm cursor-config` / `pnpm claude-code-config` / `pnpm activation-config` | Print IDE registration or activation commands; they write nothing |
| `pnpm pack --pack-destination <dir>` | Local package for inspection (never publish) |
| `pnpm audit` | Dependency audit against the configured registry |

Tests create temporary Git repositories under the OS temp directory and block every non-loopback network connection. See [docs/TESTING.md](docs/TESTING.md).

## Change workflow

1. Follow the workflow in [AGENTS.md §9](AGENTS.md): read the governing documents and the code, find the affected invariants and requirement IDs, and decide whether the change needs owner approval ([AGENTS.md §8](AGENTS.md)).
2. Make the smallest change that solves the problem; keep module ownership intact.
3. Add or update tests. Name tests after the requirement IDs they cover.
4. Update the one authoritative document for the behaviour you changed (table below), and the requirement in [docs/PROJECT_REQUIREMENTS.md](docs/PROJECT_REQUIREMENTS.md) if a requirement changed. Never renumber or reuse IDs.
5. Add a line to the `Unreleased` section of [CHANGELOG.md](CHANGELOG.md) for user-visible changes.
6. Run `pnpm check`. If packaging or packaged documentation changed, also run `pnpm pack` and inspect the archive.

### Architecture changes

Anything listed in [AGENTS.md §8](AGENTS.md) needs explicit owner approval **before** implementation. Describe the problem, the proposed change, the invariants and requirements it touches, the security impact and the test plan. Implement only the approved scope; record the decision in the authoritative document.

## Documentation ownership

| Topic | Authoritative document |
|---|---|
| Contributor and agent governance | [AGENTS.md](AGENTS.md) (`CLAUDE.md` and `.cursor/rules/project.mdc` only point to it) |
| Product overview | [README.md](README.md) |
| Architecture, module ownership, permanent decisions | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) |
| Invariants, requirements, acceptance criteria (IDs) | [docs/PROJECT_REQUIREMENTS.md](docs/PROJECT_REQUIREMENTS.md) |
| Security model and controls | [docs/SECURITY_POLICY.md](docs/SECURITY_POLICY.md) |
| Localization API contract and brand registry | [docs/API_CONTRACT.md](docs/API_CONTRACT.md) |
| MCP tools, prompt and resource | [docs/MCP_TOOL_CONTRACTS.md](docs/MCP_TOOL_CONTRACTS.md) |
| Git scope | [docs/GIT_SCOPE_POLICY.md](docs/GIT_SCOPE_POLICY.md) |
| Extraction | [docs/EXTRACTION_POLICY.md](docs/EXTRACTION_POLICY.md) |
| Repository intelligence and key index | [docs/REPOSITORY_INTELLIGENCE.md](docs/REPOSITORY_INTELLIGENCE.md) |
| Key and translation drafts | [docs/KEY_TRANSLATION_POLICY.md](docs/KEY_TRANSLATION_POLICY.md) |
| Source replacement and writer | [docs/REPLACEMENT_POLICY.md](docs/REPLACEMENT_POLICY.md) |
| Review UI | [docs/UI_SPECIFICATION.md](docs/UI_SPECIFICATION.md) |
| Installation, IDE registration, upgrade, uninstall | [docs/INSTALLATION.md](docs/INSTALLATION.md) |
| Activation, troubleshooting, recovery | [docs/OPERATIONS.md](docs/OPERATIONS.md) |
| Automated tests and manual acceptance | [docs/TESTING.md](docs/TESTING.md) |
| Security reporting | [SECURITY.md](SECURITY.md) |
| Release history | [CHANGELOG.md](CHANGELOG.md) |

The installed package contains only README, INSTALLATION, OPERATIONS, THIRD_PARTY_NOTICES and the README images (see `package.json` `files`); every other document is repository-only.

## Pull request expectations

- One focused change per pull request, with a description of what changed, why, which requirement IDs and documents are affected, and whether owner approval was needed (link it).
- The actual `pnpm check` result (exit code, test files, test count). Never report a run that did not happen.
- No unrelated formatting, refactoring or dependency changes; no generated `dist/` files.
- New dependencies: justification and owner approval in the description.
- Security-relevant changes (anything touching the modules in [AGENTS.md §4](AGENTS.md)) need a reviewer familiar with [docs/SECURITY_POLICY.md](docs/SECURITY_POLICY.md).

## Definition of done

A change is complete only when all of the following hold:

- The approved scope is satisfied, and nothing outside it changed.
- Existing invariants and module boundaries remain intact.
- The changed behaviour is covered by tests, including negative paths.
- `pnpm check` passes: typecheck, lint, build and all tests (none skipped, failed or not executed).
- Package checks pass when packaging or packaged documentation is affected (`tests/integration/package-install.test.ts`, inspected `pnpm pack` archive).
- Affected authoritative documentation and, for user-visible changes, `CHANGELOG.md` are updated.
- No sensitive information (hosts, credentials, private paths, real payloads or source) is introduced.
- No unsupported compatibility or verification claims are made; known limitations are disclosed.

## Distribution model

Status: **proposed, not configured.** The repository will move to the company's Bitbucket. The concrete registry, workspace, runners and permissions are decided by DevOps in a separately authorized phase; nothing below exists yet.

Intended model:

- Private source repository; changes only through reviewed pull requests.
- An automated pipeline runs `pnpm install --frozen-lockfile`, `pnpm check` and `pnpm audit` on **macOS** runners (the supported platform; macOS-specific security tests must run, not be skipped), and inspects the `pnpm pack` contents.
- Controlled, versioned package publication to an internal registry by an authorized maintainer only.
- Developers install a specific version locally and update manually (owner decision: no automatic updates, no update checks, no runtime downloads). The installation entrypoint stays `dist/index.js` registered with the absolute Node path; the runtime stays local.

Recommended repository settings (pending DevOps):

- Protect `main`: no direct pushes, no force pushes, no deletion.
- Require at least one approving review, plus the owner's approval for changes listed in [AGENTS.md §8](AGENTS.md) and for changes to `AGENTS.md`, `CLAUDE.md`, `.cursor/rules/` and `docs/PROJECT_REQUIREMENTS.md`.
- Require a green pipeline (`pnpm check`, `pnpm audit`, package content check) before merge.
- Version bumps and `CHANGELOG.md` release sections only in dedicated release pull requests.
