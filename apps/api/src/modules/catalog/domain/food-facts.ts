import type { NetQuantity } from '@mondapac/shared-kernel';
import {
  FOOD_FACTS_GROUP,
  FOOD_FACTS_FIELDS,
  NUTRIENT_FIELDS,
  FOOD_FACTS_ATTRIBUTES,
  isFoodFactsAttribute,
  DECLARED_DIETS,
  COMPUTED_DIETS,
  NUTRITION_BASES,
  ALLERGEN_CODES,
  ALLERGEN_GROUPS,
  LEGAL_CLAIM_DIETS,
} from '@mondapac/shared-kernel';
import type {
  NutrientKey,
  DeclaredDiet,
  ComputedDiet,
  NutritionBasis,
  AllergenCode,
} from '@mondapac/shared-kernel';

/**
 * Diet and allergen data of a food product (diet and allergen plan, 15 Nov 2026, DA1). The data are
 * ordinary attribute values on the platform product, held by system attributes with fixed codes
 * that sit in the locked `food-facts` group of a feature set an admin marks as food. This file
 * holds what is true for every Market: the codes, the attribute each field lives in, the
 * consistency rules checked when a revision is saved, the labels computed from the nutrition panel,
 * and the serving count. Which allergens a Market lists, and the thresholds of the computed labels,
 * are Market data: the seed lists the first, the caller passes the second. Nothing here knows a
 * country.
 *
 * Principles (plan section 3): a claim comes only from stored data; no data means "not recorded",
 * never "none"; nothing here is health advice.
 */

/** The stored facts of one product, read from its attribute values. */
export interface FoodFacts {
  readonly diet: readonly string[];
  readonly contains: readonly string[];
  readonly mayContain: readonly string[];
  /** The seller states the two allergen lists are complete: only then "absent" means "none". */
  readonly statementComplete: boolean;
  readonly basis: NutritionBasis | null;
  /** Decimal values in the unit the attribute name states; a missing row is absent. */
  readonly nutrition: Readonly<Partial<Record<NutrientKey, number>>>;
}

/** A rule a save is refused for, or a warning that sends the product to the Diet review queue. */
export type FoodFactsIssue =
  | { readonly code: 'food-facts.contains-and-may-contain'; readonly allergen: string }
  | { readonly code: 'food-facts.diet-conflict'; readonly diet: string; readonly allergen: string }
  | { readonly code: 'food-facts.allergen-not-offered'; readonly allergen: string }
  | { readonly code: 'food-facts.statement-needs-lists' }
  | { readonly code: 'food-facts.basis-required' }
  | { readonly code: 'food-facts.sugars-over-carbohydrate' }
  | { readonly code: 'food-facts.saturated-over-total-fat' }
  | { readonly code: 'food-facts.macros-over-100' };

export interface FoodFactsWarning {
  readonly code: 'food-facts.energy-mismatch';
}

export interface FoodFactsCheck {
  /** Refusals: the save does not go through. */
  readonly issues: readonly FoodFactsIssue[];
  /** Warnings: the save goes through and the product waits for a human check. */
  readonly warnings: readonly FoodFactsWarning[];
}

/** What a declared diet cannot sit with: an allergen in the "contains" list. */
const DIET_CONTAINS_CONFLICTS: Readonly<Record<DeclaredDiet, readonly string[]>> = {
  vegetarian: ['fish', 'crustacean', 'mollusc'],
  'no-animal-ingredients': ['fish', 'crustacean', 'mollusc', 'milk', 'egg'],
  'gluten-free': ['wheat', 'gluten'],
  // Lactose-free milk is milk: "contains milk" is allowed (the warning stays on the page).
  'lactose-free': [],
};

/** What a declared diet cannot sit with: an allergen in the "may contain" list. */
const DIET_MAY_CONTAIN_CONFLICTS: Readonly<Record<DeclaredDiet, readonly string[]>> = {
  vegetarian: [],
  'no-animal-ingredients': [],
  'gluten-free': ['wheat', 'gluten'],
  'lactose-free': [],
};

/**
 * The consistency rules of plan sections 4 to 6, checked when a revision with food facts is saved.
 * `offered` is the Market's allergen list (the codes its seed lists): a code outside it is refused,
 * so Australia never stores "celery" and a Market that lists it can. Pure: no clock, no Market.
 */
export function checkFoodFacts(facts: FoodFacts, offered: readonly string[]): FoodFactsCheck {
  const issues: FoodFactsIssue[] = [];
  const warnings: FoodFactsWarning[] = [];

  for (const allergen of [...facts.contains, ...facts.mayContain]) {
    if (!offered.includes(allergen)) {
      issues.push({ code: 'food-facts.allergen-not-offered', allergen });
    }
  }
  for (const allergen of facts.contains) {
    if (facts.mayContain.includes(allergen)) {
      issues.push({ code: 'food-facts.contains-and-may-contain', allergen });
    }
  }
  for (const diet of facts.diet) {
    if (!(DECLARED_DIETS as readonly string[]).includes(diet)) continue;
    const declared = diet as DeclaredDiet;
    for (const allergen of facts.contains) {
      if (DIET_CONTAINS_CONFLICTS[declared].includes(allergen)) {
        issues.push({ code: 'food-facts.diet-conflict', diet, allergen });
      }
    }
    for (const allergen of facts.mayContain) {
      if (DIET_MAY_CONTAIN_CONFLICTS[declared].includes(allergen)) {
        issues.push({ code: 'food-facts.diet-conflict', diet, allergen });
      }
    }
  }
  // "The list is complete" means something only if the seller looked: a statement with both
  // lists empty is a valid "none of these" (the form's button), so nothing is checked here beyond
  // the lists existing; the state is carried by the flag itself.
  const { nutrition } = facts;
  const present = Object.values(nutrition).some((value) => value !== undefined);
  if (present && facts.basis === null) issues.push({ code: 'food-facts.basis-required' });
  if (
    nutrition.sugars !== undefined &&
    nutrition.carbohydrate !== undefined &&
    nutrition.sugars > nutrition.carbohydrate
  ) {
    issues.push({ code: 'food-facts.sugars-over-carbohydrate' });
  }
  if (
    nutrition.fatSaturated !== undefined &&
    nutrition.fatTotal !== undefined &&
    nutrition.fatSaturated > nutrition.fatTotal
  ) {
    issues.push({ code: 'food-facts.saturated-over-total-fat' });
  }
  const { protein, fatTotal, carbohydrate } = nutrition;
  if (protein !== undefined && fatTotal !== undefined && carbohydrate !== undefined) {
    if (protein + fatTotal + carbohydrate > 100) {
      issues.push({ code: 'food-facts.macros-over-100' });
    }
    if (
      nutrition.energy !== undefined &&
      energyMismatch(nutrition.energy, protein, fatTotal, carbohydrate)
    ) {
      warnings.push({ code: 'food-facts.energy-mismatch' });
    }
  }
  return { issues, warnings };
}

/**
 * Energy reads against 17 kJ per g of protein, 37 per g of fat and 17 per g of carbohydrate. Fibre,
 * polyols and alcohol move a real label away from that sum, so the window is wide: a number
 * outside it is a typo or a unit mix-up (kcal typed as kJ), not rounding.
 */
function energyMismatch(
  energy: number,
  protein: number,
  fat: number,
  carbohydrate: number,
): boolean {
  const expected = 17 * protein + 37 * fat + 17 * carbohydrate;
  return energy < 0.75 * expected - 50 || energy > 1.3 * expected + 150;
}

/** The thresholds of the computed labels, per 100 g or 100 mL: Market data, passed in. */
export interface ComputedDietThresholds {
  /** Highest sugars (g) that still reads "low sugar". */
  readonly lowSugarMax: number;
  /** Highest sodium (mg) that still reads "low salt". */
  readonly lowSaltMax: number;
  /** Highest carbohydrate (g) that still reads "low carb". */
  readonly lowCarbMax: number;
}

/**
 * The computed diets of a product from its nutrition panel (plan section 4), never stored: they
 * are worked out each time the search document is built, so a changed threshold or a corrected
 * panel is right everywhere at once. A product with no panel, or without the row a label needs,
 * gets none of them.
 */
export function computedDietsOf(
  facts: Pick<FoodFacts, 'nutrition' | 'basis'>,
  thresholds: ComputedDietThresholds,
): readonly ComputedDiet[] {
  if (facts.basis === null) return [];
  const { nutrition } = facts;
  const labels: ComputedDiet[] = [];
  if (nutrition.sugars !== undefined && nutrition.sugars <= thresholds.lowSugarMax) {
    labels.push('low-sugar');
  }
  if (nutrition.sodium !== undefined && nutrition.sodium <= thresholds.lowSaltMax) {
    labels.push('low-salt');
  }
  if (nutrition.carbohydrate !== undefined && nutrition.carbohydrate <= thresholds.lowCarbMax) {
    labels.push('low-carb');
  }
  return labels;
}

/**
 * Servings per package: the variant's net quantity divided by the serving size, one decimal place
 * (core group plan phase 2 made the net quantity a structured field, so the seller never types
 * this). Null when it cannot be told: no serving size, a pack counted in items, or a net quantity
 * in a dimension the panel's basis does not use (grams against a per-100 mL panel).
 */
export function servingsPerPackage(
  netQuantity: NetQuantity | null,
  servingSize: number | undefined,
  basis: NutritionBasis | null,
): number | null {
  if (netQuantity === null || servingSize === undefined || basis === null) return null;
  if (!(servingSize > 0)) return null;
  const amount = baseAmountOf(netQuantity, basis);
  if (amount === null) return null;
  return Math.round((amount / servingSize) * 10) / 10;
}

function baseAmountOf(netQuantity: NetQuantity, basis: NutritionBasis): number | null {
  const mass = basis === 'per-100g';
  switch (netQuantity.unit) {
    case 'g':
      return mass ? netQuantity.amount : null;
    case 'kg':
      return mass ? netQuantity.amount * 1000 : null;
    case 'ml':
      return mass ? null : netQuantity.amount;
    case 'l':
      return mass ? null : netQuantity.amount * 1000;
    case 'each':
      return null;
  }
}

/** The allergens a group stands for (a filter on "tree nuts" matches any of its nuts). */
export function allergensOfGroup(code: string): readonly string[] {
  return ALLERGEN_GROUPS[code] ?? [code];
}

/**
 * The shop-level "may contain" of a seller (decision P2, 18 Dec 2026): the allergens handled on
 * site, applied as "may contain" to every fresh product of that seller's own. The set a product
 * shows is its own "may contain" plus these, minus anything it declares as "contains".
 */
export function effectiveMayContain(
  own: readonly string[],
  contains: readonly string[],
  shopLevel: readonly string[],
): readonly string[] {
  return [...new Set([...own, ...shopLevel])].filter((code) => !contains.includes(code));
}

export {
  FOOD_FACTS_GROUP,
  FOOD_FACTS_FIELDS,
  NUTRIENT_FIELDS,
  FOOD_FACTS_ATTRIBUTES,
  isFoodFactsAttribute,
  DECLARED_DIETS,
  COMPUTED_DIETS,
  NUTRITION_BASES,
  ALLERGEN_CODES,
  ALLERGEN_GROUPS,
  LEGAL_CLAIM_DIETS,
};
export type { NutrientKey, DeclaredDiet, ComputedDiet, NutritionBasis, AllergenCode };
