import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { DiscountCostRequest, CouponOrderUse } from '../contracts/promotions-reporting.facade';
import type { CouponSource } from '../domain/coupon';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
/** The orders one read of their discounts names. */
const ORDERS_PER_READ = 1_000;

/** What the coupons given for one reason took from the orders paid in the window, by order. */
export async function couponUsesOf(
  prisma: PrismaService,
  market: MarketContext,
  { window, currency }: DiscountCostRequest,
  source: CouponSource,
): Promise<readonly CouponOrderUse[]> {
  const tx = prisma.tx(market);
  const confirmedAt = { gte: toDate(window.from), lt: toDate(window.to) };
  const uses = await tx.promotionsCodeUse.findMany({
    where: {
      marketId: market.marketId,
      status: 'CONFIRMED',
      confirmedAt,
      code: { is: { couponGrant: { is: { source, testMode: false } } } },
    },
    select: { orderId: true },
  });
  const found: CouponOrderUse[] = [];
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
