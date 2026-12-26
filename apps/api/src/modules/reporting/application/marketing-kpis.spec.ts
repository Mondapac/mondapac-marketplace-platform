import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../../../../test/support/test-config';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { PLATFORM_TENANT_ID } from '../../../platform/market-context/tenant';
import type { RunningDiscount, RunningDiscounts } from '../../promotions';
import type { BuyerCounts } from '../domain/new-buyers';
import { windowOf } from '../domain/period';
import type { DiscountSales } from '../domain/running-discounts';
import { RegistryMarketZone } from '../infrastructure/registry-market-zone';
import type { MarketingReader, RecordedTotals } from './ports/discount-use-store';
import type { MarketingSources, MarketingSourceFailure } from './ports/marketing-sources';
import type { CampaignSources } from './ports/campaign-sources';
import {
  ViewMarketplaceNewBuyers,
  type NewBuyersDependencies,
} from './use-cases/view-marketplace-new-buyers.use-case';
import { ViewMarketplaceRunningDiscounts } from './use-cases/view-marketplace-running-discounts.use-case';

// "New buyers" and "Running discounts" of Analytics > Marketing (marketing plan PR 0.8) on both
// Market fixtures: both keys and a platform admin acting as themselves; the owners asked under the
// caller's own context in the Market's days; an owner's refusal passes through, its failure is
// unavailable and never a zero.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const NOW = Temporal.Instant.from('2026-11-22T01:00:00Z');
const PERIOD = { period: '7d' } as const;

describe.each(TEST_MARKETS)('Analytics > Marketing in market %s', (code) => {
  const market = testMarketContext(code, PLATFORM_TENANT_ID);
  const zone = new RegistryMarketZone(markets);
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

  let units: FakeUnitOfWork;
  let historyRead: boolean;
  let sales: DiscountSales[];
  let buyers: BuyerCounts[];
  let firstOrder: { uses: number; amount: bigint };
  let running: Result<RunningDiscounts, MarketingSourceFailure>;
  let again: Result<{ buyers: number; boughtAgain: number }, MarketingSourceFailure>;
  let asked: {
    running: unknown[];
    again: unknown[];
    origins: unknown[];
    orders: unknown[];
    currencies: string[];
  };
  let origins: Awaited<ReturnType<CampaignSources['orderSources']>>;
  let deps: NewBuyersDependencies;

  const promotion = (key: string): RunningDiscount => ({
    key,
    source: 'promotion',
    type: 'CART_DISCOUNT',
    name: key,
    seller: null,
    payer: 'PLATFORM',
    endsAt: null,
    budget: null,
  });

  beforeEach(() => {
    checked.length = 0;
    units = new FakeUnitOfWork();
    historyRead = true;
    asked = { running: [], again: [], origins: [], orders: [], currencies: [] };
    const counts = { firstOrders: 12, repeatOrders: 7, unknownOrders: 1 };
    buyers = [
      { ...counts, newBuyers: 10 },
      { ...counts, newBuyers: 8 },
    ];
    firstOrder = { uses: 5, amount: 2_000n };
    const sold = (key: string, amount: bigint, kind: DiscountSales['kind'] = 'promotion') => ({
      key,
      kind,
      orders: 6,
      unknownOrders: 0,
      sales: amount,
      cost: 100n,
    });
    sales = [
      sold('small', 10n),
      sold('free-shipping:metro', 30n, 'free-shipping'),
      sold('large', 50n),
      sold('free-shipping:far', 25n, 'free-shipping'),
      { ...sold('few', 5n), orders: 2 },
    ];
    running = ok({
      running: 9,
      firstOrderOn: true,
      freeDeliveryOn: true,
      items: [
        promotion('free-shipping'),
        promotion('large'),
        promotion('few'),
        promotion('unused'),
      ],
    });
    again = ok({ buyers: 20, boughtAgain: 5 });
    // Seven first orders by an invite (one of two sellers), a later order, and one of a link alone.
    origins = ok({
      countsLinks: false,
      links: [],
      orders: [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ({
        orderId: id<'Order'>(n),
        source: n === 9 ? { kind: 'CAMPAIGN_LINK' as const, id: id<'CampaignLink'>(0x11) } : null,
        friendIfFirst: n !== 9,
      })),
    });
    const paid = (n: number, seller: number) => ({
      orderId: id<'Order'>(n),
      sellerOrderId: id<'SellerOrder'>(n * 16 + seller),
      goods: 1_000n,
      goodsTax: 0n,
      refundedGoods: 0n,
      cancelled: n === 2,
      buyerFirstOrder: n !== 8,
    });
    let ranges = 0;
    deps = {
      origins: {
        orderSources: (context, window) => {
          asked.origins.push({ context, window });
          return Promise.resolve(origins);
        },
      },
      orders: {
        sellerOrdersOf: (_market, _currency, orderIds) => {
          asked.orders.push(orderIds);
          const all = [paid(1, 2), ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => paid(n, 1))];
          return Promise.resolve(all.filter((one) => orderIds.includes(one.orderId)));
        },
      },
      unitOfWork: units,
      reader: {
        historyRead: () => Promise.resolve(historyRead),
        discountTotals: () =>
          Promise.resolve({
            byKind: [{ kind: 'first-order', ...firstOrder }],
          } as unknown as RecordedTotals),
        salesByDiscount: (_market, currency) => {
          asked.currencies.push(currency);
          return Promise.resolve(sales);
        },
        buyerCounts: (_market, currency) => {
          asked.currencies.push(currency);
          ranges += 1;
          return Promise.resolve(buyers[ranges - 1]!);
        },
        costOfUses: () => Promise.reject(new Error('not asked')),
      } satisfies MarketingReader,
      sources: {
        running: (context, rankedKeys, limit) => {
          asked.running.push({ context, rankedKeys, limit });
          return Promise.resolve(running);
        },
        repeatBuyers: (context, window, withinDays) => {
          asked.again.push({ context, window, withinDays });
          return Promise.resolve(again);
        },
        couponFigures: () => Promise.reject(new Error('not asked')),
        referralFigures: () => Promise.reject(new Error('not asked')),
      } satisfies MarketingSources,
      zone,
      clock: new FixedClock(NOW),
    };
  });

  const newBuyers = (context = admin) =>
    new ViewMarketplaceNewBuyers(gate, deps).execute(context, PERIOD);
  const discounts = (context = admin) =>
    new ViewMarketplaceRunningDiscounts(gate, deps).execute(context, PERIOD);

  it('needs both keys, and an admin acting as themselves', async () => {
    for (const read of [newBuyers, discounts]) {
      await read();
      for (const other of [person('seller'), actingAs]) {
        expect(await read(other)).toEqual(err({ code: 'access.denied' }));
      }
    }
    const both = ['commission-payouts.settlement.view', 'promotions.promotion.manage'];
    expect(checked[0]).toEqual({ kind: 'permissions', allOf: both });
    expect(new Set(checked.map((rule) => JSON.stringify(rule))).size).toBe(1);
    expect(asked.running).toHaveLength(2);
    expect(units.units.every((unit) => unit.options.readOnly === true)).toBe(true);
  });

  it('asks ordering for the group in the Market’s own days and puts the figures together', async () => {
    const out = await newBuyers();
    if (!out.ok) throw new Error('expected an answer');
    const group = { from: '2026-10-16', to: '2026-10-22' };
    // Today is the 22nd in both zones; the last complete day is the 21st, 30 days before is 22 Oct.
    expect(asked.again).toEqual([
      { context: admin, window: windowOf(group as never, zone.zoneOf(market)), withinDays: 30 },
    ]);
    const currency = zone.currencyOf(market);
    expect(asked.currencies).toEqual([currency, currency]);
    expect(out.value.currency).toBe(currency);
    expect(out.value.buyers).toMatchObject({
      newBuyers: 10,
      previousNewBuyers: 8,
      orders: { first: 12, repeat: 7, unknown: 1 },
      boughtAgain: { status: 'available', group, rateBp: 2500 },
      firstOrderDiscount: { costPerNewBuyer: 200n, orders: 5, shareBp: 5000 },
    });
  });

  it('counts the new buyers a friend’s invite brought, each checkout once', async () => {
    const out = await newBuyers();
    expect(out.ok && out.value.buyers.friendInvites).toEqual({
      status: 'available',
      buyers: 7,
      shareBp: 7000,
    });
    const { from, to } = windowOf(
      (out.ok ? out.value.period.current : null) as never,
      zone.zoneOf(market),
    );
    // Placed up to a week before it was paid, and stored up to an hour after.
    expect(asked.origins).toEqual([
      {
        context: admin,
        window: { from: from.subtract({ hours: 168 }), to: to.add({ hours: 1 }) },
      },
    ]);
    // The order of a link alone is not asked about.
    expect(asked.orders).toEqual([[1, 2, 3, 4, 5, 6, 7, 8].map((n) => id(n))]);
  });

  it('holds back a few invited buyers, and has no line for none, no key or no marketing', async () => {
    const invites = async () => {
      buyers = [buyers[0]!, buyers[1]!, ...buyers];
      const out = await newBuyers();
      return out.ok ? out.value.buyers.friendInvites : out.error;
    };
    if (!origins.ok) throw new Error('fixture');
    const all = origins.value;
    origins = ok({ ...all, orders: all.orders!.slice(0, 4) });
    expect(await invites()).toEqual({ status: 'not-enough-data', minimum: 5 });
    // A later order of an invited buyer, and a link.
    origins = ok({ ...all, orders: all.orders!.slice(7) });
    expect(await invites()).toBeNull();
    origins = err({ code: 'access.denied' });
    expect(await invites()).toBeNull();
    origins = err({ code: 'marketing.unavailable' });
    expect(await invites()).toBeNull();
  });

  it('says that the invites cannot be read, and keeps the rest', async () => {
    const unavailable = { newBuyers: 10, friendInvites: { status: 'unavailable' } };
    const read = async (more: Partial<NewBuyersDependencies>) => {
      buyers = [buyers[0]!, buyers[1]!, ...buyers];
      const out = await new ViewMarketplaceNewBuyers(gate, { ...deps, ...more }, 10).execute(
        admin,
        PERIOD,
      );
      expect(out.ok && out.value.buyers).toMatchObject(unavailable);
    };
    await read({ origins: { orderSources: () => new Promise(() => undefined) } });
    await read({ orders: { sellerOrdersOf: () => Promise.reject(new Error('down')) } });
    if (!origins.ok) throw new Error('fixture');
    origins = ok({ ...origins.value, orders: null });
    await read({});
  });

  it('keeps the rest of the section when ordering cannot answer, but not when it refuses', async () => {
    again = err({ code: 'access.unavailable' });
    const out = await newBuyers();
    expect(out.ok && out.value.buyers).toMatchObject({
      newBuyers: 10,
      boughtAgain: { status: 'unavailable' },
    });
    again = err({ code: 'access.denied' });
    expect(await newBuyers()).toEqual(err({ code: 'access.denied' }));
  });

  it('does not wait for a slow count of "bought again"', async () => {
    deps = {
      ...deps,
      sources: { ...deps.sources, repeatBuyers: () => new Promise(() => undefined) },
    };
    const out = await new ViewMarketplaceNewBuyers(gate, deps, 10).execute(admin, PERIOD);
    expect(out.ok && out.value.buyers).toMatchObject({
      newBuyers: 10,
      boughtAgain: { status: 'unavailable' },
    });
  });

  it('ranks the running discounts by sales, free delivery as one, and gives each its figures', async () => {
    const out = await discounts();
    if (!out.ok) throw new Error('expected an answer');
    expect(asked.running).toEqual([
      { context: admin, rankedKeys: ['free-shipping', 'large', 'small', 'few'], limit: 5 },
    ]);
    expect(out.value.running).toBe(9);
    expect(out.value.rows.map((row) => [row.discount.key, row.figures])).toEqual([
      ['free-shipping', expect.objectContaining({ orders: 12, sales: 55n, cost: 200n })],
      ['large', expect.objectContaining({ orders: 6, sales: 50n })],
      ['few', { status: 'not-enough-data', minimum: 5 }],
      ['unused', expect.objectContaining({ orders: 0, sales: 0n, cost: 0n })],
    ]);
  });

  it('says preparing for sales and first-order cost until the older uses are in', async () => {
    historyRead = false;
    const rows = await discounts();
    expect(rows.ok && rows.value.rows.every((row) => row.figures.status === 'preparing')).toBe(
      true,
    );
    const out = await newBuyers();
    expect(out.ok && out.value.buyers.firstOrderDiscount).toEqual({ status: 'preparing' });
    expect(out.ok && out.value.buyers.newBuyers).toBe(10);
  });

  it('passes a refusal of promotions through and is unavailable when a read throws', async () => {
    for (const read of [newBuyers, discounts]) {
      running = err({ code: 'access.denied' });
      expect(await read()).toEqual(err({ code: 'access.denied' }));
    }
    deps = {
      ...deps,
      sources: { ...deps.sources, running: () => Promise.reject(new TypeError()) },
    };
    for (const read of [newBuyers, discounts]) {
      buyers.push(...buyers);
      expect(await read()).toEqual(err({ code: 'access.unavailable' }));
    }
  });
});
