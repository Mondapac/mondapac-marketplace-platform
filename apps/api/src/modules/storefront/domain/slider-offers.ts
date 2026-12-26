import { Temporal } from '@mondapac/shared-kernel';
import type { Money } from '@mondapac/shared-kernel';
import type { SlideOfferRef, SlideOfferState } from './sliders';

// What the owner of an offer says about it, for an offer slide (slider design v5, section 8; PR 1.5).
// Promotions answers platform offers and search answers products on special; storefront imports
// neither (both import storefront and register as sources). Pure.

/** Why an offer that has not ended cannot be used now (see promotions' `OfferHold`). */
export type SiteOfferHold =
  | 'paused'
  | 'pending-approval'
  | 'promotions-off'
  | 'first-order-off'
  | 'tax-ruling'
  /** Outside the hours or weekdays it runs in; it comes back by itself. */
  | 'outside-hours'
  /** The month's budget is less than one discount, so no month pays it. */
  | 'budget-too-small'
  /** The month's budget of the first-order discount is used up; it comes back with the next month. */
  | 'budget-used-up'
  /** A test promotion; only in a read that asks for test ones (the popups), else `missing`. */
  | 'test-mode';

/**
 * The facts the server writes the offer line from; an admin never types them. `reward`: a platform
 * offer, with every condition a buyer must be told; `price`: the lowest special of a product now.
 */
export type SiteOfferLine =
  | {
      readonly kind: 'reward';
      readonly reward:
        | { readonly kind: 'percent'; readonly bps: number }
        | { readonly kind: 'fixed'; readonly amount: Money };
      readonly cap: Money | null;
      readonly minSpend: Money | null;
      readonly audience: 'everyone' | 'first-order' | 'returning';
      readonly returningMinDays: number | null;
      readonly oncePerCustomer: boolean;
      readonly limitedAreas: boolean;
      readonly limitedItems: boolean;
    }
  | {
      readonly kind: 'price';
      readonly price: Money;
      /** Only when the Market's was-price rule allows it, for the same seller's offer and variant. */
      readonly was: Money | null;
      /** Several sellers or variants are on special: the line says "From". */
      readonly from: boolean;
      readonly taxInclusive: boolean;
    };

/**
 * One offer as its owner stands it now. `waiting`: a product with no special now; `ended`: it can
 * never be used again; `held` with `heldBy`: stopped for now. The window is compared with the clock
 * by {@link offerStateAt} on every draw, so a kept answer never shows an offer past its end.
 */
export interface SiteOffer {
  readonly standing: 'open' | 'waiting' | 'ended' | 'held';
  readonly heldBy: SiteOfferHold | null;
  readonly startsAt: Temporal.Instant | null;
  readonly endsAt: Temporal.Instant | null;
  /** The Market's IANA zone, for writing the end. */
  readonly timeZone: string;
  /** Null when there is nothing to write (a product with no special now). */
  readonly line: SiteOfferLine | null;
  /**
   * The offer's name or the product's. A promotion's name is for staff only and never reaches a
   * buyer; a product's name is public, and the terms of a popup on its special price name it.
   */
  readonly label: string;
}

/**
 * `missing`: nothing that a slide may follow (no such offer, one that needs a code, a test one, a
 * seller's own); `unavailable`: the owner did not answer (never the same as missing).
 */
export type SiteOfferAnswer =
  | { readonly status: 'found'; readonly offer: SiteOffer }
  | { readonly status: 'missing' }
  | { readonly status: 'unavailable' };

export const UNAVAILABLE_OFFER: SiteOfferAnswer = { status: 'unavailable' };

/** What an offer does at `now`. An end that has passed wins over a hold (Mohammad, PR 1.5 review). */
export function offerStateAt(
  answer: SiteOfferAnswer | undefined,
  now: Temporal.Instant,
): SlideOfferState {
  if (answer === undefined || answer.status === 'unavailable') return 'unknown';
  if (answer.status === 'missing') return 'ended';
  const { offer } = answer;
  if (offer.endsAt !== null && Temporal.Instant.compare(offer.endsAt, now) <= 0) return 'ended';
  if (offer.standing === 'ended') return 'ended';
  if (offer.standing === 'waiting') return 'waiting';
  if (offer.standing === 'held') return 'held';
  if (offer.startsAt !== null && Temporal.Instant.compare(offer.startsAt, now) > 0) {
    return 'scheduled';
  }
  return 'live';
}

/** The state of every offer of a read, by offer key. */
export function offerStatesAt(
  answers: ReadonlyMap<string, SiteOfferAnswer>,
  now: Temporal.Instant,
): ReadonlyMap<string, SlideOfferState> {
  return new Map([...answers].map(([key, answer]) => [key, offerStateAt(answer, now)]));
}

/** The refs of a read grouped by kind, so each source is asked once. */
export function refsByKind(
  refs: readonly SlideOfferRef[],
): ReadonlyMap<SlideOfferRef['kind'], SlideOfferRef[]> {
  const grouped = new Map<SlideOfferRef['kind'], SlideOfferRef[]>();
  for (const ref of refs) grouped.set(ref.kind, [...(grouped.get(ref.kind) ?? []), ref]);
  return grouped;
}
