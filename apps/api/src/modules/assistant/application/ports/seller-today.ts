import type { CallContext, Result } from '@mondapac/shared-kernel';

/** The Offer counts of the Today card (counts only; catalog's seller-assistant facade fits it). */
export interface TodayOfferFacts {
  readonly drafts: number;
  readonly inReview: number;
  readonly changesNeeded: number;
  readonly badgePaused: number;
  /** True when the scan of off-sale Offers stopped early: `badgePaused` is "or more". */
  readonly capped: boolean;
}

/** Sell units low or out of stock (inventory's seller-assistant facade fits it). */
export interface TodayStockFacts {
  readonly low: number;
  readonly out: number;
  readonly capped: boolean;
}

/**
 * What the Today card reads from other modules (seller assistant phase 3), run with the caller's own
 * `CallContext` (ADR-0019 R3). A part the seller may not read (no Offer or stock right) is `null`,
 * not a failure; any other failure is `unavailable`.
 */
export interface SellerTodaySource {
  facts(
    context: CallContext,
  ): Promise<
    Result<
      { readonly offers: TodayOfferFacts | null; readonly stock: TodayStockFacts | null },
      { readonly code: 'unavailable' }
    >
  >;
}

export const SELLER_TODAY_SOURCE = Symbol('ASSISTANT_SELLER_TODAY_SOURCE');
