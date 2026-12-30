import type { MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';

const DONE = { in: ['settled', 'approved'] };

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
      status: DONE,
    },
    _sum: { promoMinor: true },
  });
  return new Map(groups.map((group) => [group.creditRequestId!, group._sum.promoMinor ?? 0n]));
}

/** The same of credit that promotions gave, by the journal of the grant, which has its partial index. */
export async function takenBackOfGrants(
  tx: ReturnType<PrismaService['tx']>,
  market: MarketContext,
  grantIds: readonly string[],
): Promise<ReadonlyMap<string, bigint>> {
  if (grantIds.length === 0) return new Map();
  const groups = await tx.walletCreditSettlementRequest.groupBy({
    by: ['grantJournalId'],
    where: {
      marketId: market.marketId,
      grantJournalId: { in: [...grantIds] },
      status: DONE,
    },
    _sum: { promoMinor: true },
  });
  return new Map(groups.map((group) => [group.grantJournalId!, group._sum.promoMinor ?? 0n]));
}
