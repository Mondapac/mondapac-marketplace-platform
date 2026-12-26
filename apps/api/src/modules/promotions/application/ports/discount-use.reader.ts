import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { ComingUp, ComingUpQuery } from '../../../../platform/work-queue/coming-up';
import type {
  CreditReportWindow,
  DiscountedOrdersPage,
  OrderDiscountUse,
  PromotionAhead,
} from '../../contracts/promotions-reporting.facade';
import type { CreatableType, Funding } from '../../domain/promotion';

/** A discount that is live by its status and dates (a test-mode one or a wallet credit is not). */
export interface LiveDiscount {
  readonly id: Id<'Promotion'>;
  readonly type: CreatableType;
  readonly name: string;
  readonly funding: Funding;
  readonly ownerSellerId: Id<'Seller'> | null;
  readonly startsAt: Temporal.Instant;
  readonly endsAt: Temporal.Instant | null;
  readonly budgetMinor: bigint | null;
  readonly spentMinor: bigint;
}

/**
 * The reads behind Analytics > Marketing (marketing plan PR 0.8). Each runs in a read-only unit,
 * scoped to the Market. No customer or code is read.
 */
export interface DiscountUseReader {
  /** The orders with discounts that were paid, or cancelled after it, in the window, by id. */
  discountedOrders(
    market: MarketContext,
    window: CreditReportWindow,
    after: Id<'Order'> | null,
    limit: number,
  ): Promise<DiscountedOrdersPage>;
  /** Every discount the paid orders among the ids took, by order id then key. */
  usesOf(
    market: MarketContext,
    orderIds: readonly Id<'Order'>[],
  ): Promise<readonly OrderDiscountUse[]>;
  /** The live discounts, newest start first. */
  liveDiscounts(market: MarketContext, now: Temporal.Instant): Promise<readonly LiveDiscount[]>;
  /** The platform's own live promotions, no test-mode one, that start or end in the window. */
  platformPromotionsAhead(
    market: MarketContext,
    query: Pick<ComingUpQuery, 'now' | 'until' | 'limit'>,
  ): Promise<ComingUp<PromotionAhead>>;
  /** The open review entries: how many, how many opened before `staleBefore`, and the oldest. */
  openReviews(
    market: MarketContext,
    staleBefore: Temporal.Instant,
  ): Promise<{
    readonly count: number;
    readonly overdue: number;
    readonly oldestAt: Temporal.Instant | null;
  }>;
  /** The buyer referrals an admin has to decide, waiting since they were held. */
  heldReferrals(
    market: MarketContext,
    staleBefore: Temporal.Instant,
  ): Promise<{
    readonly count: number;
    readonly overdue: number;
    readonly oldestAt: Temporal.Instant | null;
  }>;
}

export const DISCOUNT_USE_READER = Symbol('promotions.DiscountUseReader');
