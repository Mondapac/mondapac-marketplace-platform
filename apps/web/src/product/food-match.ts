// The personal match line of the buy box (diet and allergen plan section 9, DA4): the Offer on show
// against the buyer's own food preferences (DA5, `customers/me/food-preferences`). Pure, so the
// product page, the cart and the tests share it. It only compares what the seller recorded with
// what the buyer said: no advice, no guess. Anything it cannot tell is said as "can't tell".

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

/** The Market's words the comparison needs (`GET catalog/food-vocabulary`). */
export interface FoodMarketList {
  /** The Market's allergen codes. */
  readonly allergens: ReadonlySet<string>;
  /** Group code (`tree-nuts`) to its members in the Market's list. */
  readonly groups: ReadonlyMap<string, readonly string[]>;
}

/**
 * The Offer's facts (null: not readable or not asked) against the buyer's preferences (null: none
 * saved). A preference the Market's list does not name (an unknown group, or the list could not be
 * read) cannot be compared, so nothing is claimed.
 */
export function foodMatchOf(
  facts: OfferFood | null,
  preferences: OwnFoodPreferences | null,
  market: FoodMarketList,
): FoodMatch {
  if (preferences === null) return { kind: 'none' };
  if (preferences.allergens.length === 0 && preferences.diets.length === 0) return { kind: 'none' };
  if (facts === null) return { kind: 'unknown' };
  if (!facts.recorded) return { kind: 'not-recorded' };

  // One entry per code, at the stronger level.
  const levels = new Map<string, OwnFoodPreferences['allergens'][number]['level']>();
  for (const { code, level } of preferences.allergens) {
    if (levels.get(code) !== 'allergy') levels.set(code, level);
  }
  // Each avoided code with the codes it covers: a group covers its members and its own code.
  // `free`: the codes "free from" must hold (a group: every member).
  const avoided: {
    code: string;
    level: 'allergy' | 'preference';
    covers: readonly string[];
    free: readonly string[];
  }[] = [];
  let unlisted = false;
  for (const [code, level] of levels) {
    const members = market.groups.get(code);
    if (members !== undefined && members.length > 0) {
      avoided.push({ code, level, covers: [code, ...members], free: members });
    } else if (market.allergens.has(code)) {
      avoided.push({ code, level, covers: [code], free: [code] });
    } else {
      // Not in the Market's list: still compared by its own code for a clash, but no other claim.
      avoided.push({ code, level, covers: [code], free: [] });
      unlisted = true;
    }
  }
  const diets = [...new Set(preferences.diets)];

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

  if (unlisted) return { kind: 'unknown' };
  if (!facts.reviewed) return { kind: 'checking' };
  const allergensFree =
    avoided.length === 0 ||
    (facts.statementComplete &&
      avoided.every((entry) =>
        entry.free.every(
          // Never "free" while the answer also lists it as contained or maybe contained.
          (code) =>
            facts.freeFrom.includes(code) &&
            !facts.contains.includes(code) &&
            !facts.mayContain.includes(code),
        ),
      ));
  const dietsKept = diets.every((diet) => facts.diets.includes(diet));
  if (!allergensFree || !dietsKept) return { kind: 'unconfirmed' };
  return {
    kind: 'match',
    allergens: avoided.map((entry) => entry.code),
    diets,
  };
}
