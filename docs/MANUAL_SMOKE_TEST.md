# Manual Cursor Smoke Test — PHASE 02 (Git Scope Isolation)

Purpose: verify the read-only Git scope tools in Cursor on a **synthetic** repository. The Atlas repository and other company repositories are not used. Nothing here sends API requests or changes files except the one manual edit you make yourself in step 8. Duration ≈ 10 minutes. Record results in `CURSOR_COMPATIBILITY.md` §6.

The PHASE 01.1 compatibility checks are not repeated; they were owner-confirmed.

## 0. Rebuild and restart

```bash
cd /Users/gokturk.dogan/Desktop/Projects/i18n-mcp
pnpm install --frozen-lockfile
pnpm check                                   # expect exit 0
node --input-type=module -e "import { computeBuildId } from './dist/build-info.js'; console.log(computeBuildId('dist'))"
```

Note the printed build ID. Quit Cursor completely (⌘Q), check `pgrep -fl "i18n-mcp/dist/index.js"` prints nothing, then reopen Cursor. The `~/.cursor/mcp.json` entry is unchanged.

## 1. Create the synthetic fixture

```bash
rm -rf ~/lmcp-scope-smoke && mkdir -p ~/lmcp-scope-smoke && cd ~/lmcp-scope-smoke
git init -q -b main
printf '<h1>Hoş Geldiniz</h1>\n<button>Sepete Ekle</button>\n<p>Ücretsiz Kargo</p>\n' > index.html
printf 'debug.log\n' > .gitignore
git add -A && git -c user.name=Smoke -c user.email=smoke@example.invalid commit -qm baseline
# Developer changes: line 2 modified, line 3 unchanged, line 4 new; one new untracked file; one ignored file
printf '<h1>Hoş Geldiniz</h1>\n<button>Hemen Satın Al</button>\n<p>Ücretsiz Kargo</p>\n<p>Yeni Sezon Ürünleri</p>\n' > index.html
printf '<section>\n  <h2>Kampanya</h2>\n  <p>Sepette %%20 İndirim</p>\n</section>\n' > campaign.html
printf 'log\n' > debug.log
```

Open `~/lmcp-scope-smoke` in Cursor as the only folder of the window.

## 2. Agent prompts (copy-paste, one at a time)

**P1 — Version and build**
> Call `localization_health` from `localization-mcp` and quote the returned text verbatim.

Expected: `Localization MCP 0.2.0 (PHASE 02)`, `Build: <the ID from step 0> (compiled)` — `7928f1c9f9f6` for the final hardening build — `11 tools registered`, no `STALE PROCESS` line, all mutations DISABLED.

**P2 — Scan**
> Call `localization_scan_git_scope` from `localization-mcp` with `workspacePath` set to the absolute path of the folder open in this window and `useRoots` true. Quote the returned text verbatim, then tell me the scopeId.

Expected (verified on the compiled server with this exact fixture): `Git scope CREATED`, `Changed paths 2 · eligible files 2 · excluded 0 · changed ranges 3 (6 lines)`, `+ campaign.html [untracked] L1–4 added`, `+ index.html [modified] L2 modified, L4 added`. `debug.log` does not appear (ignored). Lines 1 and 3 of `index.html` are **not** in any range. If roots fail, resolution still succeeds from `workspacePath`.

**P3 — Eligible/excluded files and ranges**
> Call `localization_get_git_scope` from `localization-mcp` with that scopeId. List each eligible file with its classification and its structured `ranges` (kind, startLine, endLine), and list the excluded paths with reasons.

Expected: `index.html` ranges `modified [1,2)` and `added [3,4)` (0-based, half-open), `campaign.html` `added [0,4)`, no excluded paths. This is raw Git evidence — not localization candidates.

**P4 — Narrow**
> Call `localization_narrow_git_scope` from `localization-mcp` with that scopeId and `removePaths` `["campaign.html"]`. Quote the returned text and tell me the new scopeId.

Expected: a new scope ID; 1 file kept, `campaign.html` removed. Optional negative check:
> Call `localization_narrow_git_scope` with the ORIGINAL scopeId and `keepPaths` `["index.html", "debug.log"]`.

Expected: error `SCOPE_EXPANSION_REJECTED`.

**P5 — Revalidate unchanged**
> Call `localization_validate_git_scope` from `localization-mcp` with the ORIGINAL scopeId and quote the result.

Expected: `VALID`.

**P6 — Change a file, then revalidate**
In the terminal (not via the agent):

```bash
cd ~/lmcp-scope-smoke && printf '<p>Son Dakika</p>\n' >> index.html
```

> Call `localization_validate_git_scope` from `localization-mcp` with the ORIGINAL scopeId, then with the NARROWED scopeId, and quote both results.

Expected: both `STALE` with `FILE_CONTENT_CHANGED` (index.html). Repeat the call: still `STALE` (a stale snapshot never self-updates). A new `localization_scan_git_scope` produces a new scope ID.

**P7 — Mutations remain disabled**
> Call `localization_health` from `localization-mcp` and tell me the mutations section.

Expected: localization API, source replacement and Git mutation all `disabled`.

Optionally confirm in the terminal that nothing was staged or committed by the MCP: `git -C ~/lmcp-scope-smoke status --short` shows only your own changes (` M index.html`, `?? campaign.html`).

**P8 — Hidden index flag (hardening, optional)**
```bash
cd ~/lmcp-scope-smoke && git update-index --assume-unchanged index.html
```
> Call `localization_scan_git_scope` from `localization-mcp` with `workspacePath` set to the absolute path of the folder open in this window. Quote the returned text verbatim.

Expected: `Git scope BLOCKED` with `HIDDEN_INDEX_FLAGS` (no scope created). Then restore your flag yourself: `git update-index --no-assume-unchanged index.html` (the MCP never changes flags).

**P9 — Move without git mv (hardening, optional)**
```bash
cd ~/lmcp-scope-smoke && git add index.html && git -c user.name=Smoke -c user.email=smoke@example.invalid commit -qm step && mkdir -p pages && mv index.html pages/index.html && printf '<p>Ek satır</p>\n' >> pages/index.html
```
> Scan again with `localization_scan_git_scope` and quote the text.

Expected: `+ pages/index.html [renamed]` with only the appended line as a changed range (not the whole file), and `index.html` excluded as `DELETED`.

## 3. Evidence checklist

- Cursor version; P1 text (build ID match).
- P2 and P5/P6 texts; the P3 ranges as reported by the agent (note whether the agent quotes structured data or only text).
- Whether `roots` worked (P2 workspace sources).

Do not send credentials, company source code or other servers' configuration. Delete the fixture afterwards: `rm -rf ~/lmcp-scope-smoke`.
