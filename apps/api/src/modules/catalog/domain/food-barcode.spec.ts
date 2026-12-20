import { ALLERGEN_CODES } from './food-facts';
import { BARCODE_ALLERGEN_TAGS, barcodeDraftOf, barcodeSourceOf, isGtin } from './food-barcode';

const ALLOWED = ['peanut', 'milk', 'egg', 'soy', 'sesame', 'wheat', 'gluten'];

const record = (fields: Record<string, unknown> = {}): Record<string, unknown> => ({
  allergens_tags: ['en:milk', 'en:soybeans', 'en:nuts'],
  traces_tags: ['en:peanuts', 'en:milk', 'en:lupin'],
  ingredients_text_en: 'Sugar, milk solids, soy lecithin.',
  ingredients_text: 'Zucker, Milch',
  nutriments: {
    'energy-kj_100g': 2140,
    proteins_100g: 7.5,
    fat_100g: '30',
    'saturated-fat_100g': 18.2,
    carbohydrates_100g: 55,
    sugars_100g: 50,
    sodium_100g: 0.095,
    'energy-kcal_100g': 512,
  },
  serving_quantity: 25,
  product_quantity_unit: 'g',
  // Never read.
  labels_tags: ['en:vegan', 'en:halal', 'en:gluten-free'],
  ...fields,
});

describe('GTIN check', () => {
  it.each(['9300633603205', '96385074', '036000291452', '10012345678902'])('accepts %s', (gtin) =>
    expect(isGtin(gtin)).toBe(true),
  );
  it.each(['9300633603208', '123', '930063360320a', ' 9300633603205', '', '0'.repeat(15)])(
    'refuses %j',
    (gtin) => expect(isGtin(gtin)).toBe(false),
  );
});

describe('barcode record draft', () => {
  it('maps tags to Market codes in its order, contains winning, and counts what it cannot map', () => {
    const draft = barcodeDraftOf(record(), ALLOWED);
    expect(draft).toEqual({
      ok: true,
      value: {
        contains: ['milk', 'soy'],
        // milk is in contains; lupin is not in this Market's list.
        mayContain: ['peanut'],
        ingredients: 'Sugar, milk solids, soy lecithin.',
        basis: 'per-100g',
        nutrition: {
          energy: 2140,
          protein: 7.5,
          fatTotal: 30,
          fatSaturated: 18.2,
          carbohydrate: 55,
          sugars: 50,
          sodium: 95,
        },
        servingSize: 25,
        // "nuts" (a group) and "lupin" (not in this Market).
        unmatchedAllergens: 2,
      },
    });
  });

  it('never reads a diet, a certification or a label claim', () => {
    const draft = barcodeDraftOf(record(), ALLOWED);
    expect(JSON.stringify(draft)).not.toMatch(/vegan|halal|gluten-free/i);
    expect(Object.keys(draft.ok ? draft.value : {})).not.toContain('statementComplete');
  });

  it('maps only platform allergen codes', () => {
    for (const code of Object.values(BARCODE_ALLERGEN_TAGS)) {
      expect(ALLERGEN_CODES as readonly string[]).toContain(code);
    }
  });

  it('reads per 100 mL for a liquid and keeps no number without any per-100 value', () => {
    expect(barcodeDraftOf(record({ product_quantity_unit: 'ml' }), ALLOWED)).toMatchObject({
      ok: true,
      value: { basis: 'per-100ml' },
    });
    expect(
      barcodeDraftOf(record({ nutriments: { 'energy-kcal_100g': 500 } }), ALLOWED),
    ).toMatchObject({
      ok: true,
      value: { basis: null, servingSize: null, nutrition: { energy: null } },
    });
  });

  it('drops numbers out of bounds or not numbers, and sodium over the bound', () => {
    const draft = barcodeDraftOf(
      record({
        nutriments: {
          'energy-kj_100g': 99999,
          proteins_100g: -1,
          fat_100g: 'lots',
          sugars_100g: Number.NaN,
          sodium_100g: 41,
        },
      }),
      ALLOWED,
    );
    expect(draft).toMatchObject({
      ok: true,
      value: {
        basis: 'per-100g',
        nutrition: { energy: null, protein: null, fatTotal: null, sugars: null, sodium: null },
      },
    });
  });

  it('cleans the ingredients like a label read, falling back to the record language', () => {
    expect(
      barcodeDraftOf(
        record({
          ingredients_text_en: undefined,
          ingredients_text: '<b>Zucker</b>, https://x.example',
        }),
        ALLOWED,
      ),
    ).toMatchObject({ ok: true, value: { ingredients: 'Zucker ,' } });
  });

  it.each([
    ['not an object', 'product'],
    ['null', null],
    ['a list', []],
    [
      'a record without any food fact',
      { allergens_tags: [], traces_tags: [], nutriments: {}, ingredients_text: ' ' },
    ],
  ])('answers not found for %s', (_label, product) => {
    expect(barcodeDraftOf(product, ALLOWED)).toEqual({
      ok: false,
      error: 'food-barcode.not-found',
    });
  });

  it('never takes an inherited property as a tag', () => {
    const draft = barcodeDraftOf(
      record({ allergens_tags: ['constructor', '__proto__', 'toString', 'en:milk'] }),
      [...ALLOWED, 'constructor'],
    );
    expect(draft).toMatchObject({ ok: true, value: { contains: ['milk'] } });
  });

  it('ignores tags that are not strings and stops at 100 tags', () => {
    const many = Array.from({ length: 150 }, () => 'en:unknown');
    const draft = barcodeDraftOf(
      record({ allergens_tags: [42, null, 'en:milk', ...many, 'en:eggs'], traces_tags: 'en:milk' }),
      ALLOWED,
    );
    expect(draft).toMatchObject({ ok: true, value: { contains: ['milk'], mayContain: [] } });
  });
});

describe('barcode source', () => {
  it('names the database, its licence and a page built from the checked GTIN', () => {
    expect(barcodeSourceOf('9300633603205')).toEqual({
      name: 'Open Food Facts',
      licence: 'ODbL-1.0',
      url: 'https://world.openfoodfacts.org/product/9300633603205',
    });
    expect(() => barcodeSourceOf('../../evil')).toThrow();
  });
});
