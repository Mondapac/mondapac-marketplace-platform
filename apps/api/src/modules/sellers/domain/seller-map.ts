import type { Id, Temporal } from '@mondapac/shared-kernel';
import type { AccessState } from './seller-status';

// The seller map's statuses (ADR-0074; seller map design v3, section 5): the one definition that the
// map and its postcode list share (`dashboard` applies it). A seller has exactly
// one, checked in this order: suspended, waiting, then approved with or without a sale.

/** Where a seller on the map stands now, whatever the period. */
export const MAP_STANDINGS = ['approved', 'waiting', 'suspended'] as const;
export type MapStanding = (typeof MAP_STANDINGS)[number];

/** The status the map shows. `approved` only where Selling and Not selling cannot be told apart. */
export const MAP_STATUSES = ['selling', 'not-selling', 'approved', 'waiting', 'suspended'] as const;
export type MapStatus = (typeof MAP_STATUSES)[number];

/**
 * The standing of a seller, or null when it is not on the map at all: rejected, or never submitted.
 * An approved seller with a change under review stays approved.
 */
export function mapStandingOf(seller: {
  readonly access: AccessState;
  /** A pending revision of kind `onboarding` exists. */
  readonly hasPendingOnboardingRevision: boolean;
}): MapStanding | null {
  if (seller.access === 'suspended') return 'suspended';
  if (seller.access === 'approved') return 'approved';
  return seller.access === 'pending' && seller.hasPendingOnboardingRevision ? 'waiting' : null;
}

/**
 * The status in a period. `paidOrders` is null when it is not known (no key, a failed read) or says
 * nothing yet (the Market has never had a paid order): then an approved seller is just `approved`,
 * never "not selling".
 */
export function mapStatusOf(standing: MapStanding, paidOrders: number | null): MapStatus {
  if (standing !== 'approved' || paidOrders === null) return standing;
  return paidOrders > 0 ? 'selling' : 'not-selling';
}

/** One seller of the map. The postcode is personal data (ADR-0074 decision 8): never in a log. */
export interface SellerMapSeller {
  readonly sellerId: Id<'Seller'>;
  readonly standing: MapStanding;
  /** Approved or suspended: the latest change of access; waiting: when the file was submitted. */
  readonly since: Temporal.Instant;
  /**
   * Of the approved revision, or of the submitted one while the seller waits; a change under review
   * or not sent moves nobody. Null: none recorded.
   */
  readonly postcode: string | null;
  /** Carries the activity asked for; true when none was. */
  readonly inActivity: boolean;
}

/** A seller of an opened postcode, with its name. */
export interface NamedSellerMapSeller extends SellerMapSeller {
  /** The approved public name, else the file's; null when it has none. */
  readonly storeName: string | null;
  readonly mainActivityId: Id<'BusinessActivity'> | null;
}

/** Approved first, then waiting, then suspended; by name within each, the nameless last. */
export function compareOnMap(a: NamedSellerMapSeller, b: NamedSellerMapSeller): number {
  const byStanding = MAP_STANDINGS.indexOf(a.standing) - MAP_STANDINGS.indexOf(b.standing);
  if (byStanding !== 0) return byStanding;
  if ((a.storeName === null) !== (b.storeName === null)) return a.storeName === null ? 1 : -1;
  const byName = (a.storeName ?? '').localeCompare(b.storeName ?? '', 'en');
  return byName !== 0 ? byName : a.sellerId < b.sellerId ? -1 : a.sellerId > b.sellerId ? 1 : 0;
}

/** The answer of `sellerMapSellers`. */
export interface SellerMapSellersAnswer {
  readonly sellers: readonly SellerMapSeller[];
  /** Every service area of the Market with its English name as the Sellers list shows it. */
  readonly areas: readonly { readonly code: string; readonly name: string }[];
}

/** Sellers with a name per answer of `openSellerMapPostcode`. */
export const SELLER_MAP_PAGE_SIZE = 50;

export interface OpenedSellerMapPostcode {
  /** Every seller of the postcode, for its totals; the filter only marks them. */
  readonly sellers: readonly SellerMapSeller[];
  /** One page of those that pass the filter: approved, waiting, suspended, then by name. */
  readonly rows: readonly NamedSellerMapSeller[];
  /** As in {@link SellerMapSellersAnswer}. */
  readonly areas: SellerMapSellersAnswer['areas'];
}
