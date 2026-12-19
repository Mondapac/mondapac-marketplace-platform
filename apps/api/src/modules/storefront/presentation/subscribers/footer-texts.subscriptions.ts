import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import type { SyncStorefrontFooterTexts } from '../../application/use-cases/sync-footer-texts.use-case';
import { StorefrontFooterPublishedEvent } from '../../domain/events';

/** The subscriber name. */
export const SYNC_FOOTER_TEXTS = 'storefront.sync-footer-texts';

/**
 * Storefront's subscription to its own `storefront.footer-published.v1`. No inbox: the use case
 * re-reads the current published footer and the page sync changes nothing for the same texts, so
 * a repeated delivery converges. A refusal throws, so the delivery is retried and, after its last
 * attempt, dead-lettered with an alert.
 */
export function footerTextsSubscriptions(
  sync: SyncStorefrontFooterTexts,
): RegisteredSubscription[] {
  return [
    subscription({
      name: SYNC_FOOTER_TEXTS,
      event: StorefrontFooterPublishedEvent,
      inbox: 'none',
      handle: async (_event, _delivery, context) => {
        const result = await sync.execute(context, undefined);
        if (!result.ok) throw new Error(`${SYNC_FOOTER_TEXTS} refused: ${result.error.code}`);
      },
    }),
  ];
}
