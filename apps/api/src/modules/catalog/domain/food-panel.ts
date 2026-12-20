import type { AttributeValues } from '@mondapac/shared-kernel';
import { fingerprintFactsOf } from './diet-review';
import { FOOD_FACTS_FIELDS, type NutrientKey, type NutritionBasis } from './food-facts';

/**
 * What the buyer's "Nutrition facts" panel shows of one product (diet and allergen plan section 9,
 * DA4): the label's per 100 g or 100 mL rows, the serving size and the ingredients as printed. Not
 * a claim: these are the label's numbers, shown as the seller entered them, while the permissive
 * claims they feed (computed diets) wait for review in `dietFactsViewOf`.
 */
export interface FoodPanel {
  readonly basis: NutritionBasis | null;
  /** Grams or millilitres, as the basis; null when not given or when the panel has no row. */
  readonly servingSize: number | null;
  /** The rows the product holds; a missing row is absent. */
  readonly nutrition: Readonly<Partial<Record<NutrientKey, number>>>;
  readonly ingredients: string | null;
}

const DECIMAL_TEXT = /^\d+(\.\d+)?$/;

/**
 * The panel of a product from its published values, or null when it holds none of it (no basis,
 * no row, no ingredients): the page then shows no panel opener. Lenient like `foodFactsOf`. A row
 * without a basis is no panel row (the label's column cannot be told): the panel needs a basis.
 */
export function foodPanelOf(values: AttributeValues): FoodPanel | null {
  const facts = fingerprintFactsOf(values);
  const serving = values[FOOD_FACTS_FIELDS.servingSize];
  const servingSize =
    typeof serving === 'string' && DECIMAL_TEXT.test(serving) && Number(serving) > 0
      ? Number(serving)
      : null;
  const nutrition = facts.basis === null ? {} : facts.nutrition;
  const hasRows = Object.values(nutrition).some((value) => value !== undefined);
  if (!hasRows && facts.ingredients === null) return null;
  return {
    basis: hasRows ? facts.basis : null,
    servingSize: hasRows ? servingSize : null,
    nutrition,
    ingredients: facts.ingredients,
  };
}
