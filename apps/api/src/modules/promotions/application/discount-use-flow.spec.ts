import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import { FixedClock, testMarketContext } from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { everyTaxTopicOpen,
  freeDeliveryOn,
  MemoryFirstOrder,
  MemoryPromotionsSetting,
} from '../../../../test/support/promotions-fakes';
import {
  expectSystemOnly,
  nonSystemCallers,
  openGate,
} from '../../../../test/support/system-only-denial';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../../../../test/support/test-config';
import { testCallContext } from '@mondapac/shared-kernel/testing';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { ConfigPromotionsPolicy } from '../infrastructure/config-promotions-policy';
import type { DiscountUseDependencies } from './discount-use-flow';
import type { LiveDiscount } from './ports/discount-use.reader';
import type { PromotionsPolicy } from './ports/promotions-policy';
import { CountBudgetsNearLimit } from './use-cases/count-budgets-near-limit.use-case';
import { CountReferralsToReview } from './use-cases/count-referrals-to-review.use-case';
import { CountReviewsToDecide } from './use-cases/count-reviews-to-decide.use-case';
import { DiscountedOrdersQuery } from './use-cases/discounted-orders.use-case';
import { DiscountUsesOfOrdersQuery } from './use-cases/discount-uses-of-orders.use-case';
import { ListRunningDiscounts } from './use-cases/list-running-discounts.use-case';
import { FakeTaxTopics } from '../../../../test/support/fake-tax-topics';

// The reads of Analytics > Marketing and the work-queue counts (marketing plan PR 0.8) in
// memory, on both Market fixtures: what runs now with the Market's own discounts only once its tax
// ruling is confirmed, the budgets near their limit with the first order's of this month, the switch
// off, and who may ask. The queries are in test/db/promotions-discount-uses.db-spec.ts.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const NOW = Temporal.Instant.from('2026-11-22T01:00:00Z');
const SELLER = id<'Seller'>(0x5e1);

describe.each(TEST_MARKETS)('promotions for Analytics > Marketing in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const callers = nonSystemCallers(code);
  const admin = callers['admin']!;
  const system = testCallContext(market, 'system');
  const query = {
    now: NOW,
    staleBefore: NOW.subtract({ hours: 48 }),
    signal: new AbortController().signal,
  };

  let taxRuling: boolean;
  let settings: MemoryPromotionsSetting;
  let firstOrder: MemoryFirstOrder;
  let live: LiveDiscount[];
  let budgets: { id: Id<'Promotion'>; type: string; budgetMinor: bigint; spentMinor: bigint }[];
  let firstOrderSpent: bigint;
  let months: string[];
  let names: ReadonlyMap<Id<'Seller'>, string | null> | 'unavailable';
  let read: unknown[];
  let deps: DiscountUseDependencies;

  const discount = (n: number, over: Partial<LiveDiscount> = {}): LiveDiscount => ({
    id: id(n),
    type: 'CART_DISCOUNT',
    name: `Discount ${n}`,
    funding: 'PLATFORM',
    ownerSellerId: null,
    startsAt: NOW.subtract({ hours: 24 }),
    endsAt: null,
    budgetMinor: null,
    spentMinor: 0n,
    ...over,
  });

  let freeShippingRow: ReturnType<typeof freeDeliveryOn> | null;

  beforeEach(() => {
    freeShippingRow = freeDeliveryOn();
    taxRuling = true;
    settings = new MemoryPromotionsSetting();
    settings.row = { status: 'active' } as never;
    firstOrder = new MemoryFirstOrder();
    firstOrder.row = { enabled: true, monthlyBudgetMinor: 1_000n } as never;
    live = [discount(1), discount(2, { funding: 'SELLER', ownerSellerId: SELLER })];
    budgets = [];
    firstOrderSpent = 100n;
    months = [];
    names = new Map([[SELLER, 'Noor']]);
    read = [];
    const config = new ConfigPromotionsPolicy(markets, new FakeTaxTopics());
    const policy: PromotionsPolicy = {
      openTopics: everyTaxTopicOpen,
      settings: (target) => {
        const own = config.settings(target);
        return own === null
          ? null
          : { ...own, rules: { ...own.rules, gstRulingConfirmed: taxRuling } };
      },
    };
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      policy,
      settings,
      firstOrder,
      freeShipping: { find: () => Promise.resolve(freeShippingRow) },
      clock: new FixedClock(NOW),
      promotions: { runningBudgets: () => Promise.resolve(budgets) },
      credits: { reservedTotal: () => Promise.resolve(0n) },
      redemptions: {
        firstOrderSpent: (_market: unknown, month: string) => {
          months.push(month);
          return Promise.resolve(firstOrderSpent);
        },
      },
      sellerNames: { storeNames: () => Promise.resolve(names) },
      discountUses: {
        discountedOrders: (_market: unknown, ...rest: unknown[]) => {
          read.push(rest);
          return Promise.resolve({ orderIds: [], next: null });
        },
        usesOf: (_market: unknown, ids: unknown) => {
          read.push(ids);
          return Promise.resolve([]);
        },
        liveDiscounts: () => Promise.resolve(live),
        openReviews: (_market: unknown, staleBefore: unknown) => {
          read.push(staleBefore);
          return Promise.resolve({ count: 3, overdue: 1, oldestAt: NOW });
        },
        heldReferrals: (_market: unknown, staleBefore: unknown) => {
          read.push(staleBefore);
          return Promise.resolve({ count: 2, overdue: 0, oldestAt: NOW });
        },
      },
    } as unknown as DiscountUseDependencies;
  });

  const running = (rankedKeys: readonly string[] = [], limit = 5, context: CallContext = admin) =>
    new ListRunningDiscounts(openGate(), deps).execute(context, { rankedKeys, limit });
  const nearLimit = (context: CallContext = admin) =>
    new CountBudgetsNearLimit(openGate(), deps).execute(context, query);
  const toDecide = (context: CallContext = admin) =>
    new CountReviewsToDecide(openGate(), deps).execute(context, query);
  const toReview = (context: CallContext = admin) =>
    new CountReferralsToReview(openGate(), deps).execute(context, query);

  it('puts the ranked discounts first, then the newest, and counts them all', async () => {
    const out = await running([id(2), 'free-shipping', 'ended'], 3);
    if (!out.ok) throw new Error(out.error.code);
    expect(out.value).toMatchObject({ running: 4, firstOrderOn: true, freeDeliveryOn: true });
    expect(out.value.items.map((item) => item.key)).toEqual([id(2), 'free-shipping', id(1)]);
    expect(out.value.items[0]).toMatchObject({
      source: 'promotion',
      payer: 'SELLER',
      seller: { id: SELLER, storeName: 'Noor' },
      budget: null,
    });
    names = 'unavailable';
    const unnamed = await running([id(2)], 1);
    expect(unnamed.ok && unnamed.value.items[0]?.seller).toEqual({ id: SELLER, storeName: null });
  });

  it('shows the Market’s own discounts as settings: a monthly budget, and none for free delivery', async () => {
    firstOrderSpent = 850n;
    const out = await running(['first-order', 'free-shipping'], 2);
    expect(out.ok && out.value.items).toEqual([
      expect.objectContaining({
        source: 'market-setting',
        type: 'FIRST_ORDER',
        name: null,
        budget: { period: 'month', amount: 1_000n, spent: 850n, percent: 85, level: 'warning' },
      }),
      expect.objectContaining({ source: 'market-setting', type: 'FREE_SHIPPING', budget: null }),
    ]);
    expect(months).toEqual(['2026-11']);
  });

  it('has neither of them before the tax ruling, nor a first order that is switched off', async () => {
    firstOrder.row = { ...firstOrder.row!, enabled: false };
    expect(await running()).toMatchObject({
      value: { running: 3, firstOrderOn: false, freeDeliveryOn: true },
    });
    taxRuling = false;
    firstOrder.row = { ...firstOrder.row, enabled: true };
    expect(await running()).toMatchObject({
      value: { running: 2, firstOrderOn: false, freeDeliveryOn: false },
    });
  });

  it('has no free delivery while its own switch is off', async () => {
    freeShippingRow = freeDeliveryOn({ enabled: false });
    expect(await running()).toMatchObject({ value: { running: 3, freeDeliveryOn: false } });
    freeShippingRow = null;
    expect(await running()).toMatchObject({ value: { running: 3, freeDeliveryOn: false } });
  });

  it('has nothing running and empty queues while promotions are off', async () => {
    settings.row = null;
    expect(await running()).toEqual(
      ok({ running: 0, firstOrderOn: false, freeDeliveryOn: false, items: [] }),
    );
    const empty = ok({ count: 0, overdue: 0, oldestAt: null });
    expect(await nearLimit()).toEqual(empty);
    expect(await toDecide()).toEqual(empty);
    expect(read).toEqual([]);
  });

  it('counts the budgets at 80% or more, the first order’s against this month', async () => {
    const budget = (n: number, spentMinor: bigint) => ({
      id: id<'Promotion'>(n),
      type: 'CART_DISCOUNT',
      budgetMinor: 1_000n,
      spentMinor,
    });
    budgets = [budget(1, 799n), budget(2, 800n), budget(3, 1_000n)];
    expect(await nearLimit()).toEqual(ok({ count: 2, overdue: 0, oldestAt: null }));
    firstOrderSpent = 800n;
    expect(await nearLimit()).toEqual(ok({ count: 3, overdue: 0, oldestAt: null }));
    taxRuling = false;
    expect(await nearLimit()).toEqual(ok({ count: 2, overdue: 0, oldestAt: null }));
  });

  it('counts the open reviews with those past the review time', async () => {
    expect(await toDecide()).toEqual(ok({ count: 3, overdue: 1, oldestAt: NOW }));
    expect(read).toEqual([query.staleBefore]);
  });

  it('counts the held buyer referrals, and none while promotions are off', async () => {
    expect(await toReview()).toEqual(ok({ count: 2, overdue: 0, oldestAt: NOW }));
    expect(read).toEqual([query.staleBefore]);
    settings.row = { status: 'off' } as never;
    expect(await toReview()).toEqual(ok({ count: 0, overdue: 0, oldestAt: null }));
    expect(read).toHaveLength(1);
  });

  it('refuses everyone but a platform admin, and what cannot be read is unavailable', async () => {
    for (const name of ['customer', 'seller']) {
      for (const ask of [
        running([], 5, callers[name]),
        nearLimit(callers[name]),
        toDecide(callers[name]),
        toReview(callers[name]),
      ]) {
        expect(await ask).toEqual(err({ code: 'access.denied' }));
      }
    }
    const loginAs = {
      ...admin,
      actor: { ...admin.actor, actingAs: { adminAccountId: id<'Account'>(9) } },
    } as unknown as CallContext;
    expect(await toDecide(loginAs)).toEqual(err({ code: 'access.denied' }));
    expect(await toReview(loginAs)).toEqual(err({ code: 'access.denied' }));
    settings.find = () => Promise.reject(new TypeError('down'));
    expect(await running()).toEqual(err({ code: 'promotions.unavailable' }));
    expect(await nearLimit()).toEqual(err({ code: 'access.unavailable' }));
    expect(await toDecide()).toEqual(err({ code: 'access.unavailable' }));
    expect(await toReview()).toEqual(err({ code: 'access.unavailable' }));
  });

  it('refuses a request out of its limits', async () => {
    const invalid = err({ code: 'validation.failed' });
    expect(await running([], 0)).toEqual(invalid);
    expect(await running([], 51)).toEqual(invalid);
    expect(await running(Array.from({ length: 5_001 }, String))).toEqual(invalid);
    expect(await running(null as never)).toEqual(invalid);
  });

  it('gives the orders and their discounts to the system actor only, in bounded pages', async () => {
    const orders = (context: CallContext, over: object = {}) =>
      new DiscountedOrdersQuery(openGate(), deps).execute(context, {
        window: { from: null, to: NOW },
        after: null,
        limit: 100,
        ...over,
      });
    const uses = (context: CallContext, orderIds: readonly string[]) =>
      new DiscountUsesOfOrdersQuery(openGate(), deps).execute(context, {
        orderIds: orderIds as Id<'Order'>[],
      });
    await expectSystemOnly(code, (context) => orders(context));
    await expectSystemOnly(code, (context) => uses(context, [id(1)]));
    for (const bad of [
      { limit: 0 },
      { limit: 101 },
      { after: 'x' },
      { window: { from: NOW, to: NOW } },
      { window: { from: null, to: 'now' } },
    ]) {
      expect(await orders(system, bad)).toEqual(err({ code: 'validation.failed' }));
    }
    for (const bad of [[], ['x'], Array.from({ length: 101 }, (_, n) => id(n))]) {
      expect(await uses(system, bad)).toEqual(err({ code: 'validation.failed' }));
    }
    expect(read).toEqual([]);
    expect(await uses(system, [id(1), id(1)])).toEqual(ok([]));
    expect(await orders(system)).toEqual(ok({ orderIds: [], next: null }));
    expect(read).toEqual([[id(1)], [{ from: null, to: NOW }, null, 100]]);
  });
});
