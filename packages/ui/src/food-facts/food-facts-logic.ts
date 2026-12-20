import { FOOD_FIELDS } from './food-facts-codes.ts';

/**
 * The working state of the Food facts card, kept as the product form keeps every attribute: a
 * value per attribute code. Two multi-select lists hold the allergens; an allergen in neither list
 * is "not recorded" until the seller turns on "Allergen statement complete", and only then reads
 * as "None" (plan section 5: no data never means none). A "None" the seller taps while the
 * statement is not complete is kept on the screen only, as a checklist mark.
 */
export type FoodValue = string | boolean | readonly string[] | Readonly<Record<string, string>>;
export type FoodValues = Readonly<Record<string, FoodValue | undefined>>;

export type AllergenMark = 'contains' | 'may-contain' | 'none' | '';

const listOf = (value: FoodValue | undefined): readonly string[] =>
  Array.isArray(value) ? (value as readonly string[]) : [];

export const containsOf = (values: FoodValues) => listOf(values[FOOD_FIELDS.contains]);
export const mayContainOf = (values: FoodValues) => listOf(values[FOOD_FIELDS.mayContain]);
export const statementCompleteOf = (values: FoodValues) =>
  values[FOOD_FIELDS.statementComplete] === true;

/** The mark one allergen shows in the grid. */
export function markOf(
  values: FoodValues,
  allergen: string,
  noneMarks: ReadonlySet<string>,
): AllergenMark {
  if (containsOf(values).includes(allergen)) return 'contains';
  if (mayContainOf(values).includes(allergen)) return 'may-contain';
  if (statementCompleteOf(values) || noneMarks.has(allergen)) return 'none';
  return '';
}

/** One attribute change the card asks the form to make. */
export interface FoodChange {
  readonly code: string;
  readonly value: FoodValue | undefined;
}

const listValue = (list: readonly string[]) => (list.length === 0 ? undefined : list);

/**
 * The changes that give an allergen a mark: it moves between the two lists, so it is never in
 * both (the API refuses that, food-facts.contains-and-may-contain). "None" takes it out of both.
 */
export function marked(values: FoodValues, allergen: string, mark: AllergenMark): FoodChange[] {
  const contains = containsOf(values).filter((code) => code !== allergen);
  const mayContain = mayContainOf(values).filter((code) => code !== allergen);
  if (mark === 'contains') contains.push(allergen);
  if (mark === 'may-contain') mayContain.push(allergen);
  return [
    { code: FOOD_FIELDS.contains, value: listValue(contains) },
    { code: FOOD_FIELDS.mayContain, value: listValue(mayContain) },
  ];
}

/** "None of these": no allergen in either list, and the statement complete. */
export function noneOfThese(): FoodChange[] {
  return [
    { code: FOOD_FIELDS.contains, value: undefined },
    { code: FOOD_FIELDS.mayContain, value: undefined },
    { code: FOOD_FIELDS.statementComplete, value: true },
  ];
}

/** How many of the offered allergens have a mark (for "8 of 10 marked"). */
export function markedCount(
  values: FoodValues,
  offered: readonly string[],
  noneMarks: ReadonlySet<string>,
): number {
  return offered.filter((code) => markOf(values, code, noneMarks) !== '').length;
}

/** A net quantity as the variant form holds it: typed amount and its unit (g, kg, ml, l, each). */
export interface NetQuantityInput {
  readonly amount: string;
  readonly unit: string;
}

const DECIMAL = /^\d+(\.\d+)?$/;
const MASS: Readonly<Record<string, number>> = { g: 1, kg: 1000 };
const VOLUME: Readonly<Record<string, number>> = { ml: 1, l: 1000 };

/**
 * Servings per package from the variant's net quantity and the serving size, one decimal place,
 * as the API works it out (catalog domain food-facts.ts servingsPerPackage). Null when it cannot
 * be told: no basis or serving size, a pack counted in items, or a unit of the other dimension.
 */
export function servingsPerPackage(
  values: FoodValues,
  netQuantity: NetQuantityInput | null,
): number | null {
  if (netQuantity === null) return null;
  const basis = values[FOOD_FIELDS.basis];
  const serving = values[FOOD_FIELDS.servingSize];
  if (typeof serving !== 'string' || !DECIMAL.test(serving.trim())) return null;
  const size = Number(serving.trim());
  if (!(size > 0)) return null;
  const amountText = netQuantity.amount.trim();
  if (!DECIMAL.test(amountText)) return null;
  const factor =
    basis === 'per-100g'
      ? MASS[netQuantity.unit]
      : basis === 'per-100ml'
        ? VOLUME[netQuantity.unit]
        : undefined;
  if (factor === undefined) return null;
  return Math.round(((Number(amountText) * factor) / size) * 10) / 10;
}

/** Stored allergens the Market no longer offers: kept until the seller removes them. */
export function unofferedOf(values: FoodValues, offered: readonly string[]): readonly string[] {
  return [...new Set([...containsOf(values), ...mayContainOf(values)])].filter(
    (code) => !offered.includes(code),
  );
}
