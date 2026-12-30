import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { OfferCategoryRepository } from '../application/ports/offer-category.repository';
import type { CategoryPath } from '../domain/category-difference';
import type { CategoryMove, OfferCategory } from '../domain/offer-category';

type MoveId = Id<'CategoryMove'>;

const toInstant = (at: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(at.getTime());
const toDate = (at: Temporal.Instant): Date => new Date(at.epochMilliseconds);

/** {@link OfferCategoryRepository} on `offer_categories` and `category_moves` of `commission_payouts`. */
export class PrismaOfferCategoryRepository implements OfferCategoryRepository {
  constructor(private readonly prisma: PrismaService) {}

  async of(market: MarketContext, offerIds: readonly Id<'Offer'>[]) {
    if (offerIds.length === 0) return new Map<Id<'Offer'>, OfferCategory>();
    const rows = await this.#offers(market).findMany({
      where: { marketId: market.marketId, offerId: { in: [...offerIds] } },
      include: { move: { select: { startsAt: true } } },
    });
    return new Map(
      rows.map(({ offerId, sellerId, path, names, categorySince, moveId, movedPath, move }) => [
        offerId as Id<'Offer'>,
        {
          offerId: offerId as Id<'Offer'>,
          sellerId: sellerId as Id<'Seller'>,
          path: path as unknown as CategoryPath,
          names,
          since: categorySince as Id<'ProductRevision'> | null,
          move:
            moveId === null || move === null
              ? null
              : {
                  id: moveId as MoveId,
                  path: movedPath as unknown as CategoryPath,
                  startsAt: toInstant(move.startsAt),
                },
        },
      ]),
    );
  }

  async between(market: MarketContext, after: Id<'Offer'> | null, upTo: Id<'Offer'> | null) {
    const offerId = {
      ...(after === null ? {} : { gt: after }),
      ...(upTo === null ? {} : { lte: upTo }),
    };
    const rows = await this.#offers(market).findMany({
      where: { marketId: market.marketId, offerId },
      select: { offerId: true },
    });
    return rows.map((row) => row.offerId as Id<'Offer'>);
  }

  async replace(market: MarketContext, offers: readonly OfferCategory[]) {
    if (offers.length === 0) return;
    await this.remove(
      market,
      offers.map(({ offerId }) => offerId),
    );
    const { marketId, tenantId } = market;
    await this.#offers(market).createMany({
      data: offers.map(({ offerId, sellerId, path, names, since, move }) => ({
        ...{ marketId, tenantId, offerId, sellerId },
        ...{ path: [...path], names: [...names], categorySince: since },
        ...{ moveId: move?.id ?? null, movedPath: [...(move?.path ?? [])] },
      })),
    });
  }

  async remove(market: MarketContext, offerIds: readonly Id<'Offer'>[]) {
    if (offerIds.length === 0) return;
    await this.#offers(market).deleteMany({
      where: { marketId: market.marketId, offerId: { in: [...offerIds] } },
    });
  }

  async clear(market: MarketContext) {
    const { count } = await this.#offers(market).deleteMany({
      where: { marketId: market.marketId },
    });
    return count;
  }

  async addMove(market: MarketContext, move: CategoryMove) {
    const { id, sellerId, from, to, beforeBps, afterBps, products, createdAt, startsAt } = move;
    await this.#moves(market).create({
      data: {
        ...{ id, sellerId, beforeBps, afterBps, products },
        ...{ marketId: market.marketId, tenantId: market.tenantId },
        ...{ fromCategory: from, toCategory: to },
        ...{ createdAt: toDate(createdAt), startsAt: toDate(startsAt) },
      },
    });
  }

  async withoutOffers(market: MarketContext, after: Temporal.Instant) {
    const rows = await this.#moves(market).findMany({
      where: { ...this.#startsAfter(market, after), cancelledAt: null, offers: { none: {} } },
      select: { id: true, beforeBps: true, products: true },
      orderBy: { id: 'asc' },
    });
    return rows.map((row) => ({ ...row, id: row.id as MoveId }));
  }

  async cancelMove(
    market: MarketContext,
    id: MoveId,
    { at, told }: NonNullable<CategoryMove['cancelled']>,
  ) {
    await this.#moves(market).updateMany({
      where: { marketId: market.marketId, id, cancelledAt: null },
      data: { cancelledAt: toDate(at), cancelledTold: told },
    });
  }

  async waitingMoves(market: MarketContext, after: Temporal.Instant) {
    const rows = await this.#moves(market).findMany({
      where: this.#startsAfter(market, after),
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map((row): CategoryMove => ({
      id: row.id as MoveId,
      sellerId: row.sellerId as Id<'Seller'>,
      ...{ from: row.fromCategory, to: row.toCategory },
      ...{ beforeBps: row.beforeBps, afterBps: row.afterBps, products: row.products },
      ...{ createdAt: toInstant(row.createdAt), startsAt: toInstant(row.startsAt) },
      cancelled:
        row.cancelledAt === null
          ? null
          : { at: toInstant(row.cancelledAt), told: row.cancelledTold === true },
    }));
  }

  #startsAfter({ marketId }: MarketContext, after: Temporal.Instant) {
    return {
      marketId,
      startsAt: { gt: toDate(after) },
    } satisfies Prisma.CommissionPayoutsCategoryMoveWhereInput;
  }
  #offers(market: MarketContext) {
    return this.prisma.tx(market).commissionPayoutsOfferCategory;
  }
  #moves(market: MarketContext) {
    return this.prisma.tx(market).commissionPayoutsCategoryMove;
  }
}
