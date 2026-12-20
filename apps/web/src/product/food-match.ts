// The personal match line of the buy box (diet and allergen plan section 9, DA4): the Offer on show
// against the buyer's own food preferences (DA5, `customers/me/food-preferences`). Pure, so the
// product page, the cart and the tests share it. It only compares what the seller recorded with
// what the buyer said: no advice, no guess. Anything it cannot tell is said as "can't tell".

import { FOOD_GROUP_CODES } from '../account/food-vocabulary.ts';
import type { OfferFood } from './food-facts.ts';

/** The buyer's saved preferences, as the account API answers them. */
export interface OwnFoodPreferences {
  readonly allergens: readonly {
    readonly code: string;
    readonly level: 'allergy' | 'preference';
  }[];
  readonly diets: readonly string[];
}

/** One allergen of the product the buyer avoids, and how it clashes. */
export interface FoodClash {
  /** The product's allergen code (a member, when the buyer chose a group). */
  readonly code: string;
  readonly how: 'contains' | 'may-contain';
  readonly level: 'allergy' | 'preference';
}

export type FoodMatch =
  /** No line: no saved preferences. */
  | { readonly kind: 'none' }
  /** The facts could not be read, or this Offer was not asked: nothing can be said. */
  | { readonly kind: 'unknown' }
  /** The seller recorded no allergen information. */
  | { readonly kind: 'not-recorded' }
  /** Allergens the buyer avoids, allergies first; "may contain" counts for allergies only. */
  | { readonly kind: 'clash'; readonly clashes: readonly FoodClash[] }
  /** No clash yet, but the facts wait for review (permissive facts are not shown). */
  | { readonly kind: 'checking' }
  /** No clash, but the facts do not show every avoided allergen absent or every diet. */
  | { readonly kind: 'unconfirmed' }
  /**
   * Reviewed, complete, every avoided allergen in "free from" and every diet declared or worked out.
   * `allergens` are the buyer's codes (a group stays a group), in the buyer's order.
   */
  | {
      readonly kind: 'match';
      readonly allergens: readonly string[];
      readonly diets: readonly string[];
    };

/**
 * The Offer's facts (null: not readable or not asked) against the buyer's preferences (null: none
 * saved). `groups` maps a group code (`tree-nuts`) to its members in the Market's list.
 */
export function foodMatchOf(
  facts: OfferFood | null,
  preferences: OwnFoodPreferences | null,
  groups: Readonly<Record<string, readonly string[]>>,
): FoodMatch {
  if (preferences === null) return { kind: 'none' };
  if (preferences.allergens.length === 0 && preferences.diets.length === 0) return { kind: 'none' };
  if (facts === null) return { kind: 'unknown' };
  if (!facts.recorded) return { kind: 'not-recorded' };
  // A group without its members (the Market's list could not be read) cannot be compared.
  const isGroup = (code: string) => (FOOD_GROUP_CODES as readonly string[]).includes(code);
  if (preferences.allergens.some((entry) => isGroup(entry.code) && !groups[entry.code]?.length)) {
    return { kind: 'unknown' };
  }

  // Each avoided code with the codes it covers: a group covers its members and its own code.
  const avoided = preferences.allergens.map((entry) => ({
    ...entry,
    covers: [entry.code, ...(groups[entry.code] ?? [])],
  }));

  const clashes: FoodClash[] = [];
  const add = (clash: FoodClash) => {
    const same = clashes.find((c) => c.code === clash.code);
    if (same === undefined) {
      clashes.push(clash);
      return;
    }
    // One clash per product allergen: the stronger level, and "contains" over "may contain".
    const index = clashes.indexOf(same);
    clashes[index] = {
      code: clash.code,
      how: same.how === 'contains' || clash.how === 'contains' ? 'contains' : 'may-contain',
      level: same.level === 'allergy' || clash.level === 'allergy' ? 'allergy' : 'preference',
    };
  };
  for (const entry of avoided) {
    for (const code of facts.contains) {
      if (entry.covers.includes(code)) add({ code, how: 'contains', level: entry.level });
    }
    if (entry.level !== 'allergy') continue;
    for (const code of facts.mayContain) {
      if (entry.covers.includes(code)) add({ code, how: 'may-contain', level: 'allergy' });
    }
  }
  if (clashes.length > 0) {
    const rank = (c: FoodClash) => (c.level === 'allergy' ? (c.how === 'contains' ? 0 : 1) : 2);
    return { kind: 'clash', clashes: [...clashes].sort((a, b) => rank(a) - rank(b)) };
  }

  if (!facts.reviewed) return { kind: 'checking' };
  const allergensFree =
    avoided.length === 0 ||
    (facts.statementComplete &&
      avoided.every((entry) =>
        // A group is free when every listed member is; an unlisted code is never "free".
        (groups[entry.code] ?? [entry.code]).every((code) => facts.freeFrom.includes(code)),
      ));
  const dietsKept = preferences.diets.every((diet) => facts.diets.includes(diet));
  if (!allergensFree || !dietsKept) return { kind: 'unconfirmed' };
  return {
    kind: 'match',
    allergens: preferences.allergens.map((entry) => entry.code),
    diets: [...preferences.diets],
  };
}
