import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  FundingCheckUpdate,
  PayoutFundingRepository,
} from '../application/ports/payout-funding.repository';
import type { FundingOutcome } from '../domain/payout';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const dateOrNull = (instant: Temporal.Instant | null): Date | null =>
  instant === null ? null : toDate(instant);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
const instantOrNull = (date: Date | null): Temporal.Instant | null =>
  date === null ? null : toInstant(date);

/** {@link PayoutFundingRepository} on `commission_payouts.payout_funding_checks`. */
export class PrismaPayoutFundingRepository implements PayoutFundingRepository {
  constructor(private readonly prisma: PrismaService) {}

  async find(market: MarketContext, currency: string) {
    const row = await this.prisma.tx(market).commissionPayoutsPayoutFundingCheck.findFirst({
      where: { marketId: market.marketId, currency },
    });
    return row === null
      ? null
      : {
          currency: row.currency,
          checkedAt: toInstant(row.checkedAt),
          outcome: row.outcome as FundingOutcome,
          availableMinor: row.availableMinor,
          pendingMinor: row.pendingMinor,
          neededMinor: row.neededMinor,
          waitingMinor: row.waitingMinor,
          waitingCount: row.waitingCount,
          missingMinor: row.missingMinor,
          aboveLimit:
            row.aboveLimitPayoutId === null || row.aboveLimitMinor === null
              ? null
              : {
                  payoutId: row.aboveLimitPayoutId as Id<'Payout'>,
                  amountMinor: row.aboveLimitMinor,
                  count: row.aboveLimitCount,
                },
          refusedAt: instantOrNull(row.refusedAt),
          shortAlertedAt: instantOrNull(row.shortAlertedAt),
          unreadableAlertedAt: instantOrNull(row.unreadableAlertedAt),
        };
  }

  async save(market: MarketContext, check: FundingCheckUpdate) {
    const { marketId } = market;
    const { currency, refusedAt } = check;
    const data = {
      checkedAt: toDate(check.checkedAt),
      outcome: check.outcome,
      availableMinor: check.availableMinor,
      pendingMinor: check.pendingMinor,
      neededMinor: check.neededMinor,
      waitingMinor: check.waitingMinor,
      waitingCount: check.waitingCount,
      missingMinor: check.missingMinor,
      aboveLimitPayoutId: check.aboveLimit?.payoutId ?? null,
      aboveLimitMinor: check.aboveLimit?.amountMinor ?? null,
      aboveLimitCount: check.aboveLimit?.count ?? 0,
      ...(refusedAt === undefined ? {} : { refusedAt: toDate(refusedAt) }),
      shortAlertedAt: dateOrNull(check.shortAlertedAt),
      unreadableAlertedAt: dateOrNull(check.unreadableAlertedAt),
    };
    const checks = this.prisma.tx(market).commissionPayoutsPayoutFundingCheck;
    const changed = await checks.updateMany({ where: { marketId, currency }, data });
    if (changed.count > 0) return;
    // The first check of the Market. One run at a time: the scheduler's lock per Market.
    await checks.create({ data: { marketId, currency, tenantId: market.tenantId, ...data } });
  }

  async noteRefusal(market: MarketContext, currency: string, at: Temporal.Instant) {
    await this.prisma.tx(market).commissionPayoutsPayoutFundingCheck.updateMany({
      where: { marketId: market.marketId, currency },
      data: { refusedAt: toDate(at) },
    });
  }
}
