import { err, ok } from '@mondapac/shared-kernel';
import type { AttributeValues, Id, MarketContext, Result } from '@mondapac/shared-kernel';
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
import type {
  DietFactsReader,
  DietFactsSource,
  FoodBuyerDisplayReader,
  FoodThresholdsReader,
  HandledAllergensReader,
} from '../ports/diet-facts';
import type { DietReviewSampler } from '../ports/diet-review';
import { PublicFoodFactsQuery } from './public-food-facts.use-case';

// catalog.public-food-facts in memory, for both Market fixtures (DA4): the buyer display switch
// first, restrictive facts under review, permissive ones after, one panel per product, and fail
// closed on the shop level.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const admitAll: AuthorisationCheck = { check: () => Promise.resolve({ allowed: true }) };
const gate = createUseCaseGate(markets, admitAll);

const OFFER_A = '01940000-0000-7000-8000-00000000000a' as Id<'Offer'>;
const OFFER_B = '01940000-0000-7000-8000-00000000000b' as Id<'Offer'>;
const OFFER_C = '01940000-0000-7000-8000-00000000000c' as Id<'Offer'>;
const PRODUCT = '01940000-0000-7000-8000-0000000000a1' as Id<'Product'>;
const PLAIN = '01940000-0000-7000-8000-0000000000a2' as Id<'Product'>;
const SELLER_1 = '01940000-0000-7000-8000-0000000000b1' as Id<'Seller'>;
const SELLER_2 = '01940000-0000-7000-8000-0000000000b2' as Id<'Seller'>;

const CHICKEN: AttributeValues = {
  'food-contains': ['milk'],
  'food-may-contain': ['egg'],
  'food-allergen-statement-complete': true,
  'food-diet': ['vegetarian'],
  'food-nutrition-basis': 'per-100g',
  'food-energy': '790',
  'food-sugars': '0.5',
  'food-serving-size': '150',
  'food-ingredients': 'Chicken',
};

describe.each(TEST_MARKETS)('catalog.public-food-facts in market %s', (code) => {
  const market: MarketContext = testMarketContext(code, 'default');
  const anonymous = testCallContext(market, 'anonymous', 'food-facts-uc-abcdefgh');
  let shown: boolean;
  let handled: ReadonlyMap<Id<'Seller'>, readonly string[]> | 'unavailable';
  let decision: 'approved' | 'rejected' | null;
  let sourcesAsked: number;
  let sources: DietFactsSource[];

  const unitOfWork = {
    run: <T, E>(_m: MarketContext, work: () => Promise<Result<T, E>>) => work(),
  } as unknown as UnitOfWork;
  const dietFactsReader: DietFactsReader = {
    sources: (_m, ids) => {
      sourcesAsked += 1;
      if (sourcesThrow) return Promise.reject(new Error('db'));
      return Promise.resolve(sources.filter((one) => ids.includes(one.offerId)));
    },
    reviewStates: (_m, asked) =>
      Promise.resolve(
        asked.map((one) => ({ ...one, openRow: decision === null, latestDecision: decision })),
      ),
    offeredAllergens: () => Promise.resolve(['peanut', 'milk', 'egg', 'sesame']),
  };
  const dietSampler: DietReviewSampler = { bucketOf: () => 9_999 };
  const handledAllergens: HandledAllergensReader = { of: () => Promise.resolve(handled) };
  const foodThresholds: FoodThresholdsReader = {
    thresholds: () => Promise.resolve({ lowSugarMax: 5, lowSaltMax: 120, lowCarbMax: 5 }),
  };
  let displayThrows: boolean;
  let sourcesThrow: boolean;
  const foodBuyerDisplay: FoodBuyerDisplayReader = {
    shown: () => (displayThrows ? Promise.reject(new Error('down')) : Promise.resolve(shown)),
  };
  const query = new PublicFoodFactsQuery(gate, {
    unitOfWork,
    dietFactsReader,
    dietSampler,
    handledAllergens,
    foodThresholds,
    foodBuyerDisplay,
  });
  const run = (offerIds: readonly string[]) => query.execute(anonymous, { offerIds });

  beforeEach(() => {
    shown = true;
    displayThrows = false;
    sourcesThrow = false;
    handled = new Map([[SELLER_2, ['sesame']]]);
    decision = 'approved';
    sourcesAsked = 0;
    sources = [
      {
        offerId: OFFER_A,
        productId: PRODUCT,
        sellerId: SELLER_1,
        handling: 'SEALED_ORIGINAL',
        attributeValues: CHICKEN,
      },
      {
        offerId: OFFER_B,
        productId: PRODUCT,
        sellerId: SELLER_2,
        handling: null,
        attributeValues: CHICKEN,
      },
      {
        offerId: OFFER_C,
        productId: PLAIN,
        sellerId: SELLER_1,
        handling: null,
        attributeValues: {},
      },
    ];
  });

  it('answers shown false and reads nothing while the switch is off', async () => {
    shown = false;
    expect(await run([OFFER_A])).toEqual(ok({ shown: false }));
    expect(sourcesAsked).toBe(0);
  });

  it('answers each Offer its facts (shop level only when handled on site) and one panel per product', async () => {
    const result = await run([OFFER_A, OFFER_B, OFFER_C]);
    expect(result).toEqual(
      ok({
        shown: true,
        offers: [
          {
            offerId: OFFER_A,
            productId: PRODUCT,
            facts: {
              recorded: true,
              reviewed: true,
              contains: ['milk'],
              mayContain: ['egg'],
              statementComplete: true,
              freeFrom: ['peanut', 'sesame'],
              diets: ['vegetarian', 'low-sugar'],
            },
          },
          {
            offerId: OFFER_B,
            productId: PRODUCT,
            facts: {
              recorded: true,
              reviewed: true,
              contains: ['milk'],
              mayContain: ['egg', 'sesame'],
              statementComplete: true,
              freeFrom: ['peanut'],
              diets: ['vegetarian', 'low-sugar'],
            },
          },
          { offerId: OFFER_C, productId: PLAIN, facts: { recorded: false } },
        ],
        products: [
          {
            productId: PRODUCT,
            panel: {
              basis: 'per-100g',
              servingSize: 150,
              nutrition: { energy: 790, sugars: 0.5 },
              ingredients: 'Chicken',
            },
          },
        ],
      }),
    );
  });

  it('shows restrictive facts under review and hides the permissive ones', async () => {
    decision = null;
    const result = await run([OFFER_A]);
    expect(result.ok && result.value.shown && result.value.offers[0]?.facts).toEqual({
      recorded: true,
      reviewed: false,
      contains: ['milk'],
      mayContain: ['egg'],
      statementComplete: false,
      freeFrom: [],
      diets: [],
    });
  });

  it('fails closed when the shop level cannot be read', async () => {
    handled = 'unavailable';
    expect(await run([OFFER_B])).toEqual(err({ code: 'catalog.unavailable' }));
  });

  it('refuses more than 50 Offers and a malformed id before any read', async () => {
    const many = Array.from({ length: 51 }, () => OFFER_A);
    expect(await run(many)).toEqual(err({ code: 'batch.too-large' }));
    expect(await run(['nope'])).toEqual(
      err({ code: 'validation.failed', fields: [{ path: 'offerIds', code: 'format' }] }),
    );
    expect(sourcesAsked).toBe(0);
  });

  it('answers shown false when the switch read throws', async () => {
    displayThrows = true;
    expect(await run([OFFER_A])).toEqual(ok({ shown: false }));
    expect(sourcesAsked).toBe(0);
  });

  it('fails closed when the catalogue read throws', async () => {
    sourcesThrow = true;
    expect(await run([OFFER_A])).toEqual(err({ code: 'catalog.unavailable' }));
  });

  it('leaves out an unknown or unpublished Offer, and gives an allergens-only product no panel', async () => {
    const UNKNOWN = '01940000-0000-7000-8000-0000000000ff';
    sources = [
      {
        offerId: OFFER_C,
        productId: PLAIN,
        sellerId: SELLER_1,
        handling: null,
        attributeValues: { 'food-contains': ['milk'] },
      },
    ];
    const result = await run([OFFER_C, UNKNOWN]);
    expect(
      result.ok && result.value.shown && result.value.offers.map((one) => one.offerId),
    ).toEqual([OFFER_C]);
    expect(result.ok && result.value.shown && result.value.offers[0]?.facts).toMatchObject({
      recorded: true,
      contains: ['milk'],
    });
    expect(result.ok && result.value.shown && result.value.products).toEqual([]);
  });

  it('refuses a malformed id even while the switch is off', async () => {
    shown = false;
    expect(await run(['nope'])).toEqual(
      err({ code: 'validation.failed', fields: [{ path: 'offerIds', code: 'format' }] }),
    );
  });
});
