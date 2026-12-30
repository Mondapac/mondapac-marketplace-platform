import { describe, expect, it } from 'vitest';
import { withOriginalFoodNames } from './food-names.ts';

const field = (code: string, labels: Record<string, string>) => ({
  code,
  required: false,
  options: [{ code: 'milk', labels }],
});
const labelsOf = (code: string, labels: Record<string, string>, defaultLocale = 'en') =>
  withOriginalFoodNames([field(code, labels)], defaultLocale)[0]!.options[0]!.labels;

describe('withOriginalFoodNames', () => {
  it.each(['food-diet', 'food-contains', 'food-may-contain'])(
    'puts the default-locale name behind every translated name of %s',
    (code) => {
      expect(labelsOf(code, { en: 'Milk', fa: 'شیر', de: 'Milk' })).toEqual({
        en: 'Milk',
        fa: 'شیر / Milk',
        de: 'Milk',
      });
    },
  );

  it('works for a default locale that is not English', () => {
    expect(labelsOf('food-contains', { ja: '牛乳', en: 'Milk' }, 'ja')).toEqual({
      ja: '牛乳',
      en: 'Milk / 牛乳',
    });
  });

  it('leaves the names of other fields and the field itself as they are', () => {
    const other = field('colour', { en: 'White', fa: 'سفید' });
    expect(withOriginalFoodNames([other], 'en')).toEqual([other]);
  });
});
