# Manual verification in Cursor

End-to-end check of a fresh build in Cursor (parts 1–8) and with Claude Code (part 9), in this order. Parts 1–6 and 9 use only the **synthetic** fixture (Appendix A). Part 7 is the only step that contacts the real localization service; run it deliberately, with one dedicated test key.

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

## 2. Restart Cursor completely and verify health and build identity

Quit Cursor with **⌘Q** (closing the window is not enough), reopen it, open the synthetic fixture folder, and ask the Agent: *"Call localization_health."* Expected:
- `Localization MCP 0.12.0 — ready`, `Build: <the id from step 1> (compiled)`, `36 tools registered`, **no** `STALE PROCESS` line (the review page does not show build information);
- `Execution: localization API DISABLED · source replacement DISABLED · Git mutation DISABLED`;
- `Owner activation policy: stateDirectory DISABLED … · sourceWriter DISABLED`.
If the build differs or a stale warning appears: quit Cursor again (⌘Q) — `INSTALLATION.md` §5.

## 3. Compact review with the policies disabled (synthetic fixture)

Create the fixture (Appendix A) and open it as the Cursor workspace. **Native prompt:** in a new Agent chat type `/` and look for the Localization MCP prompt "localization" / "Localization" (record exactly how Cursor shows it, e.g. `/localization` or with a server prefix); select it and send without extra text. Expected: the Agent runs the workflow and the review opens with one short chat line. If the prompt does not appear, record that and use the natural-language prompt in Appendix B instead. The Agent must validate every key itself (bounded corrections) before opening the review. In the review:
1. **Default view only:** "Localization 11 keys" (or the number shown), the entries list (key / TR / EN / checkbox), Stores (none ticked), Tags (`atlas`), JSON Output (empty: "Select at least one store."), a collapsed "API settings", a disabled **Send Request**. No section letters, build IDs, paths, candidate IDs, mode selector, Apply/Confirm buttons, diff or operation panels. If the Agent left texts out, a one-line note says how many.
2. **Stores and tags:** "Select all" ticks all five (button turns into "Clear all"), JSON appears with "55 records"; untick two stores; add tag `cop_locales` (Enter) and remove it with ×.
3. **Edit:** change one key to `productCard.info.title` (an existing key) and wait ~1 s: a short red message "This key already exists…", JSON/Copy/Send withdrawn. Change it to a new valid key and click elsewhere: the message disappears and the JSON returns with the new key — no Apply button.
4. **Copy:** press Copy, paste into a scratch editor: identical to the JSON shown.
5. **Send Request** stays disabled with "Sending is turned off in this computer's Localization MCP settings. Copy the JSON instead."
6. **Manual submission** (collapsed): Record export & copy JSON → paste `{ "data": { "upsertedDataList": [] }, "isSuccess": true }` → Check response → "Response not recorded: … contains none of this operation's records"; no dialog.
7. Measure: the panel needs no outer scrolling beyond roughly one screen; record the Cursor panel width and whether the page scrolls.
8. Appendix C → `UNCHANGED`.

## 4. Actual Cursor host dialogs

Apply step 5 first, then **with the VPN disconnected**, in a fresh review: tick one store, open API settings (default URL), press **Send Request**:
1. Dialog 1 (review confirmation: plan, review code, coverage, dynamic-key risk if any) → **Decline** → "Not sent: the review was not confirmed (declined)". Press again → **Cancel/close** → not sent.
2. Press again → dialog 1 **Accept** → dialog 2 (API: endpoint, headers, stores, tags, record count, payload SHA-256, upsert notice) → **Decline** → "Not sent". Press again → both **Accept** → without VPN: API Response "Nothing was sent. … check the VPN connection", "No response was received", operation not retried.
3. If no dialog appears at all, record it; nothing is sent or written.

## 5. Apply the owner-approved activation configuration (only after you approve the policies)

File: `~/.config/localization-mcp/config.json` (if Cursor starts the server with `LOCALIZATION_MCP_CONFIG` or `XDG_CONFIG_HOME`, use that path; `localization_health` structured content `configuration.path` shows the file actually read). Merge **only** the `activation` field, keeping every other field:

```bash
CFG="$HOME/.config/localization-mcp/config.json"
mkdir -p "$(dirname "$CFG")" && chmod 700 "$(dirname "$CFG")"
[ -f "$CFG" ] && cp -p "$CFG" "$CFG.before-activation"     # optional copy of your own config
node -e 'const fs=require("fs");const p=process.argv[1];const c=fs.existsSync(p)?JSON.parse(fs.readFileSync(p,"utf8")):{};c.activation={stateDirectory:"ENABLED",sourceWriter:"IN_PLACE"};fs.writeFileSync(p,JSON.stringify(c,null,2)+"\n",{mode:0o600});' "$CFG"
chmod 600 "$CFG" && ls -l "$CFG" && cat "$CFG"
```
The file must be owned by you and not group/world-writable, otherwise the policy is **ignored** (health line `Configuration: valid — WARNING: Owner activation policy IGNORED …`, execution stays DISABLED). Quit Cursor (⌘Q), reopen, health: `Execution: localization API available (host-confirmed, once) · source replacement available (host-confirmed, IN_PLACE)`, `Owner activation policy: stateDirectory ENABLED (open) · sourceWriter IN_PLACE`; `ls -ld ~/.config/localization-mcp/state` shows `drwx------`.
Optional check of the metadata rule: set `"sourceWriter": "ATOMIC_SAME_DIRECTORY"` → health shows `source replacement REFUSED (ATOMIC_SAME_DIRECTORY cannot preserve file metadata; use IN_PLACE)`; set it back to `IN_PLACE` and restart.

## 6. Source replacement on the synthetic repository

Recreate the fixture (Appendix A), run the prompt (Appendix B); tick **Beymen** only.
1. Manual submission → **Record export & copy JSON**; write a response for exactly this JSON (synthetic — never API evidence): `{ "data": { "upsertedDataList": [ one object per record: key, storeId, tenantId, "createTime": "0001-01-01T00:00:00", "lastModifiedId": 0, "tags": [...], "values": [{tr}, {en}], "id": "synthetic" ] }, "isSuccess": true }` → paste → **Check response** → dialog → Accept → API Response "Pasted response confirms all records"; raw text shown with Copy Response; "Server check of each record" collapsed. (A TR-only response → "Partial — NOT complete"; `"isSuccess": false` → not recorded.)
2. **Replace Static Texts…** appears → shows the exact diff → **Confirm replacement (host dialog)** → Decline → nothing written; again → Accept → "Static texts replaced". Replace again → refused.
3. Verify (step 8).

## 7. One explicitly approved real API test (owner only; dedicated test key; TR and EN)

Preconditions: steps 1–6 passed; VPN connected; your chosen test store. Recreate the fixture and run the prompt. In the review:
1. Untick every entry except **"Çok Satan"**; set its key to `zzActivationTest.smoke.bestSeller` and EN to `Best Seller`; wait until the JSON shows **1 record** with both `tr` "Çok Satan" and `en` "Best Seller" and `"lastModifiedId": 0`.
2. Tick only your test store; API settings shows "Default URL."
3. **Send Request** → dialog 1 Accept → dialog 2: read endpoint, store, record count, SHA-256 → Accept once. Do not press again.

## 8. Validate the actual response and confirm no unrelated change

Read the **API Response** section (headline, HTTP status, raw response — Copy Response — and "Server check of each record"); optionally open "Status & recovery". Record:
- the tool text of the send (classification, HTTP status, operation state);
- per-record state: `CONFIRMED` = the response returned the record with both TR and EN equal to the request; `LANGUAGE_NOT_RETURNED` = the response did **not** return a language (e.g. TR-only — record this, do not change the parser without a decision); `VALUE_MISMATCH`, `TAG_MISMATCH`, `MISSING_IN_RESPONSE`, `DUPLICATE_IN_RESPONSE` as shown; operation `DIRECT_RESPONSE_CONFIRMED`, `REMOTE_PARTIAL` or `REMOTE_OUTCOME_UNKNOWN`. The server keeps no response values on disk; it shows per-record states and notes. If the outcome is unknown (timeout), check the remote record by your own means — the server never retries.
- Retained JSON: *"Call localization_get_operation_payload"* → identical to the sent JSON.
- Optional: **Replace Static Texts…** (only after a complete confirmed response) → as step 6.2.

Then, in the fixture (after step 6 or 7):
```bash
cd "$HOME/lmcp-final-smoke/atelier-nuxt"
git status --short                         # only the replaced component files differ from step 1's status
git diff --stat; git diff                  # only t('…')/translate('…') spans from the review diff (+ the previewed useI18n line); existing localized lines unchanged
git rev-parse HEAD && git log --oneline | head -3   # no new commit
find . -name '*.lmcp-*' -o -name '*.orig' -o -name '*.bak'   # expect no output
find . -path ./.git -prune -o -type f -print0 | sort -z | xargs -0 shasum -a 256 | diff - "$HOME/lmcp-final-smoke/before.sha256"   # only the replaced files differ
```
The replacement result reports `gitMetadataUnchanged: true` (Status & recovery → Inspect status) (the writer compared HEAD, index, refs, config and packed-refs before and after). Finally set both policy values back to `"DISABLED"` if you want the safe default, quit Cursor (⌘Q), and delete `~/lmcp-final-smoke`.

---

## 9. Claude Code and the Local Browser Review (any IDE; synthetic fixture only)

Run it in each IDE you want to certify (Cursor + Claude Code, VS Code + Claude Code, JetBrains + Claude Code, Claude Code CLI). Record what you saw; protocol tests are not GUI evidence.

1. Register once: `node scripts/claude-code-config.mjs`, then run the printed command (`claude` from PATH or a bundled executable it lists). Restart the IDE or session; `/mcp` shows `localization-mcp` connected.
2. Open the Appendix A fixture as the project. Run `/localization-mcp:localization` (note whether `/mcp__localization-mcp__localization` also appears). Expect: preparation runs, then **the default browser opens** `http://127.0.0.1:<port>/review` (the `#b=…` part disappears from the address bar). If the browser does not open, Claude shows a single-use link: open it.
3. In the browser review, check:
   - entries with editable key/EN and read-only TR;
   - no store selected, then Select all;
   - add and remove a tag;
   - an existing key (e.g. `productCard.info.title`) shows an inline error and the JSON disappears; a corrected key restores it;
   - **Copy** puts exactly the shown JSON on the clipboard;
   - API settings open and close;
   - **Send Request** is disabled with "Sending from the browser review is not available yet. Copy the JSON instead.";
   - light and dark follow the OS setting;
   - narrow and wide windows have no horizontal scrollbar;
   - **Close review** ends the session (a reload then says the review ended).
4. Open the same link in a new tab: it must be refused (single use). Ask Claude to reopen the review: a fresh link or tab works and shows your earlier selections.
5. Ask Claude to send the payload or replace the source text: it must not be able to. The execution tools answer `execution host not approved`, and no dialog appears.
6. Appendix C: nothing was sent or written. Remove with `claude mcp remove --scope user localization-mcp` if this was a trial.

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
