import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import {
  endsAhead,
  firstRows,
  mergeComingUp,
  startsAhead,
  type ComingUp,
  type ComingUpQuery,
} from '../../../platform/work-queue/coming-up';
import type { DiscountUseReader, LiveDiscount } from '../application/ports/discount-use.reader';
import type {
  CreditReportWindow,
  DiscountedOrdersPage,
  OrderDiscountUse,
  PromotionAhead,
} from '../contracts/promotions-reporting.facade';
import type { DiscountCostKind } from '../domain/discount-cost';
import { CODE_TYPES, CREDIT_TYPES, type CreatableType, type Funding } from '../domain/promotion';
import { ORDER_KEY } from '../domain/redemption';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

/**
 * {@link DiscountUseReader} on this module's own tables, with `marketId` in every `where`. The
 * window's orders come from the head rows (one per redeemed order), through the partial indexes on
 * `confirmed_at` and `released_at`; the uses of some orders by the `(market_id, order_id,
 * promotion_key)` key, with their seller shares by that table's primary key.
 */
export class PrismaDiscountUseReader implements DiscountUseReader {
  constructor(private readonly prisma: PrismaService) {}

  async discountedOrders(
    market: MarketContext,
    window: CreditReportWindow,
    after: Id<'Order'> | null,
    limit: number,
  ): Promise<DiscountedOrdersPage> {
    const within = {
      ...(window.from === null ? {} : { gte: toDate(window.from) }),
      lt: toDate(window.to),
    };
    const rows = await this.prisma.tx(market).promotionsRedemption.findMany({
      where: {
        marketId: market.marketId,
        promotionKey: ORDER_KEY,
        // Never confirmed: the order was not paid, so no discount was given.
        confirmedAt: { not: null },
        ...(after === null ? {} : { orderId: { gt: after } }),
        OR: [{ confirmedAt: within }, { releasedAt: within }],
      },
      select: { orderId: true },
      orderBy: { orderId: 'asc' },
      take: limit + 1,
    });
    const orderIds = rows.slice(0, limit).map((row) => row.orderId as Id<'Order'>);
    return {
      orderIds,
      next: rows.length > limit ? (orderIds[orderIds.length - 1] ?? null) : null,
    };
  }

  async usesOf(
    market: MarketContext,
    orderIds: readonly Id<'Order'>[],
  ): Promise<readonly OrderDiscountUse[]> {
    const rows = await this.prisma.tx(market).promotionsRedemption.findMany({
      where: {
        marketId: market.marketId,
        orderId: { in: [...orderIds] },
        promotionKey: { not: ORDER_KEY },
        confirmedAt: { not: null },
      },
      select: {
        orderId: true,
        promotionKey: true,
        kind: true,
        currency: true,
        amountMinor: true,
        sellerShareMinor: true,
        platformShareMinor: true,
        status: true,
        confirmedAt: true,
        promotion: { select: { ownerSellerId: true, type: true } },
        sellerShares: {
          select: {
            sellerId: true,
            onDelivery: true,
            amountMinor: true,
            sellerShareMinor: true,
            platformShareMinor: true,
          },
          orderBy: { sellerId: 'asc' },
        },
      },
      orderBy: [{ orderId: 'asc' }, { promotionKey: 'asc' }],
    });
    return rows.map((row) => {
      if (row.confirmedAt === null || row.currency === null) {
        throw new Error('promotions: a paid redemption without its time or currency');
      }
      return {
        orderId: row.orderId as Id<'Order'>,
        key: row.promotionKey,
        // The head row is not read here, so the CHECK leaves the kinds that have a cost.
        kind: row.kind as DiscountCostKind,
        ownerSellerId: (row.promotion?.ownerSellerId ?? null) as Id<'Seller'> | null,
        onDelivery: row.kind === 'FREE_SHIPPING' || row.promotion?.type === 'FREE_SHIPPING',
        currency: row.currency,
        amount: row.amountMinor,
        sellerShare: row.sellerShareMinor,
        platformShare: row.platformShareMinor,
        confirmedAt: toInstant(row.confirmedAt),
        released: row.status === 'RELEASED',
        // No rows: older than the record of the sellers, so they are not known.
        sellers:
          row.sellerShares.length === 0
            ? null
            : row.sellerShares.map((share) => ({
                sellerId: share.sellerId as Id<'Seller'>,
                onDelivery: share.onDelivery,
                amount: share.amountMinor,
                sellerShare: share.sellerShareMinor,
                platformShare: share.platformShareMinor,
              })),
      };
    });
  }

  async liveDiscounts(
    market: MarketContext,
    now: Temporal.Instant,
  ): Promise<readonly LiveDiscount[]> {
    const at = toDate(now);
    const rows = await this.prisma.tx(market).promotionsPromotion.findMany({
      where: {
        marketId: market.marketId,
        status: 'ACTIVE',
        testMode: false,
        type: { notIn: [...CREDIT_TYPES] },
        startsAt: { lte: at },
        OR: [{ endsAt: null }, { endsAt: { gt: at } }],
      },
      select: {
        id: true,
        type: true,
        name: true,
        funding: true,
        ownerSellerId: true,
        startsAt: true,
        endsAt: true,
        budgetMinor: true,
        usage: { select: { spentMinor: true } },
      },
      orderBy: [{ startsAt: 'desc' }, { id: 'asc' }],
    });
    return rows.map((row) => ({
      id: row.id as Id<'Promotion'>,
      type: row.type as CreatableType,
      name: row.name,
      funding: row.funding as Funding,
      ownerSellerId: row.ownerSellerId as Id<'Seller'> | null,
      startsAt: toInstant(row.startsAt),
      endsAt: row.endsAt === null ? null : toInstant(row.endsAt),
      budgetMinor: row.budgetMinor,
      spentMinor: row.usage?.spentMinor ?? 0n,
    }));
  }

  async platformPromotionsAhead(
    market: MarketContext,
    query: Pick<ComingUpQuery, 'now' | 'until' | 'limit'>,
  ): Promise<ComingUp<PromotionAhead>> {
    const promotions = this.prisma.tx(market).promotionsPromotion;
    const live = {
      marketId: market.marketId,
      ownerSellerId: null,
      status: 'ACTIVE',
      testMode: false,
    };
    const starting = { ...live, startsAt: startsAhead(query) };
    const ending = { ...live, endsAt: endsAhead(query) };
    const [starts, ends] = await Promise.all([
      firstRows(
        query.limit,
        (take) =>
          promotions.findMany({
            where: starting,
            select: { id: true, type: true, name: true, startsAt: true },
            orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
            take,
          }),
        () => promotions.count({ where: starting }),
      ),
      firstRows(
        query.limit,
        (take) =>
          promotions.findMany({
            where: ending,
            select: { id: true, type: true, name: true, endsAt: true },
            orderBy: [{ endsAt: 'asc' }, { id: 'asc' }],
            take,
          }),
        () => promotions.count({ where: ending }),
      ),
    ]);
    const of = (
      row: { readonly id: string; readonly type: string; readonly name: string },
      at: Date,
      ends: boolean,
    ): PromotionAhead => {
      const coupon = (CODE_TYPES as readonly string[]).includes(row.type);
      return {
        kind: `${coupon ? 'coupon' : 'promotion'}-${ends ? 'ends' : 'starts'}`,
        ends,
        at: toInstant(at),
        promotionId: row.id as Id<'Promotion'>,
        name: row.name,
      };
    };
    return mergeComingUp(
      [
        { items: starts.rows.map((row) => of(row, row.startsAt, false)), total: starts.total },
        {
          items: ends.rows.flatMap((row) =>
            row.endsAt === null ? [] : [of(row, row.endsAt, true)],
          ),
          total: ends.total,
        },
      ],
      query.limit,
    );
  }

  async openReviews(market: MarketContext, staleBefore: Temporal.Instant) {
    const tx = this.prisma.tx(market);
    const where = { marketId: market.marketId, status: 'OPEN' };
    const [all, overdue] = await Promise.all([
      tx.promotionsReview.aggregate({ where, _count: { _all: true }, _min: { openedAt: true } }),
      tx.promotionsReview.count({ where: { ...where, openedAt: { lt: toDate(staleBefore) } } }),
    ]);
    return {
      count: all._count._all,
      overdue: Math.min(overdue, all._count._all),
      oldestAt: all._min.openedAt === null ? null : toInstant(all._min.openedAt),
    };
  }

  async heldReferrals(market: MarketContext, staleBefore: Temporal.Instant) {
    const tx = this.prisma.tx(market);
    const where = { marketId: market.marketId, status: 'HELD' };
    const [all, overdue] = await Promise.all([
      tx.promotionsReferral.aggregate({ where, _count: { _all: true }, _min: { heldAt: true } }),
      tx.promotionsReferral.count({ where: { ...where, heldAt: { lt: toDate(staleBefore) } } }),
    ]);
    return {
      count: all._count._all,
      overdue: Math.min(overdue, all._count._all),
      oldestAt: all._min.heldAt === null ? null : toInstant(all._min.heldAt),
    };
  }
}
