import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { PLATFORM_TENANT_ID } from '../../../platform/market-context/tenant';
import type { ShopReferralFigures } from '../../marketing';
import type { ReferralFigures } from '../../promotions';
import { windowOf } from '../domain/period';
import { RegistryMarketZone } from '../infrastructure/registry-market-zone';
import type { DiscountSources } from './ports/discount-sources';
import {
  ViewMarketplaceFriendReferrals,
  type FriendReferralsDependencies,
} from './use-cases/view-marketplace-friend-referrals.use-case';
import {
  ViewMarketplaceShopReferrals,
  type ShopReferralsDependencies,
} from './use-cases/view-marketplace-shop-referrals.use-case';

// The two halves of the Referrals card (marketing plan PR 3.10) on both Market fixtures: three keys
// each and an admin acting as themselves; the owners asked as the caller, in the Market's days; a
// refusal passes through, and a failure is unavailable and never a zero.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const PERIOD = { period: '7d' } as const;

describe.each(TEST_MARKETS)('the Referrals card in market %s', (code) => {
  const market = testMarketContext(code, PLATFORM_TENANT_ID);
  const zone = new RegistryMarketZone(markets);
  const currency = zone.currencyOf(market);
  const checked: unknown[] = [];
  const gate = createUseCaseGate(markets, {
    check: (_context, declaration) => {
      checked.push(declaration.rule);
      return Promise.resolve({ allowed: true as const });
    },
  });
  const person = (population: 'admin' | 'seller') =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: id(0xa1),
        sessionId: id(0x10a1),
        sellerId: population === 'seller' ? id(0x5e11) : null,
      }),
    );
  const admin = person('admin');
  const actingAs = Object.assign(
    Object.create(Object.getPrototypeOf(admin) as object) as object,
    admin,
    { actor: { ...admin.actor, actingAs: { sellerId: id(0x5e12) } } },
  ) as CallContext;

  const uses = [1, 2, 3].map((n) => ({
    orderId: id<'Order'>(n),
    key: `coupon-${n}`,
    amount: 500n,
  }));
  const figures: ReferralFigures = {
    open: true,
    invites: 20,
    firstOrders: 5,
    credits: { count: 4, amount: 4_000n },
    couponUses: uses,
    held: 2,
  };
  const shops: ShopReferralFigures = {
    open: true,
    goal: { amount: 100_000n, currency, days: 90 },
    joined: 7,
    reached: 3,
    held: 1,
  };
  type RewardsAnswer = Awaited<ReturnType<DiscountSources['rewardsOf']>>;

  let units: FakeUnitOfWork;
  let historyRead: boolean;
  let friendsAnswer: () => ReturnType<FriendReferralsDependencies['sources']['referralFigures']>;
  let shopsAnswer: () => ReturnType<ShopReferralsDependencies['sources']['shopReferrals']>;
  let rewards: RewardsAnswer;
  let asked: unknown[];

  beforeEach(() => {
    checked.length = 0;
    asked = [];
    units = new FakeUnitOfWork();
    historyRead = true;
    friendsAnswer = () => Promise.resolve(ok(figures));
    shopsAnswer = () => Promise.resolve(ok(shops));
    rewards = ok({ allowed: true, orders: 12, uses: 12, amount: 34_000n });
  });

  const clock = new FixedClock(Temporal.Instant.from('2026-11-22T01:00:00Z'));
  const friends = (context = admin) =>
    new ViewMarketplaceFriendReferrals(gate, {
      unitOfWork: units,
      reader: {
        historyRead: () => Promise.resolve(historyRead),
        // One of the three coupons was refunded in full.
        costOfUses: (_market, inCurrency, range, of) => {
          asked.push({ inCurrency, range, of });
          return Promise.resolve({ uses: 2, amount: 1_000n });
        },
      },
      sources: {
        referralFigures: (caller, inCurrency, window) => {
          asked.push({ caller, inCurrency, window });
          return friendsAnswer();
        },
      },
      zone,
      clock,
    }).execute(context, PERIOD);
  const shopHalf = (context = admin) =>
    new ViewMarketplaceShopReferrals(gate, {
      sources: {
        shopReferrals: (caller, window) => {
          asked.push({ caller, window });
          return shopsAnswer();
        },
      },
      rewards: {
        rewardsOf: (caller, inCurrency, window) => {
          asked.push({ caller, inCurrency, window });
          return Promise.resolve(rewards);
        },
      },
      zone,
      clock,
    }).execute(context, PERIOD);

  it('needs the key of the page each half opens, and an admin acting as themselves', async () => {
    for (const read of [friends, shopHalf]) {
      await read();
      const before = asked.length;
      for (const other of [person('seller'), actingAs]) {
        expect(await read(other)).toEqual(err({ code: 'access.denied' }));
      }
      expect(asked).toHaveLength(before);
    }
    const both = ['commission-payouts.settlement.view', 'promotions.promotion.manage'];
    expect(checked[0]).toEqual({
      kind: 'permissions',
      allOf: [...both, 'promotions.referral.view'],
    });
    expect(checked.at(-1)).toEqual({
      kind: 'permissions',
      allOf: [...both, 'marketing.seller-referral.view'],
    });
  });

  it('counts the coupons of friends after refunds, from the rows of the cost', async () => {
    const out = await friends();
    if (!out.ok) throw new Error('expected an answer');
    const { current } = out.value.period;
    expect(asked).toEqual([
      { caller: admin, inCurrency: currency, window: windowOf(current, zone.zoneOf(market)) },
      { inCurrency: currency, range: current, of: uses },
    ]);
    expect(out.value).toMatchObject({
      currency,
      friends: {
        status: 'available',
        invites: 20,
        firstOrdersBp: 2500,
        rewards: { count: 6, amount: 5_000n },
        refundsCounted: true,
      },
    });
    expect(units.units.every((unit) => unit.options.readOnly === true)).toBe(true);
  });

  it('takes the amounts of promotions until the older uses are in, and says so', async () => {
    historyRead = false;
    const out = await friends();
    expect(out.ok && out.value.friends).toMatchObject({
      rewards: { count: 7, amount: 5_500n },
      refundsCounted: false,
    });
    expect(asked).toHaveLength(1);
  });

  it('reads nothing of its own when no coupon was used', async () => {
    friendsAnswer = () => Promise.resolve(ok({ ...figures, couponUses: [] }));
    const out = await friends();
    expect(out.ok && out.value.friends).toMatchObject({
      rewards: { count: 4, amount: null },
      refundsCounted: true,
    });
    expect(units.units).toHaveLength(0);
  });

  it('puts the shops and the commission not taken together, over the same days', async () => {
    const out = await shopHalf();
    if (!out.ok) throw new Error('expected an answer');
    const window = windowOf(out.value.period.current, zone.zoneOf(market));
    expect(asked).toEqual([
      { caller: admin, window },
      { caller: admin, inCurrency: currency, window },
    ]);
    expect(out.value.shops).toEqual({
      status: 'available',
      goal: shops.goal,
      joined: 7,
      reached: 3,
      held: 1,
      rewards: { count: 12, amount: 34_000n },
    });
  });

  it('is off where neither program runs or ran', async () => {
    const zero = { open: false, held: 0 };
    friendsAnswer = () =>
      Promise.resolve(
        ok({
          ...zero,
          invites: 0,
          firstOrders: 0,
          credits: { count: 0, amount: 0n },
          couponUses: [],
        }),
      );
    shopsAnswer = () => Promise.resolve(ok({ ...zero, goal: null, joined: 0, reached: 0 }));
    rewards = ok({ allowed: false, orders: 0, uses: 0, amount: 0n });
    const [one, two] = [await friends(), await shopHalf()];
    expect(one.ok && one.value.friends).toEqual({ status: 'off' });
    expect(two.ok && two.value.shops).toEqual({ status: 'off' });
  });

  it('passes a refusal through and is unavailable when a read fails', async () => {
    const denied = err({ code: 'access.denied' as const });
    const unavailable = err({ code: 'access.unavailable' });
    friendsAnswer = () => Promise.resolve(denied);
    shopsAnswer = () => Promise.resolve(denied);
    expect(await friends()).toEqual(denied);
    expect(await shopHalf()).toEqual(denied);
    friendsAnswer = () => Promise.reject(new TypeError());
    shopsAnswer = () => Promise.reject(new TypeError());
    expect(await friends()).toEqual(unavailable);
    expect(await shopHalf()).toEqual(unavailable);
    // A sum of rewards that cannot be read is no zero.
    shopsAnswer = () => Promise.resolve(ok(shops));
    rewards = unavailable as RewardsAnswer;
    expect((await shopHalf()).ok).toBe(false);
  });
});
