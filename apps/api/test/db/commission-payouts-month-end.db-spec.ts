import { randomUUID } from 'node:crypto';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import {
  isCredit,
  LEDGER_KINDS,
  type LedgerEntry,
  type LedgerKind,
} from '../../src/modules/commission-payouts/domain/ledger';
import type { MoneyCheckRun } from '../../src/modules/commission-payouts/application/ports/money-check.repository';
import { dayWindow } from '../../src/modules/commission-payouts/domain/money-check';
import {
  moveTo,
  openPayout,
  type Payout,
} from '../../src/modules/commission-payouts/domain/payout';
import { PrismaLedgerRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-ledger.repository';
import { PrismaMoneyCheckRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-money-check.repository';
import { PrismaMonthEndReader } from '../../src/modules/commission-payouts/infrastructure/prisma-month-end.reader';
import { PrismaPayoutRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-payout.repository';
import { monthEndWindow, type MonthEndMonth } from '../../src/modules/reporting/domain/month-end';
import { sellerBalances } from '../../src/modules/reporting/domain/month-end-books';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';

// The seller side of a month end package (accounting 3.2) on PostgreSQL, for both Market fixtures: what
// the ledger and the payout journal come to for each seller at the edges of a month, whatever became of a
// payout, and what the money checks said of its days. The months are years away from other specs.

describe.each(TEST_MARKETS)('month end seller books in market %s (database)', (code) => {
  const market = marketOf(code);
  const currency = code === 'AU' ? 'AUD' : 'JPY';
  const zone = code === 'AU' ? 'Australia/Brisbane' : 'Asia/Tokyo';
  const [APRIL, MAY] = ['2052-04', '2052-05'].map((m) => monthEndWindow(m as MonthEndMonth, zone));
  /** In April; in May; and the last moment before the first of them. */
  const [april, may] = [APRIL!.from.add({ hours: 200 }), MAY!.from.add({ hours: 200 })];
  const march = APRIL!.from.subtract({ milliseconds: 1 });
  const ids = new UuidV7IdGenerator(new FixedClock(april));
  /** The sellers of this file: other specs write to the same database, some one seller in two Markets. */
  const made = new Set<string>();
  const ofMade = <T extends { sellerId: string }>(rows: readonly T[]) =>
    rows.filter((row) => made.has(row.sellerId));
  let db: Persistence;
  let ledger: PrismaLedgerRepository;
  let payouts: PrismaPayoutRepository;
  let reader: PrismaMonthEndReader;

  beforeAll(() => {
    db = createPersistence();
    ledger = new PrismaLedgerRepository(db.service);
    payouts = new PrismaPayoutRepository(db.service);
    reader = new PrismaMonthEndReader(db.service);
  });
  afterAll(() => db.close());

  const value = async <T>(work: () => Promise<T>, target: MarketContext = market): Promise<T> => {
    const result = await db.unitOfWork.run(target, async () => ok(await work()));
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };
  const entry = (
    sellerId: Id<'Seller'>,
    sellerOrderId: Id<'SellerOrder'>,
    kind: LedgerKind,
    amount: bigint,
    recordedAt: Temporal.Instant,
  ): LedgerEntry => {
    const points = kind.includes('seller-points');
    const rated = kind.includes('commission') || kind.endsWith('seller-points-tax');
    const reversal = kind.startsWith('refund') || kind.startsWith('dispute');
    const ofOrder =
      points ||
      kind.includes('shipping') ||
      kind.startsWith('dispute') ||
      kind.includes('cashback');
    return {
      id: ids.next<'LedgerEntry'>(),
      sellerId,
      orderId: ids.next<'Order'>(),
      sellerOrderId,
      orderLineId: ofOrder ? null : ids.next<'OrderLine'>(),
      kind,
      amount: { amount, currency },
      rateBps: rated ? 1000 : null,
      baseAmount: rated ? 100_000n : null,
      sourceId: reversal || points || kind === 'cashback-seller' ? ids.next<'Refund'>() : null,
      occurredAt: recordedAt,
      recordedAt,
    };
  };
  const sell = async (sellerId: Id<'Seller'>, amount: bigint, at: Temporal.Instant) => {
    const sellerOrderId = ids.next<'SellerOrder'>();
    made.add(sellerId);
    await value(() => ledger.append(market, [entry(sellerId, sellerOrderId, 'sale', amount, at)]));
    return { sellerOrderId, amount };
  };
  const step = async (from: Payout, to: Payout) => {
    expect(await value(() => payouts.change(market, from, to))).toBe(true);
    return to;
  };
  /** A payout sent at `at`: its transfer is with Stripe. */
  const send = async (
    sellerId: Id<'Seller'>,
    items: readonly { sellerOrderId: Id<'SellerOrder'>; amount: bigint }[],
    at: Temporal.Instant,
    netted = 0n,
  ) => {
    const opened = openPayout({
      ...{ id: ids.next<'Payout'>(), sellerId, currency, items, netted, approvalMode: 'AUTO' },
      ...{ firstPayout: false, minimum: 1n, slotAt: at, now: at },
    });
    await value(() => payouts.insert(market, opened, items));
    const sending =
      opened.state === 'instructing'
        ? opened
        : await step(opened, moveTo(opened, 'instructing', at, { instructingAt: at }));
    return sending;
  };
  const instruct = (payout: Payout, at: Temporal.Instant) =>
    step(payout, moveTo(payout, 'instructed', at, { transferExecutionId: randomUUID() }));
  /** The balance of the seller, with the rule the package uses. */
  const balanceOf = async (sellerId: Id<'Seller'>, window = APRIL!) => {
    const books = (await value(() => reader.sellerBooks(market, window.from, window.to)))!;
    const mine = <T extends { sellerId: string }>(rows: readonly T[]) =>
      rows.filter((row) => row.sellerId === sellerId);
    const balances = sellerBalances({
      ledger: mine(books.ledger),
      payouts: mine(books.payouts).map((row) => ({ ...row, day: window.firstDay })),
      paidBefore: mine(books.paidBefore),
      closing: mine(books.closing),
    });
    if (balances === null) throw new Error('the books do not tie');
    const [balance] = balances;
    if (balance === undefined) return null;
    const { opening, earned, payouts: paid, closing, onItsWay } = balance;
    return [opening, earned, paid, closing, onItsWay];
  };

  it('counts a row in the month it was recorded, to the millisecond', async () => {
    const sellerId = ids.next<'Seller'>();
    await sell(sellerId, 1n, march);
    await sell(sellerId, 20n, APRIL!.from);
    await sell(sellerId, 300n, APRIL!.to.subtract({ milliseconds: 1 }));
    await sell(sellerId, 4000n, APRIL!.to);
    expect(await balanceOf(sellerId)).toEqual([1n, 320n, 0n, 321n, 0n]);
    expect(await balanceOf(sellerId, MAY)).toEqual([321n, 4000n, 0n, 4321n, 0n]);
  });

  it('knows the sign of every kind of the ledger', async () => {
    const sellerId = ids.next<'Seller'>();
    let expected = 0n;
    for (const [n, kind] of LEDGER_KINDS.entries()) {
      const amount = 1n << BigInt(n);
      const { sellerOrderId } = await sell(sellerId, 1_000_000n, april);
      await value(() =>
        ledger.append(market, [entry(sellerId, sellerOrderId, kind, amount, april)]),
      );
      expected += 1_000_000n + (isCredit(kind) ? amount : -amount);
    }
    expect(await balanceOf(sellerId)).toEqual([0n, expected, 0n, expected, 0n]);
  });

  it('takes a payout off when it is sent, and nothing more when it arrives in the next month', async () => {
    const sellerId = ids.next<'Seller'>();
    const item = await sell(sellerId, 9000n, april);
    const sent = await instruct(await send(sellerId, [item], april), april);
    await step(sent, moveTo(sent, 'paid', may));
    expect(await balanceOf(sellerId)).toEqual([0n, 9000n, -9000n, 0n, 9000n]);
    expect(await balanceOf(sellerId, MAY)).toEqual([0n, 0n, 0n, 0n, 0n]);
  });

  it('counts a payout that took off a debt as what was sent', async () => {
    const sellerId = ids.next<'Seller'>();
    const item = await sell(sellerId, 9000n, april);
    const { sellerOrderId } = await sell(sellerId, 100n, april);
    await value(() =>
      ledger.append(market, [entry(sellerId, sellerOrderId, 'refund-sale', 600n, april)]),
    );
    // 9,000 of the order less the 500 the seller owed: 8,500 leaves.
    await instruct(await send(sellerId, [item], april, 500n), april);
    expect(await balanceOf(sellerId)).toEqual([0n, 8500n, -8500n, 0n, 8500n]);
  });

  it('gives back what was given up, in the month it was', async () => {
    const sellerId = ids.next<'Seller'>();
    const item = await sell(sellerId, 7000n, april);
    const sending = await send(sellerId, [item], april);
    await step(sending, moveTo(sending, 'not-sent', may, { outcomeCode: 'not-sent.abandoned' }));
    const [, , , closing, onItsWay] = (await balanceOf(sellerId))!;
    expect([closing, onItsWay]).toEqual([0n, 7000n]);
    expect(await balanceOf(sellerId, MAY)).toEqual([0n, 0n, 7000n, 7000n, 0n]);
  });

  it('ends a month where the next begins, for every seller, and never shows the other Market', async () => {
    const [first, second] = await value(() =>
      Promise.all(
        [APRIL!, MAY!].map(async ({ from, to }) => {
          const books = (await reader.sellerBooks(market, from, to))!;
          return sellerBalances({
            ledger: ofMade(books.ledger),
            paidBefore: ofMade(books.paidBefore),
            closing: ofMade(books.closing),
            payouts: ofMade(books.payouts).map((row) => ({ ...row, day: APRIL!.firstDay })),
          })!;
        }),
      ),
    );
    const opening = new Map(second!.map((row) => [row.sellerId, row.opening]));
    expect(new Set(first!.map((row) => String(row.sellerId)))).toEqual(made);
    for (const { sellerId, closing } of first!) {
      expect([sellerId, opening.get(sellerId)]).toEqual([sellerId, closing]);
    }
    const other = marketOf(otherMarketOf(code));
    const theirs = (await value(() => reader.sellerBooks(other, APRIL!.from, APRIL!.to), other))!;
    for (const rows of [theirs.ledger, theirs.payouts, theirs.paidBefore, theirs.closing]) {
      expect(ofMade<{ sellerId: string }>(rows)).toEqual([]);
    }
  });

  it('gives the last answer of a check about a day, and no day an answer nobody had', async () => {
    const checks = new PrismaMoneyCheckRepository(db.service);
    const day = Temporal.PlainDate.from('2052-04-10');
    const run = (outcome: MoneyCheckRun['outcome'], hours: number): MoneyCheckRun => ({
      ...{ id: ids.next<'MoneyCheckRun'>(), check: 'refunds', day, outcome },
      ...dayWindow(day, zone),
      ...{ startedAt: april.add({ hours }), finishedAt: april.add({ hours }) },
    });
    const done = (found: number) =>
      ({ state: 'done', compared: 5, found, truncated: false }) as const;
    await value(async () => {
      for (const one of [
        run(done(2), 1),
        run(done(0), 2),
        run({ state: 'not-run', reason: 'provider-unavailable' }, 3),
      ]) {
        await checks.insertRun(market, one);
      }
    });
    const read = () =>
      value(() =>
        reader.checks(
          market,
          Temporal.PlainDate.from('2052-04-01'),
          Temporal.PlainDate.from('2052-04-30'),
        ),
      );
    const { names, rows } = await read();
    expect(names).toContain('refunds');
    expect(rows).toEqual([
      { check: 'refunds', day: '2052-04-10', state: 'match', compared: 5, found: 0 },
    ]);
  });
});
