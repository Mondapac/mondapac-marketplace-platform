import type { AttributeField, AttributeSchema, Id } from '@mondapac/shared-kernel';
import { configurableProductType } from '../product-types/configurable';
import { simpleProductType } from '../product-types/simple';
import { mapColumns } from './columns';
import {
  checkRow,
  countRows,
  gtinCheckDigitValid,
  markDuplicates,
  photoKeyOf,
  type CheckEnvironment,
} from './row-check';

// The row check on two Market-like environments (AU with GST, ZZ synthetic): the check reads the
// facts it is given, never a country.

const text = (code: string, required: boolean, localizable: boolean): AttributeField => ({
  code,
  dataType: 'text',
  localizable,
  required,
  isVariantOption: false,
  material: false,
  claimChecked: true,
  bounds: {},
});

const schema: AttributeSchema = {
  schemaRef: { familyCode: 'default', familyRevisionId: 'r' as Id, definitionRevisionIds: [] },
  fields: [text('brand', true, false), text('description', false, true)],
};

const handlers = { simple: simpleProductType, configurable: configurableProductType };

function envOf(
  locale: string,
  taxCodes: readonly string[],
  categoryTax: string | null = taxCodes.at(-1)!,
): CheckEnvironment {
  return {
    defaultLocale: locale,
    locales: [locale],
    categoriesByName: new Map([
      ['meat', ['cat_meat']],
      ['twin', ['a', 'b']],
    ]),
    categoriesBySlug: new Map([['meat', 'cat_meat']]),
    typesOffered: ['simple', 'configurable'],
    handlerFor: (code) => handlers[code as keyof typeof handlers],
    schema,
    taxCategoryCodes: taxCodes,
    taxDefaultOf: () => categoryTax,
  };
}

const HEADER = [
  'Title',
  'Main category',
  'Product type',
  'Description',
  'Brand',
  'Barcode (GTIN)',
  'Unit size',
  'Image URL',
  'Tax category',
  'Storage temperature',
  'Dangerous goods',
  'Net quantity',
  'Image files',
  'Tax reason',
];
const IMAGE_FILES = 12;
/** The storage temperature cell: filled unless a test names it (a new product needs one). */
const TEMPERATURE = 9;
const mapped = mapColumns(HEADER);
if (!mapped.ok) throw new Error('columns');
const map = mapped.value.map;
const rowOf = (rowNumber: number, cells: Partial<Record<number, string>>) => ({
  rowNumber,
  cells: HEADER.map((_, index) => cells[index] ?? (index === TEMPERATURE ? 'Ambient' : '')),
});

describe.each([
  ['AU', 'en-AU', ['taxable', 'gst_free']],
  ['ZZ', 'en-ZZ', ['standard', 'zero', 'reduced']],
] as const)('checkRow in market %s', (_code, locale, taxCodes) => {
  const env = envOf(locale, taxCodes);

  it('turns a good row into a plan with the tax category of its category and a warning', () => {
    const row = checkRow(
      rowOf(2, { 0: 'Lamb', 1: 'Meat', 2: 'Simple', 3: 'Shoulder', 4: 'Farms' }),
      map,
      env,
    );
    expect(row.state).toBe('ready');
    expect(row.plan).toMatchObject({
      typeCode: 'simple',
      content: {
        texts: { [locale]: { name: 'Lamb', description: 'Shoulder' } },
        categoryIds: ['cat_meat'],
        taxCategoryCode: taxCodes.at(-1),
        imageIds: [],
      },
    });
    expect(row.issues).toContainEqual(
      expect.objectContaining({
        severity: 'warning',
        column: 'taxCategory',
        code: 'tax-category.category-used',
        value: taxCodes.at(-1),
      }),
    );
  });

  describe('the tax category against the category (ADR-0073 decision 8)', () => {
    const base = { 0: 'Lamb', 1: 'Meat', 2: 'Simple', 4: 'Farms' };
    const taxIssues = (row: ReturnType<typeof checkRow>) =>
      row.issues
        .filter((issue) => issue.column.startsWith('tax'))
        .map((issue) => `${issue.severity}:${issue.column}:${issue.code}`);

    it('makes a blank cell an error when the category gives nothing', () => {
      const row = checkRow(rowOf(2, base), map, envOf(locale, taxCodes, null));
      expect(row.state).toBe('error');
      expect(taxIssues(row)).toEqual(['error:taxCategory:tax-category.required']);
    });
    it('takes any tax category without a reason when the category gives nothing', () => {
      const row = checkRow(
        rowOf(2, { ...base, 8: taxCodes[0] }),
        map,
        envOf(locale, taxCodes, null),
      );
      expect(taxIssues(row)).toEqual([]);
      expect(row.plan?.content['taxCategoryCode']).toBe(taxCodes[0]);
    });
    it('needs a reason for another tax category than the category gives, and keeps it', () => {
      const without = checkRow(rowOf(2, { ...base, 8: taxCodes[0] }), map, env);
      expect(without.state).toBe('error');
      expect(taxIssues(without)).toEqual(['error:taxReason:tax-reason.required']);
      const short = checkRow(rowOf(2, { ...base, 8: taxCodes[0], 13: 'short' }), map, env);
      expect(taxIssues(short)).toEqual(['error:taxReason:tax-reason.invalid']);
      expect(short.issues.find((issue) => issue.column === 'taxReason')?.value).toBe('');
      const row = checkRow(rowOf(2, { ...base, 8: taxCodes[0], 13: 'Sold as a treat.' }), map, env);
      expect(row.plan?.content).toMatchObject({
        taxCategoryCode: taxCodes[0],
        taxReason: 'Sold as a treat.',
      });
    });
    it('drops a reason that is not needed', () => {
      const row = checkRow(
        rowOf(2, { ...base, 8: taxCodes.at(-1)!, 13: 'Sold as a treat.' }),
        map,
        env,
      );
      expect(row.state).toBe('ready');
      expect(row.plan?.content).not.toHaveProperty('taxReason');
    });
  });

  describe('shipping and safety (core group phase 1)', () => {
    const base = { 0: 'Lamb', 1: 'Meat', 2: 'Simple', 4: 'Farms' };

    it('puts the temperature and the class in the plan, by code or English name', () => {
      const row = checkRow(rowOf(2, { ...base, 9: 'Chilled', 10: 'Lithium batteries' }), map, env);
      expect(row.state).toBe('ready');
      expect(row.plan?.content).toMatchObject({
        storageTemperature: 'chilled',
        dangerousGoods: 'lithium-batteries',
      });
    });

    it('leaves dangerous goods out of the plan when the cell is empty', () => {
      const row = checkRow(rowOf(2, { ...base, 9: 'frozen' }), map, env);
      expect(row.plan?.content['storageTemperature']).toBe('frozen');
      expect(row.plan?.content).not.toHaveProperty('dangerousGoods');
    });

    it('requires a temperature, with no default', () => {
      const row = checkRow(rowOf(2, { ...base, 9: '' }), map, env);
      expect(row.state).toBe('error');
      expect(row.issues).toContainEqual(
        expect.objectContaining({ column: 'storageTemperature', code: 'required' }),
      );
    });

    it('refuses a temperature or a class outside the lists, naming the cell', () => {
      const row = checkRow(rowOf(2, { ...base, 9: 'Pantry', 10: 'Alcohol' }), map, env);
      expect(row.state).toBe('error');
      expect(row.issues.map((issue) => `${issue.column}:${issue.code}:${issue.value}`)).toEqual(
        expect.arrayContaining([
          'storageTemperature:attribute.option-unknown:Pantry',
          'dangerousGoods:attribute.option-unknown:Alcohol',
        ]),
      );
    });
  });

  it('reports each problem with its column and keeps the plan empty', () => {
    const row = checkRow(rowOf(5, { 1: 'Nowhere', 2: 'Fresh meat' }), map, env);
    expect(row.state).toBe('error');
    expect(row.plan).toBeNull();
    const codes = row.issues.map((issue) => `${issue.column}:${issue.code}`);
    expect(codes).toEqual(
      expect.arrayContaining([
        'title:required',
        'category:category.unknown',
        'type:product-type.unknown',
      ]),
    );
  });

  it('refuses an ambiguous category and a type that needs variants', () => {
    const row = checkRow(rowOf(2, { 0: 'X', 1: 'Twin', 2: 'configurable', 4: 'B' }), map, env);
    const codes = row.issues.map((issue) => issue.code);
    expect(codes).toContain('category.ambiguous');
    expect(codes).toContain('product-type.needs-variants');
  });

  it('requires the family brand through the schema', () => {
    const row = checkRow(rowOf(2, { 0: 'X', 1: 'Meat', 2: 'simple' }), map, env);
    expect(row.state).toBe('error');
    expect(row.issues.some((issue) => issue.column === 'brand')).toBe(true);
  });

  it('checks the barcode length and check digit, and the image link scheme', () => {
    const base = { 0: 'X', 1: 'Meat', 2: 'simple', 4: 'B' };
    const codesOf = (cells: Partial<Record<number, string>>) =>
      checkRow(rowOf(2, cells), map, env).issues.map((issue) => issue.code);
    expect(codesOf({ ...base, 5: '123' })).toContain('gtin.length');
    expect(codesOf({ ...base, 5: '9780306406158' })).toContain('gtin.check-digit');
    expect(checkRow(rowOf(2, { ...base, 7: 'http://x.test/a.jpg' }), map, env).state).toBe('error');
    const good = checkRow(rowOf(2, { ...base, 7: 'https://x.test/a.jpg' }), map, env);
    expect(good.state).toBe('ready');
    expect(good.issues.map((issue) => issue.code)).toContain('image-url.not-fetched');
  });

  describe('image files (photo studio phase 3h)', () => {
    const base = { 0: 'Lamb', 1: 'Meat', 2: 'simple', 4: 'Farms' };
    const namesOf = (cell: string) =>
      checkRow(rowOf(2, { ...base, [IMAGE_FILES]: cell }), map, env);

    it('lists the names as lower-case keys, dropping repeats and empty parts', () => {
      const row = namesOf(' Lamb.JPG | lamb.jpg || Side View.png ');
      expect(row.state).toBe('ready');
      expect(row.summary.images).toEqual(['lamb.jpg', 'side view.png']);
    });

    it('keeps only the last part of a path, as the page does for a name inside a ZIP', () => {
      expect(namesOf('photos/2026/Lamb.jpg').summary.images).toEqual(['lamb.jpg']);
    });

    it('never fetches a link: a warning, and the row stays ready', () => {
      const row = namesOf('https://x.test/a.jpg | b.jpg');
      expect(row.state).toBe('ready');
      expect(row.summary.images).toEqual(['b.jpg']);
      expect(row.issues).toContainEqual(
        expect.objectContaining({
          severity: 'warning',
          column: 'imageFiles',
          code: 'image-url.not-fetched',
        }),
      );
    });

    it('refuses more than eight names, the most a product holds', () => {
      const nine = Array.from({ length: 9 }, (_, i) => `p${i}.jpg`).join('|');
      const row = namesOf(nine);
      expect(row.state).toBe('error');
      expect(row.issues.map((issue) => issue.code)).toContain('image-files.too-many');
    });

    it('has no names for an empty cell, and the same key from both sides of the step', () => {
      expect(namesOf('').summary.images).toEqual([]);
      expect(photoKeyOf('Photos\\Lamb Side.JPG')).toBe(namesOf('lamb side.jpg').summary.images![0]);
    });
  });

  describe('net quantity (core group phase 2)', () => {
    const base = { 0: 'Lamb', 1: 'Meat', 2: 'Simple', 4: 'Farms' };

    it('puts the net quantity beside the content, for the run to set on the one variant', () => {
      const row = checkRow(rowOf(2, { ...base, 11: '1.5 kg' }), map, env);
      expect(row.state).toBe('ready');
      expect(row.plan?.netQuantity).toEqual({ amount: 1.5, unit: 'kg' });
      expect(row.plan?.content).not.toHaveProperty('variants');
    });

    it('leaves it null when the cell is empty', () => {
      expect(checkRow(rowOf(2, base), map, env).plan?.netQuantity).toBeNull();
    });

    it('refuses a cell that is not a number and a known unit, naming the cell', () => {
      const row = checkRow(rowOf(2, { ...base, 11: 'a dozen' }), map, env);
      expect(row.state).toBe('error');
      expect(row.issues.map((issue) => `${issue.column}:${issue.code}:${issue.value}`)).toContain(
        'netQuantity:net-quantity.invalid:a dozen',
      );
    });
  });

  it('stores nothing about certification: the plan has no handling, tags or attestations', () => {
    const row = checkRow(rowOf(2, { 0: 'X', 1: 'Meat', 2: 'simple', 4: 'B' }), map, env);
    expect(Object.keys(row.plan!.content).sort()).toEqual([
      'attributeValues',
      'categoryIds',
      'imageIds',
      'storageTemperature',
      'taxCategoryCode',
      'texts',
    ]);
  });

  it('refuses control characters', () => {
    const row = checkRow(rowOf(2, { 0: 'X\u0000', 1: 'Meat', 2: 'simple', 4: 'B' }), map, env);
    expect(row.issues.map((issue) => issue.code)).toContain('text.invalid-characters');
  });
});

describe('markDuplicates and countRows', () => {
  const env = envOf('en-AU', ['taxable']);
  it('marks the later row of the same title and brand and counts the tiles', () => {
    const rows = markDuplicates([
      checkRow(rowOf(2, { 0: 'Lamb', 1: 'Meat', 2: 'simple', 4: 'B' }), map, env),
      checkRow(rowOf(3, { 0: ' lamb ', 1: 'Meat', 2: 'simple', 4: 'b' }), map, env),
      checkRow(rowOf(4, { 0: 'Beef', 1: 'Meat', 2: 'simple', 4: 'B' }), map, env),
    ]);
    expect(rows[1]!.state).toBe('error');
    expect(rows[1]!.issues.at(-1)).toMatchObject({ code: 'duplicate-in-file', otherRow: 2 });
    expect(countRows(rows)).toMatchObject({ rows: 3, ready: 2, errors: 1 });
  });
});

describe('gtinCheckDigitValid', () => {
  it('accepts valid and refuses invalid check digits', () => {
    expect(gtinCheckDigitValid('9780306406157')).toBe(true);
    expect(gtinCheckDigitValid('9780306406158')).toBe(false);
  });
});
