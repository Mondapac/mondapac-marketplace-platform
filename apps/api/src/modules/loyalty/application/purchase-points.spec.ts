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
import { ConfigLoyaltyPolicy } from '../infrastructure/config-loyalty-policy';
import type { PurchasePointsDependencies } from './loyalty-dependencies';
import type { LoyaltyPolicy, LoyaltySettings } from './ports/loyalty-policy';
import type { Purchase, PurchasePart, PurchasePeers, Release } from './ports/purchase-peers';
import { InMemoryPoints } from './testing/in-memory-points';
import { EarnOrderPoints } from './use-cases/earn-order-points.use-case';
import { SettleDuePoints } from './use-cases/settle-due-points.use-case';
import { SettleOrderPoints } from './use-cases/settle-order-points.use-case';
import { SweepPoints } from './use-cases/sweep-points.use-case';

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
  const policy = new ConfigLoyaltyPolicy(markets);
  expect(policy.settings(testMarketContext('AU', 'default'))).toEqual({
    enabled: false,
    taxConfirmed: false,
  });
  expect(policy.settings(testMarketContext('ZZ', 'default'))).toEqual({
    enabled: true,
    taxConfirmed: true,
  });
});

describe.each(['AU', 'ZZ'])('the points of a purchase in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const { defaultCurrency: currency } = markets.get(market.marketId);
  /** Whole units of the Market's currency. */
  const money = (major: number) => BigInt(major) * 10n ** BigInt(minorUnitExponent(currency));
  const system = testCallContext(market, 'system', 'points-of-purchase-1');

  let clock: FixedClock;
  let points: InMemoryPoints;
  let settings: LoyaltySettings;
  let orders: Map<string, Purchase>;
  let releases: Map<string, Release>;
  let plan: Awaited<ReturnType<PurchasePeers['planAt']>> | 'unknown';
  let erased: boolean;
  let refunded: Id<'SellerOrder'>[];
  let lost: Id<'SellerOrder'>[];
  let deps: PurchasePointsDependencies;

  beforeEach(() => {
    clock = new FixedClock(T0);
    points = new InMemoryPoints();
    points.programs = [
      {
        version: 1,
        currency,
        effectiveFrom: days(-30),
        rows: [
          { fromMinor: 0n, on: true, base: 100, plans: new Map([[GOLD, 200]]) },
          { fromMinor: money(100), on: true, base: 150, plans: new Map([[GOLD, 300]]) },
        ],
      },
    ];
    settings = { enabled: true, taxConfirmed: true };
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
    };
    const policy: LoyaltyPolicy = { settings: () => settings };
    deps = { unitOfWork: new FakeUnitOfWork(), points, clock, policy, peers };
  });

  const part = (goods: number | null, over: Partial<PurchasePart> = {}): PurchasePart => ({
    sellerOrderId: id<'SellerOrder'>(),
    sellerId: SHOP,
    goods: goods === null ? null : money(goods),
    total: money(goods ?? 0),
    credit: 0n,
    refundedGoods: 0n,
    refundPending: false,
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
    ['TAX_NOT_CONFIRMED', () => (settings = { ...settings, taxConfirmed: false })],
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
});
