# Final activation test — v0.12.0 (owner-executable, in this order)

Purpose: the owner's final verification. Parts 1–6 use only the **synthetic** fixture (Step 1 of the PHASE 11 procedure below). Part 7 is the **only** step that contacts the real localization service; the owner runs it deliberately, with one dedicated test key. Nothing here was executed by the implementation; record your observations in `CURSOR_COMPATIBILITY.md` and `PHASE_STATUS.md`.

## 1. Build the current project

```bash
cd ~/Desktop/Projects/i18n-mcp
git status --short                                # your committed tree; nothing unexpected
pnpm install --frozen-lockfile
pnpm check                                        # expect exit 0 and 665 tests passed (PHASE_STATUS §23)
pnpm audit                                        # expect "No known vulnerabilities found"
node scripts/cursor-config.mjs                    # prints the Cursor entry and "build <id>"; writes nothing
```
Note the printed build id. Do not edit `~/.cursor/mcp.json` unless the entry is missing (merge only the `localization-mcp` entry; keep Figma and every other server).

## 2. Restart Cursor completely and verify health and build identity

Quit Cursor with **⌘Q** (closing the window is not enough), reopen it, open the synthetic fixture folder, and ask the Agent: *"Call localization_health."* Expected:
- `Localization MCP 0.12.0 (ACTIVATION CANDIDATE) — ready`, `Build: <the id from step 1> (compiled)`, `41 tools registered`, **no** `STALE PROCESS` line (the review page itself no longer shows build information);
- `Execution: localization API DISABLED · source replacement DISABLED · Git mutation DISABLED`;
- `Owner activation policy: stateDirectory DISABLED … · sourceWriter DISABLED`.
If the build differs or a stale warning appears: quit Cursor again (⌘Q) — `INSTALLATION.md` §5.

## 3. Compact review with the policies disabled (synthetic fixture)

Create the fixture (PHASE 11 Step 1 script below) and open it as the Cursor workspace. **Native prompt (PHASE 12.2):** in a new Agent chat type `/` and look for the Localization MCP prompt "localization" / "Localization" (record exactly how Cursor shows it, e.g. `/localization` or with a server prefix); select it and send without extra text. Expected: the Agent runs the workflow and the review opens with one short chat line. If the prompt does not appear, record that and use the PHASE 11 Step 2 natural-language prompt instead. The Agent must validate every key itself (bounded corrections) before opening the review. In the review (PHASE 11 Step 3 and Step 4 are superseded by this list):
1. **Default view only:** "Localization 11 keys" (or the number shown), the entries list (key / TR / EN / checkbox), Stores (none ticked), Tags (`atlas`), JSON Output (empty: "Select at least one store."), a collapsed "API settings", a disabled **Send Request**. No section letters, build IDs, paths, candidate IDs, mode selector, Apply/Confirm buttons, diff or operation panels. If the Agent left texts out, a one-line note says how many.
2. **Stores and tags:** "Select all" ticks all five (button turns into "Clear all"), JSON appears with "55 records"; untick two stores; add tag `cop_locales` (Enter) and remove it with ×.
3. **Edit:** change one key to `productCard.info.title` (an existing key) and wait ~1 s: a short red message "This key already exists…", JSON/Copy/Send withdrawn. Change it to a new valid key and click elsewhere: the message disappears and the JSON returns with the new key — no Apply button.
4. **Copy:** press Copy, paste into a scratch editor: identical to the JSON shown.
5. **Send Request** stays disabled with "Sending is turned off in this computer's Localization MCP settings. Copy the JSON instead."
6. **Manual submission** (collapsed): Record export & copy JSON → paste `{ "data": { "upsertedDataList": [] }, "isSuccess": true }` → Check response → "Response not recorded: … contains none of this operation's records"; no dialog.
7. Measure: the panel needs no outer scrolling beyond roughly one screen; record the Cursor panel width and whether the page scrolls.
8. PHASE 11 Step 5 → `UNCHANGED`.

## 4. Actual Cursor host dialogs (BLK-007)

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

Recreate the fixture, run the prompt; tick **Beymen** only.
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

# Final installation + Cursor smoke test — PHASE 11 (one synthetic workflow)

Purpose: one owner-executable run covering installation and the whole supported workflow on a **synthetic** repository — install, Cursor configuration, health/build identity, Git scope, extraction, Agent keys and English, the real review app, brands and tags, exact JSON and copy, URL edit/reset, source diff, host confirmation (decline / cancel / accept), operation status and historical JSON — and confirming that API execution and source writes stay disabled and the repository is not modified. It replaces the earlier phase-specific tests. No Atlas, no company repository, no Beymen host is involved. GUI observations are evidence only for this Cursor build; record host limitations separately.

## Step 0 — Install, configure, restart, verify

```bash
cd ~/Desktop/Projects/i18n-mcp
pnpm install --frozen-lockfile && pnpm check     # expect exit 0, 642 tests passed (~6–7 min); or: pnpm typecheck && pnpm build
node scripts/cursor-config.mjs                   # prints the entry + "build 5feaca0be8b4"; writes nothing
```
Merge **only** the printed `"localization-mcp"` entry into `~/.cursor/mcp.json` (keep Figma and all other entries; never replace the file). Quit Cursor completely (**⌘Q**) and reopen it. Ask the Agent: *"Call localization_health."* Expected: `Localization MCP 0.11.0 (PHASE 11) — ready`, `Build: 5feaca0be8b4 (compiled) · entry dist/index.js`, `38 tools registered`, `Prerequisites: Node 24.22.1 (minimum 22.12.0) SUPPORTED · Git 2.54.0 (minimum verified 2.54.0) SUPPORTED` (your versions), all mutations DISABLED, no `STALE PROCESS` line. If the build differs: see `INSTALLATION.md` §5.

## Step 1 — Fixture (synthetic "Atelier Nuxt", same files as the automated end-to-end test)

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

## Step 2 — One Cursor prompt

Open `~/lmcp-final-smoke/atelier-nuxt` as the (single) Cursor workspace folder (File → Open Folder), then in the Agent:

> Use localization-mcp to localize the newly added or modified static user-facing text in my current Git changes. Follow this repository's i18n rules, generate unique new localization keys and natural English translations, preserve the original Turkish values, and open the interactive localization review. Do not modify existing localization expressions or unrelated code.

The Agent must use only the MCP tools (no shell, curl or file edits). If health/probe shows `${workspaceFolder}` uninterpolated, it should pass the absolute repository path as `workspacePath` — record which happened.

Expected (tool texts):
- Scope: **7 eligible files** (CheckoutSummary — staged; ProductCard, PromoBanner, LegacyNotice, AppFooter, InfoList — unstaged; ProductBadge — untracked). Excluded: CampaignBanner `NO_NET_CHANGE`, `.env.local` `SECRET_OR_CREDENTIAL_FILE`; `generated/` absent.
- Extraction: **11 candidates** — CheckoutSummary "Kargo Bedava", "Stokta Var"; LegacyNotice "Eski Sürüm"; ProductBadge "Çok Satan"; ProductCard "Ürün Özellikleri", "Yeni Koleksiyon" (MODIFIED), "Kargo Bedava", "Ürün Ara" (placeholder), "Paylaş" (aria-label), "Favorilere Ekle"; PromoBanner "Sınırlı Süre". Coverage **PARTIAL** (script literal `'Favorilere eklendi'` not extracted). Not candidates: "Hızlı Teslimat" (AMBIGUOUS, identical sibling), "Tüm hakları saklıdır" / "Hakkımızda" (formatting-only / moved), "Kolay İade" (committed), existing `t(...)`/`translate(...)`/`$t(...)` expressions.
- Draft: `LOCALLY_VALIDATED`, 11 distinct keys (the two "Kargo Bedava" occurrences get different keys); checkout keys start with `checkout`; remote verification `NOT_CHECKED`. If the Agent proposes an existing key (e.g. `productCard.info.title`), a key removed from HEAD (`infoList.legacy.note`), a duplicate, `campaign.banner.<x>` or a non-camelCase segment, the server rejects or leaves it unresolved — never accepts it.
- The review app opens: Turkish read-only, **no brand selected**, tag `atlas`, mode Manual export, the owner default endpoint shown.

## Step 3 — In the review app

1. **Edit + Apply:** change the key of "Favorilere Ekle" to `productCard.actions.favorite` and its English to `Add to favorites`, press **Apply** → accepted. Then try key `productCard.info.title` on another row → rejected, previous value kept.
2. **Narrow:** untick "Eski Sürüm" (LegacyNotice) → 10 of 11 selected.
3. **Brands:** tick Beymen and Network; try **Select All** → 5 brands, 50 records for the 10 selected keys; return to Beymen + Network.
4. **Tags:** add `cop_locales`, remove and re-add it → tags `atlas`, `cop_locales`.
5. **JSON:** preview shows **20 records / 40 language values**; each record has exactly `key, storeId, tenantId, lastModifiedId, tag, values`; Beymen = tenant 1 / store 1, Network = tenant 2 / store 3. Press **Copy** and paste into a scratch editor: identical to the preview (record which copy mechanism the page reports; if the clipboard is unavailable the page says so).
6. **URL:** switch to Direct API submission, edit the endpoint to `https://l10n.example.invalid/x`, then **Reset** → owner default restored; the JSON body never changes with the endpoint; any "send" control stays disabled.
7. **Source diff (section H):** `ELIGIBLE`; ProductCard/CheckoutSummary/ProductBadge/PromoBanner. PromoBanner adds `const { t } = useI18n()` after the import (repository rule) and uses `t('…')` while `$t('promoBanner.info.title')` is unchanged; CheckoutSummary uses `translate('…')`; existing localized lines are not in the diff. Replacement button permanently disabled.
8. **Confirmation:** press Confirm → **Decline** in the host dialog → nothing confirmed. Confirm again → **Cancel/close** → nothing confirmed. Confirm again → tick all acknowledgements (including the PARTIAL-coverage one) → **Accept** → `CONFIRMED`, review-only, `executionAuthorization: NOT_GRANTED`. Change a tag → the confirmation becomes INVALIDATED.

## Step 4 — Operation and historical payload (ask the Agent)

> Prepare a localization operation for the review's current payload plan and its source diff (use the planId, fingerprint, replacementPlanId and replacement fingerprint shown in the review). Then get the operation payload, then its status with refresh true, then inspect recovery.

Expected: `Operation PREPARED`; the payload's first text content is exactly the review JSON (state `EXPORTED`, "copying authorizes nothing"); status `AWAITING_REMOTE_VERIFICATION`, every record `UNSUPPORTED_VERIFICATION`, execution gate BLOCKED; recovery inspection: 4 files `MATCHES_ORIGINAL`, automatic recovery `NOT_AVAILABLE`. Review section I shows the operation as **not** a success. Change a tag in the review and call the payload tool again → same JSON, labelled historical.

## Step 5 — Nothing was sent or written

```bash
cd "$HOME/lmcp-final-smoke/atelier-nuxt" && find . -path ./.git -prune -o -type f -print0 | sort -z | xargs -0 shasum -a 256 | diff - "$HOME/lmcp-final-smoke/before.sha256" && echo UNCHANGED && git status --short
```
Expected: `UNCHANGED` and the same `git status` as in step 1. `localization_health` still reports API execution, source replacement and Git mutation **disabled**.

**Record:** Cursor version, OS, build line, pass/fail per step, and **host limitations separately**: whether the review rendered natively or via fallback, whether app-originated confirmation dialogs appeared (decline/cancel/accept), clipboard behaviour, whether app-only tools were visible to the Agent. Delete `~/lmcp-final-smoke` afterwards. GUI results are evidence for this Cursor build only (BLK-007 remains open until recorded in `CURSOR_COMPATIBILITY.md`).

---


# Earlier phase-specific procedures (kept for reference; superseded by the consolidated PHASE 10 test above)

# Manual Cursor Smoke Test — PHASE 09 (Operation record, retained JSON, recovery inspection)

Purpose: verify in Cursor that a localization operation can be prepared from current plans, that its exact JSON stays available (also after changes), that its status is honest (verification UNSUPPORTED, nothing complete) and that recovery inspection is read-only. Synthetic project only; nothing is sent or written. Duration ≈ 10 minutes. Expected results come from the compiled server (build `37a45b888a68`) with the official MCP SDK client (Claude Code, 2026-12-09); **the Cursor GUI is not yet verified.** The full submission → verification → replacement path exists only as a synthetic test harness and cannot be exercised from Cursor.

1. **Runtime** — PHASE 05 §0 (expect `pnpm check` exit 0 with **612 tests**), fully restart Cursor; `localization_health`: `Localization MCP 0.9.0 (PHASE 09)`, build `37a45b888a68`, `38 tools registered`.
2. **Plans** — PHASE 05 §1 fixture and prompts until LOCALLY_VALIDATED; then payload plan (Beymen + Network, tag `atlas`) and `localization_prepare_source_diff` as in PHASE 08 steps 2–3.
3. **Operation**
   > Call `localization_prepare_operation` with the planId and fingerprint and the replacementPlanId and its fingerprint. Then call it again with the same plan.

   Expected: `Operation PREPARED (record only; nothing sent or written)`, `0 of 6 record(s) verified`, `2 affected file(s)`; the second call fails with `OPERATION_EXISTS`.
4. **Retained JSON**
   > Call `localization_get_operation_payload` with the operationId. Show the first text content exactly.

   Expected: exactly the payload plan's JSON (6 records); state now `EXPORTED`; "copying authorizes nothing".
5. **Status**
   > Call `localization_get_operation_status` with the operationId and refresh true.

   Expected: `AWAITING_REMOTE_VERIFICATION`, `Remote: UNSUPPORTED`, all six records `UNSUPPORTED_VERIFICATION`, execution gate BLOCKED. Nothing is ever marked verified.
6. **Recovery inspection + history** — `localization_inspect_recovery` → both files `MATCHES_ORIGINAL`, "No file requires manual intervention". Prepare another payload plan for the same draft (e.g. add tag `cop_locales`), then request the operation payload again → identical JSON, `HISTORICAL payload`.
7. **Review section I** — open the review for the draft, tick Beymen, prepare an operation for the review's current plan (ask the agent with the planId/fingerprint shown in the review), change a tag: section I shows the operation (`PREPARED`/`EXPORTED`, "for an earlier payload (historical)" after the change). Click **Copy retained JSON**, **Inspect status**, **Inspect recovery**; record whether these app-originated calls work in Cursor. `git status --short` in the fixture still shows only your own changes.

Evidence to record: Cursor version, build line, texts of steps 3–6, and whether the section I buttons worked. Delete the fixture afterwards.

---

# Manual Cursor Smoke Test — PHASE 08 (Source diff preview; replacement disabled)

Purpose: verify in Cursor that a current payload plan yields the exact localization-only source diff, that the review shows it (section H), that stale evidence is detected, and that nothing is written. Synthetic project only; no request is sent anywhere; the MCP writes no file (the internal writer is not reachable from Cursor). Duration ≈ 10 minutes. Expected results come from the compiled server (build `00d94946265f`) with the official MCP SDK client (Claude Code, 2026-12-09); **the Cursor GUI is not yet verified.**

1. **Runtime** — run PHASE 05 §0 (expect `pnpm check` exit 0 with **586 tests**), fully restart Cursor. `localization_health`: `Localization MCP 0.8.0 (PHASE 08)`, build `00d94946265f`, `34 tools registered`, no `staleProcess` warning.
2. **Draft and payload** — PHASE 05 §1 fixture (`~/lmcp-draft-smoke`) and PHASE 05 prompts 1–3 and 8 until LOCALLY_VALIDATED, then:
   > Call `localization_prepare_payload_plan` with the draftId, its current revision, brandIds `["beymen", "network"]` and tags `["atlas"]`.
3. **Source diff**
   > Call `localization_prepare_source_diff` with that planId and its fingerprint as expectedFingerprint. Quote the text and show every file diff exactly.

   Expected: `ELIGIBLE`, `3 of 3 selected occurrence(s) in 2 file(s) · 0 binding/import addition(s) · 0 blocked`; CampaignBanner: `-    <button class="cta">Keşfet</button>` / `+    <button class="cta">{{ t('<key>') }}</button>` with the dynamic `` t(`campaign.banner.${variant}`) `` line unchanged as context; ProductDetail: the «Ücretsiz Kargo» paragraph and the «Keşfet» button replaced, `{{ t('productDetail.info.title') }}`, the `:aria-label` and `<i18n-t>` lines unchanged; `Execution: DISABLED — 5 unmet prerequisite(s): R3, R4, R5, R6, R7`.
4. **Validation**
   > Call `localization_validate_source_diff` with the replacementPlanId and fingerprint.

   Expected: `VALID`; execution DISABLED.
5. **Missing binding (optional)** — terminal: create `~/lmcp-draft-smoke/app/components/promo/PromoNoBinding.vue` with `<template>\n  <p>Ücretsiz İade</p>\n</template>\n\n<script setup lang="ts">\nimport { computed } from 'vue'\n</script>\n` (e.g. with `printf`), redo step 2 (new scan → extraction → draft) and step 3. Expected: that file shows `+const { t } = useI18n()` after the import line as a separate binding addition; a file without `<script setup>` is listed as `BINDING_NO_SCRIPT_SETUP_BLOCK` instead.
6. **Review section H** — `localization_open_review` for the current draft, tick Beymen. Expected: section H shows the same diff (text only), plan ID and fingerprint, `Replace source text (disabled)` disabled. Add tag `cop_locales`: section H is withdrawn briefly and comes back with a new fingerprint.
7. **Stale evidence** — terminal: `cd ~/lmcp-draft-smoke && sed -i '' 's/<p>Ücretsiz Kargo<\/p>/<p>Ücretsiz Kargo!<\/p>/' app/components/product/ProductDetail.vue`. Validate the source diff of step 3 again → `STALE (permanent)`; in the review, change a tag → STALE banner, no payload, no diff, no confirmation.
8. **Nothing written by the MCP** — `cd ~/lmcp-draft-smoke && git status --short` shows only your own fixture changes (and your step 7 edit); no file contains `{{ t('campaign.cta`.

Evidence to record: Cursor version, build line, the texts of steps 3, 4 and 7, whether section H rendered, and whether the agent saw structured data. Delete the fixture afterwards.

---

# Manual Cursor Smoke Test — PHASE 07 (Interactive review & review confirmation)

Purpose: verify in Cursor the real MCP Apps review on the synthetic drafting fixture, the exact JSON and copy behavior, the endpoint field, and the review confirmation in Cursor's own dialog. Synthetic project only; nothing is sent anywhere (no network transport exists) and nothing is written to the repository. Duration ≈ 15 minutes. Expected results come from the compiled server (build `ace51da26c70`) driven by the official MCP SDK client with a test elicitation handler and from the official AppBridge/App harness (Claude Code, 2026-12-08); **the Cursor GUI, Cursor's dialogs and the clipboard are not yet verified.** Record results in `CURSOR_COMPATIBILITY.md` §6/§7.

1. **Runtime and build** — run PHASE 05 §0 (expect `pnpm check` exit 0 with **550 tests**; build `ace51da26c70`), quit Cursor completely (⌘Q), `pgrep -fl "i18n-mcp/dist/index.js"` prints nothing, reopen.
   > Call `localization_health` and quote the first two lines.

   Expected: `Localization MCP 0.7.0 (PHASE 07)`, build `ace51da26c70`, `31 tools registered`, no `staleProcess` warning.
2. **Valid draft** — PHASE 05 §1 fixture (`~/lmcp-draft-smoke`), then PHASE 05 prompts 1–3 and 8 (or 4–8) until the draft is `LOCALLY_VALIDATED`; note draftId and revision.
3. **Open the review**
   > Call `localization_open_review` with the draftId and its current revision as draftRevision.

   Expected: the review view renders (notice "REVIEW ONLY — NO API REQUESTS OR SOURCE MODIFICATIONS."); repository `lmcp-draft-smoke @ main`, 2 eligible files, `3 selected of 3`; no brand ticked; tag chip `atlas`; JSON area empty with "Select at least one brand." Note whether the status line says `state source: native` or `fallback`.
4. **Candidates and Turkish** — three rows: «Keşfet» (CampaignBanner), «Ücretsiz Kargo» and «Keşfet» (ProductDetail) with path:line:column; the Turkish cells are not editable.
5. **Edit key and English** — in the CampaignBanner row set key `campaign.cta.explore` and English `Explore`, click **Apply edits**. Expected: the row stays `LOCALLY_VALIDATED`; the status line shows a new server revision.
6. **Existing key rejected** — set that row's key to `productDetail.info.title`, Apply. Expected: `REJECTED` with `EXISTING_KEY_CONFLICT`; no payload ("The draft is VALIDATION_FAILED…"). Set it back to `campaign.cta.explore` and Apply.
7. **Brands** — tick Beymen and Network (Select All shows the partial state). Expected counts: `3 key(s) × 2 brand(s) = 6 records, 12 language values`.
8. **Tags** — type `cop_locales` and press Enter. Expected chips `atlas`, `cop_locales`.
9. **JSON and copy** — the JSON shows 6 objects (`key, storeId, tenantId, lastModifiedId, tag, values`; storeId 1/tenantId 1 and storeId 3/tenantId 2). Click **Copy JSON Payload** and paste into a scratch editor. Report the copy status text exactly (`copied (clipboard API)`, `copied (selection copy)` or "not copied … select manually").
10. **Endpoint** — in Manual Export the status says "the URL is not used". Select **Direct API Submission**, replace the URL with `https://l10n.example.invalid/api/bulkupsert`. Expected: `Entered`, `Syntax: VALID_SYNTAX`, `Allowlisted destination: no · transport HTTPS`, `Approved live destination: no`, blockers; the JSON body is unchanged. Click **Reset to Default** (default URL, allowlisted, plain HTTP, still not approved), then select **Manual Export** again.
11. **Host confirmation** — note the review code in the view, click **Confirm review (host dialog)**. Expected: Cursor shows its own dialog with the same review code, the three entries, brands, tags and record count, and two checkboxes. Tick both and accept. Expected: `Last confirmation request: ACCEPTED …`, `Server confirmation state: CONFIRMED (review code …)`, `Execution authorization: NOT_GRANTED`. If no dialog appears, ask the agent:
    > Call `localization_confirm_review` with the reviewSessionId, planId and expectedFingerprint shown in the review.

    Record which path produced the dialog (app-originated or agent-originated).
12. **Invalidation** — remove the `cop_locales` chip. Expected: the confirmation is gone (history entry INVALIDATED, reason "the review changed…") and the review code changes.
13. **Decline / cancel** — confirm again and **decline**; then again and **close/cancel** the dialog. Expected: `declined` / `cancelled`, nothing confirmed, no automatic new dialog.
14. **Execution and replacement stay disabled** — **Send to API (blocked)** stays disabled with reasons (no live transport, BLK-001…006, BLK-007); **Replace source text (not available)** stays disabled; `cd ~/lmcp-draft-smoke && git status --short` still shows only the two fixture changes.

Evidence to record: Cursor version, build line, state source (native/fallback), copy status text, which confirmation path showed Cursor's dialog, the outcome texts of steps 11 and 13, and whether the agent saw structured data. Delete the fixture afterwards: `rm -rf ~/lmcp-draft-smoke`.

---

# Manual Cursor Smoke Test — PHASE 06 (Payload plan & independent JSON export)

Purpose: verify in Cursor that a LOCALLY_VALIDATED translation draft becomes an exact bulkupsert JSON payload for selected brands and tags, that the JSON can be exported independently, and that live execution is blocked. Synthetic project only; no request is sent anywhere (the MCP contains no network transport). Duration ≈ 10 minutes after the PHASE 05 steps. Expected results were produced by the compiled server (build `cb9188f32ce6`) with the official MCP SDK client and synthetic proposals (Claude Code, 2026-12-08); the Cursor GUI is not yet verified.

## 0–1. Rebuild, restart, fixture

Run PHASE 05 §0 (expect `pnpm check` exit 0 with 523 tests; build `cb9188f32ce6`) and PHASE 05 §1 (`~/lmcp-draft-smoke`), then PHASE 05 prompts 1–3 and 8 (or 4–8) until the draft is `LOCALLY_VALIDATED` (revision noted). Health must report `Localization MCP 0.6.0 (PHASE 06)` and `28 tools registered`.

## 2. Prompts

1. **Prepare a manual-export plan**
   > Call `localization_prepare_payload_plan` with the draftId, its current revision as draftRevision, brandIds `["beymen", "network"]` and tags `["atlas", "cop_locales"]`. Quote the text.

   Expected: `Payload plan CREATED`; `MANUAL_EXPORT`; `Brands: Beymen (tenantId 1, storeId 1), Network (tenantId 2, storeId 3) · tags ["atlas","cop_locales"]`; `Records: 3 logical key(s) × 2 brand(s) = 6 records, 12 language values`; `lastModifiedId 1 is PROVISIONAL`; `Destination: not used (MANUAL_EXPORT)`; `Remote verification: NOT_CHECKED`; `Live execution: BLOCKED — 4 unmet prerequisite(s)` (P5, P6, P7, P8).
2. **Export the JSON**
   > Call `localization_get_payload_plan` with the planId and section `export`. Show me the first text content exactly, as a JSON code block, and summarize the second.

   Expected: a JSON array of 6 objects with exactly the fields `key, storeId, tenantId, lastModifiedId, tag, values` (e.g. `"campaign.cta.discover"` for storeId 1/tenantId 1 and storeId 3/tenantId 2, values `Keşfet`/`tr`, `Discover`/`en`); the second content states that the export was NOT verified against remote records and authorizes nothing.
3. **All five brands**
   > Prepare a plan for all five brands (default tags). How many records, and which tenantId/storeId pairs?

   Expected: 15 records; Beymen 1/1, Beymen Club 1/2, Beymen Beauty 1/6, Network 2/3, Divarese 2/1; tag `["atlas"]` on every record.
4. **Direct mode with the default endpoint**
   > Prepare the Beymen + Network plan again with workflowMode `DIRECT_API_SUBMISSION` (no endpoint). Quote the Destination and Live execution lines.

   Expected: `Destination: http://test.internal.api.beymen.com/… · allowlisted COMPILED_IN_OWNER_DEFAULT · transport PLAIN_HTTP · approved for live execution: NO`; `BLOCKED` with P5, P6, P7 (`transport acceptable false`), P8. No request is sent — there is no execution tool.
5. **Custom endpoint**
   > Prepare it once more with endpoint `https://l10n.example.invalid/api/bulkupsert`. Quote the Destination line.

   Expected: `allowlisted NO · transport HTTPS · approved for live execution: NO`.
6. **Superseded plan**
   > Validate the plan from step 1.

   Expected: `SUPERSEDED (permanent)` with `SUPERSEDED_BY_NEWER_PLAN`.
7. **Stale after a source change** — terminal: `cd ~/lmcp-draft-smoke && sed -i '' 's/<p>Ücretsiz Kargo<\/p>/<p>Ücretsiz Kargo!<\/p>/' app/components/product/ProductDetail.vue`
   > Validate the newest plan, then request its export.

   Expected: `STALE (permanent)` (draft evidence changed); export unavailable.

## 3. Evidence checklist (PHASE 06)

- Cursor version; build line; texts of steps 1, 4, 5, 6, 7; whether the exported JSON was shown exactly; whether the agent saw structured data or only text. Delete the fixture afterwards: `rm -rf ~/lmcp-draft-smoke`.

---

# Manual Cursor Smoke Test — PHASE 05 (Translation & Unique Localization Key Generation)

Purpose: verify in Cursor that the Agent proposes meaningful keys and English translations and that the server validates them deterministically, on a **synthetic** Nuxt project (the PHASE 04.1 project without the legacy HTML page, plus a campaign banner with a dynamic key). No company repository, no API, no AI provider other than your normal Cursor Agent, no repository change by the MCP (step 12 is your own deliberate edit). Duration ≈ 15 minutes. Record results in `CURSOR_COMPATIBILITY.md` §6. Expected results were produced by the compiled server (build `d11e73838478`) with the official MCP SDK client and synthetic proposals (Claude Code, 2026-12-08); the Cursor GUI and the Agent's own proposals are not yet verified. IDs differ per run; the Agent may choose different (valid) keys — judge by the validation outcome.

Fixture coverage: unchanged static text («Ürün Açıklaması»), existing localized expression (`t('productDetail.info.title')`), new label («Ücretsiz Kargo»), the same new Turkish text in two UI contexts («Keşfet» in ProductDetail and CampaignBanner), an existing key a proposal can collide with (`productDetail.info.title`), naming rules (`.cursor/rules/i18n.mdc` + `docs/i18n.md`: dot-separated camelCase), dynamic key uncertainty (`` t(`campaign.banner.${variant}`) ``).

## 0. Rebuild and restart

```bash
cd /Users/gokturk.dogan/Desktop/Projects/i18n-mcp
pnpm install --frozen-lockfile
pnpm check                                   # expect exit 0 (499 tests)
node --input-type=module -e "import { computeBuildId } from './dist/build-info.js'; console.log(computeBuildId('dist'))"
```

Quit Cursor completely (⌘Q), check `pgrep -fl "i18n-mcp/dist/index.js"` prints nothing, reopen Cursor.

## 1. Create the synthetic fixture (identical to `NUXT_DRAFT_BASELINE` + `applyDraftChangeSet` in `tests/helpers/vue-fixture.ts`)

```bash
rm -rf ~/lmcp-draft-smoke && mkdir -p ~/lmcp-draft-smoke && cd ~/lmcp-draft-smoke
git init -q -b main
mkdir -p app/services app/plugins app/constants app/composables app/components/product app/components/campaign .cursor/rules docs
cat > package.json <<'EOF'
{
  "name": "lumen-nuxt-shop",
  "private": true,
  "dependencies": {
    "nuxt": "^4.3.0",
    "vue": "^3.5.27",
    "@nuxtjs/i18n": "^10.2.1"
  }
}
EOF
cat > nuxt.config.ts <<'EOF'
export default defineNuxtConfig({
  modules: ['@nuxtjs/i18n'],
  i18n: { defaultLocale: 'tr', detectBrowserLanguage: false, strategy: 'prefix_except_default' },
})
EOF
cat > app/app.vue <<'EOF'
<template>
  <NuxtLayout>
    <NuxtPage />
  </NuxtLayout>
</template>
EOF
cat > app/services/messages.ts <<'EOF'
// Synthetic loader: in a real project this would call a remote service. Never executed by the MCP.
export async function fetchShopMessages(locale: string): Promise<Record<string, unknown>> {
  return { locale };
}
EOF
cat > app/plugins/i18n.ts <<'EOF'
import { fetchShopMessages } from '~/services/messages'

export default defineNuxtPlugin(async (nuxtApp) => {
  const messages = await fetchShopMessages('tr')
  nuxtApp.$i18n.setLocaleMessage('tr', messages)
})
EOF
cat > app/constants/productKeys.ts <<'EOF'
export const PRODUCT_KEYS = {
  addToCart: 'productDetail.actions.addToCart',
} as const
EOF
cat > app/composables/useCartLabels.ts <<'EOF'
export function useCartLabels() {
  const { t } = useI18n()
  return { empty: t('cart.summary.emptyTitle') }
}
EOF
cat > app/components/product/ProductDetail.vue <<'EOF'
<template>
  <section class="product-detail">
    <h2>{{ t('productDetail.info.title') }}</h2>
    <p>Ürün Açıklaması</p>
    <button :aria-label="t('productDetail.actions.close')">×</button>
    <button>{{ t(PRODUCT_KEYS.addToCart) }}</button>
    <i18n-t keypath="productDetail.info.terms" tag="p" />
  </section>
</template>

<script setup lang="ts">
import { PRODUCT_KEYS } from '~/constants/productKeys'

const { t } = useI18n()
</script>
EOF
cat > app/components/campaign/CampaignBanner.vue <<'EOF'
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
cat > .cursor/rules/i18n.mdc <<'EOF'
---
description: Localization rules
globs: app/**/*.{vue,ts}
---
- i18n anahtarları `feature.subGroup.element` formatında olmalı; her segment camelCase.
- Aynı özelliğe ait anahtarlar aynı feature namespace'ini paylaşır.
- Locale cookie `i18n_redirected` seçilen dili saklar.
- Ayrıntılar için `docs/i18n.md` dosyasına bakın.
EOF
cat > docs/i18n.md <<'EOF'
# i18n

Keys are dot-separated; each segment is camelCase.
EOF
git add -A && git -c user.name=Smoke -c user.email=smoke@example.invalid commit -qm baseline
cat > app/components/product/ProductDetail.vue <<'EOF'
<template>
  <section class="product-detail">
    <h2>{{ t('productDetail.info.title') }}</h2>
    <p>Ürün Açıklaması</p>
    <p>Ücretsiz Kargo</p>
    <button class="discover">Keşfet</button>
    <button :aria-label="t('productDetail.actions.close')">×</button>
    <button>{{ t(PRODUCT_KEYS.addToCart) }}</button>
    <i18n-t keypath="productDetail.info.terms" tag="p" />
  </section>
</template>

<script setup lang="ts">
import { PRODUCT_KEYS } from '~/constants/productKeys'

const { t } = useI18n()
</script>
EOF
cat > app/components/campaign/CampaignBanner.vue <<'EOF'
<template>
  <section class="campaign-banner">
    <h3>{{ t(`campaign.banner.${variant}`) }}</h3>
    <button class="cta">Keşfet</button>
  </section>
</template>

<script setup lang="ts">
const props = defineProps<{ variant: string }>()
const variant = props.variant
const { t } = useI18n()
</script>
EOF
```

Open `~/lmcp-draft-smoke` in Cursor as the only folder of the window.

## 2. Prompts

1. **Runtime identity**
   > Call `localization_health` from `localization-mcp` and quote the first two lines.

   Expected: `Localization MCP 0.5.0 (PHASE 05) — ready`; `Build: <ID from step 0> (compiled)` — `d11e73838478` for the delivered build — `· … · 25 tools registered`; no `STALE PROCESS`.
2. **Scope, profile, extraction**
   > Using localization-mcp only: scan the Git scope of this folder, discover the repository with the scopeId, extract static texts with both IDs. Quote the scan counts line, the discovery `Key index`, `Message sources` and `Coverage` lines, and the extraction `Outcome`, `Candidates` and candidate lines.

   Expected: `Changed paths 2 · eligible files 2`; `Key index: 5 keys (0 definitions, 5 usages, 1 constants) · dynamic patterns 1 bounded / 0 unbounded · heuristic calls 0`; `Message sources: repository-local NONE_FOUND · runtime loading DETECTED_NOT_INDEXED … remote NOT_CHECKED`; `Coverage: COMPLETE_FOR_SUPPORTED_PATTERNS`; `Outcome: PROCESSED_COMPLETE`; `Candidates: 3 (added 3, modified 0)` — `CampaignBanner.vue:4:25 <button> «Keşfet»`, `ProductDetail.vue:5:8 <p> «Ücretsiz Kargo»`, `ProductDetail.vue:6:30 <button> «Keşfet»`.
3. **Prepare the draft**
   > Call `localization_prepare_translation_draft` with the extractionId. Show me the draft ID, the candidate lines and the rules section.

   Expected: `Translation draft CREATED … (revision 1)`, `AWAITING_PROPOSALS`, 3 candidates with purpose (`button label`, `text (p)`), component and path hints, existing keys nearby for ProductDetail (`productDetail.actions.addToCart, productDetail.actions.close, productDetail.info.terms, productDetail.info.title`); rules `.cursor/rules/i18n.mdc` and `docs/i18n.md` APPLIES with `CASE_STYLE "camelCase"` and `SEGMENT_SEPARATOR "."`; the YOUR TASK instructions.
4. **Agent proposals**
   > Propose one meaningful new key and a natural English translation for each candidate, following the rules and the component context. Do not submit yet; show me your proposals.

   Expected: three proposals in `feature.subGroup.element` camelCase form, two different keys for the two «Keşfet» occurrences; Turkish unchanged.
5. **Submit**
   > Submit your proposals with `localization_propose_translations` (expectedRevision 1) and quote the result lines.

   Expected: a new revision; each line `LOCALLY_VALIDATED`, `REJECTED` or `UNRESOLVED` with reason codes and review flags (`TRANSLATION_SEMANTIC_REVIEW_REQUIRED`, `NAMING_SEMANTIC_REVIEW_REQUIRED`). If the Agent chose `campaign.banner.<x>` it is `UNRESOLVED: DYNAMIC_KEY_OVERLAP (… prefix "campaign.banner." …)`.
6. **Existing key reuse is rejected**
   > Submit only this proposal for the «Ücretsiz Kargo» candidate: key `productDetail.info.title`, en `Free Shipping` (expectedRevision = current). Quote the line.

   Expected: `→ REJECTED: EXISTING_KEY_CONFLICT (EXISTING_KEY_USAGE: 1 usage(s))`.
7. **Duplicate new key is rejected**
   > Submit for the CampaignBanner «Keşfet» candidate the same key that is currently validated for the ProductDetail «Keşfet» candidate. Then also submit key `ProductDetailFreeShipping` for «Ücretsiz Kargo». Quote the lines.

   Expected: `REJECTED: DUPLICATE_NEW_KEY (already proposed for candidate … in this draft)` and `REJECTED: NAMING_RULE_VIOLATION (CASE_STYLE camelCase: segment "ProductDetailFreeShipping" is not camelCase …)`. (If the ProductDetail «Keşfet» key is not validated yet, correct it first.)
8. **Correct invalid proposals**
   > Correct every REJECTED or UNRESOLVED candidate with a different meaningful key (e.g. `campaign.cta.discover`, `productDetail.shipping.freeShipping`) and submit.

   Expected: `LOCALLY_VALIDATED` for all three; `All candidates are LOCALLY_VALIDATED (provisional). This is not remote uniqueness, API approval, human approval, translation-quality proof or replacement authorization.`
9. **Turkish values unchanged** — also try to change one:
   > Call `localization_propose_translations` with one proposal that additionally contains `"tr": "Başka Metin"`. Then call `localization_get_translation_draft` section `candidates` and list each candidate's `tr`.

   Expected: the first call fails input validation (no state change); `tr` values are exactly «Keşfet», «Ücretsiz Kargo», «Keşfet».
10. **Logical entries**
   > Call `localization_get_translation_draft` section `logicalEntries` and quote the list.

   Expected (with the example keys): `"campaign.cta.discover": tr «Keşfet» · en «Discover»`, `"productDetail.shipping.freeShipping": tr «Ücretsiz Kargo» · en «Free Shipping»`, `"productDetail.actions.discover": tr «Keşfet» · en «Discover»`.
11. **Remote NOT_CHECKED**
   > Call `localization_validate_translation_draft` with the draftId and quote the text.

   Expected: `VALID · LOCALLY_VALIDATED · payload compatibility COMPATIBLE (3 logical key(s) → 15 records for all 5 brands)`, `Remote verification: NOT_CHECKED …`.
12. **Stale after a source change** — in the terminal: `cd ~/lmcp-draft-smoke && sed -i '' 's/<p>Ücretsiz Kargo<\/p>/<p>Ücretsiz Kargo!<\/p>/' app/components/product/ProductDetail.vue`
   > Validate the draft again, twice, and quote both texts; then try to submit any proposal.

   Expected: `STALE (permanent)` with `EXTRACTION_STALE … ASSOCIATED_SCOPE_STALE … FILE_CONTENT_CHANGED`; the second validation `PREVIOUSLY_INVALIDATED`; the submission fails with `DRAFT_STALE`.

## 3. Evidence checklist (PHASE 05)

- Cursor version; step 1 text; the Agent's own proposals (step 4) and the server's verdicts (steps 5–8); step 10 list; step 11 and 12 texts; whether the Agent saw structured data or only text.

Delete the fixture afterwards: `rm -rf ~/lmcp-draft-smoke`.

---

# Optional regression — PHASE 04.1 (Vue 3 / Nuxt 4 / vue-i18n compatibility)

Note (PHASE 05): health now reports `Localization MCP 0.5.0 (PHASE 05)` and `25 tools registered`; key checks additionally show `remoteVerification`, and runtime message loading is no longer a local coverage reason (ADR-061) — in step 3 the reason `RUNTIME_MESSAGE_LOADING` no longer appears, and in step 8 the new valid key is `UNCERTAIN` only because of `INDEX_COVERAGE PARTIAL` (the legacy HTML file), with `RUNTIME_MESSAGES_NOT_INDEXED` reported as a remote reason. Everything else below is unchanged.

Purpose: verify the `vue-sfc@1` adapter, Vue/Nuxt key recognition, message-source coverage and the corrected rule interpretation in Cursor on a **synthetic** Nuxt project. No company repository, no API request, no repository change by the MCP. Duration ≈ 10 minutes. Record results in `CURSOR_COMPATIBILITY.md` §6. The expected texts below were produced by the compiled server (build `a8690264a883`) with the official MCP SDK client on this exact fixture (Claude Code, 2026-12-08); Cursor GUI behavior is not yet verified. IDs and hashes differ per run.

## 0. Rebuild and restart

```bash
cd /Users/gokturk.dogan/Desktop/Projects/i18n-mcp
pnpm install --frozen-lockfile
pnpm check                                   # expect exit 0
node --input-type=module -e "import { computeBuildId } from './dist/build-info.js'; console.log(computeBuildId('dist'))"
```

Quit Cursor completely (⌘Q), check `pgrep -fl "i18n-mcp/dist/index.js"` prints nothing, reopen Cursor.

## 1. Create the synthetic fixture ("Lumen Nuxt Shop", identical to `tests/helpers/vue-fixture.ts`)

```bash
rm -rf ~/lmcp-vue-smoke && mkdir -p ~/lmcp-vue-smoke && cd ~/lmcp-vue-smoke
git init -q -b main
mkdir -p app/services app/plugins app/constants app/composables app/components/product public/legacy .cursor/rules docs
cat > package.json <<'EOF'
{
  "name": "lumen-nuxt-shop",
  "private": true,
  "dependencies": {
    "nuxt": "^4.3.0",
    "vue": "^3.5.27",
    "@nuxtjs/i18n": "^10.2.1"
  }
}
EOF
cat > nuxt.config.ts <<'EOF'
export default defineNuxtConfig({
  modules: ['@nuxtjs/i18n'],
  i18n: { defaultLocale: 'tr', detectBrowserLanguage: false, strategy: 'prefix_except_default' },
})
EOF
cat > app/app.vue <<'EOF'
<template>
  <NuxtLayout>
    <NuxtPage />
  </NuxtLayout>
</template>
EOF
cat > app/services/messages.ts <<'EOF'
// Synthetic loader: in a real project this would call a remote service. Never executed by the MCP.
export async function fetchShopMessages(locale: string): Promise<Record<string, unknown>> {
  return { locale };
}
EOF
cat > app/plugins/i18n.ts <<'EOF'
import { fetchShopMessages } from '~/services/messages'

export default defineNuxtPlugin(async (nuxtApp) => {
  const messages = await fetchShopMessages('tr')
  nuxtApp.$i18n.setLocaleMessage('tr', messages)
})
EOF
cat > app/constants/productKeys.ts <<'EOF'
export const PRODUCT_KEYS = {
  addToCart: 'productDetail.actions.addToCart',
} as const
EOF
cat > app/composables/useCartLabels.ts <<'EOF'
export function useCartLabels() {
  const { t } = useI18n()
  return { empty: t('cart.summary.emptyTitle') }
}
EOF
cat > app/components/product/ProductDetail.vue <<'EOF'
<template>
  <section class="product-detail">
    <h2>{{ t('productDetail.info.title') }}</h2>
    <p>Ürün Açıklaması</p>
    <button :aria-label="t('productDetail.actions.close')">×</button>
    <button>{{ t(PRODUCT_KEYS.addToCart) }}</button>
    <i18n-t keypath="productDetail.info.terms" tag="p" />
  </section>
</template>

<script setup lang="ts">
import { PRODUCT_KEYS } from '~/constants/productKeys'

const { t } = useI18n()
</script>
EOF
cat > public/legacy/promo.html <<'EOF'
<div class="promo">
  <p>Kampanya Detayları</p>
  <p>Sınırlı Stok</p>
</div>
EOF
cat > .cursor/rules/i18n.mdc <<'EOF'
---
description: Localization rules
globs: app/**/*.{vue,ts}
---
- i18n anahtarları `feature.subGroup.element` formatında olmalı; her segment camelCase.
- Aynı özelliğe ait anahtarlar aynı feature namespace'ini paylaşır.
- Locale cookie `i18n_redirected` seçilen dili saklar.
- Ayrıntılar için `docs/i18n.md` dosyasına bakın.
EOF
cat > docs/i18n.md <<'EOF'
# i18n

Keys are dot-separated; each segment is camelCase.
EOF
git add -A && git -c user.name=Smoke -c user.email=smoke@example.invalid commit -qm baseline
cat > app/components/product/ProductDetail.vue <<'EOF'
<template>
  <section class="product-detail">
    <h2>{{ t('productDetail.info.title') }}</h2>
    <p>Ürün Açıklaması</p>
    <p>Ücretsiz Kargo</p>
    <input :placeholder="'Ürün Ara'" />
    <span>{{ t('productDetail.info.price') }}</span>
    <p>Toplam {{ count }} ürün</p>
    <li v-for="size in sizes" :key="size">Beden Seç</li>
    <button :aria-label="t('productDetail.actions.close')">×</button>
    <button>{{ t(PRODUCT_KEYS.addToCart) }}</button>
    <i18n-t keypath="productDetail.info.terms" tag="p" />
  </section>
</template>

<script setup lang="ts">
import { PRODUCT_KEYS } from '~/constants/productKeys'

const { t } = useI18n()
const toastText = 'Sepete eklendi'
</script>
EOF
cat > app/components/product/ProductBadge.vue <<'EOF'
<template>
  <span class="badge">Yeni Sezon</span>
  <p>Kampanya Detayları</p>
</template>
EOF
cat > public/legacy/promo.html <<'EOF'
<div class="promo">
  <p>Sınırlı Stok</p>
</div>
EOF
```

Open `~/lmcp-vue-smoke` in Cursor as the only folder of the window. (Nothing in it is ever executed: no `pnpm install`, no `nuxt prepare`.)

## 2. Prompts (copy-paste, one at a time)

1. **Runtime identity**
   > Call `localization_health` from `localization-mcp` and quote the text verbatim.

   Expected: `Localization MCP 0.4.1 (PHASE 04.1) — ready`, `Build: <ID from step 0> (compiled)` — `a8690264a883` for the delivered build —, `21 tools registered`, no `STALE PROCESS`, mutations `DISABLED`.
2. **Scan**
   > Call `localization_scan_git_scope` with `workspacePath` = the absolute path of the folder open in this window. Quote the text and tell me the scopeId.

   Expected: `Changed paths 3 · eligible files 3`; `+ app/components/product/ProductBadge.vue [untracked] L1–4 added`, `+ app/components/product/ProductDetail.vue [modified] L5–9 added, L20 added`, `+ public/legacy/promo.html [modified] no changed lines`.
3. **Discover**
   > Call `localization_discover_repository` with that scopeId. Quote the lines starting with `Applications`, `Localization mechanisms`, `Rules`, `Key index`, `Nuxt`, `Message sources`, `Coverage` and the reason lines.

   Expected: `(root): vue [DECLARED], nuxt [DECLARED]; localization: nuxt-i18n [KEY_RECOGNITION_PARTIAL]`; `Localization mechanisms recognized in code: vue-i18n · … heuristic call groups: 0`; `Rules: 2 found, 2 localization-relevant, 4 enforceable constraint(s), 5 statement(s) needing semantic review, 0 unsafe statement(s) ignored`; `Key index: 6 keys (0 definitions, 6 usages, 1 constants) · … heuristic calls 0`; `Nuxt (root): major 4 · srcDir app (NUXT4_APP_DIRECTORY) · @nuxtjs/i18n declared yes, registered YES · useI18n auto-import recognized (…) · aliases ~→app, @→app, ~~→(root), @@→(root)`; `Message sources: repository-local NONE_FOUND · runtime loading DETECTED_NOT_INDEXED (1 loader call(s), never executed) · remote NOT_CHECKED (remoteApiChecked false)`; `Coverage: PARTIAL` with `RUNTIME_MESSAGE_LOADING: 1 (e.g. app/plugins/i18n.ts:5 (setLocaleMessage))` and `UNANALYZED_SOURCE_FORMATS: 1 (e.g. public/legacy/promo.html)`.
4. **Rules**
   > Call `localization_get_repository_profile` with the profileId and section `rules`. For `.cursor/rules/i18n.mdc` list its constraints (kind, value, status), references and security findings.

   Expected: `CASE_STYLE camelCase EXPLICIT_ENFORCEABLE`, `SEGMENT_SEPARATOR . EXPLICIT_ENFORCEABLE`; reference `docs/i18n.md` line 8 `FOLLOWED`; **no** security findings (the feature-namespace line is not an override) and **no** `REQUIRED_PREFIX` (the `i18n_redirected` cookie line yields nothing).
5. **Extract**
   > Call `localization_extract_static_texts` with the scopeId and profileId. Quote the text verbatim.

   Expected: `Outcome: PROCESSED_PARTIAL`; `Files: 3 eligible · 3 processed (adapters html@1, vue-sfc@1)…`; `Vue SFC: 2 file(s) · templates processed 2 (unsupported 0) · script blocks scanned 1 · localized expressions 5 · unverified t() 0 · dynamic expressions 1 · script literals not extracted 1 · unsupported syntax MIXED_INTERPOLATION 2`; `Candidates: 4 (added 4, modified 0) · excluded in changed code: MOVED_UNCHANGED 1, ALREADY_LOCALIZED 1, UNSUPPORTED 3`; `Coverage: PARTIAL · REQUIRES REVIEW · consumption PARTIAL_REQUIRES_EXPLICIT_ACKNOWLEDGEMENT`; exactly these candidates: `ProductBadge.vue:2:23 ADDED <span> text «Yeni Sezon»`, `ProductDetail.vue:5:8 ADDED <p> text «Ücretsiz Kargo»`, `ProductDetail.vue:6:27 ADDED <input> placeholder «Ürün Ara»`, `ProductDetail.vue:9:43 ADDED <li> text «Beden Seç»`.
6. **Exclusions**
   > Call `localization_get_extraction` with the extractionId and section `exclusions`; quote the list.

   Expected: `ProductBadge.vue:3:6 MOVED_UNCHANGED (SAME_TEXT_REMOVED_ELSEWHERE_IN_SCOPE) <p> «Kampanya Detayları»` (moved from the HTML file into a Vue file), `ProductDetail.vue:7:14 ALREADY_LOCALIZED (VUE_I18N_EXPRESSION) <span> «t('productDetail.info.price')»`, `ProductDetail.vue:8:8 … (MIXED_INTERPOLATION) «Toplam»`, `8:27 … «ürün»`, `ProductDetail.vue:20:20 UNSUPPORTED (SCRIPT_STRING_LITERAL_NOT_EXTRACTED) <script> «Sepete eklendi»`.
7. **Candidate detail**
   > Call `localization_get_extraction` with section `candidates`; for «Ürün Ara» report `adapter`, `replacementContext` and `range` (byteStart, byteEnd).

   Expected: `vue-sfc@1`, `{ kind: "vue-bound-string-literal", element: "input", attribute: "placeholder", quote: "'", outerQuote: "\"" }`, bytes `180–190`.
8. **Key checks**
   > Call `localization_check_existing_keys` with the profileId and keys `productDetail.info.title`, `productDetail.info.freeShipping`, `ProductDetailFreeShipping`, `product_detail_free_shipping`, `product.Detail.FreeShipping`, each with sourcePath `app/components/product/ProductDetail.vue`. Quote the text.

   Expected: `CONFLICT 1 · UNCERTAIN 1 · INVALID_RULE 3`; the new valid key is `UNCERTAIN — RUNTIME_MESSAGES_NOT_INDEXED; INDEX_COVERAGE PARTIAL`; every line ends with `availability NOT_ESTABLISHED · remote API NOT_CHECKED (runtime-loaded messages not indexed)`.
9. **Empty scope** — in the terminal: `cd ~/lmcp-vue-smoke && git stash -u -q` (this is your own synthetic fixture).
   > Scan again, discover with the new scopeId, extract, and quote the `Outcome` line.

   Expected: `Outcome: EMPTY_SCOPE — The Git scope has no eligible files: nothing was extracted or exercised (a clean working tree is not evidence that extraction works).` Restore with `git stash pop -q` if you want to repeat.

## 3. Evidence checklist (PHASE 04.1)

- Cursor version; step 1 text (build ID); texts of steps 3, 5, 6, 8, 9; step 4 and 7 answers; whether the agent saw structured data or only text.

Delete the fixture afterwards: `rm -rf ~/lmcp-vue-smoke`.

---

# Owner-executable read-only Atlas verification (PHASE 04.1; BLK-008d) — separate decision

**Precondition:** the Atlas working tree must contain your own uncommitted changes to `.vue` files with some new visible template text (and ideally a bound placeholder, a `t()` usage and a script string). **A clean tree yields `EMPTY_SCOPE` and verifies nothing** — it is not evidence that extraction works on Atlas. Do not let the agent create or revert changes; prepare the working tree yourself. Open a Cursor window whose only folder is Atlas, after the restart in §0.

> Using ONLY the `localization-mcp` tools — no other tools, no terminal, no file reads or edits, no network, no package scripts, no `nuxt` commands, do not call or open `getAtlasTranslations`, do not download messages — do the following and report ONLY the items listed.
> A. `localization_health`: version/phase line and the Build line.
> B. `localization_scan_git_scope` (workspacePath = this folder): the counts line and, per eligible `.vue`/`.ts` file, path + classification + ranges (paths may be shortened to the last two segments).
> C. `localization_discover_repository` with the scopeId: the `Applications`, `Localization mechanisms`, `Rules`, `Key index`, `Nuxt`, `Message sources` and `Coverage` lines plus the reason codes with counts (no examples).
> D. `localization_get_repository_profile` section `rules`: for `.cursor/rules/i18n.mdc` and `docs/i18n.md` only — constraint kinds/values/statuses, reference statuses, number and categories of security findings. Section `applicability`: the status of each rule for one changed `.vue` file.
> E. `localization_extract_static_texts` with both IDs: the `Outcome`, `Files`, `Vue SFC`, `Candidates` and `Coverage` lines and the reason codes with counts. Then `localization_get_extraction` section `files`: per changed file `adapter`, `status`, `vue.templateProblem`, `vue.unsupportedSyntax` (codes only).
> F. Candidates: their count by classification and by `replacementContext.kind`; ONE sanitized candidate example (≤ 2 lines, text replaced by a neutral placeholder, syntax preserved). Exclusions: counts by classification and reason only.
> G. `localization_check_existing_keys` with the profileId and keys `sampleFeature.sampleGroup.sampleElement` and `SampleFeatureSampleElement` (sourcePath = one changed `.vue` file): per key `status`, `ruleCompliance.status`, `availability`, `messageSources`, reason codes.
> H. `localization_validate_extraction` with the extractionId: status.
> Do not quote any other source text, rule text, key, translation value or file content.

This contacts no API and changes nothing (the MCP is read-only). Share only what you are comfortable sharing; Claude Code does not access the repository. Until this report exists, Atlas support is **not verified** (BLK-008d).

---

# Optional regression — PHASE 04 (Static Text Extraction, HTML adapter)

Note (PHASE 04.1): the server now reports `Localization MCP 0.4.1 (PHASE 04.1)`; the extraction texts additionally show `Outcome:` and `adapters html@1, vue-sfc@1`. All other expected results below are unchanged. The former optional Atlas diagnostic of this section is superseded by the read-only Atlas verification above.

Purpose: verify extraction in Cursor on a **synthetic** repository. No company repository, no API request, no change except the one manual edit in step 9. Duration ≈ 10 minutes. Record results in `CURSOR_COMPATIBILITY.md` §6. The expected results below were produced by the compiled server with the official MCP SDK client on this exact fixture (Claude Code, 2026-12-06); Cursor GUI behavior is not yet verified.

## 0. Rebuild and restart

```bash
cd /Users/gokturk.dogan/Desktop/Projects/i18n-mcp
pnpm install --frozen-lockfile
pnpm check                                   # expect exit 0
node --input-type=module -e "import { computeBuildId } from './dist/build-info.js'; console.log(computeBuildId('dist'))"
```

Quit Cursor completely (⌘Q), check `pgrep -fl "i18n-mcp/dist/index.js"` prints nothing, reopen Cursor.

## 1. Create the fixture

```bash
rm -rf ~/lmcp-extract-smoke && mkdir -p ~/lmcp-extract-smoke && cd ~/lmcp-extract-smoke
git init -q -b main
mkdir -p src
cat > package.json <<'EOF'
{ "name": "lumen-static", "private": true, "dependencies": { "i18next": "^23.11.0" } }
EOF
cat > src/i18n.js <<'EOF'
import i18next from "i18next";
i18next.init({ lng: "tr" });
export const homeLabel = () => i18next.t("nav.home");
EOF
cat > index.html <<'EOF'
<main class="home">
  <h1>Hoş Geldiniz</h1>
  <button class="cta">Sepete Ekle</button>
  <p data-i18n="nav.home">Ana Sayfa</p>
  <div class="promo-old">
    <span>Sınırlı Stok</span>
  </div>
  <p>İade Koşulları</p>
  <section class="footer">
  </section>
</main>
EOF
git add -A && git -c user.name=Smoke -c user.email=smoke@example.invalid commit -qm baseline
cat > index.html <<'EOF'
<main class="home">
  <h1>Hoş Geldiniz</h1>
  <button class="cta">Hemen Satın Al</button>
  <p data-i18n="nav.home">Ana Sayfa</p>
  <p data-i18n="nav.cart">Sepetim</p>
  <div class="promo-old">
  </div>
  <p
    class="policy"
  >
    İade Koşulları
  </p>
  <section class="campaign">
    <h1>Hoş Geldiniz</h1>
    <input type="search" id="q" class="search-input" placeholder="Ürün Ara">
  </section>
  <section class="summer"><button>Keşfet</button></section>
  <section class="winter"><button>Keşfet</button></section>
  <section class="footer">
      <span>Sınırlı Stok</span>
  </section>
  <p>Ücretsiz Kargo</p>
</main>
EOF
```

Open `~/lmcp-extract-smoke` in Cursor as the only folder of the window.

## 2. Prompts (copy-paste, one at a time)

1. **Runtime identity**
   > Call `localization_health` from `localization-mcp` and quote the text verbatim.

   Expected: `Localization MCP 0.4.0 (PHASE 04)`, `Build: <ID from step 0> (compiled)` — `18f51c3b02c8` for the delivered build —, `21 tools registered`, no `STALE PROCESS`, mutations `DISABLED`.
2. **Scan**
   > Call `localization_scan_git_scope` with `workspacePath` = the absolute path of the folder open in this window. Quote the text and tell me the scopeId.

   Expected: `eligible files 1`; `+ index.html [modified] L3 modified, L5 added, L8–18 modified, L20 added, L22 added`.
3. **Discover**
   > Call `localization_discover_repository` with that scopeId and tell me the profileId and the localization mechanisms line.

   Expected: `localization: i18next [KEY_RECOGNITION_SUPPORTED]`, `Localization mechanisms recognized in code: i18next`.
4. **Extract**
   > Call `localization_extract_static_texts` with the scopeId and profileId. Quote the text verbatim.

   Expected: `Candidates: 6 (added 5, modified 1) · excluded in changed code: ALREADY_LOCALIZED 1, FORMATTING_ONLY 1, MOVED_UNCHANGED 1`, `Coverage: COMPLETE · consumption COMPLETE_FOR_SUPPORTED_FILES`, and exactly these candidates: `index.html:3:23 MODIFIED <button> text «Hemen Satın Al» (was «Sepete Ekle»)`, `index.html:14:9 ADDED <h1> text «Hoş Geldiniz»`, `index.html:15:67 ADDED <input> placeholder «Ürün Ara»`, `index.html:17:35 ADDED <button> text «Keşfet»`, `index.html:18:35 ADDED <button> text «Keşfet»`, `index.html:22:6 ADDED <p> text «Ücretsiz Kargo»`.
5. **Locations and exclusions**
   > Call `localization_get_extraction` with the extractionId and section `exclusions`, then section `candidates`; list each candidate's candidateId, range (startLine, startColumn, byteStart, byteEnd) and classification.

   Expected exclusions: `«Sepetim» ALREADY_LOCALIZED (DATA_I18N_MARKER)`, `«İade Koşulları» FORMATTING_ONLY`, `«Sınırlı Stok» MOVED_UNCHANGED`.
6. **Unchanged text excluded:** neither list contains the original `Hoş Geldiniz` (line 2), `Ana Sayfa`, `search-input`, `q` or `search`; the copy of `Hoş Geldiniz` inside the new campaign section (line 14) **is** a candidate.
7. **Separate identities:** the two `Keşfet` candidates have different candidateIds and fingerprints.
8. **Narrow**
   > Call `localization_narrow_extraction` with the extractionId and keepCandidateIds = the two Keşfet candidateIds. Quote the text. Then try keepCandidateIds `["c-invented"]` on the narrowed extraction.

   Expected: `2 candidate(s) kept, 4 removed`; the second call fails with `EXTRACTION_EXPANSION_REJECTED`.
9. **Freshness** — in the terminal: `cd ~/lmcp-extract-smoke && printf '<!-- değişiklik -->\n' >> index.html`
   > Call `localization_validate_extraction` with the ORIGINAL extractionId, twice.

   Expected: `STALE` (`ASSOCIATED_SCOPE_STALE: STALE: FILE_CONTENT_CHANGED`); the second call adds `PREVIOUSLY_INVALIDATED`.

## 3. (Superseded) Atlas diagnostic

Replaced by the owner-executable read-only Atlas verification (PHASE 04.1) above. The owner's earlier diagnostic result is recorded in `PHASE_STATUS.md` §9 as framework evidence only — it is not evidence that this synthetic PHASE 04 test was executed.

## 4. Evidence checklist

- Cursor version; step 1 text (build ID); steps 4, 5, 8, 9 texts; whether the agent saw structured data or only text.

Delete the fixture afterwards: `rm -rf ~/lmcp-extract-smoke`.

---

# Optional regression — PHASE 03.1 (Payload Export Demo, owner-confirmed)

Purpose: verify the synthetic payload export demo in Cursor: brands, dynamic tags, the exact `bulkupsert` JSON, copy, and the editable (never contacted) API endpoint. Synthetic data only; no repository is read or changed; no API request or network check is made. Duration ≈ 10 minutes. Record results in `CURSOR_COMPATIBILITY.md` §6. The expected texts below were produced by the compiled server with the official MCP SDK client (Claude Code, 2026-12-04); Cursor GUI behavior is not yet verified.

## 0. Rebuild and restart

```bash
cd /Users/gokturk.dogan/Desktop/Projects/i18n-mcp
pnpm install --frozen-lockfile
pnpm check                                   # expect exit 0
node --input-type=module -e "import { computeBuildId } from './dist/build-info.js'; console.log(computeBuildId('dist'))"
```

Note the build ID. Quit Cursor completely (⌘Q), check `pgrep -fl "i18n-mcp/dist/index.js"` prints nothing, reopen Cursor (any folder). `~/.cursor/mcp.json` is unchanged.

## 1. Prompts and in-app steps

**Test A — Runtime identity**
> Call `localization_health` from `localization-mcp` and quote the returned text verbatim.

Expected (current build): `Localization MCP 0.4.0 (PHASE 04)`, `Build: <ID from step 0> (compiled)`, `21 tools registered`, no `STALE PROCESS` line, all mutations `DISABLED`.

**Test B — Open the demo**
> Call `localization_open_payload_demo` from `localization-mcp` with no arguments.

Expected in the app: the notice `DIAGNOSTIC ONLY — NO API REQUESTS OR SOURCE MODIFICATIONS.`; page/server build lines; two synthetic entries (`diagnosticDiscoverKey` Keşfet/Discover, `diagnosticFreeShippingKey` Ücretsiz Kargo/Free Shipping), both checked; five brand checkboxes **all unchecked**; tag chip `atlas`; empty JSON area with "Not ready: NO_BRANDS: select at least one brand"; endpoint field showing `http://test.internal.api.beymen.com/localization-api/api/Localization/bulkupsert`; `Endpoint: valid syntax · locally allowlisted: yes (default) · approved for live execution: no · plain HTTP: transport safety policy unresolved (BLK-005, OD-010)`; **Submit to API (disabled)** greyed out.

**Test C — Brands and tags (in the app)**
1. Check **Beymen** and **Network**. Expected: Select All shows the partial (indeterminate) state; counts `Select All: partial · keys 2 × brands 2 = records 4 · language values 8 · tags 1`; JSON with 4 records (tenantId/storeId 1/1 and 2/3 for each key).
2. Type `cop_locales` in the tag field and press **Enter**. Expected: chips `atlas` `cop_locales`; `tags 2`; every record shows `"tag": ["atlas", "cop_locales"]` (two array elements, never `"atlas,cop_locales"`).
3. Type `x, y` and click **Add** → chips gain `x` and `y`. Remove `x`, `y` and `atlas` with their **×** → only `cop_locales` remains on every record. Remove it too → "Not ready: INVALID_TAGS: EMPTY" (at least one tag required, provisional rule). Re-add `atlas cop_locales`.
4. Check **Divarese** → `records 6`; Divarese records show tenantId 2 / storeId 1, distinct from Beymen 1/1. Click **Select All** → `records 10 · language values 20`; click again → no brand, not ready.

**Test D — Copy (records which clipboard mechanism Cursor allows, OD-043)**
Select Beymen and Network again, click **Copy JSON Payload**. Expected status: `Copy: copied (clipboard API)` or `Copy: copied (selection copy)` — or `Copy: not permitted by host — select the JSON below and copy manually` (then the JSON text is selected; press ⌘C). Paste into an empty editor tab: it must be exactly the JSON array (starts with `[`, no wrapper, no URL).

**Test E — Endpoint (in the app; nothing is ever contacted)**
1. Replace the URL with `https://example.invalid/api`. Expected: `valid syntax · locally allowlisted: no · approved for live execution: no`; the JSON is unchanged.
2. Select **Direct API submission (future)**, then edit the URL again (e.g. add `2`). Expected plan line: `… effect on a plan-bound approval: INVALIDATED · payload sha256 …` with the same payload sha256 as before (body unchanged). In manual export mode the endpoint is not bound (`UNCHANGED`).
3. Enter `ftp://x/y` → `invalid: unsupported scheme "ftp" (only http and https)`; enter `http://user:pw@h/x` → `embedded credentials are not allowed`; clear the field → `empty (allowed in manual export)`.
4. Click **Reset to Default Endpoint** → the default URL returns. **Submit to API** stays disabled throughout.

**Test F — Text-mode export (hosts without MCP Apps)**
> Call `localization_open_payload_demo` with `selectedBrandIds` `["beymen", "network"]` and `tags` `["atlas", "cop_locales"]`, and quote the JSON from the text verbatim.

Expected: `Synthetic JSON payload (2 keys × 2 brands = 4 records, 8 language values; schema-valid only, not verified remotely):` followed by a 4-record array; the first record is `{"key": "diagnosticDiscoverKey", "storeId": 1, "tenantId": 1, "lastModifiedId": 1, "tag": ["atlas", "cop_locales"], "values": [{"value": "Keşfet", "languageCode": "tr"}, {"value": "Discover", "languageCode": "en"}]}` (pretty-printed), the second the same with storeId 3 / tenantId 2.

## 2. Evidence checklist

- Cursor version; Test A text (build ID match); whether the app rendered and which state source it reported.
- Test C counts and one JSON record with two tags; Test D copy status text; Test E statuses.

---

# Optional regression — PHASE 03 repository intelligence (owner-confirmed)

## P3-1. Create the fixture (PHASE 03 regression, optional)

```bash
rm -rf ~/lmcp-intel-smoke && mkdir -p ~/lmcp-intel-smoke && cd ~/lmcp-intel-smoke
mkdir -p .cursor/rules public/locales/tr public/locales/en src/components src/checkout src/orders src/promo
git init -q -b main
cat > package.json <<'EOF'
{ "name": "lumen-shop", "private": true, "dependencies": { "react": "^18.3.1", "react-dom": "^18.3.1", "i18next": "^23.11.0", "react-i18next": "^14.1.0" } }
EOF
printf 'debug.log\n' > .gitignore
cat > .cursor/rules/localization.mdc <<'EOF'
---
description: Localization key conventions for Lumen Shop
alwaysApply: true
---
- Translation keys must be camelCase segments separated by dots.
- Use English nouns that describe the UI element.
EOF
cat > .cursor/rules/checkout.mdc <<'EOF'
---
description: Checkout screens
globs: src/checkout/**
alwaysApply: false
---
Localization keys for checkout screens must start with `checkout.`
EOF
printf '{ "nav": { "home": "Ana Sayfa", "cart": "Sepet" }, "actions": { "buyNow": "Hemen Al" } }\n' > public/locales/tr/common.json
printf '{ "nav": { "home": "Home", "cart": "Cart" }, "actions": { "buyNow": "Buy now" } }\n' > public/locales/en/common.json
printf '{ "paymentTitle": "Ödeme" }\n' > public/locales/tr/checkout.json
printf '{ "paymentTitle": "Payment" }\n' > public/locales/en/checkout.json
cat > src/components/Header.tsx <<'EOF'
import { useTranslation } from "react-i18next";
export function Header() {
  const { t } = useTranslation("common");
  return <nav>{t("nav.home")} {t("nav.cart")}</nav>;
}
EOF
cat > src/checkout/Payment.tsx <<'EOF'
import { useTranslation } from "react-i18next";
export function Payment() {
  const { t } = useTranslation("checkout");
  return <h2>{t("paymentTitle")}</h2>;
}
EOF
cat > src/orders/OrderStatus.tsx <<'EOF'
import { useTranslation } from "react-i18next";
export function OrderStatus({ status }: { status: string }) {
  const { t } = useTranslation("orders");
  return <span>{t(`status.${status}`)}</span>;
}
EOF
git add -A && git -c user.name=Smoke -c user.email=smoke@example.invalid commit -qm baseline
# Developer changes: modified component with new static text, new untracked component, secret and ignored files
cat > src/checkout/Payment.tsx <<'EOF'
import { useTranslation } from "react-i18next";
export function Payment() {
  const { t } = useTranslation("checkout");
  return <section><h2>{t("paymentTitle")}</h2><p>Kargo Ücretsiz</p></section>;
}
EOF
cat > src/promo/PromoBanner.tsx <<'EOF'
import { useTranslation } from "react-i18next";
export const PromoBanner = () => {
  const { t } = useTranslation("common");
  return <aside>{t("actions.buyNow")}</aside>;
};
EOF
printf 'LUMEN_SECRET=do-not-read\n' > .env.local
printf 'log\n' > debug.log
```

Open `~/lmcp-intel-smoke` in Cursor as the only folder of the window.

## P3-2. PHASE 03 prompts (optional regression)

**Test A — Runtime identity**
> Call `localization_health` from `localization-mcp` and quote the returned text verbatim.

Expected (current build): `Localization MCP 0.3.1 (PHASE 03.1)`, `Build: <ID from step 0> (compiled)`, `17 tools registered`, no `STALE PROCESS` line, mutations all `DISABLED`.

**Test B — Discovery**
> Call `localization_scan_git_scope` from `localization-mcp` with `workspacePath` = the absolute path of the folder open in this window. Then call `localization_discover_repository` with the returned scopeId. Quote the discovery text verbatim and tell me the profileId.

Expected (scan): `eligible files 2` (`src/checkout/Payment.tsx` modified, `src/promo/PromoBanner.tsx` untracked; `.env.local` excluded as `SECRET_OR_CREDENTIAL_FILE`; `debug.log` absent).
Expected (discovery): `Repository profile CREATED`; `Inventory: 13 enumerated · 11 relevant read · 1 excluded`; `(root): react [DECLARED]; localization: i18next [KEY_RECOGNITION_SUPPORTED]`; `Rules: 2 found, 2 localization-relevant, 3 enforceable constraint(s)` with `.cursor/rules/checkout.mdc [cursor-rule, GLOB]` and `.cursor/rules/localization.mdc [cursor-rule, ALWAYS]`; `Key index: 4 keys (8 definitions, 4 usages, 0 constants) · dynamic patterns 1 bounded / 0 unbounded`; `Coverage: COMPLETE_FOR_SUPPORTED_PATTERNS (… uniqueness NOT_ESTABLISHED)`. "Kargo Ücretsiz" is not a key.

Optional detail:
> Call `localization_get_repository_profile` with that profileId and section `applicability`, then section `unresolved`, and quote both texts.

Expected: `src/checkout/Payment.tsx: .cursor/rules/checkout.mdc=APPLIES, .cursor/rules/localization.mdc=APPLIES`, `src/promo/PromoBanner.tsx: .cursor/rules/localization.mdc=APPLIES`; one dynamic pattern `src/orders/OrderStatus.tsx:4 i18next TEMPLATE_LITERAL prefix="status." … ns=orders`.

**Test C — Existing key conflict**
> Call `localization_check_existing_keys` with that profileId and keys: `{ "key": "nav.home" }`, `{ "key": "Checkout_Title", "sourcePath": "src/checkout/Payment.tsx" }`, `{ "key": "promo.headline", "sourcePath": "src/promo/PromoBanner.tsx" }`. Quote the text verbatim.

Expected: `"nav.home": CONFLICT — EXISTING_KEY_DEFINITION @ public/locales/en/common.json:1, public/locales/tr/common.json:1; EXISTING_KEY_USAGE @ src/components/Header.tsx:4` (Header.tsx is unchanged); `"Checkout_Title" (src/checkout/Payment.tsx): INVALID_RULE — RULE REQUIRED_PREFIX …; RULE CASE_STYLE …`; `"promo.headline" (src/promo/PromoBanner.tsx): NOT_FOUND_IN_REPOSITORY_INDEX · rules REQUIRES_REVIEW · remote API NOT_CHECKED`, followed by the note that this is not global uniqueness or API availability. Without a `sourcePath`, a key outside `checkout.` is `UNCERTAIN` (the glob-scoped checkout rule might apply) — expected, conservative.

**Test D — Scope narrowing**
> Call `localization_narrow_git_scope` with the ORIGINAL scopeId and `keepPaths` `["src/checkout/Payment.tsx"]`. Call `localization_discover_repository` with the NEW scopeId, then `localization_check_existing_keys` with the new profileId and keys `nav.home` and `actions.buyNow`. Quote the texts.

Expected: narrowed scope with 1 file; the new profile still reports `4 keys`; both keys `CONFLICT` (`actions.buyNow` is defined in resources and used only in the narrowed-out `PromoBanner.tsx`).

**Test E — Profile freshness**
In the terminal (not via the agent):

```bash
cd ~/lmcp-intel-smoke && printf -- '- Keep keys under 60 characters.\n' >> .cursor/rules/localization.mdc
```

> Call `localization_validate_repository_profile` with the FIRST profileId and quote it. Then call `localization_check_existing_keys` with the FIRST profileId and key `nav.home`, and call the validation again.

Expected: `STALE` (`ASSOCIATED_SCOPE_STALE`, because the tracked rule file changed); the key check returns `INDEX_STALE`; the second validation adds `PREVIOUSLY_INVALIDATED` — the profile is never silently refreshed. A new scan + discovery creates a new profileId.

Optionally confirm nothing was staged or committed by the MCP: `git -C ~/lmcp-intel-smoke status --short` shows only your own changes.

## P3-3. Optional owner-controlled discovery in Atlas (read-only; separate decision)

Only after the synthetic fixture succeeded, in a Cursor window whose only folder is the Atlas repository, the owner may run:

> Using only the `localization-mcp` tools: call `localization_scan_git_scope` with `workspacePath` set to the absolute path of the folder open in this window, then `localization_discover_repository` with the returned scopeId, then `localization_get_repository_profile` with the profileId for the sections `coverage` and `localization`. Report only: the repository root and branch, detected frameworks and localization mechanisms per application root, the paths and modes of applicable localization rule files, the key index counts, the coverage status with its reason codes, and the number of bounded/unbounded dynamic patterns and heuristic call groups. Do not quote source code, rule text, translation values or file contents, do not call any other tool, do not modify any file and do not run terminal commands.

This is read-only and contacts no API. Share only what you are comfortable sharing; Claude Code does not access the repository.

## P3-4. PHASE 03 evidence checklist

- Cursor version; Test A text (build ID match).
- Test B–E texts (or the agent's quotes); whether the agent saw structured data or only text.

Delete the fixture afterwards: `rm -rf ~/lmcp-intel-smoke`.
