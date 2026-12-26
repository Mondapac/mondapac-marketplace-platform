import { Temporal } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { MoneyToSellersReader, PayoutSum } from '../application/ports/money-to-sellers.reader';
import { PAYOUT_VIEW_STATES } from '../domain/admin-payout-list';
import { inListedStates } from './prisma-admin-payout-list.reader';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);

const toInstant = (at: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(at.getTime());

/**
 * {@link MoneyToSellersReader} on this module's own tables: sums and counts only, no seller. The
 * payouts on their way are found by the index of the open ones; those paid lately have none, so
 * that read grows with every payout ever paid (FE-20261225-paid-payouts-index). The cursors are
 * found by (market_id, next_slot_at, seller_id).
 */
export class PrismaMoneyToSellersReader implements MoneyToSellersReader {
  constructor(private readonly prisma: PrismaService) {}

  onItsWay(market: MarketContext, currency: string): Promise<PayoutSum> {
    return this.sum(market, { currency, ...inListedStates(PAYOUT_VIEW_STATES.sending) });
  }

  paidSince(market: MarketContext, currency: string, since: Temporal.Instant): Promise<PayoutSum> {
    return this.sum(market, {
      currency,
      state: { in: [...PAYOUT_VIEW_STATES.paid] },
      stateChangedAt: { gte: toDate(since) },
    });
  }

  async looksBetween(market: MarketContext, from: Temporal.Instant, to: Temporal.Instant) {
    const rows = await this.prisma.tx(market).commissionPayoutsPayoutScheduleCursor.groupBy({
      by: ['nextSlotAt', 'evaluatedAt'],
      where: { marketId: market.marketId, nextSlotAt: { gte: toDate(from), lte: toDate(to) } },
      _count: { _all: true },
      orderBy: { nextSlotAt: 'asc' },
    });
    return rows.flatMap(({ nextSlotAt, evaluatedAt, _count }) =>
      nextSlotAt === null
        ? []
        : [
            {
              at: toInstant(nextSlotAt),
              evaluatedAt: evaluatedAt && toInstant(evaluatedAt),
              sellers: _count._all,
            },
          ],
    );
  }

  async firstLookAfter(market: MarketContext, after: Temporal.Instant) {
    const row = await this.prisma.tx(market).commissionPayoutsPayoutScheduleCursor.findFirst({
      where: { marketId: market.marketId, nextSlotAt: { gt: toDate(after) } },
      select: { nextSlotAt: true },
      // The order of the index; the range leaves no null.
      orderBy: { nextSlotAt: { sort: 'asc', nulls: 'first' } },
    });
    const at = row?.nextSlotAt ?? null;
    return at && toInstant(at);
  }

  sellersLookedAt(market: MarketContext, after: Temporal.Instant, before: Temporal.Instant) {
    return this.prisma.tx(market).commissionPayoutsPayoutScheduleCursor.count({
      where: { marketId: market.marketId, nextSlotAt: { gt: toDate(after), lt: toDate(before) } },
    });
  }

  private async sum(
    market: MarketContext,
    where: Prisma.CommissionPayoutsPayoutWhereInput & { readonly currency: string },
  ): Promise<PayoutSum> {
    const found = await this.prisma.tx(market).commissionPayoutsPayout.aggregate({
      where: { marketId: market.marketId, ...where },
      _count: { _all: true },
      _sum: { transferMinor: true },
    });
    return { amount: found._sum.transferMinor ?? 0n, payouts: found._count._all };
  }
}
