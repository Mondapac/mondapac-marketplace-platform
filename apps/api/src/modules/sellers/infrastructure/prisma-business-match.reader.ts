import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { BusinessMatchReader } from '../application/ports/business-match.reader';
import type { BusinessMatch } from '../contracts/sellers-business-match.facade';
import { identifierIndexKeyOf } from '../domain/business-identifier';

/**
 * {@link BusinessMatchReader} on the revisions an admin approved, the one in force and those before
 * it. The keyed index is compared; no identifier is decrypted.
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
      select: {
        sellerId: true,
        approvedRevision: { select: { identifierIndex: true } },
        revisions: {
          where: { status: 'superseded', identifierIndex: { not: null } },
          select: { identifierIndex: true },
        },
      },
    });
    const keyOf = (index: Uint8Array) =>
      Buffer.from(identifierIndexKeyOf(new Uint8Array(index))).toString('hex');
    /** Null while the file in force names no identifier. */
    const indexesOf = (sellerId: Id<'Seller'>) => {
      const file = files.find((one) => one.sellerId === sellerId);
      const inForce = file?.approvedRevision?.identifierIndex;
      if (inForce == null) return null;
      const before = file!.revisions.flatMap(({ identifierIndex }) => identifierIndex ?? []);
      return new Set([inForce, ...before].map(keyOf));
    };
    const [mine, theirs] = [indexesOf(first), indexesOf(second)];
    if (mine === null || theirs === null) return 'unknown';
    return [...mine].some((one) => theirs.has(one)) ? 'same' : 'different';
  }
}
