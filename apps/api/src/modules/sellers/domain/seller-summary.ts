import type { Id, Money } from '@mondapac/shared-kernel';

/**
 * One answer of `approvedSellerZones` (sellers design 7.1a row 1): the zone the seller chose and
 * the zone derived on the server from the APPROVED address only, never from a client or an
 * admin. Both are IANA ids, or null when there is no approved revision. A missing zone is the
 * consumer's `seller-zone-missing`, never a default.
 */
export interface ApprovedSellerZone {
  readonly zone: string | null;
  readonly addressZone: string | null;
}

/** The operating zone of a seller as `sellerSummaries` gives it (sellers design 7.1). */
export interface SummaryTimezone {
  /** IANA id, never an offset (ADR-0005 decision 1). */
  readonly zone: string;
  /**
   * True while the zone is the draft's: no approved revision carries it yet, so a reviewer may
   * still change it. Before slice 5 there is no approved revision, so it is always true. A
   * caller that needs the zone of a certificate's claim reads `approvedSellerZones`, never this.
   */
  readonly provisional: boolean;
}

/**
 * One answer of `sellerSummaries` (sellers design 7.1). It knows whether the file exists and,
 * for a caller entitled to it, the draft's zone; the slug and the public store name join the
 * answer with the slices that create them.
 *
 * `operatingTimezone` is absent (the key is not there) when the seller has no zone yet, the file
 * does not exist, or the caller may not see a provisional zone (Hassan L4). An absent value
 * means "not known to this caller", never a default.
 */
export interface SellerSummary {
  readonly sellerId: Id<'Seller'>;
  readonly exists: boolean;
  readonly operatingTimezone?: SummaryTimezone;
  /**
   * The seller's minimum order (design 18 decision 6; cart 6.4). The key is present only for a
   * seller with an approved revision, to every caller alike: `null` is the explicit "no minimum",
   * a `Money` in the Market currency is the minimum. The key is ABSENT for a seller without an
   * approved revision, an unknown id, and when the stored currency differs from the Market's
   * (logged). A consumer reads absent as "cannot tell" and fails closed, never as "no minimum".
   */
  readonly minimumOrder?: Money | null;
  /**
   * The public store name of the APPROVED revision, to every caller alike (store names are
   * public once approved). `null` for a seller without an approved revision, an unknown id and
   * an id of another Market. Never the legal name, a draft name or an address.
   */
  readonly storeName: string | null;
}

/**
 * One answer of `adminSellerNames` (BUG-043 follow-up): the name an admin panel shows for a seller.
 * Only for a caller with `sellers.seller.view`; never a legal name or an address.
 */
export interface AdminSellerName {
  readonly sellerId: Id<'Seller'>;
  /**
   * The approved public store name; for a seller without an approved revision, the store name of
   * its file (the draft). Null when the file has neither, the id is unknown or of another Market.
   */
  readonly storeName: string | null;
  /** True when `storeName` is the approved public name. */
  readonly approved: boolean;
}
