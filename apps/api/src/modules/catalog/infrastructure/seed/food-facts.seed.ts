import type { SeededDefinition } from '../../application/ports/attribute-seed';
import type { LocalizedText } from '../../domain/attribute-definition';
import { FOOD_FACTS_FIELDS, NUTRIENT_FIELDS } from '../../domain/food-facts';

/**
 * The system attributes of the Food facts group (diet and allergen plan, DA1), the same for every
 * Market except the allergen list, which is the Market's legal one (Australia: the FSANZ list, so
 * no celery and no mustard). The fixed codes live in the domain; this file only gives them their
 * type, limits and English words. A Market seed file lists these definitions as data (the unit
 * test keeps `config/catalog-seed/AU.json` equal to what this builds), so the file stays the
 * source a deploy reads and nothing is created from code behind it.
 *
 * Wording keeps clear of certification words: the claim-text check refuses "halal", "kosher" and
 * the certification words in any seeded name or label, so the declared plant diet (code no-animal-ingredients) reads "No animal ingredients".
 * The storefront wording of a diet is a later phase.
 */

const ALLERGEN_LABELS: Readonly<Record<string, string>> = {
  peanut: 'Peanut',
  almond: 'Almond',
  'brazil-nut': 'Brazil nut',
  cashew: 'Cashew',
  hazelnut: 'Hazelnut',
  macadamia: 'Macadamia',
  pecan: 'Pecan',
  'pine-nut': 'Pine nut',
  pistachio: 'Pistachio',
  walnut: 'Walnut',
  milk: 'Milk',
  egg: 'Egg',
  sesame: 'Sesame',
  soy: 'Soy',
  fish: 'Fish',
  crustacean: 'Crustacean',
  mollusc: 'Mollusc',
  lupin: 'Lupin',
  wheat: 'Wheat',
  gluten: 'Gluten (barley, rye, oats)',
  sulphites: 'Sulphites (10 mg/kg or more)',
  celery: 'Celery',
  mustard: 'Mustard',
};

const DIET_LABELS: Readonly<Record<string, string>> = {
  vegetarian: 'Vegetarian',
  'no-animal-ingredients': 'No animal ingredients',
  'gluten-free': 'Gluten free',
  'lactose-free': 'Lactose free',
};

const BASIS_LABELS: Readonly<Record<string, string>> = {
  'per-100g': 'Per 100 g',
  'per-100ml': 'Per 100 mL',
};

type Words = (english: string) => LocalizedText;

const options = (labels: Readonly<Record<string, string>>, codes: readonly string[], w: Words) =>
  codes.map((code, position) => ({
    code,
    labels: w(labels[code] ?? code),
    active: true,
    position,
  }));

const base = {
  localizable: false,
  isVariantOption: false,
} as const;

function decimal(code: string, english: string, max: number, w: Words): SeededDefinition {
  return {
    code,
    dataType: 'decimal',
    ...base,
    material: false,
    bounds: { min: 0, max },
    names: w(english),
    options: [],
  };
}

/**
 * @param allergens the Market's legal allergen codes, in the order offered
 * @param words wraps an English text into the Market's locales (`{ en }` for Australia)
 */
export function foodFactsDefinitions(
  allergens: readonly string[],
  words: Words,
): readonly SeededDefinition[] {
  const per = 'per 100 g or 100 mL';
  return [
    {
      code: FOOD_FACTS_FIELDS.diet,
      dataType: 'multi-select',
      ...base,
      material: true,
      bounds: {},
      names: words('Diet (declared by the seller)'),
      options: options(DIET_LABELS, Object.keys(DIET_LABELS), words),
    },
    {
      code: FOOD_FACTS_FIELDS.contains,
      dataType: 'multi-select',
      ...base,
      material: true,
      bounds: {},
      names: words('Contains'),
      options: options(ALLERGEN_LABELS, allergens, words),
    },
    {
      code: FOOD_FACTS_FIELDS.mayContain,
      dataType: 'multi-select',
      ...base,
      material: true,
      bounds: {},
      names: words('May contain'),
      options: options(ALLERGEN_LABELS, allergens, words),
    },
    {
      code: FOOD_FACTS_FIELDS.statementComplete,
      dataType: 'boolean',
      ...base,
      material: true,
      bounds: {},
      names: words('Allergen statement complete'),
      options: [],
    },
    {
      code: FOOD_FACTS_FIELDS.ingredients,
      dataType: 'long-text',
      ...base,
      material: true,
      bounds: { maxLength: 2000 },
      names: words('Ingredients (as printed on the pack)'),
      options: [],
    },
    {
      code: FOOD_FACTS_FIELDS.basis,
      dataType: 'select',
      ...base,
      material: false,
      bounds: {},
      names: words('Nutrition basis'),
      options: options(BASIS_LABELS, Object.keys(BASIS_LABELS), words),
    },
    decimal(NUTRIENT_FIELDS.energy, `Energy (kJ ${per})`, 4000, words),
    decimal(NUTRIENT_FIELDS.protein, `Protein (g ${per})`, 100, words),
    decimal(NUTRIENT_FIELDS.fatTotal, `Fat, total (g ${per})`, 100, words),
    decimal(NUTRIENT_FIELDS.fatSaturated, `Fat, saturated (g ${per})`, 100, words),
    decimal(NUTRIENT_FIELDS.carbohydrate, `Carbohydrate (g ${per})`, 100, words),
    decimal(NUTRIENT_FIELDS.sugars, `Sugars (g ${per})`, 100, words),
    decimal(NUTRIENT_FIELDS.sodium, `Sodium (mg ${per})`, 40000, words),
    decimal(FOOD_FACTS_FIELDS.servingSize, 'Serving size (g or mL, as the basis)', 5000, words),
    {
      code: FOOD_FACTS_FIELDS.shelfLife,
      dataType: 'integer',
      ...base,
      material: false,
      bounds: { min: 1, max: 3650 },
      names: words('Shelf life (days, as stored at the temperature on the pack)'),
      options: [],
    },
  ];
}
