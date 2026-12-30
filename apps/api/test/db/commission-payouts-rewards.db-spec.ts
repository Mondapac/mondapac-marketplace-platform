import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { CommissionPayoutsDependencies } from '../../src/modules/commission-payouts/application/commission-payouts-dependencies';
import { CloseCommissionRewards } from '../../src/modules/commission-payouts/application/use-cases/close-commission-rewards.use-case';
import { CommissionRates } from '../../src/modules/commission-payouts/application/use-cases/commission-rates.use-case';
import { GrantCommissionRewards } from '../../src/modules/commission-payouts/application/use-cases/grant-commission-rewards.use-case';
import { HoldCommissionRewards } from '../../src/modules/commission-payouts/application/use-cases/hold-commission-rewards.use-case';
import { RecordRefund } from '../../src/modules/commission-payouts/application/use-cases/record-refund.use-case';
import { RecordSellerOrderPaid } from '../../src/modules/commission-payouts/application/use-cases/record-seller-order-paid.use-case';
import { ReleaseCancelledRewards } from '../../src/modules/commission-payouts/application/use-cases/release-cancelled-rewards.use-case';
import { SettleRewardHolds } from '../../src/modules/commission-payouts/application/use-cases/settle-reward-holds.use-case';
import { StaleRewardHolds } from '../../src/modules/commission-payouts/application/use-cases/stale-reward-holds.use-case';
import {
  ViewOwnCommissionRewards,
  viewOwnCommissionRewards,
} from '../../src/modules/commission-payouts/application/use-cases/view-own-commission-rewards.use-case';
import type { BookPage } from '../../src/modules/commission-payouts/application/ports/money-books';
import type {
  CommissionRewardGrant,
  RewardedSellerOrder,
} from '../../src/modules/commission-payouts/contracts';
import { MarketCommissionReader } from '../../src/modules/commission-payouts/application/market-commission-reader';
import { PrismaMarketCommissionRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-market-commission.repository';
import { ConfigCommissionPolicy } from '../../src/modules/commission-payouts/infrastructure/config-commission-policy';
import type { CommissionTaxTerms } from '../../src/modules/commission-payouts/domain/commission';
import { PrismaCommissionDocumentRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-commission-document.repository';
import { PrismaCommissionRewardRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-commission-reward.repository';
import { PrismaMoneyBooksReader } from '../../src/modules/commission-payouts/infrastructure/prisma-money-books.reader';
import { PrismaLedgerReportReader } from '../../src/modules/commission-payouts/infrastructure/prisma-ledger-report.reader';
import { PrismaOfferCategoryRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-offer-category.repository';
import { PrismaSellerSettingRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-seller-setting.repository';
import { PrismaLedgerRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-ledger.repository';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { retryPauseMs } from '../../src/platform/persistence/prisma-unit-of-work';
import { issueDelivery } from '../../src/platform/persistence/outbox/delivery-ledger';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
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
import { FakeCommissionTax } from '../support/fake-commission-tax';

// Commission rewards on PostgreSQL (marketing plan PR 3.6), in both Market fixtures: given once and
// closed for good, held by orders that race for the last cents, used, given back and returned, with
// the ledger's rows next to them. After every test, what a reward has given is what its movements say.

const T0 = Temporal.Instant.from('2026-10-14T10:00:00Z');
const CHECK = '23514';
const NO_PRIVILEGE = '42501';
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

describe.each(TEST_MARKETS)('commission rewards in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const currency = code === 'AU' ? 'AUD' : 'JPY';
  const ids = new UuidV7IdGenerator(new FixedClock(T0));
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const system = testCallContext(market, 'system', 'rw-system-abcd');
  const customer = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'customer',
      accountId: ids.next<'Account'>(),
      sessionId: ids.next<'Session'>(),
      sellerId: null,
    }),
    'rw-customer-abcd',
  );
  let now = T0;
  let rewardsAllowed = true;
  /** Units tried again after a deadlock or a serialization failure. */
  let retries = 0;
  let audited: { action: string; targetId: string }[];
  let db: Persistence;
  let rewards: PrismaCommissionRewardRepository;
  let ledger: PrismaLedgerRepository;
  let deps: CommissionPayoutsDependencies;
  let sql: Client;

  beforeAll(async () => {
    db = createPersistence({
      pause: (attempt) => {
        retries += 1;
        return new Promise((resolve) => setTimeout(resolve, retryPauseMs(attempt)));
      },
    });
    rewards = new PrismaCommissionRewardRepository(db.service);
    ledger = new PrismaLedgerRepository(db.service);
    const policy = new ConfigCommissionPolicy(markets, new FakeTaxTopics());
    deps = {
      unitOfWork: db.unitOfWork,
      commissionTax: new FakeCommissionTax(),
      marketCommission: new MarketCommissionReader(
        policy,
        new PrismaMarketCommissionRepository(db.service),
      ),
      sellerSettings: new PrismaSellerSettingRepository(db.service),
      offerCategories: new PrismaOfferCategoryRepository(db.service),
      rewards,
      ledger,
      documents: new PrismaCommissionDocumentRepository(db.service),
      policy: {
        settings: (at: MarketContext) => policy.settings(at),
        rewardsOpen: () => Promise.resolve(rewardsAllowed),
      },
      outbox: { append: () => Promise.resolve() },
      audit: {
        record: (_context: CallContext, entry: { action: string; targetId: string }) => {
          audited.push(entry);
          return Promise.resolve();
        },
      },
      review: { reportNegativeBalance: () => undefined },
      ids,
      clock: { now: () => now },
    } as unknown as CommissionPayoutsDependencies;
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });
  beforeEach(() => {
    now = T0;
    rewardsAllowed = true;
    retries = 0;
    audited = [];
  });
  afterEach(async () => {
    const { rows } = await sql.query<{ id: string }>(
      `SELECT r.id FROM commission_payouts.commission_rewards r
         LEFT JOIN commission_payouts.commission_reward_entries e ON e.reward_id = r.id
        WHERE r.market_id = $1
        GROUP BY r.id, r.taken_minor
       HAVING r.taken_minor <> COALESCE(SUM(CASE e.kind WHEN 'HOLD' THEN e.amount ELSE -e.amount END), 0)`,
      [market.marketId],
    );
    expect(rows).toEqual([]);
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
  });

  const sourceOf = () => ({ kind: 'SELLER_REFERRAL' as const, id: ids.next() });
  const grant = (
    source: ReturnType<typeof sourceOf>,
    ...grants: readonly CommissionRewardGrant[]
  ) => new GrantCommissionRewards(gate, deps).execute(system, { source, grants });
  const close = (source: ReturnType<typeof sourceOf>, reason: unknown = 'FRAUD') =>
    new CloseCommissionRewards(gate, deps).execute(system, { source, reason });
  const amountFor = (sellerId: Id<'Seller'>, amountMinor: bigint): CommissionRewardGrant => ({
    part: 'REFERRER_AMOUNT',
    sellerId,
    amountMinor,
    months: 3,
  });
  const rateFor = (sellerId: Id<'Seller'>, capMinor: bigint | null): CommissionRewardGrant => ({
    part: 'SHOP_RATE',
    sellerId,
    rateBps: 500,
    months: 1,
    capMinor,
  });
  /** A paid order of one line: 2 units, 2000 without tax, 15 %: a commission of 300. */
  const orderOf = (sellerId: Id<'Seller'>, quotedReward = 300n) => {
    const line = {
      orderLineId: ids.next<'OrderLine'>(),
      lineAmount: 2000n,
      taxInclusive: false,
      taxRateBps: 1000,
      commissionRateBps: 1500,
    };
    const sellerOrder = { sellerOrderId: ids.next<'SellerOrder'>(), sellerId };
    return {
      orderId: ids.next<'Order'>(),
      sellerOrderId: sellerOrder.sellerOrderId,
      sellerId,
      line,
      held: {
        ...sellerOrder,
        lines: [{ ...line, quotedReward }],
      } satisfies RewardedSellerOrder,
    };
  };
  type TestOrder = ReturnType<typeof orderOf>;
  const hold = (order: TestOrder, context: CallContext = customer) =>
    new HoldCommissionRewards(gate, deps).execute(context, {
      orderId: order.orderId,
      sellerOrders: [order.held],
    });
  const pay = (order: TestOrder, paidAt = T0, commissionTax: CommissionTaxTerms | null = null) =>
    new RecordSellerOrderPaid(gate, deps).execute(system, {
      orderId: order.orderId,
      sellerOrderId: order.sellerOrderId,
      sellerId: order.sellerId,
      currency,
      shipping: 0n,
      paidAt,
      commissionTax,
      lines: [order.line],
    });
  const refund = (
    order: TestOrder,
    unitsBefore: number,
    units: number,
    refundId = ids.next<'Refund'>(),
    lossBearer: 'seller' | 'platform' = 'seller',
  ) =>
    new RecordRefund(gate, deps).execute(system, {
      refundId,
      orderId: order.orderId,
      sellerOrderId: order.sellerOrderId,
      sellerId: order.sellerId,
      currency,
      lossBearer,
      settledAt: T0,
      shipping: null,
      lines: [{ orderLineId: order.line.orderLineId, units, unitsBefore, lineQuantity: 2 }],
    });
  const settle = (order: TestOrder, outcome: 'cancelled' | 'confirmed') =>
    new SettleRewardHolds(gate, deps).execute(system, { orderId: order.orderId, outcome });
  const cancelled = (order: TestOrder, eventId = ids.next<'event'>()) =>
    new ReleaseCancelledRewards(gate, deps).execute(system, {
      delivery: issueDelivery(
        { subscriber: 'commission-payouts.release-cancelled-rewards', eventId, attempt: 1 },
        market,
        () => now,
      ),
      orderId: order.orderId,
    });
  const read = async <T>(work: () => Promise<T>): Promise<T> => {
    const result = await db.unitOfWork.run(market, async () => ok(await work()), {
      readOnly: true,
    });
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };
  const rewardsOf = (source: ReturnType<typeof sourceOf>) =>
    read(() => rewards.bySource(market, source));
  const taken = async (source: ReturnType<typeof sourceOf>) =>
    (await rewardsOf(source)).map((reward) => reward.takenMinor);
  const statusOf = async (order: TestOrder) =>
    (await read(() => rewards.holdsOf(market, order.orderId))).map((one) => one.status);
  const commissionRows = async (order: TestOrder) =>
    (await read(() => ledger.listSellerOrder(market, order.sellerOrderId)))
      .filter((row) => row.kind === 'commission' || row.kind === 'refund-commission')
      .map((row) => [row.kind, row.amount.amount, row.rewardAmount ?? null]);
  const codeOf = (promise: Promise<unknown>) =>
    promise.then(
      () => 'allowed',
      (error: { code?: string }) => error.code,
    );

  it('the nightly check finds the reward whose counter is not the sum of its entries', async () => {
    const books = new PrismaMoneyBooksReader(db.service);
    const find = async (page: number) => {
      const found = [];
      let after: string | null = null;
      for (;;) {
        const from: string | null = after;
        // Not read only: a named statement needs a transaction (ADR-0025).
        const answer: Result<BookPage, never> = await db.unitOfWork.run<BookPage, never>(
          market,
          async () => ok(await books.rewards(market, from, page, 501)),
        );
        if (!answer.ok) throw new Error('unit failed');
        found.push(...answer.value.differences);
        if (answer.value.read < page) return found;
        after = answer.value.last;
      }
    };
    const sellerId = ids.next<'Seller'>();
    const [good, bad] = [sourceOf(), sourceOf()];
    for (const source of [good, bad]) await grant(source, amountFor(sellerId, 900n));
    const order = orderOf(sellerId);
    expect(await hold(order)).toMatchObject({ ok: true });
    expect(await find(1000)).toEqual([]);

    const [reward] = await rewardsOf(bad);
    const add = (minor: number) =>
      sql.query(
        `UPDATE commission_payouts.commission_rewards SET taken_minor = taken_minor + $2
          WHERE id = $1`,
        [reward!.id, minor],
      );
    await add(7);
    try {
      // The same answer however the book is cut into pages.
      for (const page of [2, 1000]) {
        expect(await find(page)).toEqual([
          {
            check: 'commission-rewards',
            kind: 'reward-entries',
            subjectType: 'commission-reward',
            subjectRef: reward!.id,
            providerRef: null,
            sellerIds: [sellerId],
            orderId: null,
            ours: { amountMinor: reward!.takenMinor + 7n, currency, state: null },
            stripe: { amountMinor: reward!.takenMinor, currency, state: null },
          },
        ]);
      }
    } finally {
      await add(-7);
    }
  });

  it('gives each part once, a lower rate after the last one, and audits only what is new', async () => {
    const sellerId = ids.next<'Seller'>();
    const [first, second] = [sourceOf(), sourceOf()];
    expect(await grant(first, rateFor(sellerId, null))).toEqual(ok('granted'));
    now = T0.add({ hours: 1 });
    expect(await grant(first, rateFor(sellerId, null), amountFor(sellerId, 900n))).toEqual(
      ok('granted'),
    );
    expect(await grant(second, rateFor(sellerId, 5000n))).toEqual(ok('granted'));

    const given = await rewardsOf(first);
    expect(
      given.map((one) => [one.kind, one.rateBps, one.capMinor, one.startsAt.toString()]),
    ).toEqual(
      expect.arrayContaining([
        ['RATE', 500, null, T0.toString()],
        ['AMOUNT', null, 900n, now.toString()],
      ]),
    );
    const rateEnd = Temporal.Instant.from('2026-11-14T10:00:00Z');
    const [next] = await rewardsOf(second);
    expect([next!.startsAt.toString(), next!.endsAt.toString()]).toEqual([
      rateEnd.toString(),
      '2026-12-14T10:00:00Z',
    ]);
    expect(audited.map((entry) => entry.action)).toEqual(
      Array(3).fill('commission-payouts.commission-reward.grant'),
    );
    // Nothing of it is seen in the other Market.
    const elsewhere = await db.unitOfWork.run(other, async () =>
      ok(await rewards.liveOf(other, [sellerId], now)),
    );
    expect(elsewhere).toEqual(ok([]));
  });

  it('gives a source once however many workers ask at the same time', async () => {
    const sellerId = ids.next<'Seller'>();
    const source = sourceOf();
    const asked = [1, 2, 3].map(() => grant(source, amountFor(sellerId, 900n)));
    expect(await Promise.all(asked)).toEqual(Array(3).fill(ok('granted')));
    expect(await rewardsOf(source)).toHaveLength(1);
    expect(audited).toHaveLength(1);
  });

  it('puts the lower rates of two sources after each other when they are given at once', async () => {
    const sellerId = ids.next<'Seller'>();
    const sources = [sourceOf(), sourceOf(), sourceOf()];
    const answers = await Promise.all(
      sources.map((source) => grant(source, rateFor(sellerId, null))),
    );
    expect(answers).toEqual(Array(3).fill(ok('granted')));
    const starts = (await Promise.all(sources.map(rewardsOf))).flat().map((one) => one.startsAt);
    expect(starts.map(String).sort()).toEqual([
      '2026-10-14T10:00:00Z',
      '2026-11-14T10:00:00Z',
      '2026-12-14T10:00:00Z',
    ]);
  });

  const expectOneAfterTheOther = async (
    sources: readonly ReturnType<typeof sourceOf>[],
    sellerId: Id<'Seller'>,
    count: number,
  ) => {
    const given = (await Promise.all(sources.map(rewardsOf)))
      .flat()
      .filter((one) => one.sellerId === sellerId)
      .sort((a, b) => Temporal.Instant.compare(a.startsAt, b.startsAt));
    expect(given).toHaveLength(count);
    expect(String(given[0]!.startsAt)).toBe('2026-10-14T10:00:00Z');
    expect(given.slice(1).map((one) => String(one.startsAt))).toEqual(
      given.slice(0, -1).map((one) => String(one.endsAt)),
    );
  };

  it('gives one shop the lower rates of many sources at once, with no overlap and no gap', async () => {
    const sellerId = ids.next<'Seller'>();
    const sources = Array.from({ length: 8 }, sourceOf);
    const answers = await Promise.all(
      sources.map((source) => grant(source, rateFor(sellerId, null))),
    );
    expect(answers).toEqual(Array(8).fill(ok('granted')));
    expect(retries).toBe(0);
    await expectOneAfterTheOther(sources, sellerId, 8);
  });

  it('gives two shops their lower rates when several sources name them in either order', async () => {
    const [one, two] = [ids.next<'Seller'>(), ids.next<'Seller'>()];
    const sources = Array.from({ length: 4 }, sourceOf);
    const both = (n: number, referrer: Id<'Seller'>, shop: Id<'Seller'>) =>
      grant(
        sources[n]!,
        { part: 'REFERRER_RATE', sellerId: referrer, rateBps: 500, months: 1, capMinor: null },
        rateFor(shop, null),
      );
    expect(
      await Promise.all([
        both(0, one, two),
        both(1, two, one),
        both(2, one, two),
        both(3, two, one),
      ]),
    ).toEqual(Array(4).fill(ok('granted')));
    expect(retries).toBe(0);
    await expectOneAfterTheOther(sources, one, 4);
    await expectOneAfterTheOther(sources, two, 4);
  });

  it('gives nothing while the tax answer is open, and says so; a finished grant stays given', async () => {
    const sellerId = ids.next<'Seller'>();
    const [given, waiting] = [sourceOf(), sourceOf()];
    await grant(given, amountFor(sellerId, 900n));
    rewardsAllowed = false;
    expect(await grant(waiting, amountFor(sellerId, 900n))).toEqual(
      err({ code: 'commission-payouts.rewards-off' }),
    );
    expect(await rewardsOf(waiting)).toEqual([]);
    expect(await grant(given, amountFor(sellerId, 900n))).toEqual(ok('granted'));
    // Neither the quote nor a hold uses what was given before the answer changed.
    const rates = await new CommissionRates(gate, deps).execute(customer, {
      sellers: [{ sellerId, offerIds: [] }],
    });
    expect(rates.ok && rates.value.get(sellerId)).not.toHaveProperty('rewards');
    expect(await hold(orderOf(sellerId))).toEqual(ok({ heldMinor: 0n }));
    // A closed source needs no tax answer.
    expect(await close(waiting)).toEqual(ok('closed'));
  });

  it('closes a source for good, also before anything was given', async () => {
    const sellerId = ids.next<'Seller'>();
    const [given, empty] = [sourceOf(), sourceOf()];
    await grant(given, amountFor(sellerId, 900n));
    const order = orderOf(sellerId);
    await hold(order);
    expect(await close(given)).toEqual(ok('closed'));
    expect(await close(given, 'OTHER')).toEqual(ok('closed'));
    expect(await close(empty, 'SAME_OWNER')).toEqual(ok('closed'));
    for (const source of [given, empty]) {
      expect(await grant(source, amountFor(sellerId, 900n))).toEqual(
        err({ code: 'commission-payouts.reward-source-closed' }),
      );
    }
    expect(audited.filter((entry) => entry.action.endsWith('.close'))).toHaveLength(2);
    // The next order gets nothing; the one that held it already keeps it.
    expect(await hold(orderOf(sellerId))).toEqual(ok({ heldMinor: 0n }));
    expect(await pay(order)).toEqual(ok('recorded'));
    expect(await commissionRows(order)).toEqual([['commission', 0n, 300n]]);
  });

  it('answers the rewards with the rate, holds them, and lowers the commission by them', async () => {
    const sellerId = ids.next<'Seller'>();
    const [rate, amount] = [sourceOf(), sourceOf()];
    await grant(rate, rateFor(sellerId, null));
    await grant(amount, amountFor(sellerId, 40n));
    const rates = await new CommissionRates(gate, deps).execute(customer, {
      sellers: [{ sellerId, offerIds: [] }],
    });
    expect(
      rates.ok && rates.value.get(sellerId)!.rewards!.map((r) => [r.kind, r.remainingMinor]),
    ).toEqual([
      ['RATE', null],
      ['AMOUNT', 40n],
    ]);
    const order = orderOf(sellerId);
    // 15 % to 5 % of 2000 takes 200 off; the amount takes 40 more.
    expect(await hold(order)).toEqual(ok({ heldMinor: 240n }));
    expect(await hold(order)).toEqual(ok({ heldMinor: 240n }));
    expect([...(await taken(rate)), ...(await taken(amount))]).toEqual([200n, 40n]);
    expect(await pay(order)).toEqual(ok('recorded'));
    expect(await pay(order)).toEqual(ok('already-recorded'));
    expect(await commissionRows(order)).toEqual([['commission', 60n, 240n]]);
    expect(await statusOf(order)).toEqual(['USED']);
  });

  it('tells a shop what it has and used, never what the other shop of the source has', async () => {
    const [sellerId, otherShop] = [ids.next<'Seller'>(), ids.next<'Seller'>()];
    const [source, cancelledOne, foreign] = [sourceOf(), sourceOf(), sourceOf()];
    await grant(source, amountFor(sellerId, 40n), {
      part: 'SHOP_RATE',
      sellerId: otherShop,
      rateBps: 500,
      months: 3,
      capMinor: 700n,
    });
    await grant(cancelledOne, amountFor(sellerId, 50n));
    await close(cancelledOne);
    await grant(foreign, amountFor(otherShop, 60n));
    expect(await hold(orderOf(sellerId))).toEqual(ok({ heldMinor: 40n }));
    const asShop = (shopId: Id<'Seller'>, at: MarketContext = market) =>
      testCallContext(
        at,
        testAuthenticatedActor(at, {
          population: 'seller',
          accountId: ids.next<'Account'>(),
          sessionId: ids.next<'Session'>(),
          sellerId: shopId,
        }),
        'rw-seller-abcd',
      );
    const sourceIds = [source, cancelledOne, foreign].map(({ id }) => id);
    const view = new ViewOwnCommissionRewards(gate, deps);
    const own = (context: CallContext, asked: readonly unknown[] = sourceIds) =>
      view.execute(context, { kind: 'SELLER_REFERRAL', sourceIds: asked });
    expect(await own(asShop(sellerId))).toEqual(
      ok([
        {
          sourceId: source.id,
          kind: 'AMOUNT',
          rateBps: null,
          capMinor: 40n,
          usedMinor: 40n,
          currency,
          startsAt: T0,
          endsAt: Temporal.Instant.from('2027-01-14T10:00:00Z'),
        },
      ]),
    );
    expect(await own(asShop(ids.next<'Seller'>()))).toEqual(ok([]));
    expect(await own(asShop(sellerId, other))).toEqual(ok([]));
    expect(await own(asShop(sellerId), [])).toEqual(ok([]));
    for (const context of [system, customer]) expect((await own(context)).ok).toBe(false);
    // As identity answers for a shop nobody approved: the use case never runs.
    const pendingGate = createUseCaseGate(markets, {
      check: (_context, declaration) =>
        Promise.resolve(
          declaration.whenSellerNotApproved === 'allow'
            ? { allowed: true }
            : {
                allowed: false,
                denial: { code: 'access.seller-not-approved', details: { state: 'pending' } },
              },
        ),
    });
    expect(
      await new ViewOwnCommissionRewards(pendingGate, deps).execute(asShop(sellerId), {
        kind: 'SELLER_REFERRAL',
        sourceIds,
      }),
    ).toMatchObject(err({ code: 'access.seller-not-approved' }));
    // A login-as session past the gate: the use case refuses it itself, and only it.
    const shop = asShop(sellerId);
    const loginAs: CallContext = {
      ...shop,
      actor: Object.assign({}, shop.actor, { actingAs: { adminAccountId: ids.next() } }),
    };
    const asked = { kind: 'SELLER_REFERRAL', sourceIds };
    expect((await viewOwnCommissionRewards(deps, shop, asked)).ok).toBe(true);
    expect(await viewOwnCommissionRewards(deps, loginAs, asked)).toEqual(
      err({ code: 'access.denied' }),
    );
    const invalid = err({ code: 'validation.failed' });
    expect(await own(asShop(sellerId), ['x'])).toEqual(invalid);
    expect(await own(asShop(sellerId), Array<string>(201).fill(source.id))).toEqual(invalid);
  });

  it('never holds more on a line than its quote counted with', async () => {
    const sellerId = ids.next<'Seller'>();
    const source = sourceOf();
    await grant(source, amountFor(sellerId, 900n));
    expect(await hold(orderOf(sellerId, 70n))).toEqual(ok({ heldMinor: 70n }));
    expect(await taken(source)).toEqual([70n]);
  });

  it('gives two orders that race for the last of a reward no more than there is', async () => {
    const sellerId = ids.next<'Seller'>();
    const source = sourceOf();
    await grant(source, amountFor(sellerId, 400n));
    const held = await Promise.all([hold(orderOf(sellerId)), hold(orderOf(sellerId))]);
    const amounts = held.map((one) => (one.ok ? one.value.heldMinor : -1n)).sort();
    expect(amounts).toEqual([100n, 300n]);
    expect(await taken(source)).toEqual([400n]);
  });

  it('gives a cancelled order’s rewards back once, by its event or by the sweep', async () => {
    const sellerId = ids.next<'Seller'>();
    const source = sourceOf();
    await grant(source, amountFor(sellerId, 900n));
    const [byEvent, bySweep] = [orderOf(sellerId), orderOf(sellerId)];
    await hold(byEvent);
    await hold(bySweep);
    const eventId = ids.next<'event'>();
    expect(await cancelled(byEvent, eventId)).toEqual(ok('released'));
    expect(await cancelled(byEvent, eventId)).toEqual(ok('nothing'));
    expect(await settle(byEvent, 'cancelled')).toEqual(ok('nothing'));
    expect(await taken(source)).toEqual([300n]);

    const stale = (before: Temporal.Instant) =>
      new StaleRewardHolds(gate, deps).execute(system, { before, limit: 100 });
    const early = await stale(T0);
    expect(early.ok && early.value).not.toContain(bySweep.orderId);
    const due = await stale(T0.add({ seconds: 1 }));
    expect(due.ok && due.value).toContain(bySweep.orderId);
    expect(due.ok && due.value).not.toContain(byEvent.orderId);
    expect(await settle(bySweep, 'cancelled')).toEqual(ok('released'));
    expect(await taken(source)).toEqual([0n]);
    expect(await statusOf(bySweep)).toEqual(['RELEASED']);
  });

  it('gives back only a hold that came after the ledger when the order was confirmed', async () => {
    const sellerId = ids.next<'Seller'>();
    const source = sourceOf();
    await grant(source, amountFor(sellerId, 900n));
    const waiting = orderOf(sellerId);
    await hold(waiting);
    expect(await settle(waiting, 'confirmed')).toEqual(ok('nothing'));
    expect(await statusOf(waiting)).toEqual(['HELD']);

    // The ledger has the seller order already: the hold takes nothing and is over at once.
    const late = orderOf(sellerId);
    await pay(late);
    expect(await hold(late)).toEqual(ok({ heldMinor: 0n }));
    expect(await statusOf(late)).toEqual(['RELEASED']);
    expect(await commissionRows(late)).toEqual([['commission', 300n, null]]);
    expect(await taken(source)).toEqual([300n]);
  });

  it('gives back a hold the ledger never saw: by the sweep, or when two workers record at once', async () => {
    const sellerId = ids.next<'Seller'>();
    const source = sourceOf();
    await grant(source, amountFor(sellerId, 900n));
    // The state a hold between two workers leaves: the ledger's rows have no reward, the hold is held.
    const order = orderOf(sellerId);
    await hold(order);
    const recorded = ledger.hasSellerOrder.bind(ledger);
    const unseen = { ...deps, rewards: Object.create(rewards) as PrismaCommissionRewardRepository };
    unseen.rewards.lockHolds = () => Promise.resolve([]);
    const facts = {
      orderId: order.orderId,
      sellerOrderId: order.sellerOrderId,
      sellerId,
      currency,
      shipping: 0n,
      paidAt: T0,
      commissionTax: null,
      lines: [order.line],
    };
    expect(await new RecordSellerOrderPaid(gate, unseen).execute(system, facts)).toEqual(
      ok('recorded'),
    );
    // The second worker did not see the rows when it looked: it writes nothing at all.
    ledger.hasSellerOrder = () => Promise.resolve(false);
    try {
      await expect(pay(order)).rejects.toThrow('without its rewards');
    } finally {
      ledger.hasSellerOrder = recorded;
    }
    expect(await statusOf(order)).toEqual(['HELD']);
    expect(await settle(order, 'confirmed')).toEqual(ok('released'));
    expect(await taken(source)).toEqual([0n]);
    expect(await commissionRows(order)).toEqual([['commission', 300n, null]]);
  });

  it('lets a hold and a payment meet in any order', async () => {
    const sellerId = ids.next<'Seller'>();
    const source = sourceOf();
    await grant(source, amountFor(sellerId, 9000n));
    for (let round = 0; round < 5; round += 1) {
      const order = orderOf(sellerId);
      const before = (await taken(source))[0]!;
      const [, paid] = await Promise.all([hold(order), pay(order)]);
      expect(paid).toEqual(ok('recorded'));
      await settle(order, 'confirmed');
      const [row] = await commissionRows(order);
      const given = (await taken(source))[0]! - before;
      expect(row).toEqual(['commission', 300n - given, given === 0n ? null : given]);
    }
  });

  it('lets only one of a payment and a cancellation have the hold', async () => {
    const sellerId = ids.next<'Seller'>();
    const source = sourceOf();
    await grant(source, amountFor(sellerId, 900n));
    for (let round = 0; round < 5; round += 1) {
      const order = orderOf(sellerId);
      const before = (await taken(source))[0]!;
      await hold(order);
      await Promise.all([pay(order), settle(order, 'cancelled')]);
      const [status] = await statusOf(order);
      const [row] = await commissionRows(order);
      const used = status === 'USED';
      expect(row).toEqual(used ? ['commission', 0n, 300n] : ['commission', 300n, null]);
      expect((await taken(source))[0]! - before).toBe(used ? 300n : 0n);
      // The next round needs something left to hold.
      if (used) await refund(order, 0, 2);
    }
  });

  it('gives back what a hold is over the commission the ledger finds', async () => {
    const sellerId = ids.next<'Seller'>();
    const source = sourceOf();
    await grant(source, amountFor(sellerId, 900n));
    const order = orderOf(sellerId);
    await hold(order);
    const line = { ...order.line, commissionRateBps: 1000 };
    expect(await pay({ ...order, line })).toEqual(ok('recorded'));
    expect(await commissionRows(order)).toEqual([['commission', 0n, 200n]]);
    expect(await taken(source)).toEqual([200n]);
  });

  it('returns the refunded share once, also to a reward that is over', async () => {
    const sellerId = ids.next<'Seller'>();
    const source = sourceOf();
    await grant(source, amountFor(sellerId, 101n));
    const order = orderOf(sellerId);
    await hold(order);
    await pay(order);
    now = T0.add({ hours: 24 * 200 });
    const refundId = ids.next<'Refund'>();
    // Two workers record the same refund: its rows and its return are written once.
    const both = await Promise.all([refund(order, 0, 1, refundId), refund(order, 0, 1, refundId)]);
    expect(both.every((one) => one.ok)).toBe(true);
    const afterOne = (await taken(source))[0]!;
    expect([50n, 51n]).toContain(afterOne);
    expect((await refund(order, 1, 1)).ok).toBe(true);
    expect(await taken(source)).toEqual([0n]);
    const rows = await commissionRows(order);
    expect(rows.filter(([kind]) => kind === 'refund-commission')).toHaveLength(2);
    const sum = (at: 1 | 2) =>
      rows
        .filter(([kind]) => kind === 'refund-commission')
        .reduce((total, row) => total + (row[at] as bigint), 0n);
    expect([sum(1), sum(2)]).toEqual([199n, 101n]);
  });

  it.each([
    // 300 less a reward of 101 takes 199. On top: 19.9 -> 20. Inside: 199 holds 18.09 -> 18.
    ['on-top' as const, 199n, 20n],
    ['included' as const, 181n, 18n],
  ])('taxes the commission a reward left, and returns all of it (%s)', async (method, net, tax) => {
    const sellerId = ids.next<'Seller'>();
    await grant(sourceOf(), amountFor(sellerId, 101n));
    const order = orderOf(sellerId);
    await hold(order);
    expect(await pay(order, T0, { rateBps: 1000, method })).toEqual(ok('recorded'));
    const amounts = async (kind: string) =>
      (await read(() => ledger.listSellerOrder(market, order.sellerOrderId)))
        .filter((row) => row.kind === kind)
        .map((row) => row.amount.amount);
    expect([await amounts('commission'), await amounts('commission-tax')]).toEqual([[net], [tax]]);
    for (const before of [0, 1]) expect((await refund(order, before, 1)).ok).toBe(true);
    for (const [kind, whole] of [
      ['refund-commission', net],
      ['refund-commission-tax', tax],
    ] as const) {
      const parts = await amounts(kind);
      expect(parts).toHaveLength(2);
      expect(parts.reduce((total, part) => total + part, 0n)).toBe(whole);
    }
  });

  it('keeps the reward used when Mondapac bears the refund', async () => {
    const sellerId = ids.next<'Seller'>();
    const source = sourceOf();
    await grant(source, amountFor(sellerId, 900n));
    const order = orderOf(sellerId);
    await hold(order);
    await pay(order);
    expect((await refund(order, 0, 2, ids.next<'Refund'>(), 'platform')).ok).toBe(true);
    expect(await taken(source)).toEqual([300n]);
  });

  it('refuses every other actor and malformed input before it writes anything', async () => {
    const sellerId = ids.next<'Seller'>();
    const source = sourceOf();
    await grant(source, amountFor(sellerId, 900n));
    const order = orderOf(sellerId);
    expect(await hold(order, system)).toEqual(err({ code: 'access.denied' }));
    const byCustomer = await new GrantCommissionRewards(gate, deps).execute(customer, {
      source: sourceOf(),
      grants: [amountFor(sellerId, 1n)],
    });
    expect(byCustomer).toEqual(err({ code: 'access.denied' }));
    const invalid = err({ code: 'validation.failed' });
    expect(await grant({ ...source, id: 'x' as Id })).toEqual(invalid);
    expect(await grant(sourceOf())).toEqual(invalid);
    expect(await grant(sourceOf(), amountFor(sellerId, 0n))).toEqual(invalid);
    expect(await grant(sourceOf(), amountFor(sellerId, 1n), amountFor(sellerId, 2n))).toEqual(
      invalid,
    );
    expect(await grant(sourceOf(), { ...rateFor(sellerId, null), months: 25 })).toEqual(invalid);
    const bothRates = [
      rateFor(sellerId, null),
      { ...rateFor(sellerId, null), part: 'REFERRER_RATE' },
    ];
    expect(await grant(sourceOf(), ...(bothRates as CommissionRewardGrant[]))).toEqual(invalid);
    expect(await close(source, 'BECAUSE')).toEqual(invalid);
    const line = { ...order.held.lines[0]!, quotedReward: -1n };
    expect(await hold({ ...order, held: { ...order.held, lines: [line] } })).toEqual(invalid);
    expect(await statusOf(order)).toEqual([]);
  });

  it('sums what rewards took off a period, less every later refund, in its Market', async () => {
    const sellerId = ids.next<'Seller'>();
    await grant(sourceOf(), amountFor(sellerId, 1_500n));
    // Hours of its own, so that the other tests' orders are not in the window.
    const from = T0.add({ hours: 200 });
    const window = { from, to: from.add({ hours: 1 }) };
    const reader = new PrismaLedgerReportReader(db.service);
    const costOf = (at = window, inMarket = market, money = currency) =>
      db.unitOfWork.run(inMarket, async () => ok(await reader.rewardCost(inMarket, at, money)), {
        readOnly: true,
      });
    const paidAt = async (at: Temporal.Instant, withHold = true) => {
      const order = orderOf(sellerId);
      if (withHold) await hold(order);
      await pay(order, at);
      return order;
    };
    const none = ok({ orders: 0, uses: 0, amount: 0n });
    expect(await costOf()).toEqual(none);
    const half = await paidAt(from);
    const whole = await paidAt(from.add({ minutes: 1 }));
    await paidAt(from.add({ minutes: 2 }));
    await paidAt(from.add({ minutes: 3 }), false);
    await paidAt(window.to);
    expect(await costOf()).toEqual(ok({ orders: 3, uses: 3, amount: 900n }));

    await refund(half, 0, 1);
    await refund(whole, 0, 2);
    expect(await costOf()).toEqual(ok({ orders: 2, uses: 2, amount: 450n }));
    expect(await costOf({ from: window.to, to: window.to.add({ hours: 1 }) })).toEqual(
      ok({ orders: 1, uses: 1, amount: 300n }),
    );
    expect(await costOf(window, other)).toEqual(none);
    expect(await costOf(window, market, 'XTS')).toEqual(none);
  });

  it('keeps what is over over, and its movements as written', async () => {
    const sellerId = ids.next<'Seller'>();
    const source = sourceOf();
    await grant(source, amountFor(sellerId, 900n));
    const order = orderOf(sellerId);
    await hold(order);
    await pay(order);
    const [reward] = await rewardsOf(source);
    const run = (text: string, id: string) => codeOf(sql.query(text, [id]));
    const schema = 'commission_payouts';
    expect(
      await run(
        `UPDATE ${schema}.commission_rewards SET taken_minor = 901 WHERE id = $1`,
        reward!.id,
      ),
    ).toBe(CHECK);
    expect(
      await run(
        `UPDATE ${schema}.commission_rewards SET cap_minor = 9000 WHERE id = $1`,
        reward!.id,
      ),
    ).toBe(NO_PRIVILEGE);
    expect(
      await run(
        `UPDATE ${schema}.commission_reward_holds SET status = 'HELD', settled_at = NULL WHERE seller_order_id = $1`,
        order.sellerOrderId,
      ),
    ).toBe(CHECK);
    expect(
      await run(
        `UPDATE ${schema}.commission_reward_entries SET amount = 1 WHERE reward_id = $1`,
        reward!.id,
      ),
    ).toBe(NO_PRIVILEGE);
    expect(await run(`DELETE FROM ${schema}.commission_rewards WHERE id = $1`, reward!.id)).toBe(
      NO_PRIVILEGE,
    );
  });
});
