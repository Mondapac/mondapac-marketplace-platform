import { Temporal } from '@mondapac/shared-kernel';
import type { ContentHash, Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  BuyerTermsRecord,
  BuyerTermsRepository,
} from '../application/ports/buyer-terms.repository';
import type { BuyerTermsAct } from '../contracts/buyer-terms.facade';

/** {@link BuyerTermsRepository} on `legal.buyer_terms_acceptances`, which is never updated. */
export class PrismaBuyerTermsRepository implements BuyerTermsRepository {
  constructor(private readonly prisma: PrismaService) {}

  async add(market: MarketContext, record: BuyerTermsRecord): Promise<boolean> {
    const { count } = await this.prisma.tx(market).legalBuyerTermsAcceptance.createMany({
      data: [
        {
          ...record,
          marketId: market.marketId,
          tenantId: market.tenantId,
          acceptedAt: new Date(record.acceptedAt.epochMilliseconds),
        },
      ],
      // The one-per-version key: the first acceptance of a version stands.
      skipDuplicates: true,
    });
    return count === 1;
  }

  async latestOf(
    market: MarketContext,
    accountId: Id<'Account'>,
  ): Promise<BuyerTermsRecord | null> {
    const row = await this.prisma.tx(market).legalBuyerTermsAcceptance.findFirst({
      where: { marketId: market.marketId, accountId },
      orderBy: { versionNo: 'desc' },
    });
    if (row === null) return null;
    return {
      id: row.id as Id<'BuyerTermsAcceptance'>,
      accountId,
      act: row.act as BuyerTermsAct,
      orderId: row.orderId as Id<'Order'> | null,
      versionNo: row.versionNo,
      pageVersionId: row.pageVersionId as Id<'StorefrontPageVersion'>,
      textHash: row.textHash as ContentHash,
      acceptedAt: Temporal.Instant.fromEpochMilliseconds(row.acceptedAt.getTime()),
      correlationId: row.correlationId,
    };
  }
}
