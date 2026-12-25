import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { BusinessMatchReader } from '../application/ports/business-match.reader';
import type { BusinessMatch } from '../contracts/sellers-business-match.facade';
import { identifierIndexKeyOf } from '../domain/business-identifier';

/**
 * {@link BusinessMatchReader} on the approved revisions of `sellers.seller_files`. The keyed index
 * is compared; no identifier is decrypted.
 */
export class PrismaBusinessMatchReader implements BusinessMatchReader {
  constructor(private readonly prisma: PrismaService) {}

  async compare(
    market: MarketContext,
    first: Id<'Seller'>,
    second: Id<'Seller'>,
  ): Promise<BusinessMatch> {
    const files = await this.prisma.tx(market).sellersSellerFile.findMany({
      where: { marketId: market.marketId, sellerId: { in: [first, second] } },
      select: { sellerId: true, approvedRevision: { select: { identifierIndex: true } } },
    });
    const indexOf = (sellerId: Id<'Seller'>) => {
      const index = files.find((file) => file.sellerId === sellerId)?.approvedRevision
        ?.identifierIndex;
      return index == null ? null : identifierIndexKeyOf(new Uint8Array(index));
    };
    const [mine, theirs] = [indexOf(first), indexOf(second)];
    if (mine === null || theirs === null) return 'unknown';
    return Buffer.from(mine).equals(Buffer.from(theirs)) ? 'same' : 'different';
  }
}
