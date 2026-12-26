import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { SetupProgressReader } from '../application/ports/setup-progress.reader';
import type { SellerSetupProgress } from '../contracts/seller-setup-progress.contract';

const toInstant = (date: Date | null | undefined): Temporal.Instant | null =>
  date === null || date === undefined
    ? null
    : Temporal.Instant.fromEpochMilliseconds(date.getTime());

/**
 * {@link SetupProgressReader} on `sellers.seller_files` and the onboarding revisions of
 * `business_file_revisions`: three statements by (market_id, seller_id), never the sealed content.
 */
export class PrismaSetupProgressReader implements SetupProgressReader {
  constructor(private readonly prisma: PrismaService) {}

  async of(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, SellerSetupProgress>> {
    const tx = this.prisma.tx(market);
    const own = { marketId: market.marketId, sellerId: { in: [...sellerIds] } };
    const files = await tx.sellersSellerFile.findMany({
      where: own,
      select: {
        sellerId: true,
        stepBusinessCompletedAt: true,
        stepStoreCompletedAt: true,
        stepAddressCompletedAt: true,
      },
    });
    const sent = await tx.sellersBusinessFileRevision.groupBy({
      by: ['sellerId'],
      where: { ...own, kind: 'onboarding' },
      _min: { createdAt: true },
    });
    const approved = await tx.sellersBusinessFileRevision.groupBy({
      by: ['sellerId'],
      // A superseded revision was approved before a later one replaced it.
      where: { ...own, kind: 'onboarding', status: { in: ['approved', 'superseded'] } },
      _min: { decidedAt: true },
    });
    const sentAt = new Map(sent.map((row) => [row.sellerId, row._min.createdAt]));
    const approvedAt = new Map(approved.map((row) => [row.sellerId, row._min.decidedAt]));
    return new Map(
      files.map((file): [Id<'Seller'>, SellerSetupProgress] => [
        file.sellerId as Id<'Seller'>,
        {
          businessAt: toInstant(file.stepBusinessCompletedAt),
          storeAt: toInstant(file.stepStoreCompletedAt),
          addressAt: toInstant(file.stepAddressCompletedAt),
          submittedAt: toInstant(sentAt.get(file.sellerId)),
          approvedAt: toInstant(approvedAt.get(file.sellerId)),
        },
      ]),
    );
  }
}
