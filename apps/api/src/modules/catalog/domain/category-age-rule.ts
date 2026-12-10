import { err, ok } from '@mondapac/shared-kernel';
import type { Id, Result } from '@mondapac/shared-kernel';

/**
 * Age rules of categories (core group plan, phase 4). The law of a Market sets a minimum buyer age
 * for a kind of goods, not the seller, so the rule sits on the category: for the whole Market or for
 * one region (state) of it (Queensland knives). A product inherits the rules of its category and
 * of every ancestor; for one region the highest age wins. This file is the pure part: what a rule
 * may say and how the rules of a chain of categories add up. What a buyer sees and what checkout
 * does with the answer is a separate design.
 */

/** The minimum ages a rule may name. */
export const AGE_RULE_MINIMUMS = [16, 18, 21] as const;
export type AgeRuleMinimum = (typeof AGE_RULE_MINIMUMS)[number];

/** The stored form of "the whole Market" in the region column. */
export const WHOLE_MARKET_CODE = '';

export const isAgeRuleMinimum = (value: unknown): value is AgeRuleMinimum =>
  typeof value === 'number' && (AGE_RULE_MINIMUMS as readonly number[]).includes(value);

/** One rule: `regionCode` null means the whole Market. */
export interface CategoryAgeRule {
  readonly categoryId: Id<'Category'>;
  readonly regionCode: string | null;
  readonly minimumAge: AgeRuleMinimum;
}

/** A rule as a product sees it: where it came from. */
export interface EffectiveAgeRule {
  readonly regionCode: string | null;
  readonly minimumAge: AgeRuleMinimum;
  /** The category that carries the rule (the product's own category or an ancestor). */
  readonly categoryId: Id<'Category'>;
}

export type AgeRuleRefusal =
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { path: string; code: string }[];
    }
  | { readonly code: 'age-rule.region-unknown' };

/**
 * The region of a request: null (or an empty string) is the whole Market, otherwise one of the
 * Market's region codes. A Market with no regions accepts the whole-Market rule only.
 */
export function regionOf(
  raw: unknown,
  regions: readonly string[],
): Result<string | null, AgeRuleRefusal> {
  if (raw === null || raw === undefined || raw === '') return ok(null);
  if (typeof raw !== 'string') {
    return err({ code: 'validation.failed', fields: [{ path: 'regionCode', code: 'type' }] });
  }
  if (!regions.includes(raw)) return err({ code: 'age-rule.region-unknown' });
  return ok(raw);
}

/** The minimum age of a request. */
export function minimumAgeOf(raw: unknown): Result<AgeRuleMinimum, AgeRuleRefusal> {
  if (!isAgeRuleMinimum(raw)) {
    return err({ code: 'validation.failed', fields: [{ path: 'minimumAge', code: 'value' }] });
  }
  return ok(raw);
}

/**
 * The rules a product in the category at the head of `chain` is under: `chain` lists the category
 * first, then its parent, up to the root. For each region (and the whole Market) the highest age
 * wins; on a tie the nearest category is named. Whole-Market first, then regions by code.
 */
export function effectiveAgeRules(
  chain: readonly Id<'Category'>[],
  rules: readonly CategoryAgeRule[],
): readonly EffectiveAgeRule[] {
  const depth = new Map(chain.map((id, index) => [id, index] as const));
  const best = new Map<string, EffectiveAgeRule & { readonly depth: number }>();
  for (const rule of rules) {
    const at = depth.get(rule.categoryId);
    if (at === undefined) continue;
    const key = rule.regionCode ?? WHOLE_MARKET_CODE;
    const held = best.get(key);
    if (
      held === undefined ||
      rule.minimumAge > held.minimumAge ||
      (rule.minimumAge === held.minimumAge && at < held.depth)
    ) {
      best.set(key, { ...rule, depth: at });
    }
  }
  return [...best.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, { regionCode, minimumAge, categoryId }]) => ({ regionCode, minimumAge, categoryId }));
}

/**
 * The minimum age for a buyer in `region` (null when unknown): the higher of the whole-Market rule
 * and the rule of the region. Zero means no rule.
 */
export function minimumAgeFor(rules: readonly EffectiveAgeRule[], region: string | null): number {
  let age = 0;
  for (const rule of rules) {
    if (rule.regionCode === null || rule.regionCode === region)
      age = Math.max(age, rule.minimumAge);
  }
  return age;
}
