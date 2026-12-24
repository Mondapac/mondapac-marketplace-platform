import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import type { SyncPopupTexts } from '../../application/use-cases/sync-popup-texts.use-case';
import { StorefrontPopupTextsChangedEvent } from '../../domain/events';

/** The subscriber name. */
export const SYNC_POPUP_TEXTS = 'storefront.sync-popup-texts';

/**
 * Storefront's subscription to its own `storefront.popup-texts-changed.v1`. No inbox: the use
 * case re-reads the popup and the page sync changes nothing for the same texts, so a repeated
 * delivery converges. A refusal throws, so the delivery is retried and, after its last attempt,
 * dead-lettered with an alert.
 */
export function popupTextsSubscriptions(sync: SyncPopupTexts): RegisteredSubscription[] {
  return [
    subscription({
      name: SYNC_POPUP_TEXTS,
      event: StorefrontPopupTextsChangedEvent,
      inbox: 'none',
      handle: async (event, _delivery, context) => {
        const result = await sync.execute(context, { popupId: event.aggregateId });
        if (!result.ok) throw new Error(`${SYNC_POPUP_TEXTS} refused: ${result.error.code}`);
      },
    }),
  ];
}
