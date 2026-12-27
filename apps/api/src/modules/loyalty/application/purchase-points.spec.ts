import { minorUnitExponent, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { UuidV7IdGenerator } from '../../../platform/ids/uuid-v7-id-generator';
import type { ActivityTerms, ActivityWay } from '../domain/activities';
import type { ShopPointsTerms } from '../domain/shop-points';
import { ConfigLoyaltyPolicy } from '../infrastructure/config-loyalty-policy';
import type { PurchasePointsDependencies } from './loyalty-dependencies';
import type {
  LoyaltyPolicy,
  LoyaltySettings,
  ShopPointsPolicy,
  ShopPointsSettings,
} from './ports/loyalty-policy';
import type {
  Purchase,
  PurchaseHistory,
  PurchasePart,
  PurchasePeers,
  Release,
  ShopChargeRequest,
} from './ports/purchase-peers';
import { InMemoryCorrections } from './testing/in-memory-corrections';
import { InMemoryActivities } from './testing/in-memory-activities';
import { InMemoryPoints } from './testing/in-memory-points';
import { forgetBuyer } from './points-ledger';
import { InMemoryRedemptions } from './testing/in-memory-redemptions';
import { InMemoryShopPoints } from './testing/in-memory-shop-points';
import { EarnOrderPoints } from './use-cases/earn-order-points.use-case';
import { SettleDuePoints } from './use-cases/settle-due-points.use-case';
import { SettleOrderPoints } from './use-cases/settle-order-points.use-case';
import { SweepPoints } from './use-cases/sweep-points.use-case';
import { FakeTaxTopics } from '../../../../test/support/fake-tax-topics';

// The points of a purchase from the paid order to the end of its refund window, over fakes of the
// other modules, in both Market fixtures (marketing PR 6.1).

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
const T0 = Temporal.Instant.from('2027-03-01T09:00:00Z');
const days = (n: number) => T0.add({ hours: 24 * n });
let last = 0;
const id = <K extends string>(): Id<K> => {
  const parsed = parseId<K>(
    `01990000-0000-7000-8000-${(last += 1).toString(16).padStart(12, '0')}`,
  );
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value;
};
const [GOLD, BUYER, SHOP, OWN_SHOP] = [
  id<'MembershipPlan'>(),
  id<'Account'>(),
  id<'Seller'>(),
  id<'Seller'>(),
];

it('is off in the real Market and waits for its tax answer; the fixture has both', () => {
  const policy = new ConfigLoyaltyPolicy(markets, new FakeTaxTopics());
  expect(policy.settings(testMarketContext('AU', 'default'))).toEqual({
    enabled: false,
    timeZone: markets.get(testMarketContext('AU', 'default').marketId).timezone,
  });
  expect(policy.settings(testMarketContext('ZZ', 'default'))).toEqual({
    enabled: true,
    timeZone: markets.get(testMarketContext('ZZ', 'default').marketId).timezone,
  });
});

describe.each(['AU', 'ZZ'])('the points of a purchase in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const { defaultCurrency: currency, timezone: timeZone } = markets.get(market.marketId);
  /** Whole units of the Market's currency. */
  const money = (major: number) => BigInt(major) * 10n ** BigInt(minorUnitExponent(currency));
  const system = testCallContext(market, 'system', 'points-of-purchase-1');

  let clock: FixedClock;
  let points: InMemoryPoints;
  let activities: InMemoryActivities;
  let settings: LoyaltySettings;
  let taxConfirmed: boolean | 'fault';
  let orders: Map<string, Purchase>;
  let releases: Map<string, Release>;
  let plan: Awaited<ReturnType<PurchasePeers['planAt']>> | 'unknown';
  let erased: boolean;
  /** What the buyer kept of the orders before, and the main categories of the Offers. */
  let before: PurchaseHistory['before'];
  let categories: Map<Id<'Offer'>, Id<'Category'>>;
  let complete: boolean;
  let returned: boolean;
  let refunded: Id<'SellerOrder'>[];
  let lost: Id<'SellerOrder'>[];
  /** The extra points of shops: what they set, the tax answers, and what reached their ledger. */
  let shopPoints: InMemoryShopPoints;
  let shopSettings: ShopPointsSettings | null;
  let taxAnswers: { taxRateBps: number } | null;
  let products: Map<Id<'Offer'>, Id<'Product'>>;
  let charged: ShopChargeRequest[];
  let payoutsDown: boolean;
  let deps: PurchasePointsDependencies;

  beforeEach(() => {
    clock = new FixedClock(T0);
    shopPoints = new InMemoryShopPoints();
    shopSettings = { enabled: true, maxPerMajor: 5, startPricePer100: 100n, currency };
    taxAnswers = { taxRateBps: 1000 };
    products = new Map();
    charged = [];
    payoutsDown = false;
    points = new InMemoryPoints();
    activities = new InMemoryActivities();
    before = [];
    categories = new Map();
    [complete, returned] = [false, false];
    points.programs = [
      {
        version: 1,
        currency,
        effectiveFrom: days(-30),
        rows: [
          { fromMinor: 0n, on: true, base: 100, plans: new Map([[GOLD, 200]]) },
          { fromMinor: money(100), on: true, base: 150, plans: new Map([[GOLD, 300]]) },
        ],
        activities: null,
      },
    ];
    settings = { enabled: true, timeZone };
    taxConfirmed = true;
    orders = new Map();
    releases = new Map();
    plan = null;
    erased = false;
    refunded = [];
    lost = [];
    const page = <K extends string>(ids: Id<K>[], after: string | null) => {
      // One id a page, so every caller has to follow `next`.
      const at = after === null ? 0 : ids.findIndex((entry) => entry === after) + 1;
      const next = at + 1 < ids.length ? ids[at]! : null;
      return Promise.resolve({ ids: ids.slice(at, at + 1), next });
    };
    const peers: PurchasePeers = {
      purchase: (_c, orderId) => {
        const order = orders.get(orderId);
        return order === undefined
          ? Promise.reject(new Error('ordering is down'))
          : Promise.resolve(order);
      },
      history: (_c, orderId) =>
        Promise.resolve({
          // The Offer of a part has the id of the part here.
          parts: orders.get(orderId)!.parts.map(({ sellerOrderId, sellerId }) => ({
            sellerOrderId,
            sellerId,
            offerIds: [sellerOrderId as string as Id<'Offer'>],
          })),
          before,
        }),
      mainCategories: () => Promise.resolve(categories),
      accountComplete: () => Promise.resolve(complete),
      accountReturned: () => Promise.resolve(returned),
      release: (_c, part) =>
        Promise.resolve(
          releases.get(part) ?? { eligibleAt: null, onHold: false, disputeLost: false },
        ),
      accountExists: () => Promise.resolve(!erased),
      ownShops: (_c, _a, sellers) => Promise.resolve(sellers.filter((s) => s === OWN_SHOP)),
      planAt: () =>
        plan === 'unknown' ? Promise.reject(new Error('not reviewed yet')) : Promise.resolve(plan),
      orders: (_c, _w, after) => page([...orders.keys()] as Id<'Order'>[], after),
      refunded: (_c, _w, after) => page(refunded, after),
      lostSince: () => Promise.resolve(lost),
      productsOf: () => Promise.resolve(products),
      chargeShop: (_c, charge) => {
        if (payoutsDown) return Promise.reject(new Error('commission-payouts is down'));
        // As the ledger of the shop: once per charge.
        if (!charged.some(({ chargeId }) => chargeId === charge.chargeId)) charged.push(charge);
        return Promise.resolve();
      },
    };
    const policy: LoyaltyPolicy & ShopPointsPolicy = {
      settings: () => settings,
      taxConfirmed: () =>
        taxConfirmed === 'fault'
          ? Promise.reject(new Error('tax topics: tax.unavailable'))
          : Promise.resolve(taxConfirmed),
      shopPoints: () => shopSettings,
    };
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      points,
      activities,
      ids: new UuidV7IdGenerator(clock),
      clock,
      policy,
      peers,
      shopPoints,
      shopGate: { open: () => Promise.resolve(taxAnswers) },
    };
  });

  const part = (goods: number | null, over: Partial<PurchasePart> = {}): PurchasePart => ({
    sellerOrderId: id<'SellerOrder'>(),
    sellerId: SHOP,
    goods: goods === null ? null : money(goods),
    total: money(goods ?? 0),
    credit: 0n,
    refundedGoods: 0n,
    refundPending: false,
    lines: [],
    ...over,
  });
  const order = (...parts: PurchasePart[]): Purchase => {
    const placed = { orderId: id<'Order'>(), accountId: BUYER, currency, placedAt: T0, parts };
    orders.set(placed.orderId, placed);
    return placed;
  };
  /** Changes the only part of an order. */
  const change = (placed: Purchase, over: Partial<PurchasePart>) =>
    orders.set(placed.orderId, { ...placed, parts: [{ ...placed.parts[0]!, ...over }] });
  const release = (placed: Purchase, over: Partial<Release>) =>
    releases.set(placed.parts[0]!.sellerOrderId, {
      eligibleAt: days(7),
      onHold: false,
      disputeLost: false,
      ...over,
    });
  const earn = (placed: Purchase, context: CallContext = system) =>
    new EarnOrderPoints(gate, deps).execute(context, { orderId: placed.orderId });
  const settle = (placed: Purchase) =>
    new SettleOrderPoints(gate, deps).execute(system, {
      sellerOrderId: placed.parts[0]!.sellerOrderId,
    });
  const settleDue = () => new SettleDuePoints(gate, deps).execute(system, {});
  const sweep = () => new SweepPoints(gate, deps).execute(system, {});
  const balance = () => {
    const { pending, available } = points.accounts.get(BUYER) ?? { pending: 0n, available: 0n };
    return [Number(pending), Number(available)];
  };
  const outcome = (value: string) => ({ ok: true, value: { outcome: value } });

  it('gives pending points at the rate of the whole order and the plan of the day, once', async () => {
    plan = { id: GOLD, key: 'gold' };
    const placed = order(part(80), part(40)); // 120 in all: the second row, 3 a unit for Gold
    expect(await earn(placed)).toEqual(outcome('given'));
    expect(await earn(placed)).toEqual(outcome('decided-before'));
    expect(balance()).toEqual([360, 0]);
    expect(points.parts.get(placed.parts[1]!.sellerOrderId)).toMatchObject({
      given: 120n,
      rate: 300,
      programVersion: 1,
      plan: { id: GOLD, key: 'gold' },
      state: 'WAITING',
    });
  });

  it('gives none for what store credit paid, nor for a part from the own shop of the buyer', async () => {
    const mine = part(60, { sellerId: OWN_SHOP });
    const placed = order(part(80, { credit: money(20) }), mine);
    expect(await earn(placed)).toEqual(outcome('given'));
    // The first row: the 60 of the own shop do not lift the order over 100 either.
    expect(balance()).toEqual([60, 0]);
    expect(points.parts.has(mine.sellerOrderId)).toBe(false);
  });

  it.each([
    ['PROGRAM_OFF', () => (settings = { ...settings, enabled: false })],
    ['TAX_NOT_CONFIRMED', () => (taxConfirmed = false)],
    ['NO_RATES', () => (points.programs = [])],
    ['CURRENCY_DIFFERS', () => (points.programs = [{ ...points.programs[0]!, currency: 'EUR' }])],
    ['ACCOUNT_GONE', () => (erased = true)],
  ])('remembers %s as nothing, also when that changes later', async (reason, arrange) => {
    const before = { settings, programs: points.programs };
    const placed = order(part(80));
    arrange();
    expect(await earn(placed)).toEqual(outcome('nothing'));
    expect(points.decisions.get(placed.orderId)).toEqual({ outcome: 'NOTHING', reason });
    ({ settings } = before);
    taxConfirmed = true;
    points.programs = before.programs;
    erased = false;
    await sweep();
    expect(await earn(placed)).toEqual(outcome('decided-before'));
    expect(points.entries).toEqual([]);
  });

  it('gives nothing for the own shop alone, an amount that is not known, or under one point', async () => {
    const reasonOf = async (placed: Purchase) => {
      expect(await earn(placed)).toEqual(outcome('nothing'));
      return points.decisions.get(placed.orderId);
    };
    expect(await reasonOf(order(part(80, { sellerId: OWN_SHOP })))).toMatchObject({
      reason: 'OWN_SHOP',
    });
    expect(await reasonOf(order(part(80), part(null)))).toMatchObject({ reason: 'AMOUNT_UNKNOWN' });
    expect(await reasonOf(order(part(0)))).toMatchObject({ reason: 'BELOW_ONE_POINT' });
  });

  it('decides nothing while the tax answer cannot be read, and gives the points later', async () => {
    const placed = order(part(80));
    taxConfirmed = 'fault';
    await expect(earn(placed)).rejects.toThrow('tax.unavailable');
    expect(points.decisions.size).toBe(0);
    taxConfirmed = true;
    expect(await sweep()).toEqual({ ok: true, value: { done: 1, failed: 0, finished: true } });
    expect(balance()).toEqual([80, 0]);
  });

  it.each<[string, () => unknown, number[], number?]>([
    ['earns points', () => undefined, [80, 50]],
    ['is under one point', () => undefined, [0, 50], 0],
    ['comes while the program is off', () => (settings = { ...settings, enabled: false }), [0, 50]],
    ['comes before the rates', () => (points.programs = []), [0, 50]],
  ])('keeps the points of a buyer whose order %s', async (_name, arrange, left, goods = 80) => {
    const before = T0.subtract({ hours: 24 * 300 });
    points.accounts.set(BUYER, {
      accountId: BUYER,
      pending: 0n,
      available: 50n,
      lastSeq: 1n,
      closedAt: null,
      activeAt: before,
      endsAt: days(10),
      ended: null,
    });
    arrange();
    await earn(order(part(goods)));
    expect(points.accounts.get(BUYER)).toMatchObject({ activeAt: T0, endsAt: null });
    expect(balance()).toEqual(left);
  });

  it('asks nothing about an order while the program is off and nobody has points', async () => {
    settings = { ...settings, enabled: false };
    const placed = order(part(80));
    orders.clear();
    expect(await earn(placed)).toEqual(outcome('nothing'));
    expect(points.accounts.size).toBe(0);
  });

  it('decides nothing while an answer is missing; the sweep gives the points when it is there', async () => {
    const placed = order(part(80));
    plan = 'unknown';
    await expect(earn(placed)).rejects.toThrow('not reviewed yet');
    expect(points.decisions.size).toBe(0);
    expect(await sweep()).toEqual({ ok: true, value: { done: 0, failed: 1, finished: true } });
    plan = null;
    expect(await sweep()).toEqual({ ok: true, value: { done: 1, failed: 0, finished: true } });
    expect(balance()).toEqual([80, 0]);
  });

  it('makes points usable when the refund window is over, and not a moment earlier', async () => {
    const placed = order(part(80));
    await earn(placed);
    // Not delivered: looked at once, then again a day later.
    expect(await settleDue()).toEqual({ ok: true, value: { done: 1, failed: 0, finished: true } });
    expect(await settleDue()).toEqual({ ok: true, value: { done: 0, failed: 0, finished: true } });
    release(placed, {});
    clock.set(days(1));
    await settleDue();
    clock.set(days(7).subtract({ milliseconds: 1 }));
    expect(await settleDue()).toEqual({ ok: true, value: { done: 0, failed: 0, finished: true } });
    expect(balance()).toEqual([80, 0]);
    clock.set(days(7));
    await settleDue();
    expect(balance()).toEqual([0, 80]);
    expect(points.entries.map(({ kind }) => kind)).toEqual(['PENDING', 'FINAL']);
  });

  it('waits while a payout hold or a refund is open, and takes the refunded share back', async () => {
    const placed = order(part(80));
    await earn(placed);
    clock.set(days(8));
    release(placed, { onHold: true });
    expect(await settle(placed)).toEqual(outcome('waiting'));
    release(placed, {});
    change(placed, { refundPending: true });
    expect(await settle(placed)).toEqual(outcome('waiting'));
    change(placed, { refundedGoods: money(20) });
    expect(await settle(placed)).toEqual(outcome('final'));
    expect(balance()).toEqual([0, 60]);
    // A refund after the points became final; the same event twice.
    change(placed, { refundedGoods: money(80) });
    await settle(placed);
    await settle(placed);
    expect(balance()).toEqual([0, 0]);
  });

  it('takes all points of a payment lost in a dispute, before the delivery too', async () => {
    const placed = order(part(80));
    await earn(placed);
    release(placed, { eligibleAt: null, disputeLost: true });
    expect(await settle(placed)).toEqual(outcome('ended'));
    expect(balance()).toEqual([0, 0]);
  });

  it('knows nothing of a part that never earned, and refuses anyone but the system', async () => {
    const placed = order(part(80));
    expect(await settle(placed)).toEqual(outcome('unknown-part'));
    const buyer = testAuthenticatedActor(market, {
      population: 'customer',
      accountId: BUYER,
      sessionId: id<'Session'>(),
      sellerId: null,
    });
    expect(await earn(placed, testCallContext(market, buyer))).toMatchObject({
      ok: false,
      error: { code: 'access.denied' },
    });
    expect(points.decisions.size).toBe(0);
  });

  it('makes up for lost events on final points: every refund page and the lost disputes', async () => {
    const placed = [order(part(80)), order(part(50)), order(part(30))];
    for (const one of placed) {
      await earn(one);
      release(one, {});
    }
    clock.set(days(7));
    await settleDue();
    expect(balance()).toEqual([0, 160]);
    const [first, second, third] = placed as [Purchase, Purchase, Purchase];
    change(first, { refundedGoods: money(80) });
    change(second, { refundedGoods: money(10) });
    release(third, { disputeLost: true });
    refunded = [first, second].map((one) => one.parts[0]!.sellerOrderId);
    lost = [third.parts[0]!.sellerOrderId];
    await sweep();
    expect(balance()).toEqual([0, 40]);
    const written = points.entries.length;
    // What is right already is not even locked.
    points.lockAccount = () => Promise.reject(new Error('locked for nothing'));
    expect(await sweep()).toEqual({ ok: true, value: { done: 3, failed: 0, finished: true } });
    expect(points.entries).toHaveLength(written);
  });

  it('gives waiting orders their points also when the take-backs use up their time', async () => {
    const [first, second] = [order(part(80)), order(part(50))];
    for (const one of [first, second]) {
      await earn(one);
      release(one, {});
    }
    clock.set(days(7));
    await settleDue();
    for (const one of [first, second]) change(one, { refundedGoods: one.parts[0]!.goods! });
    refunded = [first, second].map((one) => one.parts[0]!.sellerOrderId);
    order(part(30));
    const slow = jest.spyOn(deps.peers, 'release').mockImplementation((_c, sellerOrderId) => {
      clock.advance(Temporal.Duration.from({ seconds: 50 }));
      return Promise.resolve(releases.get(sellerOrderId)!);
    });
    expect(await sweep()).toEqual({ ok: true, value: { done: 2, failed: 0, finished: false } });
    expect(balance()).toEqual([30, 50]);
    // The next run goes on with the rest.
    slow.mockRestore();
    await sweep();
    expect(balance()).toEqual([30, 0]);
  });

  it('goes on past a part that fails, page after page', async () => {
    const placed = Array.from({ length: 205 }, () => order(part(1)));
    for (const one of placed) {
      await earn(one);
      release(one, {});
    }
    clock.set(days(7));
    orders.delete(placed[0]!.orderId);
    orders.delete(placed[150]!.orderId);
    expect(await settleDue()).toEqual({
      ok: true,
      value: { done: 203, failed: 2, finished: true },
    });
    expect(balance()).toEqual([2, 203]);
    // Both stay due.
    expect(await settleDue()).toEqual({ ok: true, value: { done: 0, failed: 2, finished: true } });
  });

  describe('with activities and missions', () => {
    const [SHOP_2, SHOP_3] = [id<'Seller'>(), id<'Seller'>()];
    const way = (kind: ActivityWay['kind'], count: number, over: Partial<ActivityWay> = {}) => ({
      kind,
      on: true,
      points: count,
      perMonth: null,
      shops: null,
      ...over,
    });
    const offer = (ways: readonly ActivityWay[], over: Partial<ActivityTerms> = {}) => {
      points.programs = [
        {
          ...points.programs[0]!,
          activities: { ways, monthCap: 200, monthBudget: 10_000, ...over },
        },
      ];
    };
    const kept = (sellerId: Id<'Seller'>, offerIds: Id<'Offer'>[] = []) => ({
      sellerOrderId: id<'SellerOrder'>(),
      sellerId,
      offerIds,
    });
    const awards = () =>
      [...activities.awards.values()].map(({ kind, points: n, state }) => `${kind} ${n} ${state}`);
    const monthGiven = () => [...activities.given.values()];
    const refund = async (placed: Purchase) => {
      change(placed, { refundedGoods: placed.parts[0]!.goods! });
      await settle(placed);
    };

    it('gives them with the points of the order, once, and makes them usable with it', async () => {
      offer([way('FIRST_ORDER', 100), way('ACCOUNT_COMPLETE', 50)]);
      complete = true;
      const placed = order(part(80));
      await earn(placed);
      await earn(placed);
      expect(balance()).toEqual([230, 0]);
      expect(awards()).toEqual(['FIRST_ORDER 100 WAITING', 'ACCOUNT_COMPLETE 50 WAITING']);
      expect(monthGiven()).toEqual([150]);
      release(placed, {});
      clock.set(days(7));
      await settleDue();
      expect(balance()).toEqual([0, 230]);
      expect(awards()).toEqual(['FIRST_ORDER 100 FINAL', 'ACCOUNT_COMPLETE 50 FINAL']);
      // A refund after that takes them back, and the Market may give them again.
      await refund(placed);
      expect(balance()).toEqual([0, 0]);
      expect(monthGiven()).toEqual([0]);
      const next = order(part(10));
      await earn(next);
      expect(balance()).toEqual([160, 0]);
    });

    it('gives nothing beside an order that earns nothing, or while the tax is not confirmed', async () => {
      offer([way('FIRST_ORDER', 100)]);
      await earn(order(part(80, { sellerId: OWN_SHOP })));
      await earn(order(part(0)));
      taxConfirmed = false;
      await earn(order(part(80)));
      expect(awards()).toEqual([]);
      expect(balance()).toEqual([0, 0]);
    });

    it('gives what is once to nobody who came back after an erasure', async () => {
      offer([
        way('FIRST_ORDER', 100),
        way('ACCOUNT_COMPLETE', 50),
        way('NEW_SHOP', 30, { perMonth: 3 }),
      ]);
      [complete, returned] = [true, true];
      await earn(order(part(10)));
      expect(awards()).toEqual(['NEW_SHOP 30 WAITING']);
    });

    it('gives for a shop and a main category that are new, not for the own shop', async () => {
      offer([
        way('NEW_SHOP', 30, { perMonth: 3 }),
        way('NEW_CATEGORY', 20, { perMonth: 2 }),
        way('FIRST_ORDER', 100),
      ]);
      const [meat, sweets, toys] = [id<'Category'>(), id<'Category'>(), id<'Category'>()];
      const old = id<'Offer'>();
      before = [kept(SHOP, [old])];
      const placed = order(
        part(10),
        part(10, { sellerId: SHOP_2 }),
        part(10, { sellerId: OWN_SHOP }),
      );
      const offers = placed.parts.map(
        ({ sellerOrderId }) => sellerOrderId as string as Id<'Offer'>,
      );
      categories.set(old, meat);
      categories.set(offers[0]!, meat);
      categories.set(offers[1]!, sweets);
      categories.set(offers[2]!, toys);
      await earn(placed);
      expect([...activities.awards.values()]).toMatchObject([
        { kind: 'NEW_SHOP', subject: SHOP_2, sellerOrderId: placed.parts[1]!.sellerOrderId },
        { kind: 'NEW_CATEGORY', subject: sweets, sellerOrderId: placed.parts[1]!.sellerOrderId },
      ]);
      expect(balance()).toEqual([70, 0]);
    });

    it('gives the mission of the month with the last shop, and takes it back without it', async () => {
      offer([way('SHOPS_IN_MONTH', 100, { shops: 3 })]);
      const placed = [SHOP, SHOP_2, SHOP_3].map((sellerId) => order(part(10, { sellerId })));
      await earn(placed[0]!);
      await earn(placed[1]!);
      expect(awards()).toEqual([]);
      await earn(placed[2]!);
      expect(awards()).toEqual(['SHOPS_IN_MONTH 100 WAITING']);
      for (const one of placed) release(one, {});
      clock.set(days(7));
      await settle(placed[0]!);
      await settle(placed[2]!);
      // Final only when all three are.
      expect(awards()).toEqual(['SHOPS_IN_MONTH 100 WAITING']);
      await settle(placed[1]!);
      expect(balance()).toEqual([0, 130]);
      // An order of another day than the one that brought it.
      await refund(placed[0]!);
      expect(awards()).toEqual(['SHOPS_IN_MONTH 100 ENDED']);
      expect(balance()).toEqual([0, 20]);
    });

    it('counts a month by the clock of the Market', async () => {
      offer([way('SHOPS_IN_MONTH', 100, { shops: 2 })]);
      const midnight = Temporal.PlainDate.from('2027-04-01').toZonedDateTime(timeZone).toInstant();
      const at = (placed: Purchase, placedAt: Temporal.Instant) => {
        orders.set(placed.orderId, { ...placed, placedAt });
        return placed;
      };
      await earn(at(order(part(10)), midnight.subtract({ milliseconds: 1 })));
      await earn(at(order(part(10, { sellerId: SHOP_2 })), midnight));
      expect(awards()).toEqual([]);
      await earn(at(order(part(10, { sellerId: SHOP_3 })), midnight.add({ hours: 1 })));
      expect([...activities.awards.values()]).toMatchObject([{ month: '2027-04-01' }]);
    });

    it('stops at the most of a buyer and at the budget of the Market; purchases go on', async () => {
      const ways = [way('NEW_SHOP', 30, { perMonth: 5 })];
      offer(ways, { monthCap: 40, monthBudget: 60 });
      await earn(order(part(10)));
      await earn(order(part(10, { sellerId: SHOP_2 })));
      await earn(order(part(10, { sellerId: SHOP_3 })));
      expect(awards()).toEqual(['NEW_SHOP 30 WAITING', 'NEW_SHOP 10 WAITING']);
      expect(balance()).toEqual([70, 0]);
      const other = order(part(10));
      orders.set(other.orderId, { ...other, accountId: id<'Account'>() });
      await earn(other);
      expect(monthGiven()).toEqual([40]);
      expect(points.accounts.get(orders.get(other.orderId)!.accountId)).toMatchObject({
        pending: 10n,
      });
    });

    it('gives them again when a small refund took all points of the order before', async () => {
      offer([way('FIRST_ORDER', 100)]);
      const small = order(part(1));
      await earn(small);
      // Not even a whole unit of the goods is left, though ordering says that some were kept.
      change(small, { refundedGoods: 1n });
      await settle(small);
      expect(awards()).toEqual(['FIRST_ORDER 100 ENDED']);
      const { sellerOrderId } = small.parts[0]!;
      before = [{ ...kept(SHOP), sellerOrderId }];
      await earn(order(part(80)));
      expect(awards()).toEqual(['FIRST_ORDER 100 ENDED', 'FIRST_ORDER 100 WAITING']);
    });

    it('gives them again after a dispute that was lost when the points were final', async () => {
      offer([way('FIRST_ORDER', 100)]);
      const placed = order(part(80));
      await earn(placed);
      release(placed, {});
      clock.set(days(7));
      await settle(placed);
      release(placed, { disputeLost: true });
      await settle(placed);
      expect(points.parts.get(placed.parts[0]!.sellerOrderId)).toMatchObject({ state: 'FINAL' });
      before = [{ ...kept(SHOP), sellerOrderId: placed.parts[0]!.sellerOrderId }];
      await earn(order(part(80)));
      expect(awards()).toEqual(['FIRST_ORDER 100 ENDED', 'FIRST_ORDER 100 WAITING']);
    });

    it('decides nothing while a module does not answer', async () => {
      offer([way('FIRST_ORDER', 100)]);
      const placed = order(part(80));
      const down = jest.spyOn(deps.peers, 'history').mockRejectedValue(new Error('down'));
      await expect(earn(placed)).rejects.toThrow('down');
      expect(points.decisions.size).toBe(0);
      down.mockRestore();
      await earn(placed);
      expect(balance()).toEqual([180, 0]);
    });

    it('ends what waits with the account of an erased buyer', async () => {
      offer([way('FIRST_ORDER', 100)]);
      await earn(order(part(80)));
      const redemptions = new InMemoryRedemptions();
      const corrections = new InMemoryCorrections();
      await forgetBuyer({ ...deps, redemptions, corrections }, market, BUYER);
      expect(awards()).toEqual(['FIRST_ORDER 100 ENDED']);
      expect(monthGiven()).toEqual([0]);
      expect(balance()).toEqual([0, 0]);
    });
  });

  describe('extra points a shop pays for', () => {
    const gives = (over: Partial<ShopPointsTerms> = {}) =>
      shopPoints.allTerms.push({
        sellerId: SHOP,
        version: shopPoints.allTerms.length + 1,
        perMajor: 2,
        productIds: null,
        pricePer100: 100n,
        currency,
        setAt: days(-1),
        setBy: id<'Account'>(),
        ...over,
      });
    /** One line a number: what it cost, in whole units. */
    const lined = (goods: number[], over: Partial<PurchasePart> = {}) =>
      part(
        goods.reduce((sum, one) => sum + one, 0),
        {
          lines: goods.map((one) => ({
            offerId: id<'Offer'>(),
            goods: money(one),
            refundedGoods: 0n,
          })),
          ...over,
        },
      );
    const extra = (placed: Purchase) => shopPoints.rows.get(placed.parts[0]!.sellerOrderId);

    it('come beside the points of the order, become final with them, and are charged then', async () => {
      gives();
      const placed = order(lined([80]));
      expect(await earn(placed)).toEqual(outcome('given'));
      expect(await earn(placed)).toEqual(outcome('decided-before'));
      expect(balance()).toEqual([80 + 160, 0]);
      expect(charged).toEqual([]);
      release(placed, {});
      clock.set(days(7));
      expect(await settle(placed)).toEqual(outcome('final'));
      await settle(placed);
      await settleDue();
      expect(balance()).toEqual([0, 240]);
      expect(points.entries.filter(({ shopPart }) => shopPart !== null)).toHaveLength(2);
      const { orderId, parts } = placed;
      expect(charged).toEqual([
        {
          chargeId: shopPoints.charges[0]!.id,
          kind: 'CHARGE',
          orderId,
          sellerOrderId: parts[0]!.sellerOrderId,
          sellerId: SHOP,
          amount: 160n, // 160 points at 100 for 100
          currency,
          taxRateBps: 1000,
          at: days(7),
        },
      ]);
    });

    it('are for the chosen products only, and a refund of others takes none back', async () => {
      const wanted = id<'Product'>();
      gives({ productIds: [wanted] });
      const placed = order(lined([30, 50]));
      const [first, second] = placed.parts[0]!.lines;
      products = new Map([
        [first!.offerId, wanted],
        [second!.offerId, id<'Product'>()],
      ]);
      await earn(placed);
      expect(extra(placed)).toMatchObject({ given: 60n, goods: money(30) });
      release(placed, {});
      clock.set(days(7));
      change(placed, {
        refundedGoods: money(50),
        lines: [first!, { ...second!, refundedGoods: money(50) }],
      });
      await settle(placed);
      expect(balance()).toEqual([0, 30 + 60]);
      // A refund of half of the chosen one, after the charge: half of it goes back to the shop.
      change(placed, {
        refundedGoods: money(65),
        lines: [
          { ...first!, refundedGoods: money(15) },
          { ...second!, refundedGoods: money(50) },
        ],
      });
      await settle(placed);
      expect(balance()).toEqual([0, 15 + 30]);
      expect(charged.map(({ kind, amount }) => [kind, amount])).toEqual([
        ['CHARGE', 60n],
        ['RETURN', 30n],
      ]);
    });

    it('all go back with a full refund, whichever comes first', async () => {
      gives();
      const [early, late] = [order(lined([80])), order(lined([80]))];
      for (const one of [early, late]) {
        await earn(one);
        release(one, {});
      }
      change(early, { refundedGoods: money(80) });
      expect(await settle(early)).toEqual(outcome('ended'));
      expect(charged).toEqual([]);
      clock.set(days(7));
      await settle(late);
      release(late, { disputeLost: true });
      await settle(late);
      expect(balance()).toEqual([0, 0]);
      expect(charged.map(({ kind, amount }) => [kind, amount])).toEqual([
        ['CHARGE', 160n],
        ['RETURN', 160n],
      ]);
    });

    it('follow the version in force when the order was placed, within the limit of the Market', async () => {
      gives({ perMajor: 9 });
      gives({ perMajor: 1, pricePer100: 300n, setAt: T0.add({ seconds: 1 }) });
      const placed = order(lined([10]));
      await earn(placed);
      expect(extra(placed)).toMatchObject({ given: 50n, termsVersion: 1, pricePer100: 100n });
    });

    it('are none for what store credit paid, in the own shop of the buyer, or without own points', async () => {
      gives();
      gives({ sellerId: OWN_SHOP });
      const placed = order(lined([80], { credit: money(20) }), lined([10], { sellerId: OWN_SHOP }));
      await earn(placed);
      expect(extra(placed)).toMatchObject({ given: 120n });
      expect(shopPoints.rows.size).toBe(1);
      await earn(order(lined([0])));
      expect(shopPoints.rows.size).toBe(1);
    });

    it.each([
      ['the tax answers are not in', () => (taxAnswers = null)],
      ['the Market has them off', () => (shopSettings = { ...shopSettings!, enabled: false })],
      ['the Market does not know them', () => (shopSettings = null)],
      ['the shop turned them off', () => gives({ perMajor: 0 })],
    ])('are none while %s; the points of the order come all the same', async (_name, arrange) => {
      gives();
      arrange();
      expect(await earn(order(lined([80])))).toEqual(outcome('given'));
      expect(balance()).toEqual([80, 0]);
      expect(shopPoints.rows.size).toBe(0);
    });

    it('become final also when the ledger of the shop is down; the charge follows', async () => {
      gives();
      const placed = order(lined([80]));
      await earn(placed);
      release(placed, {});
      clock.set(days(7));
      payoutsDown = true;
      await settleDue();
      expect(balance()).toEqual([0, 240]);
      expect(shopPoints.charges.map(({ posted }) => posted)).toEqual([false]);
      payoutsDown = false;
      await settleDue();
      await settleDue();
      expect(charged).toHaveLength(1);
      expect(shopPoints.charges.map(({ posted }) => posted)).toEqual([true]);
    });
  });
});
