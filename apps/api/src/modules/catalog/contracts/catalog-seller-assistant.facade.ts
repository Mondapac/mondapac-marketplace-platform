import type { CallContext, Result } from '@mondapac/shared-kernel';
import { OFFER_CHANGE_REASONS } from '../domain/events';
import { OFF_SALE_CAUSES, OFFER_STATUSES } from '../domain/offer';
import { OFFER_PENDING_CHANGE_STATUSES } from '../domain/offer-pending-change';
import { SELLER_REVIEW_REASONS } from '../domain/offer-review-policy';

/**
 * Every code the seller-assistant facade can answer, per field: the assistant keeps a meaning
 * for each (its spec checks this list), so a new code is noticed in the change that adds it.
 */
export const SELLER_ASSISTANT_OFFER_CODES = Object.freeze({
  status: OFFER_STATUSES.filter((status) => status !== 'deleted'),
  offSaleCauses: [...OFF_SALE_CAUSES],
  heldChangeStatus: [...OFFER_PENDING_CHANGE_STATUSES],
  heldChangeReasons: [...SELLER_REVIEW_REASONS],
  takeDownReason: [...OFFER_CHANGE_REASONS],
});

/** One row of the seller's own Offers list, as codes and names only (seller assistant PR 2b). */
export interface SellerAssistantOfferRow {
  readonly offerId: string;
  /** The product's name in the Market's default language, as the seller's own Offers list shows it. */
  readonly productName: string | null;
  readonly sellerSku: string;
  /** `draft`, `pending-first-publish`, `changes-needed` or `published`. */
  readonly status: string;
  readonly listed: boolean;
  /** Why a published Offer is not on sale (catalog `OFF_SALE_CAUSES`). */
  readonly offSaleCauses: readonly string[];
}

/** One of the seller's own Offers with why it waits or is not on sale, as codes only. */
export interface SellerAssistantOffer extends SellerAssistantOfferRow {
  /** The latest held change: its status and the reasons a seller is told (`SELLER_REVIEW_REASONS`). */
  readonly heldChange: {
    readonly status: string;
    readonly reasons: readonly string[];
  } | null;
  /** The reason code of a take-down the seller has not answered yet. */
  readonly takeDownReason: string | null;
}

export interface SellerAssistantOffers {
  readonly items: readonly SellerAssistantOfferRow[];
  /** The seller's Offers per status, whatever the page. */
  readonly counts: Readonly<Record<string, number>>;
}

export type SellerAssistantOfferFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'offer.not-found' }
  | { readonly code: 'catalog.unavailable' };

/**
 * The READ tools `catalog` publishes for the seller assistant (ADR-0019 decision 6, R3): the
 * seller's own Offers through the seller panel's own use cases (`own-offers.list`,
 * `own-offer.read`) with the caller's `CallContext` unchanged, so the permission, the seller and
 * the Market are the seller's own. Codes and names only: never a price, a cost, stock, a
 * certificate or a reviewer's note.
 */
export interface CatalogSellerAssistantFacade {
  ownOffers(
    context: CallContext,
    query: { readonly text: string | null; readonly status: string | null },
  ): Promise<Result<SellerAssistantOffers, SellerAssistantOfferFailure>>;
  ownOffer(
    context: CallContext,
    offerId: string,
  ): Promise<Result<SellerAssistantOffer, SellerAssistantOfferFailure>>;
}

export const CATALOG_SELLER_ASSISTANT_FACADE = Symbol('CATALOG_SELLER_ASSISTANT_FACADE');
