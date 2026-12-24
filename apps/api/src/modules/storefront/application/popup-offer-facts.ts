import type { Temporal } from '@mondapac/shared-kernel';
import type { PopupOfferFacts } from './ports/popup-offers';
import type { PopupOfferRef } from '../domain/popups';
import {
  offerStateAt,
  type SiteOffer,
  type SiteOfferAnswer,
  type SiteOfferHold,
} from '../domain/slider-offers';
import type { SlideOfferState } from '../domain/sliders';

/** One offer as the panel shows it; `label` is its name (or the product's), for staff only. */
export interface PopupOfferView {
  readonly ref: PopupOfferRef;
  /** `missing`: it cannot be advertised; `unavailable`: its owner did not answer. */
  readonly status: SiteOfferAnswer['status'];
  readonly state: SlideOfferState;
  /** Why it is held; null otherwise. */
  readonly heldBy: SiteOfferHold | null;
  readonly label: string | null;
  readonly startsAt: Temporal.Instant | null;
  readonly endsAt: Temporal.Instant | null;
  readonly timeZone: string | null;
  /** The words the buyer site writes ("$10 off" and its terms), from the offer itself. */
  readonly offerText: string | null;
  readonly terms: string | null;
}

/**
 * A site offer as the facts a popup's words are written from; null when there is nothing to write
 * (a product with no special now, or the first-order discount while it was never set). Pure.
 */
export function popupFactsOf(offer: SiteOffer, now: Temporal.Instant): PopupOfferFacts | null {
  const { line, endsAt, timeZone } = offer;
  if (line === null) return null;
  const shared = {
    endsAt,
    timeZone,
    live: offerStateAt({ status: 'found', offer }, now) === 'live',
  };
  if (line.kind === 'reward') return { ...line, ...shared };
  return {
    kind: 'price',
    productName: offer.label,
    price: line.price,
    was: line.was,
    from: line.from,
    taxInclusive: line.taxInclusive,
    ...shared,
  };
}
