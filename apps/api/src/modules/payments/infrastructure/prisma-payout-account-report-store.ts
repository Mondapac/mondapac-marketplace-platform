import { Temporal } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { PayoutChangeRecord } from '../application/ports/connected-account-store';
import type {
  PayoutAccountReport,
  PayoutAccountReportStore,
} from '../application/ports/payout-account-report-store';
import type { ReportChannel, ReportResolution } from '../domain/payout-account-report';
import type { ChangeKind } from '../domain/payout-change';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
const optional = (date: Date | null): Temporal.Instant | null =>
  date === null ? null : toInstant(date);

interface Row {
  id: string;
  changeId: string;
  sellerId: string;
  channel: string;
  reportedByAccountId: string;
  reportedAt: Date;
  ownerWithdrawnAt: Date | null;
  pauseEndedAt: Date | null;
  resolutionCode: string | null;
  resolvedAt: Date | null;
}

const reportOf = (row: Row): PayoutAccountReport => ({
  id: row.id,
  changeId: row.changeId,
  sellerId: row.sellerId,
  channel: row.channel as ReportChannel,
  reportedBy: row.reportedByAccountId,
  reportedAt: toInstant(row.reportedAt),
  withdrawnAt: optional(row.ownerWithdrawnAt),
  pauseEndedAt: optional(row.pauseEndedAt),
  resolution: row.resolutionCode as ReportResolution | null,
  resolvedAt: optional(row.resolvedAt),
});

/** `payments.payout_account_change_reports` through the unit of work's transaction. */
export class PrismaPayoutAccountReportStore implements PayoutAccountReportStore {
  constructor(private readonly prisma: PrismaService) {}

  async changeOf(
    market: MarketContext,
    sellerId: string,
    changeId: string,
  ): Promise<PayoutChangeRecord | null> {
    const row = await this.prisma.tx(market).paymentsPayoutAccountChange.findFirst({
      where: { marketId: market.marketId, id: changeId, sellerId },
    });
    return row === null
      ? null
      : {
          id: row.id,
          kind: row.kind as ChangeKind,
          detectedAt: toInstant(row.detectedAt),
          coolingOffUntil: optional(row.coolingOffUntil),
        };
  }

  async ofChanges(
    market: MarketContext,
    sellerId: string,
    changeIds: readonly string[],
  ): Promise<readonly PayoutAccountReport[]> {
    if (changeIds.length === 0) return [];
    const rows = await this.prisma.tx(market).paymentsPayoutAccountChangeReport.findMany({
      where: { marketId: market.marketId, sellerId, changeId: { in: [...changeIds] } },
    });
    return rows.map(reportOf);
  }

  async openOf(market: MarketContext, sellerId: string): Promise<readonly PayoutAccountReport[]> {
    const rows = await this.prisma.tx(market).paymentsPayoutAccountChangeReport.findMany({
      where: { marketId: market.marketId, sellerId, resolvedAt: null },
      orderBy: [{ reportedAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map(reportOf);
  }

  async insert(
    market: MarketContext,
    report: Parameters<PayoutAccountReportStore['insert']>[1],
  ): Promise<boolean> {
    const stored = await this.prisma.tx(market).paymentsPayoutAccountChangeReport.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          id: report.id,
          changeId: report.changeId,
          sellerId: report.sellerId,
          channel: report.channel,
          reportedByAccountId: report.reportedBy,
          reportedAt: toDate(report.reportedAt),
        },
      ],
      skipDuplicates: true,
    });
    return stored.count === 1;
  }

  async withdraw(
    market: MarketContext,
    reportId: string,
    by: string,
    at: Temporal.Instant,
  ): Promise<boolean> {
    const written = await this.prisma.tx(market).paymentsPayoutAccountChangeReport.updateMany({
      where: {
        marketId: market.marketId,
        id: reportId,
        ownerWithdrawnAt: null,
        resolvedAt: null,
      },
      data: { ownerWithdrawnAt: toDate(at), ownerWithdrawnByAccountId: by },
    });
    return written.count === 1;
  }

  async resolve(
    market: MarketContext,
    reportId: string,
    resolution: ReportResolution,
    by: string,
    at: Temporal.Instant,
  ): Promise<boolean> {
    const written = await this.prisma.tx(market).paymentsPayoutAccountChangeReport.updateMany({
      where: { marketId: market.marketId, id: reportId, resolvedAt: null },
      data: { resolvedAt: toDate(at), resolvedByAccountId: by, resolutionCode: resolution },
    });
    return written.count === 1;
  }

  async notePauseEnded(
    market: MarketContext,
    reportId: string,
    at: Temporal.Instant,
  ): Promise<boolean> {
    const written = await this.prisma.tx(market).paymentsPayoutAccountChangeReport.updateMany({
      where: { marketId: market.marketId, id: reportId, pauseEndedAt: null, resolvedAt: null },
      data: { pauseEndedAt: toDate(at) },
    });
    return written.count === 1;
  }

  async endingSoon(
    market: MarketContext,
    now: Temporal.Instant,
    until: Temporal.Instant,
    limit: number,
  ): Promise<readonly PayoutAccountReport[]> {
    const rows = await this.prisma.tx(market).paymentsPayoutAccountChangeReport.findMany({
      where: {
        marketId: market.marketId,
        resolvedAt: null,
        pauseEndedAt: null,
        pauseEndingNotedAt: null,
        change: {
          account: {
            status: { not: 'rejected' },
            payoutsPausedUntil: { gt: toDate(now), lte: toDate(until) },
          },
        },
      },
      orderBy: [{ reportedAt: 'asc' }, { id: 'asc' }],
      take: limit,
    });
    return rows.map(reportOf);
  }

  async notePauseEnding(
    market: MarketContext,
    reportId: string,
    at: Temporal.Instant,
  ): Promise<boolean> {
    const written = await this.prisma.tx(market).paymentsPayoutAccountChangeReport.updateMany({
      where: {
        marketId: market.marketId,
        id: reportId,
        pauseEndingNotedAt: null,
        resolvedAt: null,
      },
      data: { pauseEndingNotedAt: toDate(at) },
    });
    return written.count === 1;
  }
}
