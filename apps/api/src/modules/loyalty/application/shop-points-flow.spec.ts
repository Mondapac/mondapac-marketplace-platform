import { ok, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { FakeStepUp } from '../../../../test/support/promotions-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { ClosedShopPointsGate } from '../infrastructure/closed-shop-points-gate';
import { FakeTaxTopics } from '../../../../test/support/fake-tax-topics';
import { ConfigLoyaltyPolicy } from '../infrastructure/config-loyalty-policy';
import type { ShopPointsSettings } from './ports/loyalty-policy';
import type { ShopPointsDependencies } from './shop-points-dependencies';
import { InMemoryPrograms } from './testing/in-memory-programs';
import { InMemoryShopPoints } from './testing/in-memory-shop-points';
import { SetOwnShopPoints } from './use-cases/set-own-shop-points.use-case';
import { SetShopPointsPrice } from './use-cases/set-shop-points-price.use-case';
import { ViewOwnShopPoints } from './use-cases/view-own-shop-points.use-case';
import { ViewShopPointsPrice } from './use-cases/view-shop-points-price.use-case';

// The price of the extra points and what a shop sets of its own, over fakes, in both Market fixtures
// (marketing PR 6.8).

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2027-03-01T09:00:00Z');
const PRODUCT = '01990000-0000-7000-8000-00000000d001';
const OTHER = '01990000-0000-7000-8000-00000000d002';

it('ships with a gate that no setting opens', async () => {
  expect(await new ClosedShopPointsGate().open()).toBeNull();
});

describe.each(['AU', 'ZZ'])('the extra points of shops in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const { defaultCurrency: currency } = markets.get(market.marketId);
  // 5 points for a dollar or 3 for a yen, each at one hundredth or one tenth of it.
  const [most, start, dearer, highest] =
    code === 'AU' ? ([5, 100, 150, 1000] as const) : ([3, 10, 15, 16] as const);
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const actor = (population: 'admin' | 'customer' | 'seller', sellerId: Id<'Seller'> | null) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: '01990000-0000-7000-8000-00000000a001' as Id<'Account'>,
        sessionId: '01990000-0000-7000-8000-00000000a002' as Id<'Session'>,
        sellerId,
      }),
    );
  const admin = actor('admin', null);
  const shop = actor('seller', '01990000-0000-7000-8000-0000000005e1' as Id<'Seller'>);
  const otherShop = actor('seller', '01990000-0000-7000-8000-0000000005e2' as Id<'Seller'>);

  let clock: FixedClock;
  let stepUp: FakeStepUp;
  let shopPoints: InMemoryShopPoints;
  let audited: AuditEntry[];
  let settings: ShopPointsSettings | null;
  let answers: { taxRateBps: number } | null;
  let taxConfirmed: boolean | 'fault';
  let deps: ShopPointsDependencies;

  beforeEach(() => {
    clock = new FixedClock(T0);
    stepUp = new FakeStepUp(() => clock.now());
    shopPoints = new InMemoryShopPoints();
    audited = [];
    settings = { enabled: true, maxPerMajor: most, startPricePer100: BigInt(start), currency };
    answers = { taxRateBps: 1000 };
    taxConfirmed = true;
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      shopPoints,
      programs: new InMemoryPrograms(),
      policy: {
        settings: () => ({ enabled: true, timeZone: 'UTC' }),
        taxConfirmed: () =>
          taxConfirmed === 'fault'
            ? Promise.reject(new Error('tax topics: tax.unavailable'))
            : Promise.resolve(taxConfirmed),
        shopPoints: () => settings,
      },
      shopGate: { open: () => Promise.resolve(answers) },
      stepUp,
      audit: {
        record: (_context, entry) => {
          audited.push(entry);
          return Promise.resolve();
        },
      },
      clock,
    };
  });

  const price = (pricePer100Minor: unknown, over: object = {}) => {
    stepUp.fresh = true;
    return new SetShopPointsPrice(gate, deps).execute(admin, {
      pricePer100Minor,
      expectedVersion: shopPoints.prices.length,
      ...over,
    });
  };
  const own = (context: CallContext = shop) =>
    new ViewOwnShopPoints(gate, deps).execute(context, undefined);
  const set = (over: object = {}, context: CallContext = shop) =>
    new SetOwnShopPoints(gate, deps).execute(context, {
      perMajor: 2,
      productIds: null,
      pricePer100Minor: start,
      expectedVersion: shopPoints.allTerms.length,
      ...over,
    });
  const refused = (errorCode: string) => ({ ok: false, error: { code: errorCode } });

  it('starts at the price of the Market; an admin sets another one with a fresh code', async () => {
    const view = () => new ViewShopPointsPrice(gate, deps).execute(admin, undefined);
    expect(await view()).toEqual(
      ok({
        version: 0,
        pricePer100: BigInt(start),
        currency,
        open: true,
        maxPricePer100: BigInt(highest),
        worthPer100: null,
      }),
    );
    expect(await price(dearer)).toEqual(ok({ version: 1, pricePer100: BigInt(dearer), currency }));
    expect(await view()).toMatchObject({ value: { version: 1, pricePer100: BigInt(dearer) } });
    expect(await price(start, { expectedVersion: 0 })).toEqual(
      refused('loyalty.shop-points-changed'),
    );
    stepUp.fresh = false;
    expect(
      await new SetShopPointsPrice(gate, deps).execute(admin, {
        pricePer100Minor: start,
        expectedVersion: 1,
      }),
    ).toMatchObject({ ok: false });
    for (const wrong of [0, 1.5, highest + 1, '100', null]) {
      expect(await price(wrong)).toMatchObject(refused('validation.failed'));
    }
    expect([shopPoints.prices.length, audited.length]).toEqual([1, 1]);
  });

  it('keeps for a shop the price it agreed to, until it saves again', async () => {
    expect(await own()).toMatchObject({
      value: {
        open: true,
        maxPerMajor: most,
        taxRateBps: 1000,
        terms: null,
        price: { version: 0 },
      },
    });
    expect(await set()).toMatchObject({
      value: { version: 1, perMajor: 2, pricePer100: BigInt(start) },
    });
    await price(dearer);
    expect(await own()).toMatchObject({
      value: { price: { pricePer100: BigInt(dearer) }, terms: { pricePer100: BigInt(start) } },
    });
    // The price it still has on its screen is not the one of now.
    expect(await set({ perMajor: 3 })).toEqual(refused('loyalty.shop-points-changed'));
    expect(await set({ perMajor: 3, pricePer100Minor: dearer })).toMatchObject({
      value: { version: 2, pricePer100: BigInt(dearer) },
    });
    expect(await own(otherShop)).toMatchObject({ value: { terms: null } });
  });

  it('writes nothing for the same again, and refuses a save over a newer one', async () => {
    await set({ productIds: [OTHER, PRODUCT, OTHER] });
    expect(shopPoints.allTerms[0]!.productIds).toEqual([PRODUCT, OTHER]);
    expect(await set({ productIds: [PRODUCT, OTHER] })).toMatchObject({ value: { version: 1 } });
    expect([shopPoints.allTerms.length, audited.length]).toEqual([1, 1]);
    expect(await set({ perMajor: 1, expectedVersion: 0 })).toEqual(
      refused('loyalty.shop-points-changed'),
    );
  });

  it('never costs a shop more than half of its goods, also after its Market raised the most', async () => {
    expect(await price(highest)).toMatchObject({ ok: true });
    settings = { ...settings!, maxPerMajor: 10 };
    expect(await set({ perMajor: 10, pricePer100Minor: highest })).toMatchObject(
      refused('validation.failed'),
    );
    expect(await set({ perMajor: most, pricePer100Minor: highest })).toMatchObject({ ok: true });
  });

  it.each([
    ['too many points', { perMajor: 6 }],
    ['half a point', { perMajor: 1.5 }],
    ['no product', { productIds: [] }],
    ['too many products', { productIds: Array.from({ length: 51 }, () => PRODUCT) }],
    ['what is not a product', { productIds: ['x'] }],
    ['no price', { pricePer100Minor: undefined }],
  ])('refuses %s', async (_name, over) => {
    expect(await set(over)).toMatchObject(refused('validation.failed'));
    expect(shopPoints.allTerms).toEqual([]);
  });

  it('only turns off while it is closed', async () => {
    await set();
    answers = null;
    expect(await set({ perMajor: 3 })).toEqual(refused('loyalty.shop-points-closed'));
    expect(await own()).toMatchObject({ value: { open: false, taxRateBps: null } });
    expect(await set({ perMajor: 0 })).toMatchObject({ value: { version: 2, perMajor: 0 } });
    settings = null;
    expect(await own()).toEqual(refused('loyalty.unavailable'));
  });

  it.each([false, 'fault'] as const)(
    'is closed for a request while the tax answer on points is %s',
    async (answer) => {
      await set();
      taxConfirmed = answer;
      expect(await set({ perMajor: 3 })).toEqual(refused('loyalty.shop-points-closed'));
      expect(await own()).toMatchObject({ value: { open: false, taxRateBps: null } });
      expect(await new ViewShopPointsPrice(gate, deps).execute(admin, undefined)).toMatchObject({
        value: { open: false },
      });
    },
  );

  it('is not for a buyer, nor the price for a shop or the shop for an admin', async () => {
    const buyer = actor('customer', null);
    for (const context of [buyer, admin]) {
      expect(await own(context)).toMatchObject(refused('access.denied'));
      expect(await set({}, context)).toMatchObject(refused('access.denied'));
    }
    for (const context of [buyer, shop]) {
      expect(await new ViewShopPointsPrice(gate, deps).execute(context, undefined)).toMatchObject(
        refused('access.denied'),
      );
    }
  });

  it('is off in the Market config of AU and on in the fixture', () => {
    expect(new ConfigLoyaltyPolicy(markets, new FakeTaxTopics()).shopPoints(market)).toMatchObject({
      enabled: code === 'ZZ',
      startPricePer100: BigInt(start),
      currency,
    });
  });
});
