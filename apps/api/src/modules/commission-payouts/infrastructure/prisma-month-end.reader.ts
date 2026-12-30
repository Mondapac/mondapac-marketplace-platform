import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { MonthEndReader } from '../application/ports/month-end.reader';
import {
  MAX_MONTH_END_ROWS,
  type MonthEndCheckRow,
  type MonthEndLedgerRow,
  type MonthEndPayoutMoney,
  type MonthEndSellerBooks,
} from '../contracts/month-end.contract';
import { isCredit, LEDGER_KINDS, type LedgerKind } from '../domain/ledger';
import { MONEY_CHECKS } from '../domain/money-check';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const dayDate = (day: Temporal.PlainDate): Date => new Date(`${day.toString()}T00:00:00Z`);

/** The kind gives the direction; one this code does not know has none, and must not be counted as either. */
function signed(kind: string, amount: bigint | null): bigint {
  if (!(LEDGER_KINDS as readonly string[]).includes(kind)) {
    throw new Error('commission-payouts: a ledger kind the month end does not know');
  }
  return isCredit(kind as LedgerKind) ? (amount ?? 0n) : -(amount ?? 0n);
}

interface PostingSums {
  readonly sellerId: string;
  readonly currency: string;
  readonly _sum: { readonly cashMinor: bigint | null; readonly inTransitMinor: bigint | null };
}

/** The journal says a credit of an account below 0: money that left, and money on its way. */
const payoutMoney = (row: PostingSums): MonthEndPayoutMoney => ({
  sellerId: row.sellerId as Id<'Seller'>,
  currency: row.currency,
  paid: -(row._sum.cashMinor ?? 0n),
  onItsWay: -(row._sum.inTransitMinor ?? 0n),
});

/** {@link MonthEndReader} on `ledger_entries`, `payout_postings` and the money checks. */
export class PrismaMonthEndReader implements MonthEndReader {
  constructor(private readonly prisma: PrismaService) {}

  async sellerBooks(
    market: MarketContext,
    from: Temporal.Instant,
    to: Temporal.Instant,
  ): Promise<MonthEndSellerBooks | null> {
    const client = this.prisma.tx(market);
    const { marketId } = market;
    const window = { gte: toDate(from), lt: toDate(to) };
    const ledgerSums = (recordedAt: { readonly gte?: Date; readonly lt: Date }) =>
      client.commissionPayoutsLedgerEntry.groupBy({
        by: ['sellerId', 'currency', 'kind'],
        where: { marketId, recordedAt },
        _sum: { amount: true },
        _count: { _all: true },
      });
    const payoutSums = (postedAt: { readonly lt: Date }) =>
      client.commissionPayoutsPayoutPosting.groupBy({
        by: ['sellerId', 'currency'],
        where: { marketId, postedAt },
        _sum: { cashMinor: true, inTransitMinor: true },
      });

    const postings = await client.commissionPayoutsPayoutPosting.findMany({
      where: { marketId, postedAt: window },
      select: {
        payoutId: true,
        sellerId: true,
        kind: true,
        currency: true,
        cashMinor: true,
        inTransitMinor: true,
        postedAt: true,
      },
      orderBy: [{ postedAt: 'asc' }, { payoutId: 'asc' }, { kind: 'asc' }, { seq: 'asc' }],
      take: MAX_MONTH_END_ROWS + 1,
    });
    if (postings.length > MAX_MONTH_END_ROWS) return null;

    const ledger = new Map<
      string,
      { -readonly [K in keyof MonthEndLedgerRow]: MonthEndLedgerRow[K] }
    >();
    for (const [part, rows] of [
      ['before', await ledgerSums({ lt: window.gte })],
      ['month', await ledgerSums(window)],
    ] as const) {
      for (const row of rows) {
        const key = `${row.sellerId}|${row.currency}|${row.kind}`;
        const known = ledger.get(key) ?? {
          sellerId: row.sellerId as Id<'Seller'>,
          currency: row.currency,
          kind: row.kind,
          before: 0n,
          month: 0n,
          entries: 0,
        };
        known[part] = signed(row.kind, row._sum.amount);
        if (part === 'month') known.entries = row._count._all;
        ledger.set(key, known);
      }
    }

    // Read again, up to the end: the parts above must add up to it.
    const closing = new Map<string, MonthEndPayoutMoney & { ledger: bigint }>();
    for (const row of await payoutSums({ lt: window.lt })) {
      closing.set(`${row.sellerId}|${row.currency}`, { ...payoutMoney(row), ledger: 0n });
    }
    for (const row of await ledgerSums({ lt: window.lt })) {
      const key = `${row.sellerId}|${row.currency}`;
      const known = closing.get(key) ?? {
        sellerId: row.sellerId as Id<'Seller'>,
        currency: row.currency,
        paid: 0n,
        onItsWay: 0n,
        ledger: 0n,
      };
      known.ledger += signed(row.kind, row._sum.amount);
      closing.set(key, known);
    }
    if (closing.size > MAX_MONTH_END_ROWS) return null;

    return {
      ledger: [...ledger.values()],
      payouts: postings.map((row) => ({
        payoutId: row.payoutId as Id<'Payout'>,
        kind: row.kind,
        postedAt: Temporal.Instant.fromEpochMilliseconds(row.postedAt.getTime()),
        ...payoutMoney({ ...row, _sum: row }),
      })),
      paidBefore: (await payoutSums({ lt: window.gte })).map(payoutMoney),
      closing: [...closing.values()],
    };
  }

  async checks(market: MarketContext, firstDay: Temporal.PlainDate, lastDay: Temporal.PlainDate) {
    const client = this.prisma.tx(market);
    const { marketId } = market;
    const runs = await client.commissionPayoutsMoneyCheckRun.findMany({
      where: { marketId, day: { gte: dayDate(firstDay), lte: dayDate(lastDay) } },
      select: { checkName: true, day: true, state: true, compared: true, found: true },
      orderBy: [{ day: 'asc' }, { checkName: 'asc' }, { finishedAt: 'asc' }],
    });
    const latest = new Map<string, MonthEndCheckRow>();
    for (const run of runs) {
      const day = run.day.toISOString().slice(0, 10);
      const key = `${day}|${run.checkName}`;
      // A look that failed does not take back the answer an earlier one gave.
      if (run.state === 'not-run' && latest.has(key)) continue;
      latest.set(key, {
        check: run.checkName,
        day,
        // The CHECK holds it to its closed list.
        state: run.state as MonthEndCheckRow['state'],
        compared: run.compared,
        found: run.found,
      });
    }
    const open = await client.commissionPayoutsMoneyCheckDifference.findMany({
      where: { marketId, goneAt: null, closedAt: null, sellerId: { not: null } },
      select: { sellerId: true },
      distinct: ['sellerId'],
      orderBy: { sellerId: 'asc' },
    });
    return {
      names: MONEY_CHECKS,
      rows: [...latest.values()],
      sellersWithOpenDifferences: open.map(({ sellerId }) => sellerId as Id<'Seller'>),
    };
  }
}
