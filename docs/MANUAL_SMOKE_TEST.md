# Manual verification (macOS)

End-to-end check of a fresh build on macOS (Cursor and Claude Code), in this order. All parts use only the **synthetic** fixture (Appendix A). Part 6 is the only step that contacts the real localization service. Run it only with separate owner approval and one dedicated test key (`OWNER_ACCEPTANCE.md` Part B). For an existing repository instead of the fixture, use `OWNER_ACCEPTANCE.md`.

## 1. Build the current project

```bash
cd ~/Desktop/Projects/i18n-mcp
git status --short                                # your committed tree; nothing unexpected
pnpm install --frozen-lockfile
pnpm check                                        # expect exit 0 (all tests pass)
pnpm audit                                        # expect "No known vulnerabilities found"
node scripts/cursor-config.mjs                    # prints the Cursor entry and "build <id>"; writes nothing
```
Note the printed build id. Do not edit `~/.cursor/mcp.json` unless the entry is missing (merge only the `localization-mcp` entry; keep Figma and every other server).

## 2. Restart the IDE completely and verify health and build identity

Quit the IDE with **⌘Q** (closing the window is not enough), reopen it, open the synthetic fixture folder (Appendix A), and ask the agent: *"Call localization_health."* Expected:
- `Localization MCP 0.12.0 — ready`, `Build: <the id from step 1> (compiled)`, `34 tools registered`, **no** `STALE PROCESS` line;
- before activation: `Execution: one-click Send Request DISABLED`; after step 4: `Execution: one-click Send Request available (API once + automatic IN_PLACE source localization)`.

If the build differs or a stale warning appears: quit the IDE again (⌘Q). See `INSTALLATION.md` §5.

## 3. Review without activation (synthetic fixture)

Run the native prompt (Cursor: `/` → "localization"; Claude Code: `/localization-mcp:localization`) or the natural-language prompt (Appendix B). Expected: the agent validates every key itself and the review opens with one short chat line. In Cursor it opens natively; with Claude Code it opens in your browser and the `#b=…` part disappears from the address bar. In the review:
1. **Default view only:** "Localization N keys", the entries (key / TR / EN / checkbox), Stores (none ticked), Tags (`atlas`), JSON Output (empty: "Select at least one store."), a collapsed "API settings" and a disabled **Send Request**. There are no confirmation buttons, diff panels or replacement buttons.
2. **Stores and tags:** "Select all" ticks all five and the JSON appears with its record count. Untick two stores; add tag `cop_locales` (Enter) and remove it with ×.
3. **Edit:** change one key to `productCard.info.title` (an existing key). A short red message appears and the JSON/Copy/Send are withdrawn. A new valid key restores them.
4. **Copy:** press Copy and paste into a scratch editor: it is identical to the JSON shown.
5. **Send Request** stays disabled with "Automatic source localization is not available in this computer's settings. Copy the JSON instead." (or "Sending is turned off…").
6. Appendix C → `UNCHANGED`.

## 4. One-time activation

`node scripts/activation-config.mjs` → run the printed commands → quit the IDE (⌘Q) and reopen → health shows one-click available, and `ls -ld ~/.config/localization-mcp/state` shows `drwx------`. Details: `PRODUCTION_ACTIVATION.md` A.

## 5. Send Request readiness — do not press it

Recreate the fixture and run the prompt. With activation on, the review opens **in your browser** (also from Cursor). Tick one store. API settings shows "Default URL.", and the hint under Send Request says "On success, the corresponding source texts will be localized automatically."
1. **Do not press Send Request.** An enabled Send Request posts to the company localization service whenever it is reachable, and then edits the source files. A disconnected VPN is not a safe guard (the host name is still resolved). One-click sending, the failure outcomes and "nothing retried" are covered by the automated tests and the final-build browser acceptance.
2. Untick all stores: Send Request is disabled again. Enter an unauthorized API URL (for example `http://127.0.0.1:9/test`) in API settings: Send Request is disabled with the reason, and nothing is sent. Then press "Reset".
3. In Cursor's native review (if you open one with activation on), Send Request opens the same review in the browser ("Continued in your browser: click Send Request there…"). The browser's Send Request is the same control as in step 1, so do not press it.
4. Appendix C → `UNCHANGED`.

## 6. One explicitly approved real API test (owner only; dedicated test key; synthetic fixture)

Preconditions: separate explicit approval; steps 1–5 passed; VPN connected; your chosen test store. **This submits real records and then edits the source files automatically.** Recreate the fixture and run the prompt. In the browser review:
1. Untick every entry except **"Çok Satan"**. Set its key to `zzActivationTest.smoke.bestSeller` and its EN to `Best Seller`. Wait until the JSON shows **1 record** with `tr` "Çok Satan", `en` "Best Seller" and `"lastModifiedId": 0`.
2. Tick only your test store.
3. Press **Send Request once**. Expected:
   - progress "Sending request…" → "Localizing source files…" → result "API: 1/1 records successfully upserted." · "Source: 1 static text(s) localized across 1 file(s)." · "Localization completed.";
   - the raw response and "Server check of each record" are shown.
   - If the response lacks EN or any record: "The API response was not a complete success. Source files were not changed." Record it.

## 7. Confirm the source change and that nothing else changed

```bash
cd "$HOME/lmcp-final-smoke/atelier-nuxt"
git status --short                         # only the localized component file differs from step 1's status
git diff                                   # only the t('…') span (+ the useI18n line if the review needed one); existing localized lines unchanged
git rev-parse HEAD && git log --oneline | head -3   # no new commit, index unchanged
find . -name '*.lmcp-*' -o -name '*.orig' -o -name '*.bak'   # expect no output
```
Optional: *"Call localization_get_operation_payload"* → identical to the sent JSON. Set `sourceWriter` back to `"DISABLED"` if you want Send Request off again, quit the IDE (⌘Q), and delete `~/lmcp-final-smoke`.

---

## 8. Claude Code in each IDE (Cursor, VS Code, JetBrains, terminal)

Record what you saw; protocol tests are not GUI evidence.

1. Register once: `node scripts/claude-code-config.mjs`, then run the printed command (`claude` from PATH or a bundled executable it lists). Restart the IDE or session; `/mcp` shows `localization-mcp` connected.
2. Run `/localization-mcp:localization` (note whether `/mcp__localization-mcp__localization` also appears). The default browser opens `http://127.0.0.1:<port>/review` (the `#b=…` part disappears). If the browser does not open, Claude shows a **view-only** link: it can edit and copy, and its Send Request stays disabled ("This review link can only view and copy…").
3. Check the review (step 3 list), light/dark following the OS, narrow and wide windows without horizontal scrolling, and **Close review** (a reload then says the review ended).
4. Ask Claude to send the payload or replace the source text: it must not be able to (no such tool). Only Send Request in the browser sends.
5. Remove with `claude mcp remove --scope user localization-mcp` if this was a trial.

## Appendix A — Synthetic fixture ("Atelier Nuxt", same files as the automated end-to-end test)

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

## Appendix B — Natural-language prompt and expected extraction

Open `~/lmcp-final-smoke/atelier-nuxt` as the (single) Cursor workspace folder (File → Open Folder), then in the Agent:

> Use localization-mcp to localize the newly added or modified static user-facing text in my current Git changes. Follow this repository's i18n rules, generate unique new localization keys and natural English translations, preserve the original Turkish values, and open the interactive localization review. Do not modify existing localization expressions or unrelated code.

The Agent must use only the MCP tools (no shell, curl or file edits). If health or `localization_probe_workspace` shows `${workspaceFolder}` uninterpolated, it should pass the absolute repository path as `workspacePath` — record which happened.

Expected (tool texts):
- Scope: **7 eligible files** (CheckoutSummary — staged; ProductCard, PromoBanner, LegacyNotice, AppFooter, InfoList — unstaged; ProductBadge — untracked). Excluded: CampaignBanner `NO_NET_CHANGE`, `.env.local` `SECRET_OR_CREDENTIAL_FILE`; `generated/` absent.
- Extraction: **11 candidates** — CheckoutSummary "Kargo Bedava", "Stokta Var"; LegacyNotice "Eski Sürüm"; ProductBadge "Çok Satan"; ProductCard "Ürün Özellikleri", "Yeni Koleksiyon" (MODIFIED), "Kargo Bedava", "Ürün Ara" (placeholder), "Paylaş" (aria-label), "Favorilere Ekle"; PromoBanner "Sınırlı Süre". Coverage **PARTIAL** (script literal `'Favorilere eklendi'` not extracted). Not candidates: "Hızlı Teslimat" (AMBIGUOUS, identical sibling), "Tüm hakları saklıdır" / "Hakkımızda" (formatting-only / moved), "Kolay İade" (committed), existing `t(...)`/`translate(...)`/`$t(...)` expressions.
- Draft: `LOCALLY_VALIDATED`, 11 distinct keys (the two "Kargo Bedava" occurrences get different keys); checkout keys start with `checkout`; remote verification `NOT_CHECKED`. If the Agent proposes an existing key (e.g. `productCard.info.title`), a key removed from HEAD (`infoList.legacy.note`), a duplicate, `campaign.banner.<x>` or a non-camelCase segment, the server rejects or leaves it unresolved — never accepts it.
- The compact review opens (step 3).

## Appendix C — Nothing was sent or written

```bash
cd "$HOME/lmcp-final-smoke/atelier-nuxt" && find . -path ./.git -prune -o -type f -print0 | sort -z | xargs -0 shasum -a 256 | diff - "$HOME/lmcp-final-smoke/before.sha256" && echo UNCHANGED && git status --short
```
Expected: `UNCHANGED` and the same `git status` as in Appendix A. `localization_health` still reports API execution, source replacement and Git mutation **disabled**.
