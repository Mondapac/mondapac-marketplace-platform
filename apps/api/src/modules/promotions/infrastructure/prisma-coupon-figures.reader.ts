import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  CouponFiguresReader,
  EndedWindow,
  EndsBy,
} from '../application/ports/coupon-figures.reader';
import type {
  ApologyCouponUse,
  CouponFigures,
  DiscountCostRequest,
  PromotionCodeKind,
} from '../contracts/promotions-reporting.facade';
import { codeKindOf } from '../domain/discount-cost';

type Where = Prisma.PromotionsBatchCodeWhereInput;

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
/** The orders one read of their discounts names. */
const ORDERS_PER_READ = 1_000;

/**
 * {@link CouponFiguresReader} on the promotions schema, scoped by `marketId`. Every generated code
 * is a row of `promotion_batch_codes`, a personal coupon too (with its grant), so one count over
 * them, through `(market_id, promotion_id)`, holds both.
 */
export class PrismaCouponFiguresReader implements CouponFiguresReader {
  constructor(private readonly prisma: PrismaService) {}

  async codeKinds(
    market: MarketContext,
    promotionIds: readonly Id<'Promotion'>[],
  ): Promise<ReadonlyMap<string, PromotionCodeKind>> {
    if (promotionIds.length === 0) return new Map();
    const rows = await this.prisma.tx(market).promotionsPromotion.findMany({
      where: {
        marketId: market.marketId,
        id: { in: [...promotionIds] },
        type: { in: ['CART_CODE', 'BATCH_CODE'] },
      },
      select: { id: true, type: true },
    });
    return new Map(
      rows.flatMap((row) => {
        const kind = codeKindOf(row.type);
        return kind === null ? [] : [[row.id, kind] as const];
      }),
    );
  }

  async countEndedUnused(market: MarketContext, ended: EndedWindow): Promise<number> {
    if (ended.endsLater.length === 0) return 0;
    const [from, to] = [toDate(ended.from), toDate(ended.to)];
    const underEnded = { promotionId: { in: [...ended.endsWithin] } };
    return this.prisma.tx(market).promotionsBatchCode.count({
      where: {
        marketId: market.marketId,
        uses: 0,
        promotionId: { in: [...ended.endsLater] },
        OR: [
          { couponGrant: { is: null }, ...underEnded },
          // Its own end or its promotion's, whichever is first, is in the window.
          {
            couponGrant: {
              is: {
                cancelledAt: null,
                testMode: false,
                OR: [{ endsAt: null }, { endsAt: { gte: from } }],
              },
            },
            OR: [underEnded, { couponGrant: { is: { endsAt: { gte: from, lt: to } } } }],
          },
        ],
      },
    });
  }

  async countReady(
    market: MarketContext,
    promotionIds: readonly Id<'Promotion'>[],
    endsBy: EndsBy,
    now: Temporal.Instant,
  ): Promise<NonNullable<CouponFigures['now']>> {
    if (promotionIds.length === 0) return { ready: 0, endingSoon: 0 };
    const tx = this.prisma.tx(market);
    const scope = { marketId: market.marketId, promotionId: { in: [...promotionIds] } };
    // The guarded client cannot compare two columns, so "uses left" is asked once per number of
    // uses a code allows (nearly always just 1).
    const allowed = await tx.promotionsBatchCode.groupBy({ by: ['maxUses'], where: scope });
    if (allowed.length === 0) return { ready: 0, endingSoon: 0 };
    const usable: Where[] = [
      { OR: allowed.map(({ maxUses }) => ({ maxUses, uses: { lt: maxUses } })) },
      {
        OR: [
          { couponGrant: { is: null } },
          {
            couponGrant: {
              is: {
                cancelledAt: null,
                testMode: false,
                OR: [{ endsAt: null }, { endsAt: { gt: toDate(now) } }],
              },
            },
          },
        ],
      },
    ];
    const endsSoon: Where = {
      OR: [
        { promotionId: { in: [...endsBy.promotionIds] } },
        { couponGrant: { is: { endsAt: { lte: toDate(endsBy.at) } } } },
      ],
    };
    // One after the other: a read-only unit has no transaction, so each count at once would take a
    // connection of its own.
    const ready = await tx.promotionsBatchCode.count({ where: { ...scope, AND: usable } });
    const endingSoon =
      ready === 0
        ? 0
        : await tx.promotionsBatchCode.count({ where: { ...scope, AND: [...usable, endsSoon] } });
    return { ready, endingSoon };
  }

  async apologyUses(
    market: MarketContext,
    { window, currency }: DiscountCostRequest,
  ): Promise<readonly ApologyCouponUse[]> {
    const tx = this.prisma.tx(market);
    const confirmedAt = { gte: toDate(window.from), lt: toDate(window.to) };
    const uses = await tx.promotionsCodeUse.findMany({
      where: {
        marketId: market.marketId,
        status: 'CONFIRMED',
        confirmedAt,
        code: { is: { couponGrant: { is: { source: 'APOLOGY', testMode: false } } } },
      },
      select: { orderId: true },
    });
    const found: ApologyCouponUse[] = [];
    for (let start = 0; start < uses.length; start += ORDERS_PER_READ) {
      // An order takes one code, so its redemption with a code is this coupon's.
      const rows = await tx.promotionsRedemption.findMany({
        where: {
          marketId: market.marketId,
          tenantId: market.tenantId,
          orderId: { in: uses.slice(start, start + ORDERS_PER_READ).map((use) => use.orderId) },
          codeHash: { not: null },
          currency,
          status: 'CONFIRMED',
          confirmedAt,
        },
        select: { orderId: true, promotionKey: true, amountMinor: true },
      });
      found.push(
        ...rows.map((row) => ({
          orderId: row.orderId as Id<'Order'>,
          key: row.promotionKey,
          amount: row.amountMinor,
        })),
      );
    }
    return found;
  }
}
