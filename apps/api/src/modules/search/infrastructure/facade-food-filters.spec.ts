import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import type { CatalogFiltersFacade, FoodVocabulary } from '../../catalog';
import type { SettingsFacade } from '../../settings';
import { FacadeFoodFilters } from './facade-food-filters';

// The food filters follow the buyer display switch and catalog's food vocabulary (DA2 part 3b).

const context = {} as CallContext;
const settingsOf = (buyerDisplay: boolean): SettingsFacade =>
  ({
    foodDataSettings: () => Promise.resolve({ buyerDisplay, freeFromCoveragePercent: 50 }),
  }) as unknown as SettingsFacade;
const vocabulary: FoodVocabulary = {
  locale: 'en-AU',
  defaultLocale: 'en-AU',
  allergens: [
    { code: 'peanut', name: 'Peanut' },
    { code: 'milk', name: 'Milk' },
  ],
  groups: [],
  diets: [{ code: 'vegetarian', name: 'Vegetarian' }],
  computedDiets: ['low-sugar'],
};
const catalogOf = (answer: (...args: never[]) => Promise<unknown>): CatalogFiltersFacade =>
  ({ foodVocabulary: answer }) as unknown as CatalogFiltersFacade;

describe('FacadeFoodFilters', () => {
  it('is off while the buyer display switch is off, without asking catalog', async () => {
    let asked = false;
    const source = new FacadeFoodFilters(
      settingsOf(false),
      catalogOf(() => {
        asked = true;
        return Promise.resolve(ok(vocabulary));
      }),
    );
    expect(await source.foodFilters(context, 'en-AU')).toEqual({ state: 'off' });
    expect(asked).toBe(false);
  });

  it('builds Diet (declared, then computed by code) and Free from in the Market order', async () => {
    const source = new FacadeFoodFilters(
      settingsOf(true),
      catalogOf(() => Promise.resolve(ok(vocabulary))),
    );
    expect(await source.foodFilters(context, 'en-AU')).toEqual({
      state: 'on',
      set: {
        freeFromCoveragePercent: 50,
        definitions: [
          {
            code: 'food-diet',
            name: 'Diet',
            kind: 'choice',
            options: [
              { code: 'vegetarian', label: 'Vegetarian' },
              { code: 'low-sugar', label: 'low-sugar' },
            ],
            redirects: {},
          },
          {
            code: 'food-free-from',
            name: 'Free from',
            kind: 'choice',
            options: [
              { code: 'peanut', label: 'Peanut' },
              { code: 'milk', label: 'Milk' },
            ],
            redirects: {},
          },
        ],
      },
    });
  });

  it('asks the vocabulary in the listing locale (ZZ: ja) and keeps the localized option labels', async () => {
    const asked: string[] = [];
    const source = new FacadeFoodFilters(
      settingsOf(true),
      catalogOf(((_c: CallContext, locale: string) => {
        asked.push(locale);
        return Promise.resolve(
          ok({ ...vocabulary, locale: 'ja', allergens: [{ code: 'milk', name: '乳' }] }),
        );
      }) as never),
    );
    const answer = await source.foodFilters(context, 'ja');
    expect(asked).toEqual(['ja']);
    expect(answer).toMatchObject({
      state: 'on',
      set: { definitions: [{ code: 'food-diet' }, { options: [{ code: 'milk', label: '乳' }] }] },
    });
  });

  it('is null when the vocabulary is refused or fails', async () => {
    const refused = new FacadeFoodFilters(
      settingsOf(true),
      catalogOf(() => Promise.resolve(err({ code: 'catalog.food-vocabulary-unavailable' }))),
    );
    const thrown = new FacadeFoodFilters(
      settingsOf(true),
      catalogOf(() => Promise.reject(new Error('down'))),
    );
    expect(await refused.foodFilters(context, 'en-AU')).toBeNull();
    expect(await thrown.foodFilters(context, 'en-AU')).toBeNull();
  });
});
