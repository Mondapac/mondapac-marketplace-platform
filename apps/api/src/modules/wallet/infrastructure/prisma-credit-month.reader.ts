import { Temporal } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { CreditMonthReader } from '../application/ports/month-end.reader';
import type { CreditMonth, CreditMovement } from '../contracts/month-end.contract';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);

/** The accounts that say what is owed to buyers: what they can spend, and what an order keeps. */
const OWED = { kind: { in: ['credit_liability', 'holds'] } };

/** Journals read at once. */
const PAGE = 1000;

/**
 * {@link CreditMonthReader} on the journals and their postings, never on the balances, which know only today.
 * The month is read in pages by id: no index has the journals' time, and the worker asks once a month.
 */
export class PrismaCreditMonthReader implements CreditMonthReader {
  constructor(private readonly prisma: PrismaService) {}

  async creditMonth(
    market: MarketContext,
    from: Temporal.Instant,
    to: Temporal.Instant,
    zone: string,
  ): Promise<CreditMonth> {
    const client = this.prisma.tx(market);
    const { marketId } = market;
    const owed = async (until: Temporal.Instant) => {
      const rows = await client.walletPosting.groupBy({
        by: ['currency'],
        where: { marketId, account: OWED, journal: { createdAt: { lt: toDate(until) } } },
        _sum: { amountMinor: true },
        orderBy: { currency: 'asc' },
      });
      return rows.map((row) => ({ currency: row.currency, amount: row._sum.amountMinor ?? 0n }));
    };
    const movements = new Map<
      string,
      { -readonly [K in keyof CreditMovement]: CreditMovement[K] }
    >();
    for (let after: string | null = null; ;) {
      const page: {
        id: string;
        kind: string;
        createdAt: Date;
        postings: { amountMinor: bigint; currency: string }[];
      }[] = await client.walletJournal.findMany({
        where: {
          marketId,
          createdAt: { gte: toDate(from), lt: toDate(to) },
          ...(after === null ? {} : { id: { gt: after } }),
        },
        select: {
          id: true,
          kind: true,
          createdAt: true,
          postings: { where: { account: OWED }, select: { amountMinor: true, currency: true } },
        },
        orderBy: { id: 'asc' },
        take: PAGE,
      });
      for (const { kind, createdAt, postings } of page) {
        const [first] = postings;
        const amount = postings.reduce((sum, leg) => sum + leg.amountMinor, 0n);
        // Credit kept for an order, or freed again, is owed all the same.
        if (first === undefined || amount === 0n) continue;
        const day = Temporal.Instant.fromEpochMilliseconds(createdAt.getTime())
          .toZonedDateTimeISO(zone)
          .toPlainDate()
          .toString();
        const { currency } = first;
        const key = `${day}|${kind}|${currency}`;
        const known = movements.get(key) ?? { day, kind, currency, entries: 0, amount: 0n };
        known.entries += 1;
        known.amount += amount;
        movements.set(key, known);
      }
      const last = page.at(-1);
      if (page.length < PAGE || last === undefined) break;
      after = last.id;
    }
    return {
      opening: await owed(from),
      movements: [...movements].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, row]) => row),
      closing: await owed(to),
    };
  }
}
