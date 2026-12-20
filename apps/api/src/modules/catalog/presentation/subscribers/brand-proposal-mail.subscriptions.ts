import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import type { SendBrandProposalMail } from '../../application/use-cases/send-brand-proposal-mail.use-case';
import { BrandProposalDecided } from '../../domain/events';

/** The subscriber name: also the `handler` of `catalog.inbox`. */
export const BRAND_PROPOSAL_MAIL_SUBSCRIBER = 'catalog.brand-proposal-mail';

/**
 * Catalog's subscription to its own `catalog.brand-proposal-decided.v1` (brands v2 phase 4). An
 * entry adapter only: the delivery, the Market's system-actor context and the payload's ids go
 * unchanged to the one `system` use case. A refusal throws, so the delivery is retried and, after
 * its last attempt, dead-lettered with an alert.
 */
export function brandProposalMailSubscriptions(
  mail: SendBrandProposalMail,
): RegisteredSubscription[] {
  return [
    subscription({
      name: BRAND_PROPOSAL_MAIL_SUBSCRIBER,
      event: BrandProposalDecided,
      handle: async (event, delivery, context) => {
        const result = await mail.execute(context, {
          delivery,
          brandId: event.payload.brandId,
          sellerId: event.payload.sellerId,
          outcome: event.payload.outcome,
        });
        if (!result.ok) {
          throw new Error(`${BRAND_PROPOSAL_MAIL_SUBSCRIBER} refused: ${result.error.code}`);
        }
      },
    }),
  ];
}
