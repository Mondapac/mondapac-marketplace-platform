import { err } from '@mondapac/shared-kernel';
import type { MarketContext, Result } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../../../../../test/support/test-config';
import type { AuthorisationCheck } from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { VocabularyOption } from '../../domain/food-vocabulary';
import type { CatalogMarketPolicy } from '../ports/catalog-market-policy';
import type { FoodVocabularyReader } from '../ports/food-vocabulary.reader';
import { PublicFoodVocabularyQuery } from './public-food-vocabulary.use-case';

// catalog.public-food-vocabulary in memory, for both Market fixtures: the two attribute codes it
// reads, the locale fallback, and the unavailable answer when the unit fails.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const admitAll: AuthorisationCheck = { check: () => Promise.resolve({ allowed: true }) };
const gate = createUseCaseGate(markets, admitAll);

const opt = (code: string, position: number, labels: Record<string, string>): VocabularyOption => ({
  code,
  labels,
  active: true,
  position,
  mergedInto: null,
});

// Each fixture has its own default and supported locales, so the fallback is proved per Market.
const LOCALES = {
  AU: {
    default: 'en',
    supported: ['en', 'fa'],
    other: 'fa',
    otherName: 'شیر / Milk',
    defaultName: 'Milk',
  },
  ZZ: {
    default: 'ja',
    supported: ['ja', 'en'],
    other: 'en',
    otherName: 'Milk / 牛乳',
    defaultName: '牛乳',
  },
} as const;

describe.each(TEST_MARKETS)('catalog.public-food-vocabulary in market %s', (code) => {
  const words = LOCALES[code];
  const market: MarketContext = testMarketContext(code, 'default');
  const anonymous = testCallContext(market, 'anonymous', 'food-vocab-uc-abcdefgh');
  let failing: boolean;
  let asked: { market: string; codes: readonly string[] }[];
  let stored: Map<string, readonly VocabularyOption[]>;

  const unitOfWork = {
    run: <T, E>(_m: MarketContext, work: () => Promise<Result<T, E>>) =>
      failing ? Promise.resolve(err({ code: 'unit.failed' })) : work(),
  } as unknown as UnitOfWork;
  const foodVocabulary: FoodVocabularyReader = {
    publishedOptions: (target, codes) => {
      asked.push({ market: target.marketId, codes });
      return Promise.resolve(stored);
    },
  };
  const policy = {
    locales: () => ({ default: words.default, supported: [...words.supported] }),
  } as unknown as CatalogMarketPolicy;
  const query = new PublicFoodVocabularyQuery(gate, { unitOfWork, foodVocabulary, policy });

  beforeEach(() => {
    failing = false;
    asked = [];
    stored = new Map([
      ['food-contains', [opt('milk', 0, { en: 'Milk', fa: 'شیر', ja: '牛乳' })]],
      ['food-diet', [opt('vegetarian', 0, { en: 'Vegetarian' })]],
    ]);
  });

  it('reads food-contains and food-diet of the request Market and names them in the locale', async () => {
    const result = await query.execute(anonymous, { locale: words.other });

    expect(asked).toEqual([{ market: code, codes: ['food-contains', 'food-diet'] }]);
    expect(result).toEqual({
      ok: true,
      value: {
        locale: words.other,
        defaultLocale: words.default,
        allergens: [{ code: 'milk', name: words.otherName }],
        groups: [],
        diets: [{ code: 'vegetarian', name: 'Vegetarian' }],
        computedDiets: ['low-sugar', 'low-salt', 'low-carb'],
      },
    });
  });

  it('uses the default locale for an unsupported or missing locale', async () => {
    const unsupported = await query.execute(anonymous, { locale: 'de' });
    const none = await query.execute(anonymous, {});

    if (!unsupported.ok || !none.ok) throw new Error('refused');
    expect(unsupported.value.locale).toBe(words.default);
    expect(unsupported.value.defaultLocale).toBe(words.default);
    expect(unsupported.value.allergens).toEqual([{ code: 'milk', name: words.defaultName }]);
    expect(none.value.locale).toBe(words.default);
  });

  it('answers empty lists when the Market has no food attributes', async () => {
    stored = new Map();

    const result = await query.execute(anonymous, {});

    if (!result.ok) throw new Error(result.error.code);
    expect(result.value.allergens).toEqual([]);
    expect(result.value.diets).toEqual([]);
  });

  it('is unavailable when the unit fails', async () => {
    failing = true;

    const result = await query.execute(anonymous, {});

    expect(result).toEqual({ ok: false, error: { code: 'catalog.food-vocabulary-unavailable' } });
  });
});
