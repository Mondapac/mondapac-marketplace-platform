import type { MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';

/**
 * What was taken back of these admin credits, by credit id; one without a take-back is absent. By the
 * partial index on `(market_id, credit_request_id)`.
 */
export async function takenBackOf(
  tx: ReturnType<PrismaService['tx']>,
  market: MarketContext,
  creditIds: readonly string[],
): Promise<ReadonlyMap<string, bigint>> {
  if (creditIds.length === 0) return new Map();
  const groups = await tx.walletCreditSettlementRequest.groupBy({
    by: ['creditRequestId'],
    where: {
      marketId: market.marketId,
      creditRequestId: { in: [...creditIds] },
      status: { in: ['settled', 'approved'] },
    },
    _sum: { promoMinor: true },
  });
  return new Map(groups.map((group) => [group.creditRequestId!, group._sum.promoMinor ?? 0n]));
}
