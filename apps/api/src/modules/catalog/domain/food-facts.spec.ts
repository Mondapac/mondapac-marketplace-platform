import type { AttributeField, AttributeSchema } from '@mondapac/shared-kernel';
import {
  ALLERGEN_CODES,
  COMPUTED_DIETS,
  FOOD_FACTS_ATTRIBUTES,
  allergensOfGroup,
  checkFoodFacts,
  computedDietsOf,
  effectiveMayContain,
  foodDataGaps,
  foodFactsOf,
  foodFactsRevisionIssues,
  isFoodFactsAttribute,
  servingsPerPackage,
  type FoodFacts,
} from './food-facts';

const AU_LIST = ALLERGEN_CODES.filter((code) => code !== 'celery' && code !== 'mustard');
const empty: FoodFacts = {
  diet: [],
  contains: [],
  mayContain: [],
  statementComplete: false,
  basis: null,
  nutrition: {},
};
const check = (facts: Partial<FoodFacts>, offered: readonly string[] = AU_LIST) =>
  checkFoodFacts({ ...empty, ...facts }, offered);
const codes = (facts: Partial<FoodFacts>, offered?: readonly string[]) =>
  check(facts, offered).issues.map((issue) => issue.code);

describe('food facts vocabulary', () => {
  it('knows its attributes and nothing else', () => {
    expect(FOOD_FACTS_ATTRIBUTES).toHaveLength(15);
    expect(new Set(FOOD_FACTS_ATTRIBUTES).size).toBe(15);
    expect(isFoodFactsAttribute('food-contains')).toBe(true);
    expect(isFoodFactsAttribute('brand')).toBe(false);
  });

  it('keeps ketogenic out of the computed diets (plan decision 4)', () => {
    expect(COMPUTED_DIETS).toEqual(['low-sugar', 'low-salt', 'low-carb']);
  });

  it('expands the tree nut group into its named nuts', () => {
    expect(allergensOfGroup('tree-nuts')).toContain('cashew');
    expect(allergensOfGroup('milk')).toEqual(['milk']);
  });
});

describe('checkFoodFacts: allergens', () => {
  it('accepts no data at all and a clean complete statement', () => {
    expect(check({})).toEqual({ issues: [], warnings: [] });
    expect(
      check({ contains: ['milk'], mayContain: ['peanut'], statementComplete: true }).issues,
    ).toEqual([]);
  });

  it('refuses one allergen in both lists', () => {
    expect(check({ contains: ['milk'], mayContain: ['milk'] }).issues).toEqual([
      { code: 'food-facts.contains-and-may-contain', allergen: 'milk' },
    ]);
  });

  it("refuses an allergen the Market's list does not offer, per Market", () => {
    expect(codes({ contains: ['celery'] })).toEqual(['food-facts.allergen-not-offered']);
    expect(codes({ contains: ['celery'] }, ALLERGEN_CODES)).toEqual([]);
    expect(codes({ mayContain: ['mustard'] })).toEqual(['food-facts.allergen-not-offered']);
  });

  it.each([
    ['vegetarian', 'fish'],
    ['vegetarian', 'crustacean'],
    ['no-animal-ingredients', 'milk'],
    ['no-animal-ingredients', 'egg'],
    ['no-animal-ingredients', 'mollusc'],
    ['gluten-free', 'wheat'],
    ['gluten-free', 'gluten'],
  ])('refuses %s with "contains %s"', (diet, allergen) => {
    expect(check({ diet: [diet], contains: [allergen] }).issues).toEqual([
      { code: 'food-facts.diet-conflict', diet, allergen },
    ]);
  });

  it('refuses gluten free with "may contain" gluten, not no-animal-ingredients with "may contain" milk', () => {
    expect(codes({ diet: ['gluten-free'], mayContain: ['wheat'] })).toEqual([
      'food-facts.diet-conflict',
    ]);
    expect(codes({ diet: ['no-animal-ingredients'], mayContain: ['milk'] })).toEqual([]);
  });

  it('lets lactose free carry milk (lactose-free milk is milk)', () => {
    expect(codes({ diet: ['lactose-free'], contains: ['milk'] })).toEqual([]);
  });
});

describe('checkFoodFacts: nutrition panel', () => {
  const panel = {
    energy: 1500,
    protein: 10,
    fatTotal: 20,
    fatSaturated: 8,
    carbohydrate: 50,
    sugars: 12,
    sodium: 300,
  };

  it('accepts a consistent panel with its basis', () => {
    expect(check({ basis: 'per-100g', nutrition: panel })).toEqual({ issues: [], warnings: [] });
  });

  it('wants the basis as soon as any number is given', () => {
    expect(codes({ nutrition: { protein: 3 } })).toEqual(['food-facts.basis-required']);
    expect(codes({ nutrition: {} })).toEqual([]);
  });

  it('refuses sugars over carbohydrate, saturated over total fat and macros over 100', () => {
    expect(codes({ basis: 'per-100g', nutrition: { sugars: 30, carbohydrate: 20 } })).toEqual([
      'food-facts.sugars-over-carbohydrate',
    ]);
    expect(codes({ basis: 'per-100g', nutrition: { fatSaturated: 9, fatTotal: 8 } })).toEqual([
      'food-facts.saturated-over-total-fat',
    ]);
    expect(
      codes({ basis: 'per-100g', nutrition: { protein: 40, fatTotal: 40, carbohydrate: 40 } }),
    ).toEqual(['food-facts.macros-over-100']);
  });

  it('warns, and does not refuse, when energy is far from the macros (kcal typed as kJ)', () => {
    const result = check({ basis: 'per-100g', nutrition: { ...panel, energy: 360 } });
    expect(result.issues).toEqual([]);
    expect(result.warnings).toEqual([{ code: 'food-facts.energy-mismatch' }]);
    expect(check({ basis: 'per-100g', nutrition: { ...panel, energy: 1700 } }).warnings).toEqual(
      [],
    );
  });

  it('allows label rounding in the macro sum (100.2) but not a clear excess', () => {
    expect(
      codes({
        basis: 'per-100g',
        nutrition: { protein: 33.4, fatTotal: 33.4, carbohydrate: 33.4 },
      }),
    ).toEqual([]);
    expect(
      codes({ basis: 'per-100g', nutrition: { protein: 34, fatTotal: 34, carbohydrate: 33 } }),
    ).toEqual(['food-facts.macros-over-100']);
  });

  it('does not judge energy without all three macros', () => {
    expect(check({ basis: 'per-100g', nutrition: { energy: 9, protein: 1 } }).warnings).toEqual([]);
  });
});

describe('computedDietsOf', () => {
  const thresholds = { lowSugarMax: 5, lowSaltMax: 120, lowCarbMax: 10 };

  it('computes a label only from a row that is there, never from a missing one', () => {
    expect(
      computedDietsOf(
        { basis: 'per-100g', nutrition: { sugars: 4, sodium: 100, carbohydrate: 9 } },
        thresholds,
      ),
    ).toEqual(['low-sugar', 'low-salt', 'low-carb']);
    expect(computedDietsOf({ basis: 'per-100g', nutrition: { sugars: 6 } }, thresholds)).toEqual(
      [],
    );
    expect(computedDietsOf({ basis: 'per-100g', nutrition: {} }, thresholds)).toEqual([]);
  });

  it('gives nothing without a basis, and a threshold counts as low (at most)', () => {
    expect(computedDietsOf({ basis: null, nutrition: { sugars: 0 } }, thresholds)).toEqual([]);
    expect(computedDietsOf({ basis: 'per-100ml', nutrition: { sugars: 5 } }, thresholds)).toEqual([
      'low-sugar',
    ]);
  });

  it('follows another Market threshold', () => {
    const strict = { lowSugarMax: 1, lowSaltMax: 1, lowCarbMax: 1 };
    expect(computedDietsOf({ basis: 'per-100g', nutrition: { sugars: 4 } }, strict)).toEqual([]);
  });
});

describe('servingsPerPackage', () => {
  it('divides the net quantity by the serving size to one decimal', () => {
    expect(servingsPerPackage({ amount: 500, unit: 'g' }, 30, 'per-100g')).toBe(16.7);
    expect(servingsPerPackage({ amount: 1.5, unit: 'kg' }, 50, 'per-100g')).toBe(30);
    expect(servingsPerPackage({ amount: 1, unit: 'l' }, 250, 'per-100ml')).toBe(4);
  });

  it('gives null when it cannot be told', () => {
    expect(servingsPerPackage(null, 30, 'per-100g')).toBeNull();
    expect(servingsPerPackage({ amount: 500, unit: 'g' }, undefined, 'per-100g')).toBeNull();
    expect(servingsPerPackage({ amount: 500, unit: 'g' }, 0, 'per-100g')).toBeNull();
    expect(servingsPerPackage({ amount: 500, unit: 'g' }, 30, null)).toBeNull();
    expect(servingsPerPackage({ amount: 6, unit: 'each' }, 1, 'per-100g')).toBeNull();
    expect(servingsPerPackage({ amount: 500, unit: 'g' }, 30, 'per-100ml')).toBeNull();
  });
});

describe('effectiveMayContain (shop-level may contain)', () => {
  it("adds the shop's allergens to the product's own and drops what the product contains", () => {
    expect(effectiveMayContain(['peanut'], ['milk'], ['milk', 'sesame', 'peanut'])).toEqual([
      'peanut',
      'sesame',
    ]);
    expect(effectiveMayContain([], [], [])).toEqual([]);
  });
});

describe('reading the facts from attribute values (DA1 part 4)', () => {
  it('reads lists, the statement, the basis and decimal rows; a wrong type is absent', () => {
    expect(
      foodFactsOf({
        'food-diet': ['vegetarian'],
        'food-contains': ['milk', 7 as never],
        'food-may-contain': 'egg',
        'food-allergen-statement-complete': true,
        'food-nutrition-basis': 'per-100ml',
        'food-sugars': '4.5',
        'food-sodium': 'lots',
        'food-protein': 3,
      }),
    ).toEqual({
      diet: ['vegetarian'],
      contains: ['milk'],
      mayContain: [],
      statementComplete: true,
      basis: 'per-100ml',
      nutrition: { sugars: 4.5 },
    });
    expect(foodFactsOf({ 'food-nutrition-basis': 'per-serving' }).basis).toBeNull();
    // Only plain decimal text counts: the attribute check refuses the rest on its own.
    expect(
      foodFactsOf({
        'food-sugars': '1e3',
        'food-sodium': '0x10',
        'food-protein': ' 5',
        'food-energy': '-1',
      }).nutrition,
    ).toEqual({});
    expect(foodFactsOf({ 'food-allergen-statement-complete': 'true' }).statementComplete).toBe(
      false,
    );
  });
});

const fieldOf = (code: string, options?: readonly string[]): AttributeField => ({
  code,
  dataType: options === undefined ? 'decimal' : 'multi-select',
  localizable: false,
  required: false,
  isVariantOption: false,
  material: false,
  claimChecked: true,
  bounds: options === undefined ? {} : { options: options.map((option) => ({ code: option })) },
});
const schemaWith = (...fields: AttributeField[]): AttributeSchema => ({
  schemaRef: { familyCode: 'f', familyRevisionId: 'r' as never, definitionRevisionIds: [] },
  fields,
});

describe('the food rules of a submit (DA1 part 4)', () => {
  const food = schemaWith(
    fieldOf('food-diet', ['gluten-free']),
    fieldOf('food-contains', ['milk', 'wheat', 'gluten']),
    fieldOf('food-may-contain', ['milk', 'wheat', 'gluten']),
  );

  it('names each field and rule once, however many allergens clash', () => {
    expect(
      foodFactsRevisionIssues(food, {
        'food-diet': ['gluten-free'],
        'food-contains': ['wheat', 'gluten', 'milk'],
        'food-may-contain': ['milk'],
      }),
    ).toEqual([
      { path: 'food-may-contain', code: 'food-facts.contains-and-may-contain' },
      { path: 'food-diet', code: 'food-facts.diet-conflict' },
    ]);
  });

  it('points an allergen the Market does not list at the list that holds it', () => {
    expect(foodFactsRevisionIssues(food, { 'food-may-contain': ['celery'] })).toEqual([
      { path: 'food-may-contain', code: 'food-facts.allergen-not-offered' },
    ]);
    expect(foodFactsRevisionIssues(food, { 'food-contains': ['celery'] })).toEqual([
      { path: 'food-contains', code: 'food-facts.allergen-not-offered' },
    ]);
  });

  it('applies nothing to a feature set without the Food facts group', () => {
    expect(
      foodFactsRevisionIssues(schemaWith(fieldOf('origin', ['au'])), {
        'food-contains': ['milk'],
        'food-may-contain': ['milk'],
      }),
    ).toEqual([]);
  });
});

describe('the food data gaps of Missing details (DA1 part 4)', () => {
  const statement: AttributeField = {
    ...fieldOf('food-allergen-statement-complete'),
    dataType: 'boolean',
  };
  const full = schemaWith(fieldOf('food-contains', ['milk']), statement, fieldOf('food-sugars'));

  it('names an incomplete statement and an empty panel, and nothing once both are there', () => {
    expect(foodDataGaps(full, {})).toEqual(['food.allergens-incomplete', 'food.nutrition-missing']);
    expect(
      foodDataGaps(full, { 'food-allergen-statement-complete': true, 'food-sugars': '0' }),
    ).toEqual([]);
  });

  it('asks only for what the feature set offers, and nothing of a set that is not food', () => {
    expect(foodDataGaps(schemaWith(fieldOf('food-contains', ['milk']), statement), {})).toEqual([
      'food.allergens-incomplete',
    ]);
    expect(foodDataGaps(schemaWith(fieldOf('origin')), {})).toEqual([]);
  });
});
