import { money, ok, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import { CountedPurchaseFacts } from '../../src/modules/memberships/application/counting/counted-purchase-facts';
import type { CountingDependencies } from '../../src/modules/memberships/application/counting/counting-dependencies';
import {
  readPurchaseTotals,
  SWEEP_PAGE,
} from '../../src/modules/memberships/application/counting/counting-flow';
import { CountClubOrder } from '../../src/modules/memberships/application/use-cases/count-club-order.use-case';
import { ForgetClubBuyer } from '../../src/modules/memberships/application/use-cases/forget-club-buyer.use-case';
import { ReconcileClubOrders } from '../../src/modules/memberships/application/use-cases/reconcile-club-orders.use-case';
import type { DeliveredPurchase } from '../../src/modules/memberships/domain/counting/counted-order';
import { countingWindow } from '../../src/modules/memberships/domain/counting/purchase-totals';
import { ConfigMarketFacts } from '../../src/modules/memberships/infrastructure/config-market-facts';
import { PrismaMembersRepository } from '../../src/modules/memberships/infrastructure/prisma-members.repository';
import { PrismaPlanBuilderRepository } from '../../src/modules/memberships/infrastructure/prisma-plan-builder.repository';
import { PrismaCountedOrdersRepository } from '../../src/modules/memberships/infrastructure/counting/prisma-counted-orders.repository';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { testDatabaseUrl } from './test-database';
import { FakeTaxTopics } from '../support/fake-tax-topics';

// The buyer club's order counting as the application role, in both Market fixtures (membership plan
// PR 1.1): one row per seller order under repeated and concurrent events, refunds that only grow,
// a resumable sweep, erasure within the Market, and the CHECKs and grants behind them. Only this
// file writes memberships.club_counted_orders and club_counting_sweeps.

const T0 = Temporal.Instant.from('2027-03-01T09:00:00Z');
const CHECK = '23514';
const DENIED = '42501';
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

describe.each(TEST_MARKETS)('club order counting in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const currency = code === 'AU' ? 'AUD' : 'JPY';
  const clock = new FixedClock(T0);
  const ids = new UuidV7IdGenerator(clock);
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const system = testCallContext(market, 'system');
  const marketFacts = new ConfigMarketFacts(markets, new FakeTaxTopics());
  let db: Persistence;
  let sql: Client;
  let repository: PrismaCountedOrdersRepository;
  let deps: CountingDependencies;
  let items: DeliveredPurchase[];
  let pagesLeft: number;

  beforeAll(async () => {
    db = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
    repository = new PrismaCountedOrdersRepository(db.service);
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
  });
  beforeEach(() => {
    items = [];
    pagesLeft = Infinity;
    deps = {
      unitOfWork: db.unitOfWork,
      counted: repository,
      clock,
      ids,
      members: new PrismaMembersRepository(db.service),
      planBuilder: new PrismaPlanBuilderRepository(db.service, ids),
      marketFacts,
      purchases: new CountedPurchaseFacts(
        { unitOfWork: db.unitOfWork, counted: repository },
        marketFacts,
      ),
      peers: {
        accounts: { existing: (_c, accountIds) => Promise.resolve(new Set(accountIds)) },
        purchases: {
          one: (_c, request) =>
            Promise.resolve(
              items.find((item) => item.sellerOrderId === request.sellerOrderId) ?? 'not-countable',
            ),
          page: (_c, request) => {
            pagesLeft -= 1;
            if (pagesLeft < 0) return Promise.resolve('unavailable');
            const start =
              request.after === null
                ? 0
                : items.findIndex((i) => i.sellerOrderId === request.after!.sellerOrderId) + 1;
            const page = items.slice(start, start + request.limit);
            return Promise.resolve({
              items: page,
              uncountable: 0,
              next: page.length < request.limit ? null : page.at(-1)!,
            });
          },
        },
      },
    };
  });

  const deliver = (over: Partial<DeliveredPurchase> = {}): DeliveredPurchase => {
    const purchase: DeliveredPurchase = {
      orderId: ids.next<'Order'>(),
      sellerOrderId: ids.next<'SellerOrder'>(),
      accountId: ids.next<'Account'>(),
      deliveredAt: T0.subtract({ hours: 2 }),
      currency,
      paidGoods: 5000n,
      refunds: [],
      ...over,
    };
    items.push(purchase);
    return purchase;
  };
  const refunded = (purchase: DeliveredPurchase, amount: bigint, cause: 'fault' | 'other') => {
    const next = {
      ...purchase,
      refunds: [...purchase.refunds, { amount, cause, requestedAt: T0.subtract({ hours: 1 }) }],
    };
    items[items.findIndex((i) => i.sellerOrderId === purchase.sellerOrderId)] = next;
    return next;
  };
  const count = (purchase: DeliveredPurchase) =>
    new CountClubOrder(gate, deps).execute(system, {
      orderId: purchase.orderId,
      sellerOrderId: purchase.sellerOrderId,
    });
  const reconcile = () => new ReconcileClubOrders(gate, deps).execute(system, {});
  const rowsOf = async (accountId: string) =>
    (
      await sql.query<Record<string, unknown>>(
        `SELECT market_id, seller_order_id, paid_goods_minor, refunded_goods_minor,
                refund_kept_minor, currency
           FROM memberships.club_counted_orders WHERE account_id = $1 ORDER BY seller_order_id`,
        [accountId],
      )
    ).rows;

  it('keeps one row under concurrent repeated events, and refunds only grow', async () => {
    const purchase = deliver();
    const results = await Promise.all(Array.from({ length: 6 }, () => count(purchase)));
    expect(results.every((r) => r.ok)).toBe(true);
    const row = {
      market_id: code,
      seller_order_id: purchase.sellerOrderId,
      paid_goods_minor: '5000',
      currency,
    };
    expect(await rowsOf(purchase.accountId)).toEqual([
      { ...row, refunded_goods_minor: '0', refund_kept_minor: '0' },
    ]);

    const once = refunded(purchase, 1000n, 'other');
    refunded(once, 500n, 'fault');
    await Promise.all([count(purchase), count(purchase)]);
    const after = [{ ...row, refunded_goods_minor: '1500', refund_kept_minor: '500' }];
    expect(await rowsOf(purchase.accountId)).toEqual(after);
    // A handler that read the order before the refunds.
    items = [purchase];
    expect((await count(purchase)).ok).toBe(true);
    expect(await rowsOf(purchase.accountId)).toEqual(after);
  });

  it('totals the last 90 local days, with an order of two sellers counted once', async () => {
    const accountId = ids.next<'Account'>();
    const zone = markets.get(market.marketId).timezone;
    const window = countingWindow(T0, 90, zone);
    const edge = { accountId, paidGoods: 3000n };
    await count(deliver({ ...edge, deliveredAt: window.since }));
    await count(deliver({ ...edge, deliveredAt: window.since.subtract({ milliseconds: 1 }) }));
    const orderId = ids.next<'Order'>();
    await count(deliver({ accountId, orderId, paidGoods: 2000n }));
    await count(
      deliver({ accountId, orderId, paidGoods: 1000n, deliveredAt: T0.subtract({ hours: 1 }) }),
    );
    const read = (target = market) =>
      readPurchaseTotals(deps, target, accountId, window, money(3000n, currency));
    expect((await read()).earned).toEqual({ spend: 6000n, orders: 2 });
    expect((await read(other)).earned).toEqual({ spend: 0n, orders: 0 });
  });

  it('the backfill stops and goes on, and a second one gives the same rows', async () => {
    const accountId = ids.next<'Account'>();
    for (let i = 0; i < SWEEP_PAGE + 3; i += 1) deliver({ accountId });
    pagesLeft = 1;
    expect((await reconcile()).ok).toBe(false);
    expect(await rowsOf(accountId)).toHaveLength(SWEEP_PAGE);
    pagesLeft = Infinity;
    expect(await reconcile()).toMatchObject({
      value: { state: 'finished', checked: 3, added: 3 },
    });
    const rows = await rowsOf(accountId);
    expect(rows).toHaveLength(SWEEP_PAGE + 3);
    expect(await reconcile()).toMatchObject({ value: { state: 'idle' } });
    clock.set(T0.add({ hours: 25 }));
    // Two workers at once: one sweep starts, the other finds it started.
    const both = await Promise.all([reconcile(), reconcile()]);
    clock.set(T0);
    expect(both.every((r) => r.ok)).toBe(true);
    expect(both.some((r) => r.ok && r.value.state === 'finished')).toBe(true);
    expect(await rowsOf(accountId)).toEqual(rows);
  });

  it("deletes an erased buyer's rows in this Market only", async () => {
    const mine = deliver();
    const another = deliver();
    await count(mine);
    await count(another);
    const row = {
      ...mine,
      refundedGoods: 0n,
      refundKeptForLevel: 0n,
      sellerOrderId: ids.next<'SellerOrder'>(),
    };
    await db.unitOfWork.run(other, async () => ok(await repository.addMissing(other, [row], T0)));
    const forget = (accountId: Id<'Account'>) =>
      new ForgetClubBuyer(gate, deps).execute(system, { accountId });
    expect(await forget(mine.accountId)).toEqual(ok({ orders: 1 }));
    expect(await forget(mine.accountId)).toEqual(ok({ orders: 0 }));
    expect((await rowsOf(mine.accountId)).map((r) => r['market_id'])).toEqual([other.marketId]);
    expect(await rowsOf(another.accountId)).toHaveLength(1);
  });

  it('refuses amounts that cannot be, and any change but the refunded amounts', async () => {
    const purchase = deliver();
    await count(purchase);
    const where = `WHERE market_id = '${code}' AND seller_order_id = '${purchase.sellerOrderId}'`;
    const update = (set: string) =>
      sql.query(`UPDATE memberships.club_counted_orders SET ${set} ${where}`);
    await expect(update('refunded_goods_minor = 5001')).rejects.toMatchObject({ code: CHECK });
    await expect(update('refund_kept_minor = 1')).rejects.toMatchObject({ code: CHECK });
    await expect(update('refund_kept_minor = -1')).rejects.toMatchObject({ code: CHECK });
    await expect(update('paid_goods_minor = 9000')).rejects.toMatchObject({ code: DENIED });
    await expect(
      sql.query(`DELETE FROM memberships.club_counting_sweeps WHERE market_id = '${code}'`),
    ).rejects.toMatchObject({ code: DENIED });
  });
});
