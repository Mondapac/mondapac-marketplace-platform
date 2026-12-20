import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import { err, Temporal } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import type { VocabularyOption } from '../domain/food-vocabulary';
import type { RateReservation } from '../domain/rate-limits';
import type { MarketDayCalendar } from './ports/description-writer';
import type { BarcodeLookupAnswer } from './ports/food-barcode';
import type { RateCounterRepository } from './ports/rate-counter.repository';
import {
  BARCODE_LOOKUP_TIMEOUT_MS,
  foodBarcodeStatus,
  lookUpFoodBarcode,
  type FoodBarcodeDependencies,
} from './food-barcode.flow';

// The barcode lookup end to end against a fake database, on both Market fixtures: only the checked
// GTIN leaves the platform; the seller comes from the context; the answer is a draft of codes of the
// caller's Market list with the source named; counters are per account, per seller and per Market
// (keys of the caller's Market only); and every off path ends cleanly (setting off, no User-Agent,
// acting-as, limits, a database that fails or times out).

const T0 = Temporal.Instant.from('2026-12-20T10:00:00Z');
const MIDNIGHT = Temporal.Instant.from('2026-12-20T14:00:00Z');
const SELLER = '01990000-0000-7000-8000-0000000000b1' as Id<'Seller'>;
const SELLER_ACCOUNT = '01990000-0000-7000-8000-0000000000c1' as Id<'Account'>;
const ADMIN = '01990000-0000-7000-8000-0000000000a1' as Id<'Account'>;
const SESSION = '01990000-0000-7000-8000-00000000ca11' as never;
const GTIN = '9300633603205';

const option = (code: string, position: number): VocabularyOption => ({
  code,
  labels: { en: code },
  active: true,
  position,
  mergedInto: null,
});
const OPTIONS = [option('peanut', 1), option('milk', 2), option('soy', 3)];
/** Another Market's list: `lupin` is listed there only. */
const OTHER_MARKET_OPTIONS = [option('lupin', 1), option('milk', 2)];

const PRODUCT = {
  allergens_tags: ['en:milk', 'en:soybeans', 'en:lupin'],
  traces_tags: ['en:peanuts'],
  ingredients_text_en: 'Sugar, milk solids, soy lecithin.',
  nutriments: { 'energy-kj_100g': 2140, sodium_100g: 0.095 },
  serving_quantity: 25,
};

describe.each(['AU', 'ZZ'] as const)('barcode lookup in market %s', (code) => {
  const market: MarketContext = testMarketContext(code, 'default');
  const zone = code === 'AU' ? 'Australia/Brisbane' : 'Etc/UTC';

  const sellerContext = (): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'seller',
        accountId: SELLER_ACCOUNT,
        sessionId: SESSION,
        sellerId: SELLER,
      }),
    );
  const adminContext = (): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: ADMIN,
        sessionId: SESSION,
        sellerId: null,
      }),
    );
  const actingAs = (): CallContext => {
    const base = sellerContext();
    return { ...base, actor: { ...base.actor, actingAs: { adminAccountId: ADMIN } } as never };
  };

  let lookups: { gtin: string; timeoutMs: number }[];
  let answer: BarcodeLookupAnswer | 'throws';
  let switchOn: boolean | 'throws';
  let configured: boolean;
  let counts: Map<string, number>;
  let preset: Map<string, number>;

  const calendar: MarketDayCalendar = {
    dayOf: () => '2026-12-20',
    nextMidnight: () => MIDNIGHT,
    zoneOf: () => zone,
  };
  const counters = {
    reserve: (
      _m: MarketContext,
      asked: readonly { limit: { kind: string }; keyHash: Uint8Array }[],
      now: Temporal.Instant,
    ): Promise<readonly RateReservation[]> =>
      Promise.resolve(
        asked.map((counter) => {
          const key = new TextDecoder().decode(counter.keyHash);
          const count = (counts.get(key) ?? preset.get(counter.limit.kind) ?? 0) + 1;
          counts.set(key, count);
          return { kind: counter.limit.kind, count, windowStartedAt: now } as RateReservation;
        }),
      ),
  } as unknown as RateCounterRepository;

  const deps = (): FoodBarcodeDependencies => ({
    unitOfWork: {
      run: <T, E>(_m: MarketContext, work: () => Promise<T | E>) => work(),
    } as never,
    counters,
    counterKeys: {
      keyOf: (m: MarketContext, kind: string, subject: string) =>
        new TextEncoder().encode(`${m.marketId}|${kind}|${subject}`),
    },
    clock: new FixedClock(T0),
    calendar,
    barcodeSwitch: {
      on: () =>
        switchOn === 'throws'
          ? Promise.reject(new Error('settings down'))
          : Promise.resolve(switchOn),
    },
    barcodeSource: {
      configured: () => configured,
      lookup: (gtin, timeoutMs) => {
        lookups.push({ gtin, timeoutMs });
        return answer === 'throws' ? Promise.reject(new Error('socket')) : Promise.resolve(answer);
      },
    },
    foodVocabulary: {
      publishedOptions: (m, codes) =>
        Promise.resolve(
          new Map(
            codes.includes('food-contains')
              ? [['food-contains', m.marketId === market.marketId ? OPTIONS : OTHER_MARKET_OPTIONS]]
              : [],
          ),
        ),
    },
  });

  beforeEach(() => {
    lookups = [];
    answer = { ok: true, product: PRODUCT };
    switchOn = true;
    configured = true;
    counts = new Map();
    preset = new Map();
  });

  const look = (context: CallContext = sellerContext(), gtin: unknown = GTIN) =>
    lookUpFoodBarcode(deps(), context, gtin);

  it("drafts the record in the caller's Market list, names the source, sends only the GTIN", async () => {
    const result = await look();
    expect(result).toEqual({
      ok: true,
      value: {
        contains: ['milk', 'soy'],
        mayContain: ['peanut'],
        ingredients: 'Sugar, milk solids, soy lecithin.',
        basis: 'per-100g',
        nutrition: {
          energy: 2140,
          protein: null,
          fatTotal: null,
          fatSaturated: null,
          carbohydrate: null,
          sugars: null,
          sodium: 95,
        },
        servingSize: 25,
        // lupin is listed only in the other Market.
        unmatchedAllergens: 1,
        source: {
          name: 'Open Food Facts',
          licence: 'ODbL-1.0',
          url: `https://world.openfoodfacts.org/product/${GTIN}`,
        },
      },
    });
    expect(lookups).toEqual([{ gtin: GTIN, timeoutMs: BARCODE_LOOKUP_TIMEOUT_MS }]);
    for (const key of counts.keys()) expect(key.startsWith(`${market.marketId}|`)).toBe(true);
  });

  it('counts per account, per seller and per Market, the Market only after the seller passed', async () => {
    await look();
    expect([...counts.keys()].sort()).toEqual(
      [
        `${market.marketId}|barcode.account.minute|${SELLER_ACCOUNT}`,
        `${market.marketId}|barcode.market.minute|market`,
        `${market.marketId}|barcode.seller.day|${SELLER}|2026-12-20`,
        `${market.marketId}|barcode.seller.minute|${SELLER}`,
      ].sort(),
    );
    counts = new Map();
    preset.set('barcode.seller.day', 100);
    expect(await look()).toEqual(
      err({ code: 'food-barcode.limit-reached', retryAfterSeconds: 4 * 3600, resetZone: zone }),
    );
    expect([...counts.keys()].some((key) => key.includes('market.minute'))).toBe(false);
    expect(lookups).toHaveLength(1);
  });

  it('stops at the Market minute ceiling and throttles a burst of an account or a seller', async () => {
    preset.set('barcode.market.minute', 6);
    expect(await look()).toEqual(err({ code: 'request.throttled', retryAfterSeconds: 60 }));
    preset = new Map([['barcode.account.minute', 4]]);
    expect(await look()).toEqual(err({ code: 'request.throttled', retryAfterSeconds: 60 }));
    // The seller's accounts together: a second account of the same seller is also stopped.
    preset = new Map([['barcode.seller.minute', 4]]);
    expect(await look()).toEqual(err({ code: 'request.throttled', retryAfterSeconds: 60 }));
    expect(lookups).toHaveLength(0);
  });

  it.each([
    ['the setting is off', () => (switchOn = false)],
    ['the setting cannot be read', () => (switchOn = 'throws')],
    ['the stack names no User-Agent', () => (configured = false)],
  ])('is off when %s, and never asks the database', async (_label, arrange) => {
    arrange();
    expect(await look()).toEqual(err({ code: 'food-barcode.off' }));
    expect(await foodBarcodeStatus(deps(), sellerContext())).toEqual({
      ok: true,
      value: { available: false, resetZone: zone },
    });
    expect(lookups).toHaveLength(0);
    expect(counts.size).toBe(0);
  });

  it('refuses a non-seller and an acting-as session; the status never offers it there', async () => {
    expect(await look(adminContext())).toEqual(err({ code: 'access.denied' }));
    expect(await look(actingAs())).toEqual(err({ code: 'access.acting-as-refused' }));
    expect(await foodBarcodeStatus(deps(), actingAs())).toEqual({
      ok: true,
      value: { available: false, resetZone: zone },
    });
    expect(await foodBarcodeStatus(deps(), sellerContext())).toEqual({
      ok: true,
      value: { available: true, resetZone: zone },
    });
    expect(lookups).toHaveLength(0);
  });

  it.each([null, 42, '9300633603208', '93006336032051', 'abc', '../9300633603205'])(
    'refuses %j as a GTIN before counting',
    async (gtin) => {
      expect(await look(sellerContext(), gtin)).toEqual(
        err({ code: 'validation.failed', fields: [{ path: 'gtin', code: 'format' }] }),
      );
      expect(counts.size).toBe(0);
    },
  );

  it.each([
    [{ ok: false, failure: 'not-found' } as const, 'food-barcode.not-found'],
    [{ ok: false, failure: 'not-configured' } as const, 'food-barcode.off'],
    [{ ok: false, failure: 'timeout' } as const, 'food-barcode.failed'],
    [{ ok: false, failure: 'unavailable' } as const, 'food-barcode.failed'],
    ['throws' as const, 'food-barcode.failed'],
    [{ ok: true, product: { allergens_tags: [] } } as const, 'food-barcode.not-found'],
  ])('answers %j as %s', async (given, code) => {
    answer = given;
    expect(await look()).toEqual(err({ code }));
  });
});
