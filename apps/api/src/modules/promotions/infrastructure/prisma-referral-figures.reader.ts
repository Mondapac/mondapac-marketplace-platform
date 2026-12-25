import type { MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { ReferralFiguresReader } from '../application/ports/referral-figures.reader';
import type { DiscountCostRequest } from '../contracts/promotions-reporting.facade';
import { couponUsesOf } from './coupon-uses';

const within = ({ from, to }: DiscountCostRequest['window']) => {
  const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
  return { gte: toDate(from), lt: toDate(to) };
};

/** {@link ReferralFiguresReader} on the promotions schema, scoped by `marketId`. */
export class PrismaReferralFiguresReader implements ReferralFiguresReader {
  constructor(private readonly prisma: PrismaService) {}

  async countInvites(market: MarketContext, window: DiscountCostRequest['window']) {
    const table = this.prisma.tx(market).promotionsReferral;
    const where: Prisma.PromotionsReferralWhereInput = {
      marketId: market.marketId,
      createdAt: within(window),
      // Without versions of its own the program is the promotion.
      OR: [
        { terms: { is: { testMode: false } } },
        { termsId: null, promotion: { is: { testMode: false } } },
      ],
    };
    // One after the other: a read-only unit has no transaction, so each count at once would take a
    // connection of its own.
    const invites = await table.count({ where });
    const firstOrders =
      invites === 0
        ? 0
        : await table.count({ where: { ...where, qualifyingOrderId: { not: null } } });
    return { invites, firstOrders };
  }

  async sumCredits(market: MarketContext, { window, currency }: DiscountCostRequest) {
    // Only refunds of a cashback take a credit back, so a reward is never less than it was.
    const { _count: count, _sum: sum } = await this.prisma
      .tx(market)
      .promotionsCreditIssuance.aggregate({
        where: {
          marketId: market.marketId,
          kind: { in: ['REFERRER_REWARD', 'REFEREE_REWARD'] },
          status: { in: ['PENDING', 'GRANTED'] },
          currency,
          createdAt: within(window),
        },
        _count: { _all: true },
        _sum: { amountMinor: true },
      });
    return { count: count._all, amount: sum.amountMinor ?? 0n };
  }

  inviteCouponUses(market: MarketContext, request: DiscountCostRequest) {
    return couponUsesOf(this.prisma, market, request, 'INVITE');
  }

  countHeld(market: MarketContext): Promise<number> {
    return this.prisma
      .tx(market)
      .promotionsReferral.count({ where: { marketId: market.marketId, status: 'HELD' } });
  }
}
