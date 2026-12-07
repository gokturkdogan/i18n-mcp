# Manual Cursor Smoke Test — PHASE 04 (Static Text Extraction)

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

## 3. Optional owner-controlled Atlas diagnostic (read-only; separate decision)

Only after the synthetic test, in a Cursor window whose only folder is the Atlas repository, with some new UI text in the working tree:

> Using only the `localization-mcp` tools (no other tools, no terminal, no file edits): call `localization_scan_git_scope` (workspacePath = this folder), `localization_discover_repository` with the scopeId, `localization_extract_static_texts` with both IDs, then `localization_get_repository_profile` (sections `frameworks`, `localization`, `coverage`) and `localization_get_extraction` (section `files`). Report ONLY:
> 1. the actual frontend framework(s) per application root and the template/component file types of the changed UI files;
> 2. the localization library or custom mechanism, and the helper/pipe/directive used in templates;
> 3. one sanitized example of a changed static UI text and one sanitized example of an existing localized text, each at most 3 lines, with texts, keys and identifiers replaced by neutral placeholders but the exact syntax (tags, attributes, bindings, pipes, function calls) preserved;
> 4. user-facing attributes or component properties used for labels/placeholders in those files (names only);
> 5. the observed localization key naming convention (shape only, e.g. `featureName.elementName`), from the repository profile's inferred conventions;
> 6. per changed UI file: extraction status (PROCESSED / PROCESSED_PARTIAL / UNSUPPORTED_ADAPTER) and coverage reason codes;
> 7. whether html@1 processed the changed UI files, and if not which adapter would be required (e.g. Angular template, JSX/TSX, Vue SFC);
> 8. the key-index coverage status and reason codes (to judge whether indexing is complete enough for PHASE 05).
> Do not quote any other source, rule text, translation value or file content.

This identifies the adapter needed for BLK-008/OD-044. It contacts no API. Share only what you are comfortable sharing; Claude Code does not access the repository.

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
