import { randomUUID } from 'node:crypto';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import { CashbackOfOrdersQuery } from '../../src/modules/promotions/application/use-cases/cashback-of-orders.use-case';
import { ReferralCreditsGivenQuery } from '../../src/modules/promotions/application/use-cases/referral-credits-given.use-case';
import { ReferralCreditsQuery } from '../../src/modules/promotions/application/use-cases/referral-credits.use-case';
import type { CreditKind } from '../../src/modules/promotions/domain/credit';
import { PrismaCreditReportReader } from '../../src/modules/promotions/infrastructure/prisma-credit-report.reader';
import { PrismaCreditRepository } from '../../src/modules/promotions/infrastructure/prisma-credit.repository';
import { PromotionsReportingFacadeImplementation } from '../../src/modules/promotions/presentation/promotions-reporting.facade';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from '../support/test-config';
import { createPersistence, marketOf, type Persistence } from './persistence-support';
import { testDatabaseUrl } from './test-database';

// Net revenue PR 1.2: reporting's reads of the wallet credits promotions owe, on the real tables in
// both Market fixtures. The rows are written by the module's own repository, so its guards hold.
// What is proven: who pays, the state, the amount fixed lower, what a refund really took back
// (never what was asked), a failed credit worth 0, test-mode notes left out, the referral rewards
// with no order, the page, and that another Market sees nothing.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

describe.each(TEST_MARKETS)('promotions credit report in market %s (database)', (code) => {
  const market = marketOf(code);
  const currency = markets.get(market.marketId).defaultCurrency;
  // An instant of this run's own, so a rerun on the same database never shares its window.
  const start = Temporal.Instant.from('2032-01-01T00:00:00Z').add({
    seconds: Math.floor(Math.random() * 100_000_000),
  });
  const ids = new UuidV7IdGenerator(new FixedClock(start));
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const system = testCallContext(market, 'system', 'credit-report-db-system');

  let db: Persistence;
  let sql: Client;
  let credits: PrismaCreditRepository;
  let facade: PromotionsReportingFacadeImplementation;

  beforeAll(async () => {
    db = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
    credits = new PrismaCreditRepository(db.service);
    const deps = {
      unitOfWork: db.unitOfWork,
      reader: new PrismaCreditReportReader(db.service),
    };
    facade = new PromotionsReportingFacadeImplementation(
      null as never,
      new CashbackOfOrdersQuery(gate, deps),
      new ReferralCreditsQuery(gate, deps),
      new ReferralCreditsGivenQuery(gate, deps),
      null as never,
    );
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
  });

  const inUnit = async <T>(work: () => Promise<T>): Promise<T> => {
    const result = await db.unitOfWork.run(market, async () => ok(await work()));
    if (!result.ok) throw new Error('unit refused');
    return result.value;
  };

  const promotion = async (type: 'CASHBACK' | 'REFERRAL', funding: 'PLATFORM' | 'SELLER') => {
    const id = ids.next<'Promotion'>();
    const row: Record<string, unknown> = {
      id,
      market_id: market.marketId,
      tenant_id: 'default',
      type,
      status: 'ACTIVE',
      name: 'Credit report',
      funding,
      owner_seller_id: funding === 'SELLER' ? ids.next<'Seller'>() : null,
      combinable: true,
      starts_at: '2026-10-01T00:00:00Z',
      test_mode: false,
      special_campaign: false,
      prior_approved: false,
      currency,
      reward_kind: type === 'CASHBACK' ? 'PERCENT' : 'FIXED',
      reward_bps: type === 'CASHBACK' ? 500 : null,
      reward_amount_minor: type === 'CASHBACK' ? null : 1000,
      referee_reward_minor: type === 'CASHBACK' ? null : 800,
      max_uses_per_customer: type === 'CASHBACK' ? null : 3,
      cap_minor: type === 'CASHBACK' ? 2000 : null,
      budget_minor: funding === 'PLATFORM' ? 100000 : null,
      ...(funding === 'SELLER' ? { segment_kind: 'SELLER_EXCLUSIVE' } : {}),
      created_by_account_id: ids.next<'Account'>(),
      created_at: '2026-10-01T00:00:00Z',
      updated_at: '2026-10-01T00:00:00Z',
    };
    const keys = Object.keys(row);
    await sql.query(
      `INSERT INTO promotions.promotions (${keys.join(', ')})
       VALUES (${keys.map((_, n) => `$${n + 1}`).join(', ')})`,
      Object.values(row),
    );
    return id;
  };

  const credit = async (options: {
    promotionId: Id<'Promotion'>;
    kind: CreditKind;
    orderId: Id<'Order'>;
    amount: bigint;
    at?: Temporal.Instant;
    recorded?: boolean;
    waits?: boolean;
  }): Promise<Id<'PromotionCredit'>> => {
    const id = ids.next<'PromotionCredit'>();
    const at = options.at ?? start;
    const cashback = options.kind === 'CASHBACK';
    const inserted = await inUnit(() =>
      credits.insert(market, {
        id,
        promotionId: options.promotionId,
        kind: options.kind,
        recipientAccountId: ids.next<'Account'>(),
        orderId: options.orderId,
        sourceKind: cashback ? 'SELLER_ORDER' : 'REFERRAL',
        sourceId: ids.next<'SellerOrder'>(),
        amountMinor: options.amount,
        currency,
        status: options.recorded === true ? 'RECORDED' : 'PENDING',
        failureCode: null,
        walletJournalId: null,
        idempotencyKey: `promotions:report:${randomUUID()}`,
        createdAt: at,
        settledAt: options.recorded === true ? at : null,
        grantAfter: options.waits === true ? at.add({ hours: 24 }) : null,
        earnedOn: cashback ? { reservedMinor: options.amount, goodsMinor: 10_000n } : null,
      }),
    );
    expect(inserted).toBe('inserted');
    return id;
  };
  const grant = (id: Id<'PromotionCredit'>) =>
    inUnit(() =>
      credits.settle(
        market,
        id,
        { status: 'GRANTED', walletJournalId: ids.next<'WalletJournal'>() },
        start.add({ hours: 48 }),
      ),
    );
  const clawBack = async (
    creditId: Id<'PromotionCredit'>,
    seq: number,
    asked: bigint,
    taken: bigint | null,
  ) => {
    const id = ids.next<'CreditClawback'>();
    await inUnit(() =>
      credits.insertClawback(market, {
        id,
        creditId,
        refundId: ids.next<'Refund'>(),
        takeBackId: null,
        seq,
        amountMinor: asked,
        currency,
        status: 'PENDING',
        clawedMinor: null,
        walletJournalId: null,
        createdAt: start,
        settledAt: null,
      }),
    );
    if (taken === null) return;
    await inUnit(() =>
      credits.settleClawback(
        market,
        id,
        {
          clawedMinor: taken,
          walletJournalId: taken > 0n ? ids.next<'WalletJournal'>() : null,
        },
        start,
      ),
    );
  };
  /** The answer with its instants as text, and exactly the fields of the contract. */
  const shown = (rows: readonly { readonly givenAt: Temporal.Instant }[]) =>
    rows.map((row) => ({ ...row, givenAt: row.givenAt.toString() }));

  it('answers the cashback of orders with its payer, state, fixed amount and what was really taken back', async () => {
    const platform = await promotion('CASHBACK', 'PLATFORM');
    const seller = await promotion('CASHBACK', 'SELLER');
    const order = ids.next<'Order'>();
    const second = ids.next<'Order'>();
    const make = (promotionId: Id<'Promotion'>, amount: bigint, extra = {}) =>
      credit({ promotionId, kind: 'CASHBACK', orderId: order, amount, ...extra });

    const granted = await make(platform, 400n, { waits: true });
    // Fixed lower at the end of the wait, then a refund: 200 asked, 150 left to take; the next
    // clawback found nothing, and one is still open.
    expect(await inUnit(() => credits.fixAmount(market, granted, 300n))).toBe(true);
    expect(await grant(granted)).toBe(true);
    await clawBack(granted, 1, 200n, 150n);
    await clawBack(granted, 2, 50n, 0n);
    await clawBack(granted, 3, 25n, null);
    const waiting = await make(platform, 250n, { waits: true });
    const failed = await make(platform, 90n);
    await inUnit(() =>
      credits.settle(market, failed, { status: 'FAILED', failureCode: 'order-refunded' }, start),
    );
    await make(platform, 70n, { recorded: true });
    const sellers = await credit({
      promotionId: seller,
      kind: 'CASHBACK',
      orderId: second,
      amount: 40n,
    });
    // A referral reward names the order too: it is not the order's cashback (R9).
    await credit({
      promotionId: await promotion('REFERRAL', 'PLATFORM'),
      kind: 'REFERRER_REWARD',
      orderId: order,
      amount: 1000n,
    });

    const base = { kind: 'cashback', currency, givenAt: start.toString(), clawedBack: 0n };
    const result = await facade.cashbackOfOrders(system, {
      orderIds: [order, second, ids.next<'Order'>()],
    });
    if (!result.ok) throw new Error(result.error.code);
    const byId = (a: { creditId: string }, b: { creditId: string }) =>
      a.creditId < b.creditId ? -1 : 1;
    expect(shown(result.value)).toEqual(
      [
        {
          ...base,
          creditId: granted,
          orderId: order,
          funding: 'PLATFORM',
          state: 'granted',
          amount: 300n,
          clawedBack: 150n,
        },
        {
          ...base,
          creditId: waiting,
          orderId: order,
          funding: 'PLATFORM',
          state: 'pending',
          amount: 250n,
        },
        {
          ...base,
          creditId: failed,
          orderId: order,
          funding: 'PLATFORM',
          state: 'failed',
          amount: 0n,
        },
        {
          ...base,
          creditId: sellers,
          orderId: second,
          funding: 'SELLER',
          state: 'pending',
          amount: 40n,
        },
      ].sort(byId),
    );

    const other = marketOf(TEST_MARKETS.find((m) => m !== code)!);
    expect(
      await facade.cashbackOfOrders(testCallContext(other, 'system', 'credit-report-db-other'), {
        orderIds: [order, second],
      }),
    ).toEqual({ ok: true, value: [] });
  });

  it('answers the referral rewards by id and by the day given, a page at a time, with no order', async () => {
    const promotionId = await promotion('REFERRAL', 'PLATFORM');
    const from = start.add({ hours: 24 * 400 });
    const to = from.add({ hours: 24 });
    const orderId = ids.next<'Order'>();
    const reward = (kind: CreditKind, amount: bigint, at: Temporal.Instant, recorded = false) =>
      credit({ promotionId, kind, orderId, amount, at, recorded });

    const first = await reward('REFERRER_REWARD', 1000n, from);
    const second = await reward('REFEREE_REWARD', 800n, from.add({ hours: 5 }));
    await grant(second);
    const failed = await reward('REFERRER_REWARD', 1000n, from.add({ hours: 6 }));
    await inUnit(() =>
      credits.settle(market, failed, { status: 'FAILED', failureCode: 'wallet.disabled' }, to),
    );
    // Out: the end of the window, the day before, a test-mode note, a cashback.
    const late = await reward('REFEREE_REWARD', 800n, to);
    await reward('REFEREE_REWARD', 800n, from.subtract({ seconds: 1 }));
    const note = await reward('REFEREE_REWARD', 800n, from, true);
    const cashback = await credit({
      promotionId: await promotion('CASHBACK', 'PLATFORM'),
      kind: 'CASHBACK',
      orderId,
      amount: 10n,
      at: from,
    });

    const seen: string[] = [];
    let after: string | null = null;
    let pages = 0;
    do {
      const page = await facade.referralCreditsGiven(system, {
        window: { from, to },
        after,
        limit: 2,
      });
      if (!page.ok) throw new Error(page.error.code);
      seen.push(...page.value.credits.map((c) => c.creditId));
      after = page.value.next;
      pages += 1;
    } while (after !== null);
    expect(seen).toEqual([first, second, failed].sort());
    expect(pages).toBe(2);

    const byId = await facade.referralCredits(system, {
      creditIds: [first, second, failed, late, note, cashback],
    });
    if (!byId.ok) throw new Error(byId.error.code);
    expect(
      new Map(byId.value.map((c) => [c.creditId, [c.kind, c.state, c.amount, c.orderId]])),
    ).toEqual(
      new Map([
        [first, ['referrer-reward', 'pending', 1000n, null]],
        [second, ['referee-reward', 'granted', 800n, null]],
        [failed, ['referrer-reward', 'failed', 0n, null]],
        [late, ['referee-reward', 'pending', 800n, null]],
      ]),
    );
    expect(byId.value.every((c) => c.funding === 'PLATFORM' && c.clawedBack === 0n)).toBe(true);
  });
});
