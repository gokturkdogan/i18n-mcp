import { afterEach, describe, expect, it } from "vitest";
import { createGitRunner } from "../../src/git/git-runner.js";
import { connectHarness } from "../helpers/harness.js";
import * as C from "../helpers/replace-cases.js";
import { pipeline, prepareDiff, replaceRepo, REPLACE_BASELINE } from "../helpers/replace-fixture.js";
import { isolatedGitHome, snapshotRepo } from "../helpers/temp-repo.js";

/**
 * PHASE 10 OD-053 through the real tools: repositories whose rules prefer DIFFERENT localization bindings. The rule text
 * is repository data; it only selects among safe bindings or blocks. (The COMPOSER_T case — a minimal `t` addition next
 * to existing `$t` expressions — is exercised by the end-to-end workflow test.)
 */

const git = createGitRunner({ env: { ...process.env, HOME: isolatedGitHome() } });
const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});
const PD = "app/components/product/ProductDetail.vue";
const rule = (lines: string[], globs = "app/**/*.{vue,ts}") => ["---", "description: Localization rules", `globs: ${globs}`, "---", "- i18n anahtarları `feature.subGroup.element` formatında olmalı; her segment camelCase.", ...lines, ""].join("\n");
const GLOBAL_ONLY = ["<template>", "  <h2>{{ $t('promoGlobal.info.title') }}</h2>", "  <p>Haftanın Fırsatı</p>", "</template>", "", '<script setup lang="ts">', "import { ref } from 'vue'", "", "const open = ref(false)", "</script>", ""].join("\n");

async function diffFor(files: Record<string, string>, changes: Record<string, string>) {
  const h = await connectHarness({ git, config: {} });
  cleanups.push(h.close);
  const repo = replaceRepo(files);
  cleanups.push(repo.cleanup);
  for (const [p, c] of Object.entries(changes)) repo.write(p, c);
  const before = snapshotRepo(repo.root);
  const p = await pipeline(h, repo, C.keyFor);
  const d = await prepareDiff(h, p.plan);
  expect(d.isError, d.text).toBe(false);
  expect(snapshotRepo(repo.root)).toEqual(before);
  return d.sc;
}
const PD_CHANGED = (REPLACE_BASELINE[PD] as string).replace("    <p>Ürün Açıklaması</p>\n", "    <p>Ürün Açıklaması</p>\n    <p>Ücretsiz Kargo</p>\n");

describe("PHASE 10 OD-053 rule-driven binding selection through the tools (AC-110)", { timeout: 150_000 }, () => {
  it("AC-110 a `$t` rule: $t is reused where the template proves it; a component with only `t` and one with no binding are BLOCKED (no composer added against the rule)", async () => {
    const sc = await diffFor(
      { ".cursor/rules/i18n.mdc": rule(["- Şablonlarda `$t` kullanın; bileşenlerde `useI18n` kullanmayın."]), "app/components/promo/PromoGlobal.vue": GLOBAL_ONLY.replace("  <p>Haftanın Fırsatı</p>\n", ""), "app/components/promo/PromoPlain.vue": C.PROMO_NO_BINDING.replace("  <p>Ücretsiz İade</p>\n", "") },
      { [PD]: PD_CHANGED, "app/components/promo/PromoGlobal.vue": GLOBAL_ONLY, "app/components/promo/PromoPlain.vue": C.PROMO_NO_BINDING },
    );
    const global = sc.files.find((f) => f.path === "app/components/promo/PromoGlobal.vue");
    expect(global?.binding).toMatchObject({ name: "$t", source: "EXISTING_GLOBAL_T" });
    expect(global?.diff).toContain("+  <p>{{ $t('promoGlobal.text.item");
    const reasons = Object.fromEntries(sc.replacementPlan.blocked.map((b) => [b.path, b.reason]));
    expect(reasons[PD]).toBe("BINDING_RULE_CONFLICT");
    expect(reasons["app/components/promo/PromoPlain.vue"]).toBe("BINDING_RULE_REQUIRES_UNESTABLISHED_BINDING");
    expect(sc.replacementPlan.eligibility).toBe("PARTIALLY_ELIGIBLE");
    expect(sc.files.map((f) => f.path)).toEqual(["app/components/promo/PromoGlobal.vue"]);
  });

  it("AC-110 conflicting applicable rules (`t` repository-wide vs `$t` for components) block every binding; no rule → the PHASE 08 order is unchanged", async () => {
    const conflict = await diffFor(
      { ".cursor/rules/i18n.mdc": rule(["- Şablonlarda `$t` yerine `useI18n()` içindeki `t` kullanın."]), ".cursor/rules/components.mdc": rule(["- Use the global `$t` in templates; do not use `useI18n` in components."], "app/components/**") },
      { [PD]: PD_CHANGED },
    );
    expect(conflict.replacementPlan.blocked.map((b) => b.reason)).toEqual(["BINDING_RULE_CONFLICT"]);
    expect(conflict.replacementPlan.blocked[0]?.detail).toMatch(/COMPOSER_T .* vs GLOBAL_T|GLOBAL_T .* vs COMPOSER_T/);
    const none = await diffFor({}, { [PD]: PD_CHANGED });
    expect(none.replacementPlan.eligibility).toBe("ELIGIBLE");
    expect(none.files[0]?.binding).toMatchObject({ name: "t", source: "EXISTING_COMPOSER" });
  });
});
