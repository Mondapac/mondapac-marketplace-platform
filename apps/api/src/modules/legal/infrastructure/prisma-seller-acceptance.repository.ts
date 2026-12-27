import { Temporal } from '@mondapac/shared-kernel';
import type { ContentHash, Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  SellerAcceptanceRecord,
  SellerAcceptanceRepository,
} from '../application/ports/seller-acceptance.repository';
import type { SellerDocument } from '../domain/seller-documents';

const MAX_IDS = 100;

interface Row {
  readonly id: string;
  readonly sellerId: string;
  readonly accountId: string;
  readonly document: string;
  readonly versionNo: number;
  readonly pageVersionId: string | null;
  readonly textHash: string;
  readonly acceptedAt: Date;
  readonly correlationId: string;
}

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);

const toRecord = (row: Row): SellerAcceptanceRecord => ({
  id: row.id as Id<'SellerAcceptance'>,
  sellerId: row.sellerId as Id<'Seller'>,
  accountId: row.accountId as Id<'Account'>,
  document: row.document as SellerDocument,
  versionNo: row.versionNo,
  pageVersionId: row.pageVersionId as Id<'StorefrontPageVersion'> | null,
  textHash: row.textHash as ContentHash,
  acceptedAt: Temporal.Instant.fromEpochMilliseconds(row.acceptedAt.getTime()),
  correlationId: row.correlationId,
});

/**
 * {@link SellerAcceptanceRepository} on `legal.seller_acceptances`, which is never updated, scoped by
 * `marketId` and the seller in every `where`.
 */
export class PrismaSellerAcceptanceRepository implements SellerAcceptanceRepository {
  constructor(private readonly prisma: PrismaService) {}

  async add(market: MarketContext, acceptances: readonly SellerAcceptanceRecord[]): Promise<void> {
    // ON CONFLICT DO NOTHING on the one-per-version key: a concurrent first acceptance is waited
    // for, and stands.
    await this.prisma.tx(market).legalSellerAcceptance.createMany({
      data: acceptances.map((acceptance) => ({
        ...acceptance,
        marketId: market.marketId,
        tenantId: market.tenantId,
        acceptedAt: toDate(acceptance.acceptedAt),
      })),
      skipDuplicates: true,
    });
  }

  async find(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    document: SellerDocument,
    versionNo: number,
  ) {
    const row = await this.prisma.tx(market).legalSellerAcceptance.findFirst({
      where: { marketId: market.marketId, sellerId, document, versionNo },
    });
    return row === null ? null : toRecord(row);
  }

  async acceptedBy(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
    document: SellerDocument,
    versionNo: number,
  ) {
    if (sellerIds.length > MAX_IDS) throw new RangeError('seller acceptances: at most 100 ids');
    const rows = await this.prisma.tx(market).legalSellerAcceptance.findMany({
      where: {
        marketId: market.marketId,
        sellerId: { in: [...sellerIds] },
        document,
        versionNo,
      },
      select: { sellerId: true },
    });
    return new Set(rows.map((row) => row.sellerId as Id<'Seller'>));
  }

  async findByIds(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    ids: readonly Id<'SellerAcceptance'>[],
  ) {
    const rows = await this.prisma.tx(market).legalSellerAcceptance.findMany({
      where: { marketId: market.marketId, sellerId, id: { in: [...ids] } },
    });
    return rows.map(toRecord);
  }

  async deleteOf(market: MarketContext, sellerId: Id<'Seller'>, at: Temporal.Instant) {
    const tx = this.prisma.tx(market);
    const { marketId, tenantId } = market;
    await tx.legalPurgedSeller.createMany({
      data: [{ sellerId, marketId, tenantId, purgedAt: toDate(at) }],
      skipDuplicates: true,
    });
    const { count } = await tx.legalSellerAcceptance.deleteMany({
      where: { marketId: market.marketId, sellerId },
    });
    return count;
  }
}
