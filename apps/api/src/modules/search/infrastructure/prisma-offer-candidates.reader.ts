import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  CandidateScope,
  OfferCandidate,
  OfferCandidatesReader,
} from '../application/ports/offer-candidates.reader';

/** At most about this many ids in one statement (PostgreSQL takes 65,535 parameters). */
const ID_PART = 5000;

const inParts = <T>(items: readonly T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, part) =>
    items.slice(part * size, (part + 1) * size),
  );

const idsIn = ({ sellerIds, productIds, categoryIds }: CandidateScope): number =>
  (sellerIds?.length ?? 0) + (productIds?.length ?? 0) + (categoryIds?.length ?? 0);

/** Scopes with many products are split, and small ones share a statement. */
function scopeParts(scopes: readonly CandidateScope[]): CandidateScope[][] {
  const small = scopes.flatMap((scope) =>
    scope.productIds !== null && scope.productIds.length > ID_PART
      ? inParts(scope.productIds, ID_PART).map((productIds) => ({ ...scope, productIds }))
      : [scope],
  );
  const parts: CandidateScope[][] = [];
  let room = 0;
  for (const scope of small) {
    if (parts.length === 0 || idsIn(scope) > room) {
      parts.push([]);
      room = ID_PART;
    }
    parts.at(-1)!.push(scope);
    room -= idsIn(scope);
  }
  return parts;
}

/** {@link OfferCandidatesReader} on `search.offer_documents`, `market_id` first in every `where`. */
export class PrismaOfferCandidatesReader implements OfferCandidatesReader {
  constructor(private readonly prisma: PrismaService) {}

  async candidates(
    market: MarketContext,
    {
      offerIds,
      scopes,
      sellerId,
    }: {
      readonly offerIds: readonly Id<'Offer'>[];
      readonly scopes: readonly CandidateScope[];
      readonly sellerId: Id<'Seller'> | null;
    },
    limit: number,
  ): Promise<readonly OfferCandidate[]> {
    const { marketId } = market;
    const wheres = [
      ...inParts(offerIds, ID_PART).map((part) => ({ offerId: { in: part } })),
      ...scopeParts(scopes).map((part) => ({
        OR: part.map(({ sellerIds, productIds, categoryIds }) => ({
          // A scope of every product has no part of its own, and Prisma matches nothing by `{}`.
          marketId,
          ...(sellerIds === null ? {} : { sellerId: { in: [...sellerIds] } }),
          ...(productIds === null ? {} : { productId: { in: [...productIds] } }),
          ...(categoryIds === null ? {} : { categoryIds: { hasSome: [...categoryIds] } }),
        })),
      })),
    ];
    const found = new Map<string, { offerId: string; sellerId: string; listedAt: Date }>();
    for (const where of wheres) {
      const rows = await this.prisma.tx(market).searchOfferDocument.findMany({
        where: { marketId, AND: [where, ...(sellerId === null ? [] : [{ sellerId }])] },
        orderBy: [{ listedAt: 'desc' }, { offerId: 'asc' }],
        take: limit,
        select: { offerId: true, sellerId: true, listedAt: true },
      });
      for (const row of rows) found.set(row.offerId, row);
    }
    return [...found.values()]
      .sort(
        (a, b) => b.listedAt.getTime() - a.listedAt.getTime() || (a.offerId < b.offerId ? -1 : 1),
      )
      .slice(0, limit)
      .map((row) => ({
        offerId: row.offerId as Id<'Offer'>,
        sellerId: row.sellerId as Id<'Seller'>,
        listedAt: row.listedAt.getTime(),
      }));
  }
}
