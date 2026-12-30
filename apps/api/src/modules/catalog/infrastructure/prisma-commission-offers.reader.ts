import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  CommissionOfferRow,
  CommissionOffersReader,
} from '../application/ports/commission-offers.reader';

/** How many published revisions back the start of a category is looked for: more than anybody makes by hand between two runs. */
export const REVISIONS_BACK = 200;

/** A published revision with its primary category: as written, and as a merge made it. */
interface Published {
  readonly id: string;
  readonly base: string | null;
  readonly bySeller: boolean;
  readonly written: string | undefined;
  readonly categoryId: string | undefined;
}

/**
 * {@link CommissionOffersReader}: the Offers by `(market_id, id)`, their products' published revisions, and
 * the primary category of those and of the revisions they were based on. No join, every statement scoped by
 * `market_id`.
 */
export class PrismaCommissionOffersReader implements CommissionOffersReader {
  constructor(private readonly prisma: PrismaService) {}

  async page(
    market: MarketContext,
    after: Id<'Offer'> | null,
    limit: number,
  ): Promise<readonly CommissionOfferRow[]> {
    const { marketId } = market;
    const tx = this.prisma.tx(market);
    const offers = await tx.catalogOffer.findMany({
      where: { marketId, deletedAt: null, ...(after === null ? {} : { id: { gt: after } }) },
      select: { id: true, productId: true, sellerId: true },
      orderBy: { id: 'asc' },
      take: limit,
    });
    if (offers.length === 0) return [];
    const products = await tx.catalogProduct.findMany({
      where: {
        marketId,
        id: { in: [...new Set(offers.map((offer) => offer.productId))] },
        publishedRevisionId: { not: null },
      },
      select: { id: true, publishedRevisionId: true, createdBySellerId: true },
    });
    const revisions = await this.#published(
      market,
      products.flatMap((row) => row.publishedRevisionId ?? []),
    );
    const productOf = new Map(products.map((row) => [row.id, row] as const));
    return offers.map((offer) => {
      const product = productOf.get(offer.productId);
      const now = revisions.get(product?.publishedRevisionId ?? '');
      const since = startOf(revisions, now);
      return {
        offerId: offer.id as Id<'Offer'>,
        productId: offer.productId as Id<'Product'>,
        sellerId: offer.sellerId as Id<'Seller'>,
        categoryId: (now?.written ?? null) as Id<'Category'> | null,
        categorySince: (since?.id ?? null) as Id<'ProductRevision'> | null,
        // Written by this seller, and a merge did not make another category of it.
        chosenBySeller:
          since !== null &&
          since.bySeller &&
          product?.createdBySellerId === offer.sellerId &&
          now?.written === now?.categoryId,
      };
    });
  }

  /** These revisions and the ones before them, back to where each category started. */
  async #published(
    market: MarketContext,
    publishedIds: readonly string[],
  ): Promise<ReadonlyMap<string, Published>> {
    const { marketId } = market;
    const tx = this.prisma.tx(market);
    const merges = await tx.catalogPlatformCategory.findMany({
      where: { marketId, status: 'merged' },
      select: { id: true, mergedIntoId: true },
    });
    const into = new Map(merges.map((row) => [row.id, row.mergedIntoId] as const));
    const found = new Map<string, Published>();
    /** The oldest revision looked at so far -> the category that is followed back. */
    let open = new Map<string, string | undefined | null>(publishedIds.map((id) => [id, null]));
    for (let back = 0; back <= REVISIONS_BACK && open.size > 0; back += 1) {
      const ids = [...open.keys()];
      const rows = await tx.catalogProductRevision.findMany({
        where: { marketId, id: { in: ids } },
        select: { id: true, baseRevisionId: true, authorKind: true, actingAdminAccountId: true },
      });
      const primaries = await tx.catalogProductRevisionCategory.findMany({
        where: { marketId, revisionId: { in: ids }, isPrimary: true },
        select: { revisionId: true, categoryId: true },
      });
      const writtenIn = new Map(primaries.map((row) => [row.revisionId, row.categoryId] as const));
      const next = new Map<string, string | undefined | null>();
      for (const row of rows) {
        const written = writtenIn.get(row.id);
        const categoryId = written === undefined ? undefined : mergedInto(into, written);
        found.set(row.id, {
          ...{ id: row.id, base: row.baseRevisionId, written, categoryId },
          bySeller: row.authorKind === 'seller' && row.actingAdminAccountId === null,
        });
        const followed = open.get(row.id);
        if (row.baseRevisionId !== null && (followed === null || followed === categoryId)) {
          next.set(row.baseRevisionId, categoryId);
        }
      }
      open = next;
    }
    return found;
  }
}

function mergedInto(into: ReadonlyMap<string, string | null>, categoryId: string): string {
  const seen = new Set<string>();
  let id = categoryId;
  for (let next = into.get(id); next != null && !seen.has(id); next = into.get(id)) {
    seen.add(id);
    id = next;
  }
  return id;
}

/** The revision that brought the product into its category; null when it is too far back. */
function startOf(
  revisions: ReadonlyMap<string, Published>,
  now: Published | undefined,
): Published | null {
  let at = now;
  while (at !== undefined) {
    if (at.base === null) return at;
    const before = revisions.get(at.base);
    if (before !== undefined && before.categoryId !== now!.categoryId) return at;
    at = before;
  }
  return null;
}
