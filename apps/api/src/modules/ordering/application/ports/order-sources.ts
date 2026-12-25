import type { CallContext, Id } from '@mondapac/shared-kernel';

/**
 * Tells marketing of a placed order and the codes and campaign link it came with (marketing plan
 * PR 4.3): every order, because marketing alone knows whether a friend's invite brought the buyer.
 * Advisory: it never throws and answers nothing, so statistics can never fail a paid order.
 */
export interface OrderSources {
  record(
    context: CallContext,
    order: {
      readonly orderId: Id<'Order'>;
      /** The promotions the placed order holds. */
      readonly promotionIds: readonly Id<'Promotion'>[];
      /** The link the buyer site remembered, unchecked; null without one. */
      readonly campaignLink: string | null;
    },
  ): Promise<void>;
}

export const ORDER_SOURCES = Symbol('ORDER_SOURCES');
