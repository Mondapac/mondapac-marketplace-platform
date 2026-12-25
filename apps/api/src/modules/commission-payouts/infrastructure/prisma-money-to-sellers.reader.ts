import { Temporal } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { MoneyToSellersReader, PayoutSum } from '../application/ports/money-to-sellers.reader';
import { PAYOUT_VIEW_STATES } from '../domain/admin-payout-list';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);

/**
 * {@link MoneyToSellersReader} on this module's own tables: sums and counts only, no seller. The
 * payouts are found by (market_id, state, created_at, id); `state_changed_at` is checked on each
 * paid one, so that read grows with every payout ever paid. The slots are found by
 * (market_id, next_slot_at, seller_id).
 */
export class PrismaMoneyToSellersReader implements MoneyToSellersReader {
  constructor(private readonly prisma: PrismaService) {}

  onItsWay(market: MarketContext, currency: string): Promise<PayoutSum> {
    return this.sum(market, { currency, state: { in: [...PAYOUT_VIEW_STATES.sending] } });
  }

  paidSince(market: MarketContext, currency: string, since: Temporal.Instant): Promise<PayoutSum> {
    return this.sum(market, {
      currency,
      state: { in: [...PAYOUT_VIEW_STATES.paid] },
      stateChangedAt: { gte: toDate(since) },
    });
  }

  async nextSlot(market: MarketContext, now: Temporal.Instant) {
    const row = await this.prisma.tx(market).commissionPayoutsPayoutScheduleCursor.findFirst({
      where: { marketId: market.marketId, nextSlotAt: { gte: toDate(now) } },
      select: { nextSlotAt: true },
      orderBy: { nextSlotAt: 'asc' },
    });
    const at = row?.nextSlotAt ?? null;
    return at === null ? null : Temporal.Instant.fromEpochMilliseconds(at.getTime());
  }

  sellersWithSlot(market: MarketContext, from: Temporal.Instant, to: Temporal.Instant) {
    return this.prisma.tx(market).commissionPayoutsPayoutScheduleCursor.count({
      where: { marketId: market.marketId, nextSlotAt: { gte: toDate(from), lt: toDate(to) } },
    });
  }

  private async sum(
    market: MarketContext,
    where: {
      readonly currency: string;
      readonly state: { readonly in: string[] };
      readonly stateChangedAt?: { readonly gte: Date };
    },
  ): Promise<PayoutSum> {
    const found = await this.prisma.tx(market).commissionPayoutsPayout.aggregate({
      where: { marketId: market.marketId, ...where },
      _count: { _all: true },
      _sum: { transferMinor: true },
    });
    return { amount: found._sum.transferMinor ?? 0n, payouts: found._count._all };
  }
}
