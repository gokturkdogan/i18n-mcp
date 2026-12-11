# Testing and Acceptance — Localization MCP

How Localization MCP is verified: the automated suites that run on every change, the evidence levels used in documentation, and the manual acceptance procedures in an IDE. Expected failure behaviour of a real run is described in [OPERATIONS.md](OPERATIONS.md) §C.

**Never contact the real localization API or any company host during development.** Automated tests use isolated loopback servers and synthetic repositories only. The single exception is Part B below, which needs separate, explicit owner approval.

## 1. Automated tests

```bash
pnpm check     # typecheck → lint → build → test; required before every change is reported done
pnpm test      # builds dist/ (tests/setup/global-build.ts), then runs all Vitest files (max 6 workers)
pnpm vitest run tests/integration/one-click.test.ts    # a single file while iterating
```

| Area | Location | Boundary |
|---|---|---|
| Unit tests | `tests/unit/*.test.ts` | Pure modules (scope primitives, extraction adapters, key validation, payload builder, response parser, operation model, review logic, browser guards and sessions, config, logger) without subprocesses or listeners |
| Integration tests | `tests/integration/*.test.ts` | The MCP server through the official MCP client (in-memory transport via `tests/helpers/harness.ts`, or the compiled `dist/index.js` over stdio), real hardened Git subprocesses on temporary repositories, the real loopback review listener, the state directory and the writer |
| Global setup | `tests/setup/global-build.ts` | Builds `dist/` once so compiled-server tests exercise the shipped code |
| Network guard | `tests/setup/network-guard.ts` | Every non-loopback `fetch` or TCP connection fails the test (AC-025) |

Requirement IDs (`INV-`, `REQ-`, `AC-`) appear in `describe`/`it` names, so `grep -rn "AC-150" tests` finds the coverage of a criterion.

### 1.1 Fixtures and simulators

| Helper | Purpose |
|---|---|
| `tests/helpers/temp-repo.ts` | Temporary Git repositories under the OS temp directory, file writes, snapshots for "nothing changed" assertions |
| `tests/helpers/e2e-fixture.ts` | "Atelier Nuxt" end-to-end fixture with **hand-written** expected scope, extraction, proposals, final sources and payloads — never captured from the implementation |
| `tests/helpers/vue-fixture.ts`, `intel-fixture.ts`, `replace-fixture.ts`, `replace-cases.ts` | Synthetic Vue/Nuxt, repository-intelligence and replacement fixtures |
| `tests/helpers/bulkupsert-server.ts`, `synthetic-api.ts` | Loopback `bulkupsert` simulator (success, partial, malformed, error, timeout) used through the test-only `allowLoopback` transport option |
| `tests/helpers/one-click.ts` | Drives a complete review and Send Request through the real browser routes |

All fixture content is synthetic: no company source, real endpoints or credentials. Reuse these helpers instead of writing new large setup code.

### 1.2 Assurance suites

These suites are part of the product's security boundary. Never delete them, weaken their assertions or skip them to make a change pass; extend them when you add a capability. Full guard list: `SECURITY_POLICY.md` §5.

| Suite | Guards |
|---|---|
| `side-effects.test.ts` | Static source guards: network, process, write and Git primitives only in their owner modules; no approval-like tool input; company host only in the endpoint constant; read-only tools change nothing |
| `production-reachability.test.ts` | Compiled import graph: send and write reachable only through the executor and the one-click service; 34 strict tools; execution disabled by default |
| `package-install.test.ts` | `pnpm pack` contents allowlist, no secrets/private paths, README images resolve, the packaged server runs from a path with spaces, print-only helpers |
| `governance.test.ts` | Governance files exist and point to `AGENTS.md`; required documents exist; first-party Markdown links resolve; packaged documents link only to packaged files; no orphaned assets; runtime messages name only existing documents |
| `git-runner-security.test.ts`, `git-scope-*.test.ts` | Git hardening against hostile local configuration; scope semantics |
| `workspace.test.ts` | Workspace resolution, ambiguity and boundary checks |
| `browser-review.test.ts`, `tests/unit/browser-*.test.ts` | Loopback listener: Host/Origin, content type, sessions, replay, body bounds, route allowlist, no CORS, no secrets in output |
| `one-click.test.ts` | Exactly one POST per click, no dialog, plan-bound capabilities, failure outcomes never touch the source, a developer edit during the request blocks the stale replacement |
| `review.test.ts`, `review-regression.test.ts` | Server-owned review state, revisions, host-dialog aborts, permanent STALE on evidence change |
| `operation-lifecycle.test.ts`, `operations.test.ts`, `operational-hardening.test.ts`, `state-dir.test.ts` | Transitions, payload ledger, locks, interrupted-operation detection, inspection-only recovery |
| `replacement-writer.test.ts`, `source-diff.test.ts` | Exact spans, metadata preservation, refusal paths, fault reporting |
| `http-transport.test.ts` | Address policy, DNS pinning, no redirects, bounds |
| `stdio.test.ts`, `raw-protocol.test.ts`, `prompts.test.ts`, `server.test.ts` | stdout discipline, raw MCP protocol, the single prompt, registration |

### 1.3 What automated tests do not cover

Real IDE user interfaces, real default browsers launched by the OS, the company network, and the real localization service. These are covered only by the manual procedures below or are unverified (§2).

## 2. Evidence levels and current status

Documentation must say which kind of evidence supports a claim and must never upgrade one kind into another.

| Level | Meaning |
|---|---|
| Automated | Asserted by the test suite on synthetic data |
| Protocol-observed | Observed at the MCP protocol level with a real client binary in an isolated configuration; no GUI involved |
| Browser-checked | The real review page in a real browser against synthetic data |
| Human-verified | A person ran the manual procedure in the real IDE and recorded the result |
| Unverified | Implemented but not observed |

| Capability | Status |
|---|---|
| Review, edit, store/tag selection, exact JSON, Copy | Automated |
| One-click Send Request (POST once, verify, localize source) against the loopback simulator | Automated |
| Response verification for the owner-supplied success shape | Automated; the real two-language (TR + EN) response has **not** been observed |
| Pasted-response recording (manual path) | Automated (records only; no source localization follows) |
| Claude Code bundled 2.1.317 and 2.1.341 with the installed package: handshake, 34 tools, `localization` prompt in `prompts/list`, roots, default-browser launch | Protocol-observed (isolated configuration) — the slash-menu text and the GUI were not checked |
| Real IDE GUI behaviour (Cursor Agent; Cursor, VS Code or JetBrains with Claude Code) | Not human-verified (Part A) |
| Real company API request | Not executed (Part B needs approval) |
| Compatibility with the Atlas repository | Unverified (deferred by the owner) |
| `pnpm install --prod --frozen-lockfile` from the registry in a package directory | Manual only; the automated package test links the existing `node_modules` instead |

## 3. Manual acceptance

Record for each run: macOS version, IDE and version, Claude Code version (if used), the build ID, and the result of every step.

### 3.1 Build and identity

```bash
cd <your checkout>
git status --short                      # nothing unexpected
pnpm install --frozen-lockfile
pnpm check                              # expect exit 0
pnpm audit                              # expect no known vulnerabilities
node scripts/cursor-config.mjs          # or claude-code-config.mjs; note the build ID printed on stderr
```

Fully restart the IDE (⌘Q) and ask the agent: *"Call localization_health."* Expect `Localization MCP <version> — ready`, `Build: <the ID just printed> (compiled)`, `34 tools registered`, Node and Git `SUPPORTED`, **no** `STALE PROCESS` line, and `Execution: one-click Send Request DISABLED` before activation (`… available (API once + automatic IN_PLACE source localization)` after it).

### 3.2 Part A — preparation only (no request, no file change)

Nothing is sent and no source file changes. **You never press an enabled Send Request in Part A.** Use the synthetic fixture (Appendix A) or a development repository and branch you approved for this test with a small uncommitted change adding two or three Turkish static texts.

1. **Without activation.** Run the native prompt (Cursor: `/` → **localization**; Claude Code: `/` → the `localization` prompt of `localization-mcp`, note the exact name shown) or the natural-language prompt (Appendix B). The agent validates every key itself; the review opens with one short chat line — natively in Cursor, in the browser for Claude Code (the `#b=…` part disappears from the address bar).
2. **Default view.** "Localization N keys", the entries (key / TR / EN / checkbox), Stores (none ticked), Tags (`atlas`), JSON Output (empty: "Select at least one store."), collapsed "API settings", disabled **Send Request**. No confirmation buttons, diff panels or replacement buttons.
3. **Stores and tags.** Tick and untick each of the five stores (Beymen, Beymen Club, Beymen Beauty, Network, Divarese), "Select all" and "Clear all". Add a tag (e.g. `cop_locales`, Enter) and remove it with ×.
4. **Exact JSON.** With one store ticked, the JSON shows one record per text, with that store's `tenantId`/`storeId`, `"lastModifiedId": 0`, your tags, the Turkish text as `tr` and the English as `en`. Press **Copy** and paste into a scratch editor: identical. Copy sends nothing.
5. **Validation.** Change one key to an existing key (fixture: `productCard.info.title`): a short red message appears and JSON/Copy/Send are withdrawn. A new valid key restores them.
6. **Send Request without activation** stays disabled with "Automatic source localization is not available in this computer's settings. Copy the JSON instead." (or "Sending is turned off…"). Fixture: Appendix C → `UNCHANGED`.
7. **Activate** ([OPERATIONS.md](OPERATIONS.md) §A), restart the IDE, and check `ls -ld ~/.config/localization-mcp/state` shows `drwx------`.
8. **Browser review with activation.** Recreate the fixture (or your change) and run the prompt again. The review must open **directly in your default browser**, also from Cursor; the address bar shows `http://127.0.0.1:<port>/review` without `#b=…`; the agent says it opened and shows no link. If the agent shows a view-only link instead, record that.
9. **Execution readiness — do not press Send Request.** With one store ticked: Send Request is enabled, API settings shows "Default URL.", and the hint says "On success, the corresponding source texts will be localized automatically." Unticking all stores disables it again. Entering an unauthorized URL (e.g. `http://127.0.0.1:9/test`) in API settings disables it with the reason; press "Reset". If a text cannot be localized automatically, Send Request is disabled with that reason until you untick it. In Cursor's native review, Send Request hands over to the browser ("Continued in your browser: click Send Request there…") — do not press it there either.
10. **Claude Code checks.** Light/dark follows the OS; narrow and wide windows without horizontal scrolling; a view-only link (if shown) can edit and copy but its Send Request stays disabled ("This review link can only view and copy…"); asking Claude to send the payload or edit the source must fail (no such tool); **Close review** ends the review (a reload says so).
11. **Clean up.** Press **Close review**, discard the test change, confirm `git status` shows nothing else. Fixture: Appendix C → `UNCHANGED`.

**Pressing an enabled Send Request sends the reviewed records to the company localization service and edits source files. That belongs to Part B only.**

### 3.3 Part B — first real API request (separate explicit owner approval)

Not executed so far. The owner fills in the placeholders before approval.

| Item | Value |
|---|---|
| Repository and branch | The synthetic fixture (Appendix A) or `<approved test repository>` on `<approved branch>`; clean working tree apart from the test change; VPN connected |
| Test occurrence | One new static Turkish text in one component file, in ordinary element text (fixture: `<span class="badge">Çok Satan</span>` in `ProductBadge.vue`), not inside an existing `t()` call |
| Key | A unique, owner-approved test key, e.g. `zzActivationTest.smoke.bestSeller` (must not exist remotely) |
| Values | TR `Çok Satan` (the source text, read-only) · EN `Best Seller` |
| Store | Exactly one approved store (e.g. Beymen = tenantId 1, storeId 1) |
| Tag | `atlas` only (or one approved tag) |
| Destination | The compiled-in default endpoint, shown in API settings as "Default URL." (plain HTTP POST, `accept: */*`, `Content-Type: application/json`, no authentication) |

**Expected request bytes** (Beymen, tag `atlas`; 331 bytes, sha256 `2c79dcfbf6bf0190b4c924de69acd463b85f82abcf76546ddf815959fdd41904`, produced by the packaged builder):

```json
[
  {
    "key": "zzActivationTest.smoke.bestSeller",
    "storeId": 1,
    "tenantId": 1,
    "lastModifiedId": 0,
    "tag": [
      "atlas"
    ],
    "values": [
      {
        "value": "Çok Satan",
        "languageCode": "tr"
      },
      {
        "value": "Best Seller",
        "languageCode": "en"
      }
    ]
  }
]
```

The JSON in the review must be byte-identical; Copy it and compare before pressing Send Request.

**Procedure:**
1. Part A passes in the same session, with activation on.
2. In the browser review, untick every entry except the test occurrence. Set the key and EN, tick the one store, wait until the JSON shows **1 record**, Copy it and compare it with the expected bytes above.
3. Press **Send Request once**. Expected progress "Sending request…" → "Localizing source files…", then `API: 1/1 records successfully upserted.` · `Source: 1 static text(s) localized across 1 file(s).` · `Localization completed.`, plus the raw response and "Server check of each record".

**Expected response verification:** the server accepts only a complete success response as specified in `API_CONTRACT.md` §5: `isSuccess: true` and, for the key × store, the record with the same key, tenantId, storeId, tags and **both** the `tr` and `en` values. If the real response differs (only TR returned, other field names, an error schema), the result says the response was not a complete success and **no source file changes**. Record the raw response shown in the review and report it; the parser is not changed without a separate decision.

**Expected source change:** only the test occurrence's exact span becomes the repository's localization expression for the key (e.g. `{{ t('zzActivationTest.smoke.bestSeller') }}`); the documented `useI18n` binding is added only if the file has none. Nothing else in the file changes.

```bash
git status --short        # only the test component differs from before the run
git diff                  # only the replaced span (+ the binding line, if needed); existing localized lines unchanged
git rev-parse HEAD && git log --oneline | head -3      # no new commit; index unchanged
find . -name '*.lmcp-*' -o -name '*.orig' -o -name '*.bak'   # expect no output
```

Optional: *"Call localization_get_operation_payload"* → identical to the sent JSON. Failure outcomes and what to do: [OPERATIONS.md](OPERATIONS.md) §C; interrupted runs: §F.

**After the test:** delete the test key in the localization service if it must not stay; revert the test change with your own Git workflow (the server never runs Git commands that change anything); set `sourceWriter` back to `"DISABLED"` if Send Request should be off again; delete `~/lmcp-final-smoke` if you used the fixture.

## 4. Verifying contributor instructions in the IDEs

Instruction loading is client behaviour and is not covered by automated tests (`governance.test.ts` only checks that the files exist and point to `AGENTS.md`). To check it manually in this repository:

- **Claude Code:** start a session at the repository root and run `/memory`; `CLAUDE.md` and the imported `AGENTS.md` must be listed. Ask "Which file is the canonical governance for this repository?" — expected: `AGENTS.md`.
- **Cursor:** open Cursor Settings → Rules and check that the project rule `project` is listed as always applied. In a new Agent chat, ask the same question; the agent should read `AGENTS.md` before answering.

## Appendices — manual fixture

### Appendix A — Synthetic fixture ("Atelier Nuxt")

The same files as the automated end-to-end fixture `tests/helpers/e2e-fixture.ts` (`E2E_HEAD`, `E2E_COMMITTED_INFOLIST`, `E2E_WORKING`). If you change one, change the other in the same pull request.


```bash
set -euo pipefail
R="$HOME/lmcp-final-smoke/atelier-nuxt"
rm -rf "$HOME/lmcp-final-smoke" && mkdir -p "$R" && cd "$R"
export GIT_AUTHOR_NAME=Smoke GIT_AUTHOR_EMAIL=smoke@example.invalid GIT_COMMITTER_NAME=Smoke GIT_COMMITTER_EMAIL=smoke@example.invalid
git init -q -b main
w() { mkdir -p "$(dirname "$1")"; cat > "$1"; }
w package.json <<'EOF'
{
  "name": "atelier-nuxt",
  "private": true,
  "dependencies": {
    "nuxt": "^4.3.0",
    "vue": "^3.5.27",
    "@nuxtjs/i18n": "^10.2.1"
  }
}
EOF
w nuxt.config.ts <<'EOF'
export default defineNuxtConfig({
  modules: ['@nuxtjs/i18n'],
  i18n: { defaultLocale: 'tr', strategy: 'prefix_except_default' },
})
EOF
printf 'generated/\n.env\n' > .gitignore
w app/app.vue <<'EOF'
<template>
  <NuxtPage />
</template>
EOF
w .cursor/rules/i18n.mdc <<'EOF'
---
description: Localization rules
globs: app/**/*.{vue,ts}
---
- i18n anahtarları `feature.subGroup.element` formatında olmalı; her segment camelCase.
- Şablonlarda `$t` yerine `useI18n()` içindeki `t` kullanın.
EOF
w .cursor/rules/checkout.mdc <<'EOF'
---
description: Checkout localization
globs: app/components/checkout/**
---
- Checkout bileşenlerindeki i18n anahtarları `checkout` ile başlamalı.
EOF
w app/components/checkout/CheckoutSummary.vue <<'EOF'
<template>
  <section class="checkout-summary">
    <h2>{{ translate('checkout.summary.title') }}</h2>
    <p>{{ translate('checkout.summary.total') }}</p>
  </section>
</template>

<script setup lang="ts">
const { t: translate } = useI18n()
</script>
EOF
w app/components/product/ProductCard.vue <<'EOF'
<template>
  <article class="product-card">
    <h2>{{ t('productCard.info.title') }}</h2>
    <p class="stock">Stokta Var</p>
    <span class="season">Yeni Sezon</span>
    <button :aria-label="t('productCard.actions.close')">×</button>
    <button>{{ t('productCard.actions.addToCart') }}</button>
  </article>
</template>

<script setup lang="ts">
const { t } = useI18n()
</script>
EOF
w app/components/promo/PromoBanner.vue <<'EOF'
<template>
  <section class="promo-banner">
    <h2>{{ $t('promoBanner.info.title') }}</h2>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'

const visible = computed(() => true)
</script>
EOF
w app/components/legacy/LegacyNotice.vue <<'EOF'
<template>
  <div class="legacy-notice">
    <p>{{ $t('legacyNotice.info.title') }}</p>
  </div>
</template>

<script lang="ts">
export default { name: 'LegacyNotice' }
</script>
EOF
w app/components/layout/AppFooter.vue <<'EOF'
<template>
  <footer class="app-footer">
    <p class="copyright">Tüm hakları saklıdır</p>
    <a href="/contact">İletişim</a>
    <p>{{ t('footer.links.help') }}</p>
    <a href="/about">Hakkımızda</a>
  </footer>
</template>

<script setup lang="ts">
const { t } = useI18n()
</script>
EOF
w app/components/info/InfoList.vue <<'EOF'
<template>
  <ul class="info-list">
    <li>Hızlı Teslimat</li>
  </ul>
  <p>{{ t('infoList.legacy.note') }}</p>
</template>

<script setup lang="ts">
const { t } = useI18n()
</script>
EOF
w app/components/campaign/CampaignBanner.vue <<'EOF'
<template>
  <section class="campaign-banner">
    <h3>{{ t(`campaign.banner.${variant}`) }}</h3>
  </section>
</template>

<script setup lang="ts">
const props = defineProps<{ variant: string }>()
const variant = props.variant
const { t } = useI18n()
</script>
EOF
git add -A && git commit -q -m initial
# A change already committed before invocation (never a candidate):
w app/components/info/InfoList.vue <<'EOF'
<template>
  <ul class="info-list">
    <li>Hızlı Teslimat</li>
    <li>Kolay İade</li>
  </ul>
  <p>{{ t('infoList.legacy.note') }}</p>
</template>

<script setup lang="ts">
const { t } = useI18n()
</script>
EOF
git commit -q -am "add Kolay İade"
# Working-tree changes (staged, unstaged, untracked, ignored, secret):
w app/components/checkout/CheckoutSummary.vue <<'EOF'
<template>
  <section class="checkout-summary">
    <h2>{{ translate('checkout.summary.title') }}</h2>
    <p>Kargo Bedava</p>
    <p class="stock-note">Stokta Var</p>
    <p>{{ translate('checkout.summary.total') }}</p>
  </section>
</template>

<script setup lang="ts">
const { t: translate } = useI18n()
</script>
EOF
w app/components/product/ProductCard.vue <<'EOF'
<template>
  <article class="product-card">
    <h2>{{ t('productCard.info.title') }}</h2>
    <h3>Ürün Özellikleri</h3>
    <p class="stock">Stokta Var</p>
    <span class="season">Yeni Koleksiyon</span>
    <p>Kargo Bedava</p>
    <input placeholder="Ürün Ara" type="search" data-testid="product-search">
    <button aria-label="Paylaş">↗</button>
    <button :aria-label="t('productCard.actions.close')">×</button>
    <button class="primary">{{ t('productCard.actions.addToCart') }}</button>
    <button>Favorilere Ekle</button>
  </article>
</template>

<script setup lang="ts">
const { t } = useI18n()
const toastText = 'Favorilere eklendi'
</script>
EOF
w app/components/product/ProductBadge.vue <<'EOF'
<template>
  <span class="badge">Çok Satan</span>
</template>

<script setup lang="ts">
const { t } = useI18n()
</script>
EOF
w app/components/promo/PromoBanner.vue <<'EOF'
<template>
  <section class="promo-banner">
    <h2>{{ $t('promoBanner.info.title') }}</h2>
    <p>Sınırlı Süre</p>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'

const visible = computed(() => true)
</script>
EOF
w app/components/legacy/LegacyNotice.vue <<'EOF'
<template>
  <div class="legacy-notice">
    <p>{{ $t('legacyNotice.info.title') }}</p>
    <p>Eski Sürüm</p>
  </div>
</template>

<script lang="ts">
export default { name: 'LegacyNotice' }
</script>
EOF
w app/components/layout/AppFooter.vue <<'EOF'
<template>
  <footer class="app-footer">
      <p class="copyright">Tüm hakları saklıdır</p>
    <a href="/about">Hakkımızda</a>
    <a href="/contact">İletişim</a>
    <p>{{ t('footer.links.help') }}</p>
  </footer>
</template>

<script setup lang="ts">
const { t } = useI18n()
</script>
EOF
w app/components/info/InfoList.vue <<'EOF'
<template>
  <ul class="info-list">
    <li>Hızlı Teslimat</li>
    <li>Hızlı Teslimat</li>
    <li>Kolay İade</li>
  </ul>
</template>

<script setup lang="ts">
const { t } = useI18n()
</script>
EOF
w generated/Strings.vue <<'EOF'
<template>
  <p>Üretilmiş Metin</p>
</template>
EOF
printf 'LOCALIZATION_TOKEN=synthetic-placeholder-not-a-secret\n' > .env.local
git add app/components/checkout/CheckoutSummary.vue
# A staged change that is reverted in the working tree (no net change against HEAD):
cp app/components/campaign/CampaignBanner.vue "$HOME/lmcp-final-smoke/banner.vue"
printf '%s\n' '<template>' '  <section class="campaign-banner">' '    <h3>{{ t(`campaign.banner.${variant}`) }}</h3>' '    <p>Geçici Metin</p>' '  </section>' '</template>' '' '<script setup lang="ts">' 'const props = defineProps<{ variant: string }>()' 'const variant = props.variant' 'const { t } = useI18n()' '</script>' > app/components/campaign/CampaignBanner.vue
git add app/components/campaign/CampaignBanner.vue
mv "$HOME/lmcp-final-smoke/banner.vue" app/components/campaign/CampaignBanner.vue
find . -path ./.git -prune -o -type f -print0 | sort -z | xargs -0 shasum -a 256 > "$HOME/lmcp-final-smoke/before.sha256"
git status --short
```
Expected `git status --short`: `M ` CheckoutSummary (staged), `MM` CampaignBanner (staged change reverted in the working tree), ` M` AppFooter, InfoList, LegacyNotice, ProductCard, PromoBanner, `??` ProductBadge.vue and `.env.local` (`generated/` ignored).

### Appendix B — Natural-language prompt and expected extraction

Open `~/lmcp-final-smoke/atelier-nuxt` as the single workspace folder (Cursor: File → Open Folder; Claude Code: start it in that folder), then ask the agent:

> Use localization-mcp to localize the newly added or modified static user-facing text in my current Git changes. Follow this repository's i18n rules, generate unique new localization keys and natural English translations, preserve the original Turkish values, and open the interactive localization review. Do not modify existing localization expressions or unrelated code.

The Agent must use only the MCP tools (no shell, curl or file edits). If health or `localization_probe_workspace` shows `${workspaceFolder}` uninterpolated, it should pass the absolute repository path as `workspacePath` — record which happened.

Expected (tool texts):
- Scope: **7 eligible files** (CheckoutSummary — staged; ProductCard, PromoBanner, LegacyNotice, AppFooter, InfoList — unstaged; ProductBadge — untracked). Excluded: CampaignBanner `NO_NET_CHANGE`, `.env.local` `SECRET_OR_CREDENTIAL_FILE`; `generated/` absent.
- Extraction: **11 candidates** — CheckoutSummary "Kargo Bedava", "Stokta Var"; LegacyNotice "Eski Sürüm"; ProductBadge "Çok Satan"; ProductCard "Ürün Özellikleri", "Yeni Koleksiyon" (MODIFIED), "Kargo Bedava", "Ürün Ara" (placeholder), "Paylaş" (aria-label), "Favorilere Ekle"; PromoBanner "Sınırlı Süre". Coverage **PARTIAL** (script literal `'Favorilere eklendi'` not extracted). Not candidates: "Hızlı Teslimat" (AMBIGUOUS, identical sibling), "Tüm hakları saklıdır" / "Hakkımızda" (formatting-only / moved), "Kolay İade" (committed), existing `t(...)`/`translate(...)`/`$t(...)` expressions.
- Draft: `LOCALLY_VALIDATED`, 11 distinct keys (the two "Kargo Bedava" occurrences get different keys); checkout keys start with `checkout`; remote verification `NOT_CHECKED`. If the Agent proposes an existing key (e.g. `productCard.info.title`), a key removed from HEAD (`infoList.legacy.note`), a duplicate, `campaign.banner.<x>` or a non-camelCase segment, the server rejects or leaves it unresolved — never accepts it.
- The compact review opens (step 3).

### Appendix C — Nothing was sent or written

```bash
cd "$HOME/lmcp-final-smoke/atelier-nuxt" && find . -path ./.git -prune -o -type f -print0 | sort -z | xargs -0 shasum -a 256 | diff - "$HOME/lmcp-final-smoke/before.sha256" && echo UNCHANGED && git status --short
```
Expected: `UNCHANGED` and the same `git status` as in Appendix A. `localization_health` still reports API execution, source replacement and Git mutation **disabled**.
