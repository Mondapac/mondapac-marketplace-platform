// The Food facts codes of the diet and allergen plan (DA1, packages/shared-kernel food-facts.ts).
// The panels do not import the shared kernel, so this is their one copy, shared by the seller and
// admin product forms; apps/api/test/panel-food-facts-parity.spec.ts keeps it equal to the kernel.

/** The attribute each part of the Food facts card is stored in. */
export const FOOD_FIELDS = {
  diet: 'food-diet',
  contains: 'food-contains',
  mayContain: 'food-may-contain',
  statementComplete: 'food-allergen-statement-complete',
  ingredients: 'food-ingredients',
  basis: 'food-nutrition-basis',
  servingSize: 'food-serving-size',
  shelfLife: 'food-shelf-life-days',
} as const;

/** The rows of the nutrition panel, per 100 g or 100 mL, in label order. */
export const NUTRIENT_CODES = [
  'food-energy',
  'food-protein',
  'food-fat-total',
  'food-fat-saturated',
  'food-carbohydrate',
  'food-sugars',
  'food-sodium',
] as const;

/** Every attribute of the locked Food facts group, in the order the group lists them. */
export const FOOD_FACTS_ATTRIBUTES = [
  'food-diet',
  'food-contains',
  'food-may-contain',
  'food-allergen-statement-complete',
  'food-ingredients',
  'food-nutrition-basis',
  'food-energy',
  'food-protein',
  'food-fat-total',
  'food-fat-saturated',
  'food-carbohydrate',
  'food-sugars',
  'food-sodium',
  'food-serving-size',
  'food-shelf-life-days',
] as const;

/** The diets that are a legal content claim: checked against the label by the Diet review. */
export const LEGAL_CLAIM_DIETS = ['gluten-free', 'lactose-free'] as const;

/** True for an attribute that belongs in the Food facts card, not the generic details card. */
export const isFoodFactsField = (code: string): boolean =>
  (FOOD_FACTS_ATTRIBUTES as readonly string[]).includes(code);
