/**
 * Diet and allergen vocabulary (diet and allergen plan, DA1): the codes every Market, the API and
 * both panels agree on, like `goods-handling`. The fixed attribute codes of the locked Food facts
 * group, the declared and computed diets, the allergen codes (a superset of every Market's legal
 * list; a Market's seed lists its own subset), the nutrition bases and the three allergen states.
 * A new code is added here once. The panels keep their own copies with a parity test.
 */

/** The group a feature set holds when it is a food set (the locked "Food facts" group). */
export const FOOD_FACTS_GROUP = 'food-facts';

/** The attribute each field of the panel is stored in. Codes are fixed and never edited. */
export const FOOD_FACTS_FIELDS = {
  diet: 'food-diet',
  contains: 'food-contains',
  mayContain: 'food-may-contain',
  statementComplete: 'food-allergen-statement-complete',
  ingredients: 'food-ingredients',
  basis: 'food-nutrition-basis',
  servingSize: 'food-serving-size',
  shelfLife: 'food-shelf-life-days',
} as const;

/** Nutrition per 100 g or 100 mL: the seven rows of the mandatory Australian table. */
export const NUTRIENT_FIELDS = {
  energy: 'food-energy',
  protein: 'food-protein',
  fatTotal: 'food-fat-total',
  fatSaturated: 'food-fat-saturated',
  carbohydrate: 'food-carbohydrate',
  sugars: 'food-sugars',
  sodium: 'food-sodium',
} as const;
export type NutrientKey = keyof typeof NUTRIENT_FIELDS;

/** Every attribute of the Food facts group, in the order the group lists them. */
export const FOOD_FACTS_ATTRIBUTES: readonly string[] = [
  FOOD_FACTS_FIELDS.diet,
  FOOD_FACTS_FIELDS.contains,
  FOOD_FACTS_FIELDS.mayContain,
  FOOD_FACTS_FIELDS.statementComplete,
  FOOD_FACTS_FIELDS.ingredients,
  FOOD_FACTS_FIELDS.basis,
  NUTRIENT_FIELDS.energy,
  NUTRIENT_FIELDS.protein,
  NUTRIENT_FIELDS.fatTotal,
  NUTRIENT_FIELDS.fatSaturated,
  NUTRIENT_FIELDS.carbohydrate,
  NUTRIENT_FIELDS.sugars,
  NUTRIENT_FIELDS.sodium,
  FOOD_FACTS_FIELDS.servingSize,
  FOOD_FACTS_FIELDS.shelfLife,
];

/** True for an attribute code the platform owns (no archive, merge, convert or rule edit). */
export const isFoodFactsAttribute = (code: string): boolean => FOOD_FACTS_ATTRIBUTES.includes(code);

/** The diets a seller declares. Computed diets (below) are never stored. */
export const DECLARED_DIETS = [
  'vegetarian',
  'no-animal-ingredients',
  'gluten-free',
  'lactose-free',
] as const;
export type DeclaredDiet = (typeof DECLARED_DIETS)[number];

/** Diets worked out from the nutrition panel; a seller cannot set them. */
export const COMPUTED_DIETS = ['low-sugar', 'low-salt', 'low-carb'] as const;
export type ComputedDiet = (typeof COMPUTED_DIETS)[number];

/** The basis of the nutrition panel: per 100 g or per 100 mL. */
export const NUTRITION_BASES = ['per-100g', 'per-100ml'] as const;
export type NutritionBasis = (typeof NUTRITION_BASES)[number];

/**
 * Allergen codes the platform knows, a superset of every Market's legal list (the Market's seed
 * lists the subset it offers). Tree nuts are named one by one, as the Australian code requires;
 * {@link ALLERGEN_GROUPS} maps the group a filter offers to its members.
 */
export const ALLERGEN_CODES = [
  'peanut',
  'almond',
  'brazil-nut',
  'cashew',
  'hazelnut',
  'macadamia',
  'pecan',
  'pine-nut',
  'pistachio',
  'walnut',
  'milk',
  'egg',
  'sesame',
  'soy',
  'fish',
  'crustacean',
  'mollusc',
  'lupin',
  'wheat',
  'gluten',
  'sulphites',
  'celery',
  'mustard',
] as const;
export type AllergenCode = (typeof ALLERGEN_CODES)[number];

export const ALLERGEN_GROUPS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  'tree-nuts': [
    'almond',
    'brazil-nut',
    'cashew',
    'hazelnut',
    'macadamia',
    'pecan',
    'pine-nut',
    'pistachio',
    'walnut',
  ],
});

/** Diets that are a legal content claim: they need a label photo and go to the review queue. */
export const LEGAL_CLAIM_DIETS: readonly DeclaredDiet[] = ['gluten-free', 'lactose-free'];

/** The three states of one allergen on one product. Absent from both lists means "not recorded". */
export const ALLERGEN_STATES = ['contains', 'may-contain', 'none'] as const;
export type AllergenState = (typeof ALLERGEN_STATES)[number];
