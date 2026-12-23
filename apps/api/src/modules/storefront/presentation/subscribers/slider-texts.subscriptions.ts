import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import type { SyncStorefrontSliderTexts } from '../../application/use-cases/sync-slider-texts.use-case';
import { StorefrontSliderTextsChangedEvent } from '../../domain/events';

/** The subscriber name. */
export const SYNC_SLIDER_TEXTS = 'storefront.sync-slider-texts';

/**
 * Storefront's subscription to its own `storefront.slider-texts-changed.v1` (slider PR 4.2). No
 * inbox: the use case re-reads the slider and the page sync changes nothing for the same texts, so
 * a repeated delivery converges. A refusal throws, so the delivery is retried and, after its last
 * attempt, dead-lettered with an alert.
 */
export function sliderTextsSubscriptions(
  sync: SyncStorefrontSliderTexts,
): RegisteredSubscription[] {
  return [
    subscription({
      name: SYNC_SLIDER_TEXTS,
      event: StorefrontSliderTextsChangedEvent,
      inbox: 'none',
      handle: async (event, _delivery, context) => {
        const result = await sync.execute(context, { sliderId: event.aggregateId });
        if (!result.ok) throw new Error(`${SYNC_SLIDER_TEXTS} refused: ${result.error.code}`);
      },
    }),
  ];
}
