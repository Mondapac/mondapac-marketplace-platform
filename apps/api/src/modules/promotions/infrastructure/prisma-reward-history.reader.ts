import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  CouponUse,
  CreditOrigin,
  RewardHistoryReader,
} from '../application/ports/reward-history.reader';
import type { RewardHistoryPoint } from '../domain/reward-history';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);

/**
 * {@link RewardHistoryReader}, with `marketId` in every `where`: the coupons through
 * `redemptions_customer_newest_idx`, the credits through `credit_issuances_recipient_newest_idx`.
 */
export class PrismaRewardHistoryReader implements RewardHistoryReader {
  constructor(private readonly prisma: PrismaService) {}

  async couponUses(
    market: MarketContext,
    customerAccountId: Id<'Account'>,
    limit: number,
    after: RewardHistoryPoint | null,
  ): Promise<readonly CouponUse[]> {
    const rows = await this.prisma.tx(market).promotionsRedemption.findMany({
      where: {
        marketId: market.marketId,
        customerAccountId,
        kind: 'PROMOTION',
        status: 'CONFIRMED',
        promotion: { type: { in: ['CART_CODE', 'BATCH_CODE'] }, testMode: false },
        ...(after === null
          ? {}
          : {
              // The redundant bound gives the index scan its start; the OR is the exact keyset.
              reservedAt: { lte: toDate(after.at) },
              OR: [
                { reservedAt: { lt: toDate(after.at) } },
                { reservedAt: toDate(after.at), id: { lt: after.id } },
              ],
            }),
      },
      orderBy: [{ reservedAt: 'desc' }, { id: 'desc' }],
      take: limit,
      select: { id: true, orderId: true, amountMinor: true, reservedAt: true },
    });
    return rows.map((row) => ({
      id: row.id,
      orderId: row.orderId as Id<'Order'>,
      discountMinor: row.amountMinor,
      at: Temporal.Instant.fromEpochMilliseconds(row.reservedAt.getTime()),
    }));
  }

  async originsOf(
    market: MarketContext,
    customerAccountId: Id<'Account'>,
    walletJournalIds: readonly string[],
  ): Promise<ReadonlyMap<string, CreditOrigin>> {
    if (walletJournalIds.length === 0) return new Map();
    const rows = await this.prisma.tx(market).promotionsCreditIssuance.findMany({
      where: {
        marketId: market.marketId,
        recipientAccountId: customerAccountId,
        walletJournalId: { in: [...walletJournalIds] },
      },
      select: { walletJournalId: true, kind: true },
    });
    return new Map(
      rows.map((row) => [row.walletJournalId!, row.kind === 'CASHBACK' ? 'cashback' : 'invite']),
    );
  }
}
