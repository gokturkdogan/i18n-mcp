import { effectiveApplicability, type RuleRecord } from "../intel/rules.js";

/**
 * Rule-driven localization binding policy (PHASE 10, OD-053 accepted).
 *
 * Collects the BINDING_STYLE / I18N_IMPORT_STYLE preferences that repository rule documents state for ONE file. Rule
 * text is untrusted data: it can only narrow what the replacement planner does (choose among already-safe bindings, or
 * block) — never authorize anything, widen the edit scope, rewrite existing expressions or bypass the identifier,
 * shadowing and §8.4 checks. Only EXPLICIT constraints of rules that APPLY to the file are enforced; ambiguous ones and
 * rules whose applicability is only POTENTIAL are "unresolved" and block a replacement they would contradict.
 */

export type BindingStyle = "COMPOSER_T" | "GLOBAL_T";
export type ImportStyle = "EXPLICIT_IMPORT" | "AUTO_IMPORT";

export interface RuleDirective<V extends string> {
  value: V | null;
  constraintIds: string[];
  /** Applicable explicit rules disagree (never resolved automatically). */
  conflict: string | null;
  unresolved: Array<{ constraintId: string; value: string; reason: string }>;
}

export interface BindingRulePolicy {
  style: RuleDirective<BindingStyle>;
  importStyle: RuleDirective<ImportStyle>;
}

const empty = <V extends string>(): RuleDirective<V> => ({ value: null, constraintIds: [], conflict: null, unresolved: [] });
export const NO_BINDING_RULES: BindingRulePolicy = Object.freeze({ style: empty<BindingStyle>(), importStyle: empty<ImportStyle>() });

export function bindingRulePolicy(rules: readonly RuleRecord[], path: string): BindingRulePolicy {
  const byId = new Map(rules.map((r) => [r.ruleId, r]));
  const collect = <V extends string>(kind: "BINDING_STYLE" | "I18N_IMPORT_STYLE", allowed: readonly V[]): RuleDirective<V> => {
    const d = empty<V>();
    const values = new Map<V, string[]>();
    for (const r of rules) {
      if (!r.localizationRelevant) continue;
      const a = effectiveApplicability(r, byId, path);
      if (a.status === "NOT_APPLICABLE") continue;
      for (const c of r.constraints) {
        if (c.kind !== kind) continue;
        if (a.status === "APPLIES" && c.status === "EXPLICIT_ENFORCEABLE" && (allowed as readonly string[]).includes(c.value)) {
          const v = c.value as V;
          values.set(v, [...(values.get(v) ?? []), c.constraintId]);
        } else {
          d.unresolved.push({ constraintId: c.constraintId, value: c.value, reason: a.status !== "APPLIES" ? "rule applicability not established (POTENTIAL)" : (c.note ?? "ambiguous statement") });
        }
      }
    }
    if (values.size > 1) d.conflict = `applicable rules disagree: ${[...values.entries()].map(([v, ids]) => `${v} (${ids.join(", ")})`).join(" vs ")}`;
    else if (values.size === 1) {
      const [v, ids] = [...values.entries()][0] as [V, string[]];
      d.value = v;
      d.constraintIds = ids;
    }
    return d;
  };
  return { style: collect<BindingStyle>("BINDING_STYLE", ["COMPOSER_T", "GLOBAL_T"]), importStyle: collect<ImportStyle>("I18N_IMPORT_STYLE", ["EXPLICIT_IMPORT", "AUTO_IMPORT"]) };
}
