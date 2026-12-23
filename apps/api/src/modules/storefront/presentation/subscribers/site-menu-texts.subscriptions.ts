import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import type { SyncStorefrontSiteMenuTexts } from '../../application/use-cases/sync-site-menu-texts.use-case';
import { StorefrontSiteMenuTextsChangedEvent } from '../../domain/events';

/** The subscriber name. */
export const SYNC_SITE_MENU_TEXTS = 'storefront.sync-site-menu-texts';

/**
 * Storefront's subscription to its own `storefront.site-menu-texts-changed.v1`. No inbox: the use
 * case re-reads both menus and the page sync changes nothing for the same texts, so a repeated
 * delivery converges. A refusal throws, so the delivery is retried and, after its last attempt,
 * dead-lettered with an alert.
 */
export function siteMenuTextsSubscriptions(
  sync: SyncStorefrontSiteMenuTexts,
): RegisteredSubscription[] {
  return [
    subscription({
      name: SYNC_SITE_MENU_TEXTS,
      event: StorefrontSiteMenuTextsChangedEvent,
      inbox: 'none',
      handle: async (_event, _delivery, context) => {
        const result = await sync.execute(context, undefined);
        if (!result.ok) throw new Error(`${SYNC_SITE_MENU_TEXTS} refused: ${result.error.code}`);
      },
    }),
  ];
}
