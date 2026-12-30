import { buildFoodVocabulary, vocabularyName, type VocabularyOption } from './food-vocabulary';

// The buyer's food vocabulary (DA5) from the published options of food-contains and food-diet:
// Market order, known codes only, active and not merged only, names with the locale fallback,
// the tree-nuts group cut to the Market's list, and empty lists for a Market without food data.

const option = (
  code: string,
  position: number,
  labels: Record<string, unknown> = { en: code.toUpperCase() },
  extra: Partial<VocabularyOption> = {},
): VocabularyOption => ({ code, labels, active: true, position, mergedInto: null, ...extra });

describe('food vocabulary', () => {
  it("answers the Market's allergens in its order, named in the asked locale", () => {
    const vocabulary = buildFoodVocabulary({
      contains: [
        option('milk', 1, { en: 'Milk', fa: 'شیر' }),
        option('peanut', 0, { en: 'Peanut', fa: 'بادام زمینی' }),
      ],
      diet: [],
      locale: 'fa',
      defaultLocale: 'en',
    });

    expect(vocabulary.allergens).toEqual([
      { code: 'peanut', name: 'بادام زمینی / Peanut' },
      { code: 'milk', name: 'شیر / Milk' },
    ]);
    expect(vocabulary.locale).toBe('fa');
    expect(vocabulary.defaultLocale).toBe('en');
  });

  it('puts the default-locale name behind every translated allergen and diet', () => {
    const named = (labels: Record<string, unknown>, locale: string, defaultLocale: string) => {
      const vocabulary = buildFoodVocabulary({
        contains: [option('gluten', 0, labels)],
        diet: [option('gluten-free', 0, labels)],
        locale,
        defaultLocale,
      });
      expect(vocabulary.diets[0]!.name).toBe(vocabulary.allergens[0]!.name);
      return vocabulary.allergens[0]!.name;
    };

    expect(named({ en: 'Gluten (barley, rye, oats)', fa: 'گلوتن (جو)' }, 'fa', 'en')).toBe(
      'گلوتن (جو) / Gluten (barley, rye, oats)',
    );
    expect(named({ ja: 'グルテン', en: 'Gluten' }, 'en', 'ja')).toBe('Gluten / グルテン');
    // No translation, the same word, or the default locale itself: the word stands once.
    expect(named({ en: 'Gluten' }, 'fa', 'en')).toBe('Gluten');
    expect(named({ en: 'Gluten', de: ' Gluten ' }, 'de', 'en')).toBe('Gluten');
    expect(named({ en: 'Gluten', fa: 'گلوتن' }, 'en', 'en')).toBe('Gluten');
    // No name in the default locale: English, and without English the code.
    expect(named({ 'en-AU': 'Gluten', fa: 'گلوتن' }, 'fa', 'ja')).toBe('گلوتن / Gluten');
    const unnamed = buildFoodVocabulary({
      contains: [option('gluten', 0, { fa: 'گلوتن' })],
      diet: null,
      locale: 'fa',
      defaultLocale: 'en',
    });
    expect(unnamed.allergens).toEqual([{ code: 'gluten', name: 'گلوتن / gluten' }]);
  });

  it('leaves out inactive, merged and unknown options, and a repeated code', () => {
    const vocabulary = buildFoodVocabulary({
      contains: [
        option('egg', 0),
        option('sesame', 1, undefined, { active: false }),
        option('soy', 2, undefined, { mergedInto: 'egg' }),
        option('chocolate', 3),
        option('egg', 4),
      ],
      diet: [option('vegetarian', 0), option('keto', 1)],
      locale: 'en',
      defaultLocale: 'en',
    });

    expect(vocabulary.allergens.map((entry) => entry.code)).toEqual(['egg']);
    expect(vocabulary.diets.map((entry) => entry.code)).toEqual(['vegetarian']);
  });

  it('gives the tree-nuts group only the members the Market lists, and drops an empty group', () => {
    const withNuts = buildFoodVocabulary({
      contains: [option('walnut', 2), option('peanut', 0), option('almond', 1)],
      diet: null,
      locale: 'en',
      defaultLocale: 'en',
    });
    const withoutNuts = buildFoodVocabulary({
      contains: [option('peanut', 0)],
      diet: null,
      locale: 'en',
      defaultLocale: 'en',
    });

    expect(withNuts.groups).toEqual([{ code: 'tree-nuts', members: ['almond', 'walnut'] }]);
    expect(withoutNuts.groups).toEqual([]);
  });

  it('answers empty lists for a Market with no published food attributes', () => {
    const vocabulary = buildFoodVocabulary({
      contains: null,
      diet: null,
      locale: 'en',
      defaultLocale: 'en',
    });

    expect(vocabulary).toEqual({
      locale: 'en',
      defaultLocale: 'en',
      allergens: [],
      groups: [],
      diets: [],
      computedDiets: ['low-sugar', 'low-salt', 'low-carb'],
    });
  });

  it('falls back to the default locale, then English, then the code', () => {
    expect(vocabularyName({ en: 'Milk', ja: '牛乳' }, 'fa', 'ja')).toBe('牛乳');
    expect(vocabularyName({ 'en-AU': 'Milk' }, 'fa', 'ja')).toBe('Milk');
    expect(vocabularyName({ fa: '  ' }, 'fa', 'en')).toBeNull();
    expect(vocabularyName({ fa: 3 }, 'fa', 'en')).toBeNull();
    expect(vocabularyName({ fa: ' ', ja: '牛乳', en: 'Milk' }, 'fa', 'ja')).toBe('牛乳');
    const vocabulary = buildFoodVocabulary({
      contains: [option('fish', 0, {})],
      diet: null,
      locale: 'en',
      defaultLocale: 'en',
    });
    expect(vocabulary.allergens).toEqual([{ code: 'fish', name: 'fish' }]);
  });
});
