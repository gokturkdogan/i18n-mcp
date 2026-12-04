# Manual Cursor Smoke Test — PHASE 03 (Repository Intelligence)

Purpose: verify the read-only repository intelligence tools in Cursor on a **synthetic** repository ("Lumen Shop", fictional). No company repository, no API request, no file change except the one manual edit in Test E. Duration ≈ 10 minutes. Record results in `CURSOR_COMPATIBILITY.md` §6. Every expected result below was produced by the compiled server on this exact fixture (Claude Code, 2026-12-04); Cursor GUI behavior itself is not yet verified.

The PHASE 02 smoke test (scope tools) was owner-confirmed and is not repeated beyond what Test B needs.

## 0. Rebuild and restart

```bash
cd /Users/gokturk.dogan/Desktop/Projects/i18n-mcp
pnpm install --frozen-lockfile
pnpm check                                   # expect exit 0
node --input-type=module -e "import { computeBuildId } from './dist/build-info.js'; console.log(computeBuildId('dist'))"
```

Note the build ID. Quit Cursor completely (⌘Q), check `pgrep -fl "i18n-mcp/dist/index.js"` prints nothing, reopen Cursor. `~/.cursor/mcp.json` is unchanged.

## 1. Create the fixture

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

## 2. Agent prompts (copy-paste, one at a time)

**Test A — Runtime identity**
> Call `localization_health` from `localization-mcp` and quote the returned text verbatim.

Expected: `Localization MCP 0.3.0 (PHASE 03)`, `Build: <ID from step 0> (compiled)` — `a573a9f96a2a` for the delivered PHASE 03 build — `15 tools registered`, no `STALE PROCESS` line, mutations all `DISABLED`.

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

## 3. Optional owner-controlled discovery in Atlas (read-only; separate decision)

Only after the synthetic fixture succeeded, in a Cursor window whose only folder is the Atlas repository, the owner may run:

> Using only the `localization-mcp` tools: call `localization_scan_git_scope` with `workspacePath` set to the absolute path of the folder open in this window, then `localization_discover_repository` with the returned scopeId, then `localization_get_repository_profile` with the profileId for the sections `coverage` and `localization`. Report only: the repository root and branch, detected frameworks and localization mechanisms per application root, the paths and modes of applicable localization rule files, the key index counts, the coverage status with its reason codes, and the number of bounded/unbounded dynamic patterns and heuristic call groups. Do not quote source code, rule text, translation values or file contents, do not call any other tool, do not modify any file and do not run terminal commands.

This is read-only and contacts no API. Share only what you are comfortable sharing; Claude Code does not access the repository.

## 3a. Evidence checklist

- Cursor version; Test A text (build ID match).
- Test B–E texts (or the agent's quotes); whether the agent saw structured data or only text.

Delete the fixture afterwards: `rm -rf ~/lmcp-intel-smoke`.
