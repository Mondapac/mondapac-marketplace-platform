import type { CallContext, Result } from '@mondapac/shared-kernel';
import { OFFER_CHANGE_REASONS } from '../domain/events';
import { OFF_SALE_CAUSES, OFFER_STATUSES } from '../domain/offer';
import type { FileRefusal } from '../domain/platform-import/import-file';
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

/** The most Offers one bulk edit selection may read (the change set's own hard cap). */
export const SELLER_ASSISTANT_SELECT_MAX = 2000;

export interface SellerAssistantOfferSelection {
  readonly offerIds: readonly string[];
  /** How many of the seller's Offers match, whatever `max` was. */
  readonly total: number;
}

export interface SellerAssistantOffers {
  readonly items: readonly SellerAssistantOfferRow[];
  /** The seller's Offers per status, whatever the page. */
  readonly counts: Readonly<Record<string, number>>;
}

/** The most off-sale Offers the Today read looks through (5 pages of 100); more is "N or more". */
export const SELLER_ASSISTANT_TODAY_SCAN_MAX = 500;

/** The seller's Offers counted for the Today card (seller assistant phase 3): counts only. */
export interface SellerAssistantTodayOffers {
  /** Drafts the seller has not submitted. */
  readonly drafts: number;
  /** Offers waiting for the first review (`pending-first-publish`). */
  readonly inReview: number;
  /** Offers sent back with changes to make. */
  readonly changesNeeded: number;
  /** Published Offers that are not on sale now. */
  readonly offSale: number;
  /** Of those, the Offers a certification tag is suspended on (`tag-suspended`). */
  readonly badgePaused: number;
  /** True when the off-sale scan stopped at {@link SELLER_ASSISTANT_TODAY_SCAN_MAX}: the counts are "or more". */
  readonly offSaleCapped: boolean;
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

  /**
   * The counts the Today card shows, through the same Offers list use case (the caller's
   * `CallContext` unchanged): the status counts and, for published Offers that are not on sale, how
   * many have a suspended certification tag. Counts only: never a name, a price or stock.
   */
  ownTodayOffers(
    context: CallContext,
  ): Promise<Result<SellerAssistantTodayOffers, SellerAssistantOfferFailure>>;

  /**
   * The ids of the seller's own Offers that the Offers list shows for this search and status
   * (seller assistant phase 2, a bulk edit), through the same list use case and in its order, at
   * most `max` (up to {@link SELLER_ASSISTANT_SELECT_MAX}). `total` is how many match in all.
   * Ids only: never a name, a price or stock.
   */
  selectOwnOffers(
    context: CallContext,
    query: { readonly text: string | null; readonly status: string | null },
    max: number,
  ): Promise<Result<SellerAssistantOfferSelection, SellerAssistantOfferFailure>>;

  /**
   * Reads a price list file (CSV or XLSX, found from its bytes, never its name) with catalog's
   * shared import reader: the byte and unpacked size, the zip-bomb guard, the row, column and
   * cell limits, no formula is read. A file larger than 5 MiB or with more than `maxRows` data
   * rows is refused. Reads nothing of the seller's; needs no session.
   */
  readTable(
    bytes: Uint8Array,
    maxRows: number,
  ): Promise<Result<SellerAssistantTable, SellerAssistantTableFailure>>;

  /**
   * Matches barcodes and names to PLATFORM products through the seller's own "Add offer" search
   * (`own-platform-product-search`, with the caller's `CallContext` unchanged): only the seller's
   * categories, and each answer says if the seller already sells the product. At most 200
   * barcodes and 100 names per call.
   */
  matchProducts(
    context: CallContext,
    query: { readonly barcodes: readonly string[]; readonly names: readonly string[] },
  ): Promise<
    Result<
      {
        readonly barcodes: readonly SellerAssistantBarcodeMatch[];
        readonly names: readonly SellerAssistantNameMatch[];
      },
      SellerAssistantMatchFailure
    >
  >;

  /**
   * Finds the seller's own Offers by their own SKU (exact, any letter case) through the seller's
   * Offers list. At most 100 SKUs per call; a SKU with no or several Offers is left out.
   */
  matchOwnSkus(
    context: CallContext,
    skus: readonly string[],
  ): Promise<Result<readonly SellerAssistantSkuMatch[], SellerAssistantMatchFailure>>;
}

/** A table read from a price list file: the header cells, then the data rows by spreadsheet line. */
export interface SellerAssistantTable {
  readonly header: readonly string[];
  readonly rows: readonly { readonly line: number; readonly cells: readonly string[] }[];
}

/** Why a price list file was refused (catalog's import file codes: size, type, limits, formula). */
export type SellerAssistantTableFailure = { readonly code: FileRefusal['code'] };

/** A PLATFORM product the seller may sell, as the "Add offer" search shows it (no price, no image). */
export interface SellerAssistantProduct {
  readonly productId: string;
  readonly productCode: string;
  readonly name: string | null;
  readonly brandName: string | null;
  readonly categoryName: string | null;
  /** True when the seller already has a live Offer on the product. */
  readonly alreadySelling: boolean;
}

export type SellerAssistantBarcodeStatus =
  'found' | 'already-selling' | 'not-allowed' | 'not-found' | 'invalid';

export interface SellerAssistantBarcodeMatch {
  /** The barcode as asked (trimmed, at most 40 characters). */
  readonly input: string;
  readonly status: SellerAssistantBarcodeStatus;
  readonly product: SellerAssistantProduct | null;
}

export interface SellerAssistantNameMatch {
  /** The name as asked. */
  readonly input: string;
  /** At most 3 candidates, best first, inside the seller's categories. */
  readonly candidates: readonly SellerAssistantProduct[];
  /** How many products the search found in all. */
  readonly total: number;
  /** `no-activity` when the seller's business activities allow no category. */
  readonly notice: 'no-activity' | null;
}

export interface SellerAssistantSkuMatch {
  readonly sku: string;
  readonly offerId: string;
  readonly productName: string | null;
}

export type SellerAssistantMatchFailure =
  { readonly code: 'access.denied' } | { readonly code: 'catalog.unavailable' };

export const CATALOG_SELLER_ASSISTANT_FACADE = Symbol('CATALOG_SELLER_ASSISTANT_FACADE');
