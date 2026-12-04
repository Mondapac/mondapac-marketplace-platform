import type { CallContext } from '@mondapac/shared-kernel';
import type { PopupOfferFacts } from './popup-offers';

/**
 * The words a buyer reads next to an offer, written from the offer itself so a popup can never
 * say something the offer does not: the big number ("$10 off") and the terms line. Amounts and
 * dates follow the request Market's locale and time zone.
 */
export interface PopupTerms {
  write(context: CallContext, offer: PopupOfferFacts): { offerText: string; terms: string };
}

export const POPUP_TERMS = Symbol('STOREFRONT_POPUP_TERMS');
