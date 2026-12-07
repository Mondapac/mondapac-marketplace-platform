import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import type { SyncInfoPageTexts } from '../../application/use-cases/sync-info-page-texts.use-case';
import { StorefrontInfoPagePublishedEvent } from '../../domain/events';

/** The subscriber name. */
export const SYNC_INFO_PAGE_TEXTS = 'storefront.sync-info-page-texts';

/**
 * Storefront's subscription to its own `storefront.info-page-published.v1`. No inbox: the use case
 * re-reads the page's current published version and the page sync changes nothing for the same
 * texts, so a repeated delivery converges (BUG-015). A refusal throws, so the delivery is retried
 * and, after its last attempt, dead-lettered with an alert.
 */
export function infoPageTextsSubscriptions(sync: SyncInfoPageTexts): RegisteredSubscription[] {
  return [
    subscription({
      name: SYNC_INFO_PAGE_TEXTS,
      event: StorefrontInfoPagePublishedEvent,
      inbox: 'none',
      handle: async (event, _delivery, context) => {
        const result = await sync.execute(context, { pageId: event.aggregateId });
        if (!result.ok) throw new Error(`${SYNC_INFO_PAGE_TEXTS} refused: ${result.error.code}`);
      },
    }),
  ];
}
