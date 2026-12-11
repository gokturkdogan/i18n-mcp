# Security

Localization MCP is internal software. Its security model, trust boundaries, controls and known limitations are documented in [docs/SECURITY_POLICY.md](docs/SECURITY_POLICY.md); the non-negotiable engineering rules are in [AGENTS.md](AGENTS.md).

## Reporting a vulnerability

- Report suspected vulnerabilities **privately** to the repository owner or the maintainers listed in the repository settings. Do not open a public issue, pull request or chat thread that describes an unfixed vulnerability.
- Include the affected version and build ID (`localization_health`), the affected module or document, reproduction steps on a **synthetic** repository, and the expected versus actual behaviour.
- A dedicated security contact, response times and the company's vulnerability-handling process have not been defined for this repository yet. Until they are, the repository owner handles reports.

## Handling sensitive information

- Never include credentials, tokens, internal hostnames beyond the compiled-in default endpoint, real localization payloads, company source code, private file paths or `~/.config/localization-mcp/` contents in reports, issues, tests, fixtures, screenshots or documentation.
- Reproduce problems with the synthetic fixtures and loopback test servers described in [docs/TESTING.md](docs/TESTING.md). Never send test requests to the real localization API.
- If sensitive data was committed by mistake, tell the owner immediately; do not try to hide it with further commits.

## Scope reminders

- The accepted threat model is ordinary local-user trust (see [docs/SECURITY_POLICY.md](docs/SECURITY_POLICY.md) §2). A compromised operating system, same-user malware or a browser driven by automation is outside the assurance; a Send Request click is not proof of a physical human.
- Changes that weaken any control listed in [docs/SECURITY_POLICY.md](docs/SECURITY_POLICY.md) or [AGENTS.md](AGENTS.md) need explicit owner approval.
