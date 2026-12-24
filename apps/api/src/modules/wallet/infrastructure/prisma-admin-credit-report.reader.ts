import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { AdminCreditReportReader } from '../application/ports/admin-credit-report.reader';
import type {
  AdminCreditReportPage,
  AdminCreditReportRow,
  AdminCreditReportWindow,
} from '../contracts/wallet-reporting.facade';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);

/** Only what reporting may see: no customer, admin, note, reason or journal. */
const SELECT = {
  id: true,
  status: true,
  amountMinor: true,
  currency: true,
  requestedAt: true,
  decidedAt: true,
} as const;

interface Row {
  readonly id: string;
  readonly status: string;
  readonly amountMinor: bigint;
  readonly currency: string;
  readonly requestedAt: Date;
  readonly decidedAt: Date | null;
}

function toReport(row: Row): AdminCreditReportRow {
  // Granted at once: at the request. Approved: at the decision, which it always has (CHECK).
  const given = row.status === 'granted' ? row.requestedAt : row.decidedAt;
  if (given === null) throw new Error('wallet: an approved admin credit without its decision');
  return {
    creditId: row.id as Id<'WalletCreditRequest'>,
    amount: row.amountMinor,
    currency: row.currency,
    givenAt: Temporal.Instant.fromEpochMilliseconds(given.getTime()),
  };
}

/**
 * {@link AdminCreditReportReader} on `wallet.admin_credit_requests`, with `marketId` in every
 * `where`. The ids come by the primary key; the window reads the two given statuses by the
 * `(market_id, status, requested_at, id)` index. No index holds `decided_at`, so each page walks every
 * approved request of the Market: fine while they are few (FE-20261224-referral-credits-window-index).
 */
export class PrismaAdminCreditReportReader implements AdminCreditReportReader {
  constructor(private readonly prisma: PrismaService) {}

  async creditsOf(market: MarketContext, creditIds: readonly Id<'WalletCreditRequest'>[]) {
    const rows = await this.prisma.tx(market).walletAdminCreditRequest.findMany({
      where: {
        marketId: market.marketId,
        id: { in: [...creditIds] },
        status: { in: ['granted', 'approved'] },
      },
      select: SELECT,
      orderBy: { id: 'asc' },
    });
    return rows.map(toReport);
  }

  async creditsGiven(
    market: MarketContext,
    window: AdminCreditReportWindow,
    after: Id<'WalletCreditRequest'> | null,
    limit: number,
  ): Promise<AdminCreditReportPage> {
    const given = {
      ...(window.from === null ? {} : { gte: toDate(window.from) }),
      lt: toDate(window.to),
    };
    const rows = await this.prisma.tx(market).walletAdminCreditRequest.findMany({
      where: {
        marketId: market.marketId,
        OR: [
          { status: 'granted', requestedAt: given },
          { status: 'approved', decidedAt: given },
        ],
        ...(after === null ? {} : { id: { gt: after } }),
      },
      select: SELECT,
      orderBy: { id: 'asc' },
      take: limit + 1,
    });
    const credits = rows.slice(0, limit).map(toReport);
    const last = credits[credits.length - 1];
    return { credits, next: rows.length > limit && last !== undefined ? last.creditId : null };
  }
}
