import { createHash } from 'node:crypto';
import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import { StorefrontSliderAlertEvent, StorefrontSliderTextsChangedEvent } from '../../domain/events';
import type { SliderAlert } from '../../domain/slider-warnings';

// The events of the sliders (PR 4.2): the words translators work on, and the alerts of the health
// check. Recorded in the unit of the change.

/** The event a publish (or an archive) records; `version`: the published version, or the next one. */
export const sliderTextsChanged = (
  sliderId: Id<'StorefrontSlider'>,
  version: number,
  at: Temporal.Instant,
) =>
  StorefrontSliderTextsChangedEvent.record({
    aggregateId: sliderId,
    aggregateVersion: version,
    occurredAt: at,
    payload: {},
  });

/** Fixed namespace of the alert streams' ids; never change it (consumers key on the id). */
const ALERT_NAMESPACE = 'storefront.slider-alert.v1';

/**
 * The id of one slider's alert stream: made from the slider's id, so the outbox numbers of the
 * alerts never meet those of its texts event, and the same in every check.
 */
export function sliderAlertStreamId(
  market: MarketContext,
  sliderId: string,
): Id<'StorefrontSliderAlert'> {
  const bytes = createHash('sha256')
    .update(`${ALERT_NAMESPACE}:${market.marketId}:${sliderId}`)
    .digest()
    .subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x70;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}` as Id<'StorefrontSliderAlert'>;
}

/** One alert of a slider; `number`: the slider's alerts so far, this one included. */
export const sliderAlert = (
  market: MarketContext,
  sliderId: Id<'StorefrontSlider'>,
  alert: SliderAlert,
  number: number,
  at: Temporal.Instant,
) =>
  StorefrontSliderAlertEvent.record({
    aggregateId: sliderAlertStreamId(market, sliderId),
    aggregateVersion: number,
    occurredAt: at,
    payload: { sliderId, alert },
  });
