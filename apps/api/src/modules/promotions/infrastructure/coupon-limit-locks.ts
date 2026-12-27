import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';

// The locks under which the limits of the apology and gift coupons are counted
// (`promotions.promotion_apology_locks`).

/** The month of one admin, which apologies and gifts share. */
export const staffMonthLock = (accountId: Id<'Account'>, localMonth: string): string =>
  `month:${accountId}:${localMonth}`;

/** The month of one customer, for gifts. */
export const customerMonthLock = (accountId: Id<'Account'>, localMonth: string): string =>
  `customer:${accountId}:${localMonth}`;

/** What the promotions one admin made give together; never held with one of the locks above. */
export const makerLock = (accountId: Id<'Account'>): string => `maker:${accountId}`;

/** Locks the rows in the order given, until the unit ends. The admin's month always comes first. */
export async function lockCouponLimits(
  tx: ReturnType<PrismaService['tx']>,
  market: MarketContext,
  now: Temporal.Instant,
  lockKeys: readonly string[],
): Promise<void> {
  const lockedAt = new Date(now.epochMilliseconds);
  for (const lockKey of lockKeys) {
    // Made once (ON CONFLICT DO NOTHING), then locked: two first ones queue on the row.
    await tx.promotionsApologyLock.createMany({
      data: [{ marketId: market.marketId, tenantId: market.tenantId, lockKey, lockedAt }],
      skipDuplicates: true,
    });
    await tx.promotionsApologyLock.updateMany({
      where: { marketId: market.marketId, lockKey },
      data: { lockedAt },
    });
  }
}
