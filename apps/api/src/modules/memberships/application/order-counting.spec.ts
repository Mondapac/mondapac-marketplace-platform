import { err, money, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { buyerClubPlans } from '../domain/buyer-club';
import type { DeliveredPurchase } from '../domain/counting/counted-order';
import { ConfigMarketFacts } from '../infrastructure/config-market-facts';
import { CountedPurchaseFacts } from './counting/counted-purchase-facts';
import type { CountingDependencies } from './counting/counting-dependencies';
import { readPurchaseTotals, SWEEP_LOOKBACK_DAYS, SWEEP_PAGE } from './counting/counting-flow';
import type { DeliveredPurchases } from './ports/delivered-purchases';
import { InMemoryCountedOrders } from './testing/in-memory-counted-orders';
import { InMemoryMembers } from './testing/in-memory-members';
import { InMemoryPlanBuilder } from './testing/in-memory-plan-builder';
import { CountClubOrder } from './use-cases/count-club-order.use-case';
import { ForgetClubBuyer } from './use-cases/forget-club-buyer.use-case';
import { ReconcileClubOrders } from './use-cases/reconcile-club-orders.use-case';
import { FakeTaxTopics } from '../../../../test/support/fake-tax-topics';

// The buyer club's order counting in memory on both Market fixtures (membership plan PR 1.1): the
// events and the daily compare write the same rows, whatever their order and however often they
// run; an erased buyer keeps none; a sweep that stopped goes on from its page.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2027-03-01T09:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const BUYER = id<'Account'>(0xb1);
const OTHER = id<'Account'>(0xb2);

/** The Market's orders as the worker reads them; `down` makes every answer unavailable. */
class Orders implements DeliveredPurchases {
  readonly items: DeliveredPurchase[] = [];
  down = false;
  failAfterPages = Infinity;
  pages = 0;
  /** Runs after a read and before its answer is used, to let something else happen meanwhile. */
  meanwhile: () => Promise<unknown> = () => Promise.resolve();

  async one(_c: CallContext, request: { readonly sellerOrderId: string }) {
    if (this.down) return 'unavailable' as const;
    const found = this.items.find((item) => item.sellerOrderId === request.sellerOrderId);
    await this.meanwhile();
    return found ?? ('not-countable' as const);
  }

  page(...[, request]: Parameters<DeliveredPurchases['page']>) {
    this.pages += 1;
    if (this.down || this.pages > this.failAfterPages) {
      return Promise.resolve('unavailable' as const);
    }
    const key = (at: Temporal.Instant, sellerOrderId: string) =>
      `${at.epochMilliseconds}:${sellerOrderId}`;
    const after = request.after;
    const items = this.items
      .filter(
        (item) =>
          item.deliveredAt.epochMilliseconds >= request.from.epochMilliseconds &&
          item.deliveredAt.epochMilliseconds < request.to.epochMilliseconds &&
          (after === null ||
            key(item.deliveredAt, item.sellerOrderId) >
              key(after.deliveredAt, after.sellerOrderId)),
      )
      .sort((a, b) =>
        key(a.deliveredAt, a.sellerOrderId).localeCompare(key(b.deliveredAt, b.sellerOrderId)),
      )
      .slice(0, request.limit);
    const last = items.at(-1);
    return Promise.resolve({
      items,
      uncountable: 0,
      next: last === undefined || items.length < request.limit ? null : last,
    });
  }
}

describe.each(TEST_MARKET_IDS)('buyer club order counting in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const elsewhere = testMarketContext(
    TEST_MARKET_IDS.find((m) => m !== code)!,
    'default',
  );
  const currency = code === 'AU' ? 'AUD' : 'JPY';
  const system = testCallContext(market, 'system');
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  let clock: FixedClock;
  let orders: Orders;
  let counted: InMemoryCountedOrders;
  let erased: Set<string>;
  let accountsDown: boolean;
  let deps: CountingDependencies;
  let members: InMemoryMembers;
  let builder: InMemoryPlanBuilder;

  beforeEach(() => {
    clock = new FixedClock(T0);
    orders = new Orders();
    counted = new InMemoryCountedOrders();
    erased = new Set();
    accountsDown = false;
    members = new InMemoryMembers();
    builder = new InMemoryPlanBuilder();
    const unitOfWork = new FakeUnitOfWork();
    const marketFacts = new ConfigMarketFacts(markets, new FakeTaxTopics());
    deps = {
      unitOfWork,
      counted,
      members,
      planBuilder: builder,
      marketFacts,
      purchases: new CountedPurchaseFacts({ unitOfWork, counted }, marketFacts),
      ids: new SequenceIdGenerator(clock),
      peers: {
        purchases: orders,
        accounts: {
          existing: (_c, accountIds) =>
            Promise.resolve(
              accountsDown ? 'unavailable' : new Set(accountIds.filter((a) => !erased.has(a))),
            ),
        },
      },
      clock,
    };
  });

  let n = 0x1000;
  const deliver = (over: Partial<DeliveredPurchase> = {}) => {
    const purchase: DeliveredPurchase = {
      orderId: id<'Order'>((n += 1)),
      sellerOrderId: id<'SellerOrder'>((n += 1)),
      accountId: BUYER,
      deliveredAt: T0.subtract({ hours: 2 }),
      currency,
      paidGoods: 5000n,
      refunds: [],
      ...over,
    };
    orders.items.push(purchase);
    return purchase;
  };
  const refund = (purchase: DeliveredPurchase, amount: bigint, cause: 'fault' | 'other') => {
    const i = orders.items.findIndex((item) => item.sellerOrderId === purchase.sellerOrderId);
    const old = orders.items[i]!;
    orders.items[i] = {
      ...old,
      refunds: [...old.refunds, { amount, cause, requestedAt: T0.subtract({ hours: 1 }) }],
    };
  };
  const count = (
    purchase: { readonly orderId: string; readonly sellerOrderId: string },
    context: CallContext = system,
  ) =>
    new CountClubOrder(gate, deps).execute(context, {
      orderId: purchase.orderId,
      sellerOrderId: purchase.sellerOrderId,
    });
  const reconcile = () => new ReconcileClubOrders(gate, deps).execute(system, {});
  const stored = () => [...counted.rows.values()];

  it('writes one row for repeated events, and a refund updates it', async () => {
    const purchase = deliver();
    expect(await count(purchase)).toEqual(ok({ outcome: 'counted' }));
    expect(await count(purchase)).toEqual(ok({ outcome: 'counted' }));
    expect(stored()).toHaveLength(1);
    expect(stored()[0]).toMatchObject({ paidGoods: 5000n, refundedGoods: 0n });
    refund(purchase, 1000n, 'other');
    refund(purchase, 500n, 'fault');
    await count(purchase);
    await count(purchase);
    expect(stored()).toHaveLength(1);
    expect(stored()[0]).toMatchObject({ refundedGoods: 1500n, refundKeptForLevel: 500n });
  });

  it('writes the whole row when the refund event comes before the delivery event', async () => {
    const purchase = deliver();
    refund(purchase, 5000n, 'other');
    await count(purchase); // the refund's event
    await count(purchase); // the delivery's
    expect(stored()).toHaveLength(1);
    expect(stored()[0]).toMatchObject({ refundedGoods: 5000n });
  });

  it('counts nothing for an order that is not delivered, and retries when orders are down', async () => {
    const unknown = { orderId: id<'Order'>(1), sellerOrderId: id<'SellerOrder'>(2) };
    expect(await count(unknown)).toEqual(ok({ outcome: 'not-countable' }));
    orders.down = true;
    expect(await count(unknown)).toEqual(err({ code: 'memberships.unavailable' }));
    orders.down = false;
    const purchase = deliver();
    accountsDown = true;
    expect(await count(purchase)).toEqual(err({ code: 'memberships.unavailable' }));
    expect(stored()).toEqual([]);
  });

  it('a slow handler with an older read never undoes a newer refund', async () => {
    const purchase = deliver();
    await count(purchase);
    orders.meanwhile = async () => {
      orders.meanwhile = () => Promise.resolve();
      refund(purchase, 1000n, 'other');
      await count(purchase);
    };
    await count(purchase); // read before the refund, writes after it
    expect(stored()[0]).toMatchObject({ refundedGoods: 1000n });
  });

  it('an erased buyer gets no row and loses the ones there are', async () => {
    const first = deliver();
    await count(first);
    erased.add(BUYER);
    const second = deliver();
    const kept = deliver({ accountId: OTHER });
    await count(kept);
    expect(await count(second)).toEqual(ok({ outcome: 'counted' }));
    expect(stored().map((row) => row.accountId)).toEqual([OTHER]);
  });

  it('an erasure that finishes while a row is written leaves none', async () => {
    const purchase = deliver();
    const add = counted.addMissing.bind(counted);
    counted.addMissing = async (m, rows) => {
      // Identity erases the account and the deletion job deletes the rows just before this write.
      erased.add(BUYER);
      await counted.removeAllOf(m, [BUYER]);
      return add(m, rows);
    };
    expect((await count(purchase)).ok).toBe(true);
    expect(stored()).toEqual([]);
  });

  it('forgets one buyer in this Market only, and safely twice', async () => {
    await count(deliver());
    await count(deliver());
    await count(deliver({ accountId: OTHER }));
    await counted.addMissing(elsewhere, [
      { ...stored()[0]!, sellerOrderId: id<'SellerOrder'>(0xe1) },
    ]);
    const forget = (accountId: Id<'Account'>, context = system) =>
      new ForgetClubBuyer(gate, deps).execute(context, { accountId });
    expect(await forget(BUYER)).toEqual(ok({ orders: 2 }));
    expect(await forget(BUYER)).toEqual(ok({ orders: 0 }));
    expect(
      stored()
        .map((row) => row.marketId)
        .sort(),
    ).toEqual([code, elsewhere.marketId].sort());
    expect(await forget('nope' as Id<'Account'>)).toEqual(err({ code: 'validation.failed' }));
  });

  it('the backfill writes what is missing or behind once, then rests for a day', async () => {
    const seen = deliver();
    await count(seen);
    refund(seen, 1000n, 'other'); // its event was lost
    deliver({ deliveredAt: T0.subtract({ hours: (SWEEP_LOOKBACK_DAYS - 1) * 24 }) });
    deliver({ deliveredAt: T0.subtract({ hours: (SWEEP_LOOKBACK_DAYS + 1) * 24 }) }); // too old
    expect(await reconcile()).toEqual(
      ok({
        state: 'finished',
        checked: 2,
        added: 1,
        raised: 1,
        mismatched: 0,
        uncountable: 0,
        unevaluated: 0,
      }),
    );
    const rows = stored();
    expect(await reconcile()).toMatchObject({ value: { state: 'idle', checked: 0 } });
    clock.set(T0.add({ hours: 24 }));
    // The oldest one is still inside the look-back; nothing changes.
    expect(await reconcile()).toMatchObject({
      value: { state: 'finished', added: 0, raised: 0, mismatched: 0 },
    });
    expect(stored()).toEqual(rows);
  });

  it('a sweep that stopped goes on after its last page', async () => {
    const total = SWEEP_PAGE * 2 + 5;
    for (let i = 0; i < total; i += 1) {
      deliver({ deliveredAt: T0.subtract({ hours: 1 + Math.floor(i / 7) }) });
    }
    orders.failAfterPages = 1;
    expect(await reconcile()).toEqual(err({ code: 'memberships.unavailable' }));
    expect(stored()).toHaveLength(SWEEP_PAGE);
    orders.failAfterPages = Infinity;
    clock.set(T0.add({ hours: 1 }));
    expect(await reconcile()).toMatchObject({
      value: { state: 'finished', checked: SWEEP_PAGE + 5, added: SWEEP_PAGE + 5 },
    });
    expect(stored()).toHaveLength(total);
  });

  it('reports a row that says something the orders cannot, and leaves it', async () => {
    const purchase = deliver();
    await count(purchase);
    const key = [...counted.rows.keys()][0]!;
    counted.rows.set(key, { ...counted.rows.get(key)!, paidGoods: 4999n });
    expect(await reconcile()).toMatchObject({ value: { mismatched: 1, raised: 0 } });
    expect(stored()[0]).toMatchObject({ paidGoods: 4999n });
  });

  it('totals a buyer over a window from the rows, with the plan numbers as arguments', async () => {
    const orderId = id<'Order'>(0xabc);
    await count(deliver({ orderId, paidGoods: 2000n, deliveredAt: T0.subtract({ hours: 9 }) }));
    await count(deliver({ orderId, paidGoods: 1000n, deliveredAt: T0.subtract({ hours: 2 }) }));
    const window = { since: T0.subtract({ hours: 5 }), until: T0 };
    expect(
      await readPurchaseTotals(deps, market, BUYER, window, money(3000n, currency)),
    ).toMatchObject({ earned: { spend: 1000n, orders: 1 } });
  });

  describe('with a club that is on', () => {
    /** The seeded club's plans, published, in a program that is on. */
    async function openClub() {
      const programId = id<'MembershipProgram'>(0xc0);
      const zone = markets.get(market.marketId).timezone;
      const made = { version: 1, createdAt: T0, createdBy: null };
      const program = { id: programId, key: 'club', name: 'Club', audience: 'buyer' as const };
      await builder.addProgram(market, { ...program, timeZone: zone, status: 'on', ...made });
      for (const [index, { key, draft }] of buyerClubPlans(currency).entries()) {
        const planId = id<'MembershipPlan'>(0xd0 + index);
        const plan = { id: planId, programId, key, rank: index + 1, isDefault: index === 0 };
        await builder.addPlan(market, { ...plan, retiredAt: null, ...made });
        await builder.addPublishedVersion(market, {
          id: id<'MembershipPlanVersion'>(0xe0 + index),
          planId,
          number: 1,
          content: draft,
          publishedAt: T0,
          publishedBy: null,
          offers: [],
          reason: null,
          appliesToMembers: false,
        });
      }
    }
    const planOf = (accountId = BUYER) => {
      const row = members.members.find((member) => member.memberId === accountId);
      return builder.plans.find((plan) => plan.id === row?.plan?.id)?.key ?? null;
    };
    const unit = currency === 'JPY' ? 1n : 100n;

    it('a delivery reaches a level, a refund of it ends it, one for a fault does not', async () => {
      await openClub();
      const purchase = deliver({ paidGoods: 250n * unit });
      await count(purchase);
      expect(planOf()).toBe('silver');
      refund(purchase, 100n * unit, 'fault');
      await count(purchase);
      expect(planOf()).toBe('silver');
      refund(purchase, 1n * unit, 'other');
      await count(purchase);
      expect(planOf()).toBe('bronze');
    });

    it('counts orders from the smallest order of the plan', async () => {
      await openClub();
      for (let i = 0; i < 4; i += 1) await count(deliver({ paidGoods: 30n * unit }));
      await count(deliver({ paidGoods: 29n * unit }));
      expect(planOf()).toBe('bronze');
      await count(deliver({ paidGoods: 30n * unit }));
      expect(planOf()).toBe('silver');
    });

    it('the daily walk puts everyone with orders on a plan after the club opens', async () => {
      await count(deliver({ paidGoods: 500n * unit }));
      await count(deliver({ accountId: OTHER, paidGoods: 10n * unit }));
      expect(members.members).toEqual([]);
      await openClub();
      expect(await reconcile()).toMatchObject({ value: { state: 'finished', unevaluated: 0 } });
      expect([planOf(), planOf(OTHER)]).toEqual(['gold', 'bronze']);
    });

    it('retries an event whose evaluation failed, and a walk goes past it', async () => {
      await openClub();
      const purchase = deliver({ paidGoods: 250n * unit });
      const fail = () => {
        throw new Error('store down');
      };
      members.beforeSave = fail;
      expect(await count(purchase)).toEqual(err({ code: 'memberships.unavailable' }));
      expect(stored()).toHaveLength(1);
      expect(await count(purchase)).toEqual(ok({ outcome: 'counted' }));
      expect(planOf()).toBe('silver');
      members.beforeSave = fail;
      expect(await reconcile()).toMatchObject({ value: { state: 'finished', unevaluated: 1 } });
    });

    it('an erased buyer keeps no plan, also when the erasure runs during the evaluation', async () => {
      await openClub();
      await count(deliver({ paidGoods: 250n * unit }));
      await new ForgetClubBuyer(gate, deps).execute(system, { accountId: BUYER });
      expect([members.members, members.sources, members.changes]).toEqual([[], [], []]);
      members.beforeSave = async () => {
        erased.add(BUYER);
        await new ForgetClubBuyer(gate, deps).execute(system, { accountId: BUYER });
      };
      await count(deliver({ paidGoods: 250n * unit }));
      expect([members.members, members.sources, members.changes]).toEqual([[], [], []]);
      expect(stored()).toEqual([]);
    });
  });

  it('only the system may call the use cases', async () => {
    const purchase = deliver();
    const buyer = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'customer',
        accountId: BUYER,
        sessionId: id<'Session'>(0x5e),
        sellerId: null,
      }),
    );
    expect((await count(purchase, buyer)).ok).toBe(false);
    expect((await new ReconcileClubOrders(gate, deps).execute(buyer, {})).ok).toBe(false);
    expect((await new ForgetClubBuyer(gate, deps).execute(buyer, { accountId: BUYER })).ok).toBe(
      false,
    );
  });
});
