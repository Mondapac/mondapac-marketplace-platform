import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import type { SyncShowcaseTexts } from '../../application/use-cases/sync-showcase-texts.use-case';
import { StorefrontShowcaseTextsChangedEvent } from '../../domain/events';

/** The subscriber name. */
export const SYNC_SHOWCASE_TEXTS = 'storefront.sync-showcase-texts';

/**
 * Storefront's subscription to its own `storefront.showcase-texts-changed.v1`. No inbox: the use
 * case re-reads the showcase and the page sync changes nothing for the same texts, so a repeated
 * delivery converges. A refusal throws, so the delivery is retried and, after its last attempt,
 * dead-lettered with an alert.
 */
export function showcaseTextsSubscriptions(sync: SyncShowcaseTexts): RegisteredSubscription[] {
  return [
    subscription({
      name: SYNC_SHOWCASE_TEXTS,
      event: StorefrontShowcaseTextsChangedEvent,
      inbox: 'none',
      handle: async (event, _delivery, context) => {
        const result = await sync.execute(context, { showcaseId: event.aggregateId });
        if (!result.ok) throw new Error(`${SYNC_SHOWCASE_TEXTS} refused: ${result.error.code}`);
      },
    }),
  ];
}
