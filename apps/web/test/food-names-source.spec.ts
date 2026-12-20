import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as display from '../src/account/food-display-source.ts';
import * as vocabulary from '../src/account/food-vocabulary-source.ts';
import { loadFoodNames } from '../src/product/food-facts-source.ts';

// The food words of a page or the cart (DA4): names in the buyer's language, and the admin's
// warning texts only for the Market's default language (English; others use Translations).

vi.mock('../src/account/food-vocabulary-source.ts', () => ({ loadFoodVocabulary: vi.fn() }));
vi.mock('../src/account/food-display-source.ts', () => ({ readFoodTexts: vi.fn() }));

const words = vi.mocked(vocabulary.loadFoodVocabulary);
const texts = vi.mocked(display.readFoodTexts);
const TEXTS = { 'cart-footer': 'Read every label.' };

beforeEach(() => {
  words.mockReset();
  texts.mockReset();
  words.mockResolvedValue({
    locale: 'en',
    defaultLocale: 'en',
    allergens: [{ code: 'milk', name: 'Milk' }],
    diets: [],
    groups: [],
    computedDiets: [],
  } as never);
  texts.mockResolvedValue(TEXTS);
});

describe('loadFoodNames', () => {
  it('adds the texts for English, in any form the request carries it', async () => {
    for (const locale of ['en', 'en-AU', 'en-u-ca-gregory-nu-latn']) {
      expect((await loadFoodNames(locale)).texts, locale).toEqual(TEXTS);
    }
  });

  it('reads no texts for another language', async () => {
    for (const locale of ['fa', 'ar-u-ca-gregory-nu-latn', 'fr']) {
      expect((await loadFoodNames(locale)).texts, locale).toEqual({});
    }
    expect(texts).not.toHaveBeenCalled();
  });

  it('keeps the texts when the names cannot be read', async () => {
    words.mockResolvedValue(null);
    expect(await loadFoodNames('en')).toEqual({ allergens: {}, diets: {}, texts: TEXTS });
  });
});
