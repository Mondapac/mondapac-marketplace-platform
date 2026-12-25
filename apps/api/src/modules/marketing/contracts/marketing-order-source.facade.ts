import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';

export interface OrderSourceFacts {
  readonly orderId: Id<'Order'>;
  /** The promotions the placed order holds; a partner's code is known by its promotion. */
  readonly promotionIds: readonly Id<'Promotion'>[];
  /**
   * The campaign link the buyer site remembered, as it sent it and unchecked, or null. The site
   * sends one only for a buyer who agreed to it.
   */
  readonly campaignLink: string | null;
}

/** What checkout tells `marketing` of a placed order (marketing plan PR 4.3). */
export interface MarketingOrderSourceFacade {
  /**
   * Keeps where the order came from, once per order: a partner's code, a link, and whether a
   * friend's invite brought the customer. One from none of them is not kept. The signed-in customer of the order only. One unit, so never call it inside one.
   * Statistics only: a failure must never fail the order.
   */
  recordOrderSource(
    context: CallContext,
    facts: OrderSourceFacts,
  ): Promise<Result<{ readonly recorded: boolean }, AccessDenied>>;
}

/** Nest token of the {@link MarketingOrderSourceFacade}, exported by `MarketingModule`. */
export const MARKETING_ORDER_SOURCE_FACADE = Symbol('MARKETING_ORDER_SOURCE_FACADE');
