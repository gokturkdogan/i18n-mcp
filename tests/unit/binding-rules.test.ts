import { describe, expect, it } from "vitest";
import { loadParser } from "../../src/intel/profile.js";
import { bindingFromLine } from "../../src/intel/rules.js";
import { NO_BINDING_RULES, type BindingRulePolicy, type BindingStyle, type ImportStyle } from "../../src/replace/binding-rules.js";
import { resolveVueBinding } from "../../src/replace/vue-binding.js";
import { parseSfc } from "../../src/vue/sfc.js";

/**
 * PHASE 10 OD-053: rule-driven localization binding selection. Rule lines are matched by FIXED patterns only; the policy
 * refines the PHASE 08 framework-evidence order but never adds bindings against a rule, never assumes `$t`, never
 * rewrites existing expressions and keeps every identifier/shadowing/§8.4 check.
 */

const policy = (style: BindingStyle | null, importStyle: ImportStyle | null = null, extra: Partial<BindingRulePolicy> = {}): BindingRulePolicy => ({
  style: { value: style, constraintIds: style ? ["rule-1#L5:BINDING_STYLE"] : [], conflict: null, unresolved: [] },
  importStyle: { value: importStyle, constraintIds: importStyle ? ["rule-1#L6:I18N_IMPORT_STYLE"] : [], conflict: null, unresolved: [] },
  ...extra,
});

const SFC = {
  composer: ["<template>", "  <p>Yeni</p>", "</template>", "", '<script setup lang="ts">', "const { t: translate } = useI18n()", "</script>", ""].join("\n"),
  globalOnly: ["<template>", "  <h2>{{ $t('promo.title') }}</h2>", "  <p>Yeni</p>", "</template>", "", '<script setup lang="ts">', "import { ref } from 'vue'", "", "const open = ref(false)", "</script>", ""].join("\n"),
  none: ["<template>", "  <p>Yeni</p>", "</template>", "", '<script setup lang="ts">', "import { ref } from 'vue'", "", "const open = ref(false)", "</script>", ""].join("\n"),
  shadowT: ["<template>", "  <p>Yeni</p>", "</template>", "", '<script setup lang="ts">', "const t = 3", "</script>", ""].join("\n"),
  importsWithoutUseI18n: ["<template>", "  <p>Yeni</p>", "</template>", "", '<script setup lang="ts">', "import { useRoute } from '#imports'", "", "const route = useRoute()", "</script>", ""].join("\n"),
};

async function resolve(text: string, rules: BindingRulePolicy, nuxtAutoImport = true) {
  return resolveVueBinding(await loadParser(), text, parseSfc(text), { nuxtAutoImport, vueI18nEvidenced: true, rules });
}

describe("OD-053 rule statements → binding constraints (fixed patterns, Turkish and English)", () => {
  it("AC-109 recognizes preferences, rejections, import styles and ambiguity; ignores mere mentions", () => {
    const kv = (l: string) => bindingFromLine(l).map((c) => `${c.kind}=${c.value}:${c.status}`);
    expect(kv("Şablonlarda `$t` yerine `useI18n()` içindeki `t` kullanın.")).toEqual(["BINDING_STYLE=COMPOSER_T:EXPLICIT_ENFORCEABLE"]);
    expect(kv("Use `t` from `useI18n()` instead of `$t`.")).toEqual(["BINDING_STYLE=COMPOSER_T:EXPLICIT_ENFORCEABLE"]);
    expect(kv("Never use `$t` in components.")).toEqual(["BINDING_STYLE=COMPOSER_T:EXPLICIT_ENFORCEABLE"]);
    expect(kv("Use the global `$t` in templates; do not use `useI18n` in components.")).toEqual(["BINDING_STYLE=GLOBAL_T:EXPLICIT_ENFORCEABLE"]);
    expect(kv("Templates may use `$t` or `t` from `useI18n()`; both are fine.")).toEqual(["BINDING_STYLE=COMPOSER_T|GLOBAL_T:AMBIGUOUS"]);
    expect(kv("`useI18n` is auto-imported by Nuxt; always use it, do not import it.")).toEqual(["BINDING_STYLE=COMPOSER_T:EXPLICIT_ENFORCEABLE", "I18N_IMPORT_STYLE=AUTO_IMPORT:EXPLICIT_ENFORCEABLE"]);
    expect(kv("Always use `useI18n`, imported explicitly: `import { useI18n } from '#imports'` (do not rely on auto-imports).")).toEqual(["BINDING_STYLE=COMPOSER_T:EXPLICIT_ENFORCEABLE", "I18N_IMPORT_STYLE=EXPLICIT_IMPORT:EXPLICIT_ENFORCEABLE"]);
    expect(kv("The `useI18n` composable exists in vue-i18n.")).toEqual([]);
    expect(kv("i18n anahtarları camelCase olmalı.")).toEqual([]);
  });
});

describe("OD-053 binding resolution with repository rules", () => {
  it("AC-110 no rule keeps the PHASE 08 order (existing alias → existing $t → minimal addition)", async () => {
    expect(await resolve(SFC.composer, NO_BINDING_RULES)).toMatchObject({ ok: true, name: "translate", source: "EXISTING_COMPOSER", insertions: [] });
    expect(await resolve(SFC.globalOnly, NO_BINDING_RULES)).toMatchObject({ ok: true, name: "$t", source: "EXISTING_GLOBAL_T" });
    expect(await resolve(SFC.none, NO_BINDING_RULES)).toMatchObject({ ok: true, name: "t", source: "ADDED_COMPOSER", insertions: [{ kind: "BINDING_ADDITION", text: "const { t } = useI18n()\n" }] });
  });

  it("AC-110 COMPOSER_T: reuses an existing alias (no second binding); adds the minimal binding where only $t exists, leaving existing $t untouched", async () => {
    expect(await resolve(SFC.composer, policy("COMPOSER_T"))).toMatchObject({ ok: true, name: "translate", source: "EXISTING_COMPOSER", insertions: [] });
    const r = await resolve(SFC.globalOnly, policy("COMPOSER_T"));
    expect(r).toMatchObject({ ok: true, name: "t", source: "ADDED_COMPOSER", insertions: [{ kind: "BINDING_ADDITION" }] });
    if (r.ok) expect(r.detail).toMatch(/existing \$t expressions are left unchanged/);
    // Identifier conflicts still block (rules never relax them).
    expect(await resolve(SFC.shadowT, policy("COMPOSER_T"))).toMatchObject({ ok: false, reason: "IDENTIFIER_CONFLICT" });
  });

  it("AC-110 GLOBAL_T: uses $t only where the template proves it; otherwise blocks (never adds a composer against the rule, never assumes $t)", async () => {
    expect(await resolve(SFC.globalOnly, policy("GLOBAL_T"))).toMatchObject({ ok: true, name: "$t", source: "EXISTING_GLOBAL_T" });
    expect(await resolve(SFC.composer, policy("GLOBAL_T"))).toMatchObject({ ok: false, reason: "RULE_CONFLICT", detail: expect.stringMatching(/prefers \$t.*translate/) as unknown });
    expect(await resolve(SFC.none, policy("GLOBAL_T"))).toMatchObject({ ok: false, reason: "RULE_REQUIRES_UNESTABLISHED_BINDING" });
  });

  it("AC-110 import style: EXPLICIT_IMPORT adds Nuxt's explicit `#imports` under auto-import (vue-i18n without it); AUTO_IMPORT without auto-import evidence blocks", async () => {
    const nuxt = await resolve(SFC.none, policy("COMPOSER_T", "EXPLICIT_IMPORT"));
    expect(nuxt).toMatchObject({ ok: true, insertions: [{ kind: "IMPORT_ADDITION", text: "import { useI18n } from '#imports'\n" }, { kind: "BINDING_ADDITION" }] });
    const plain = await resolve(SFC.none, policy(null, "EXPLICIT_IMPORT"), false);
    expect(plain).toMatchObject({ ok: true, insertions: [{ kind: "IMPORT_ADDITION", text: "import { useI18n } from 'vue-i18n'\n" }, { kind: "BINDING_ADDITION" }] });
    expect(await resolve(SFC.none, policy(null, "AUTO_IMPORT"), false)).toMatchObject({ ok: false, reason: "RULE_CONFLICT" });
    expect(await resolve(SFC.none, policy(null, "AUTO_IMPORT"), true)).toMatchObject({ ok: true, insertions: [{ kind: "BINDING_ADDITION" }] });
    expect(await resolve(SFC.importsWithoutUseI18n, policy(null, "EXPLICIT_IMPORT"))).toMatchObject({ ok: false, reason: "IMPORT_MERGE_REQUIRED" });
  });

  it("AC-110 conflicting applicable rules and contradicting unresolved (ambiguous/POTENTIAL) rules block; non-contradicting ones do not", async () => {
    const conflict: BindingRulePolicy = { ...policy(null), style: { value: null, constraintIds: [], conflict: "applicable rules disagree: COMPOSER_T (a) vs GLOBAL_T (b)", unresolved: [] } };
    expect(await resolve(SFC.composer, conflict)).toMatchObject({ ok: false, reason: "RULE_CONFLICT" });
    const potentialGlobal: BindingRulePolicy = { ...policy(null), style: { value: null, constraintIds: [], conflict: null, unresolved: [{ constraintId: "doc#L3:BINDING_STYLE", value: "GLOBAL_T", reason: "rule applicability not established (POTENTIAL)" }] } };
    expect(await resolve(SFC.composer, potentialGlobal)).toMatchObject({ ok: false, reason: "RULE_UNRESOLVED" });
    expect(await resolve(SFC.globalOnly, potentialGlobal)).toMatchObject({ ok: true, name: "$t" });
    const potentialExplicit: BindingRulePolicy = { ...policy(null), importStyle: { value: null, constraintIds: [], conflict: null, unresolved: [{ constraintId: "doc#L4:I18N_IMPORT_STYLE", value: "EXPLICIT_IMPORT", reason: "ambiguous" }] } };
    expect(await resolve(SFC.none, potentialExplicit)).toMatchObject({ ok: false, reason: "RULE_UNRESOLVED" });
    expect(await resolve(SFC.composer, potentialExplicit)).toMatchObject({ ok: true, name: "translate" }); // nothing added → nothing contradicted
  });
});
