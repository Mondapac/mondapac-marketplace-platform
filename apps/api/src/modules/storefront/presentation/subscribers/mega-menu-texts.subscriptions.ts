import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import type { SyncStorefrontMegaMenuTexts } from '../../application/use-cases/sync-mega-menu-texts.use-case';
import { StorefrontMegaMenuTextsChangedEvent } from '../../domain/events';

/** The subscriber name. */
export const SYNC_MEGA_MENU_TEXTS = 'storefront.sync-mega-menu-texts';

/**
 * Storefront's subscription to its own `storefront.mega-menu-texts-changed.v1`. No inbox: the use
 * case re-reads the menu and the page sync changes nothing for the same texts, so a repeated
 * delivery converges. A refusal throws, so the delivery is retried and, after its last attempt,
 * dead-lettered with an alert.
 */
export function megaMenuTextsSubscriptions(
  sync: SyncStorefrontMegaMenuTexts,
): RegisteredSubscription[] {
  return [
    subscription({
      name: SYNC_MEGA_MENU_TEXTS,
      event: StorefrontMegaMenuTextsChangedEvent,
      inbox: 'none',
      handle: async (event, _delivery, context) => {
        const result = await sync.execute(context, { menuId: event.aggregateId });
        if (!result.ok) throw new Error(`${SYNC_MEGA_MENU_TEXTS} refused: ${result.error.code}`);
      },
    }),
  ];
}
