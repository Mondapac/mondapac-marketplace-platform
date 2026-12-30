import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { PointsCreditReader } from '../application/ports/admin-credit-report.reader';
import {
  POINTS_CREDIT_REASON,
  type AdminCreditReportWindow,
  type PointsCreditReportPage,
  type PointsCreditReportRow,
} from '../contracts/wallet-reporting.facade';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);

/** The lots of the grants for points: any other lot is never answered. */
const FOR_POINTS = {
  source: 'promo',
  journal: { kind: 'grant-promo', reasonCode: POINTS_CREDIT_REASON },
} as const;

/** Only what reporting may see: no customer and no account. */
const SELECT = { journalId: true, originalMinor: true, currency: true, createdAt: true } as const;

const toReport = (row: {
  readonly journalId: string;
  readonly originalMinor: bigint;
  readonly currency: string;
  readonly createdAt: Date;
}): PointsCreditReportRow => ({
  creditId: row.journalId as Id<'WalletJournal'>,
  amount: row.originalMinor,
  takenBack: 0n,
  currency: row.currency,
  givenAt: Temporal.Instant.fromEpochMilliseconds(row.createdAt.getTime()),
});

/**
 * {@link PointsCreditReader} on the lots: a grant makes exactly one, with the amount it gave. No index
 * has their time (FE-20261226-wallet-points-credit-index).
 */
export class PrismaPointsCreditReader implements PointsCreditReader {
  constructor(private readonly prisma: PrismaService) {}

  async creditsOf(market: MarketContext, creditIds: readonly Id<'WalletJournal'>[]) {
    const rows = await this.prisma.tx(market).walletLot.findMany({
      where: { marketId: market.marketId, journalId: { in: [...creditIds] }, ...FOR_POINTS },
      select: SELECT,
      orderBy: { journalId: 'asc' },
    });
    return rows.map(toReport);
  }

  /** By the unique `(market_id, journal_id)`: the pages after a cursor walk only what follows it. */
  async creditsGiven(
    market: MarketContext,
    window: AdminCreditReportWindow,
    after: Id<'WalletJournal'> | null,
    limit: number,
  ): Promise<PointsCreditReportPage> {
    const rows = await this.prisma.tx(market).walletLot.findMany({
      where: {
        marketId: market.marketId,
        ...FOR_POINTS,
        createdAt: {
          ...(window.from === null ? {} : { gte: toDate(window.from) }),
          lt: toDate(window.to),
        },
        ...(after === null ? {} : { journalId: { gt: after } }),
      },
      select: SELECT,
      orderBy: { journalId: 'asc' },
      take: limit + 1,
    });
    const credits = rows.slice(0, limit).map(toReport);
    const last = credits[credits.length - 1];
    return { credits, next: rows.length > limit && last !== undefined ? last.creditId : null };
  }

  async given(
    market: MarketContext,
    window: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
    currency: string,
  ) {
    const { _count, _sum } = await this.prisma.tx(market).walletLot.aggregate({
      where: {
        marketId: market.marketId,
        ...FOR_POINTS,
        currency,
        createdAt: {
          gte: toDate(window.from),
          lt: toDate(window.to),
        },
      },
      _count: { _all: true },
      _sum: { originalMinor: true },
    });
    return { count: _count._all, amount: _sum.originalMinor ?? 0n };
  }
}
