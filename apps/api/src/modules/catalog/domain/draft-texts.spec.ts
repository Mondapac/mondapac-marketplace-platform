import {
  changedTexts,
  draftTextsOf,
  restoreRefused,
  valueAt,
  withoutVariantLabels,
} from './draft-texts';

// The closed draft shape and the per-field restore of catalog design 6.1, 6.2. Locales come from
// the Market, so both fixtures' locale sets are exercised.
const FIXTURES = [
  { code: 'AU', supported: ['en', 'ar'], defaultLocale: 'en' },
  { code: 'ZZ', supported: ['zz', 'en'], defaultLocale: 'zz' },
] as const;

describe.each(FIXTURES)('draft texts in market $code', ({ supported, defaultLocale }) => {
  const [first, second] = supported;
  // The walk of a frozen revision, which carries the built variant labels; a seller's draft does not.
  const read = (content: Record<string, unknown>) =>
    draftTextsOf(content, supported, defaultLocale, 'revision');

  it('drops a variant label a client still sends, keeping everything else (V2 transition)', () => {
    const content = {
      texts: { [first]: { name: 'N' } },
      variants: [
        { variantId: 'v1', optionValues: { size: 'l' }, labels: { [first]: 'Large' } },
        { variantId: 'v2', optionValues: { size: 's' } },
      ],
    };
    const stripped = withoutVariantLabels(content);
    expect(stripped).toEqual({
      texts: content.texts,
      variants: [
        { variantId: 'v1', optionValues: { size: 'l' } },
        { variantId: 'v2', optionValues: { size: 's' } },
      ],
    });
    // The input is untouched, and a draft without variants passes through.
    expect(content.variants[0]).toHaveProperty('labels');
    expect(withoutVariantLabels({ texts: {} })).toEqual({ texts: {} });
    expect(draftTextsOf(stripped, supported, defaultLocale).ok).toBe(true);
  });

  it('still refuses a variant label if one reaches the draft walk (defence in depth)', () => {
    const variants = [
      { variantId: 'v1', optionValues: { size: 'l' }, labels: { [first]: 'Large' } },
    ];
    expect(draftTextsOf({ variants }, supported, defaultLocale)).toEqual({
      ok: false,
      error: { code: 'working-copy.invalid-content' },
    });
    expect(
      draftTextsOf(
        { variants: [{ variantId: 'v1', optionValues: { size: 'l' } }] },
        supported,
        defaultLocale,
      ).ok,
    ).toBe(true);
  });

  it('finds every text field of a full draft with its place', () => {
    const content = {
      texts: {
        [first]: { name: 'N', shortDescription: 'S', description: 'D' },
        [second]: { name: 'M' },
      },
      categoryIds: ['c1'],
      taxCategoryCode: 'taxable',
      attributeValues: {
        colour: 'red',
        sizes: ['s', 'm'],
        title: { [first]: 'T1', [second]: 'T2' },
        weight: 3,
        organic: true,
        note: null,
        // A measure is a number with a unit: it holds no text for the claim check.
        pack: { value: '500', unit: 'g' },
      },
      variants: [{ variantId: 'v1', optionValues: { size: 'l' }, labels: { [first]: 'Large' } }],
      imageIds: [],
    };
    const result = read(content);
    expect(result.ok && result.value.map((t) => [t.field, t.ref, t.locale, t.text])).toEqual([
      ['product.name', null, first, 'N'],
      ['product.short-description', null, first, 'S'],
      ['product.description', null, first, 'D'],
      ['product.name', null, second, 'M'],
      ['product.attribute-text-value', 'colour', defaultLocale, 'red'],
      ['product.attribute-text-value', 'sizes', defaultLocale, 's'],
      ['product.attribute-text-value', 'sizes', defaultLocale, 'm'],
      ['product.attribute-text-value', 'title', first, 'T1'],
      ['product.attribute-text-value', 'title', second, 'T2'],
      ['product.variant-label', 'v1', first, 'Large'],
    ]);
  });

  it('refuses a draft that repeats a variant id, so no label escapes the check', () => {
    const variants = [
      { variantId: 'v1', labels: { [defaultLocale]: 'Large' } },
      { variantId: 'v1', labels: { [defaultLocale]: 'halal' } },
    ];
    const result = read({ variants });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('working-copy.invalid-content');
  });

  it.each(['__proto__', 'constructor', 'prototype'])(
    'refuses %s as an attribute code, option code or variant id',
    (name) => {
      expect(
        read(JSON.parse(`{"attributeValues":{"${name}":"x"}}`) as Record<string, unknown>).ok,
      ).toBe(false);
      expect(read({ variants: [{ variantId: name }] }).ok).toBe(false);
      expect(read({ variants: [{ variantId: 'v1', optionValues: { [name]: 'a' } }] }).ok).toBe(
        false,
      );
    },
  );

  it('does not read a property every object has as a stored value', () => {
    expect(valueAt({ attributeValues: {} }, ['attributeValues', 'toString'])).toBeUndefined();
  });

  it('accepts variantAxes as a list of codes and refuses anything else (V3)', () => {
    expect(draftTextsOf({ variantAxes: ['size', 'colour'] }, supported, defaultLocale).ok).toBe(
      true,
    );
    for (const bad of ['size', [1], ['bad code'], { size: true }]) {
      expect(draftTextsOf({ variantAxes: bad }, supported, defaultLocale).ok).toBe(false);
    }
  });

  it('accepts topicIds as a list of ids, absent as none, and refuses anything else (T2)', () => {
    const id = '0197a1b2-0000-7000-8000-000000000001';
    expect(draftTextsOf({ topicIds: [id] }, supported, defaultLocale).ok).toBe(true);
    expect(draftTextsOf({}, supported, defaultLocale).ok).toBe(true);
    for (const bad of [id, [1], ['bad id'], { 0: id }, null]) {
      expect(draftTextsOf({ topicIds: bad }, supported, defaultLocale).ok).toBe(false);
    }
  });

  it('accepts the shipping and safety codes, null as unset, and refuses anything else', () => {
    expect(
      draftTextsOf(
        { storageTemperature: 'frozen', dangerousGoods: 'lithium-batteries' },
        supported,
        defaultLocale,
      ).ok,
    ).toBe(true);
    expect(
      draftTextsOf({ storageTemperature: null, dangerousGoods: null }, supported, defaultLocale).ok,
    ).toBe(true);
    for (const bad of [3, ['frozen'], { t: 'frozen' }, 'two words', 'x'.repeat(65)]) {
      expect(draftTextsOf({ storageTemperature: bad }, supported, defaultLocale).ok).toBe(false);
      expect(draftTextsOf({ dangerousGoods: bad }, supported, defaultLocale).ok).toBe(false);
    }
  });

  it('accepts a variant net quantity of the closed shape, null as unset, and refuses anything else', () => {
    const withNet = (netQuantity: unknown) =>
      draftTextsOf({ variants: [{ variantId: 'v1', netQuantity }] }, supported, defaultLocale).ok;
    expect(withNet({ amount: 1.5, unit: 'l' })).toBe(true);
    expect(withNet(null)).toBe(true);
    // The range and the unit list are the freeze's to judge; the walk checks the shape only.
    expect(withNet({ amount: 0, unit: 'oz' })).toBe(true);
    for (const bad of [
      '500 g',
      500,
      ['500', 'g'],
      { amount: '500', unit: 'g' },
      { amount: 500, unit: 5 },
      { amount: 500, unit: 'g', note: 'free text' },
      { amount: 500, unit: 'two words' },
    ]) {
      expect(withNet(bad)).toBe(false);
    }
  });

  it('accepts an empty draft', () => {
    expect(read({})).toEqual({ ok: true, value: [] });
  });

  it.each([
    ['an unknown top-level key', { extra: 'halal' }],
    ['a locale the Market does not list', { texts: { fr: { name: 'x' } } }],
    ['an unknown text key', { texts: { en: { slogan: 'x' } } }],
    ['a non-string name', { texts: { en: { name: { deep: 'halal' } } } }],
    ['texts that are not an object', { texts: 'halal' }],
    ['a bad attribute code', { attributeValues: { 'bad code!': 'x' } }],
    ['an object attribute value with a bad locale', { attributeValues: { a: { fr: 'x' } } }],
    [
      'a measure-shaped object with free text',
      { attributeValues: { a: { value: 'halal', unit: 'g' } } },
    ],
    [
      'a measure with a unit nobody knows',
      { attributeValues: { a: { value: '1', unit: 'halal' } } },
    ],
    [
      'a measure with a third member',
      { attributeValues: { a: { value: '1', unit: 'g', x: 'y' } } },
    ],
    ['a nested attribute value', { attributeValues: { a: { en: { x: 'y' } } } }],
    ['an array of non-strings', { attributeValues: { a: [1, 2] } }],
    ['a variant with an unknown key', { variants: [{ variantId: 'v1', note: 'halal' }] }],
    [
      'a variant option value with free text',
      { variants: [{ variantId: 'v1', optionValues: { size: 'very large' } }] },
    ],
    [
      'a variant label in an unlisted locale',
      { variants: [{ variantId: 'v1', labels: { fr: 'x' } }] },
    ],
    ['a category id that is free text', { categoryIds: ['free text'] }],
    ['a tax code that is free text', { taxCategoryCode: 'not a code!' }],
  ])('refuses %s as a whole', (_name, content) => {
    expect(read(content as Record<string, unknown>)).toEqual({
      ok: false,
      error: { code: 'working-copy.invalid-content' },
    });
  });

  describe('changed texts and restore', () => {
    const stored = {
      texts: { [first]: { name: 'Old name', description: 'Old description' } },
      attributeValues: { colour: 'red' },
      variants: [
        { variantId: 'v1', labels: { [first]: 'One' } },
        { variantId: 'v2', labels: { [first]: 'Two' } },
      ],
    };

    it('keeps only the texts that differ from the stored draft', () => {
      const content = {
        texts: { [first]: { name: 'New name', description: 'Old description' } },
        attributeValues: { colour: 'red', shape: 'round' },
        variants: [
          { variantId: 'v2', labels: { [first]: 'Two' } },
          { variantId: 'v1', labels: { [first]: 'Uno' } },
        ],
      };
      const all = read(content);
      const changed = all.ok ? changedTexts(content, all.value, stored) : [];
      expect(changed.map((t) => t.text)).toEqual(['New name', 'round', 'Uno']);
    });

    it('treats every text as changed when nothing is stored', () => {
      const content = { texts: { [first]: { name: 'A' } } };
      const all = read(content);
      expect(all.ok && changedTexts(content, all.value, null)).toHaveLength(1);
    });

    it('puts a refused text back to its stored value, or removes it when none was stored', () => {
      const content = {
        texts: { [first]: { name: 'halal name', description: 'fine' } },
        attributeValues: { colour: 'halal red', shape: 'halal round' },
        variants: [
          { variantId: 'v2', labels: { [first]: 'halal two' } },
          { variantId: 'v1', labels: { [first]: 'One' } },
        ],
      };
      const all = read(content);
      if (!all.ok) throw new Error('shape');
      const refusedPaths = all.value.filter((t) => t.text.includes('halal')).map((t) => t.path);
      const restored = restoreRefused(content, stored, refusedPaths)!;
      expect(valueAt(restored, ['texts', first, 'name'])).toBe('Old name');
      expect(valueAt(restored, ['texts', first, 'description'])).toBe('fine');
      expect(valueAt(restored, ['attributeValues', 'colour'])).toBe('red');
      expect(valueAt(restored, ['attributeValues', 'shape'])).toBeUndefined();
      expect(valueAt(restored, ['variants', { variantId: 'v2' }, 'labels', first])).toBe('Two');
      expect(valueAt(restored, ['variants', { variantId: 'v1' }, 'labels', first])).toBe('One');
      // The input is untouched.
      expect(valueAt(content, ['texts', first, 'name'])).toBe('halal name');
    });

    it('removes a refused text when nothing is stored at all', () => {
      const content = { texts: { [first]: { name: 'halal' } } };
      const restored = restoreRefused(content, null, [['texts', first, 'name']]);
      expect(valueAt(restored, ['texts', first, 'name'])).toBeUndefined();
    });

    it('fails closed when a refused place cannot be found', () => {
      const content = { texts: { [first]: { name: 'halal' } } };
      expect(
        restoreRefused(content, null, [['variants', { variantId: 'v9' }, 'labels', first]]),
      ).toBeNull();
    });
  });
});
