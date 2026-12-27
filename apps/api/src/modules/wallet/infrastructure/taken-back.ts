import type { MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { TakenBack } from '../application/ports/credit-settlement.repository';

/**
 * What was taken back of these admin credits, by credit id; one without a take-back is absent. By the
 * partial index on `(market_id, credit_request_id)`.
 */
export async function takenBackOf(
  tx: ReturnType<PrismaService['tx']>,
  market: MarketContext,
  creditIds: readonly string[],
): Promise<ReadonlyMap<string, TakenBack>> {
  const sums = new Map<string, TakenBack>();
  if (creditIds.length === 0) return sums;
  const groups = await tx.walletCreditSettlementRequest.groupBy({
    by: ['creditRequestId', 'status'],
    where: {
      marketId: market.marketId,
      creditRequestId: { in: [...creditIds] },
      status: { in: ['settled', 'approved'] },
    },
    _sum: { promoMinor: true },
  });
  for (const { creditRequestId, status, _sum } of groups) {
    const amount = _sum.promoMinor ?? 0n;
    const before = sums.get(creditRequestId!) ?? { total: 0n, alone: 0n };
    sums.set(creditRequestId!, {
      total: before.total + amount,
      alone: before.alone + (status === 'settled' ? amount : 0n),
    });
  }
  return sums;
}
