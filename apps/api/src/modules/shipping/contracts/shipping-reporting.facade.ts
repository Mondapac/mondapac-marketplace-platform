import type { CallContext, Id, Money, Result } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { CarrierProgress } from '../domain/carrier-booking';

/** The most quotes, and the most pickup sellers, one {@link ShippingReportingFacade} call takes. */
export const MAX_REPORT_REGIONS = 100;

/** The most seller orders one delivery costs call answers; more is refused. */
export const MAX_REPORT_DELIVERIES = 100;

export type ShippingReportingFailure =
  AccessDenied | { readonly code: 'validation.failed' } | { readonly code: 'shipping.unavailable' };

/** The region (state) codes shipping derives for reporting; an absent key is unknown. */
export interface DeliveryRegions {
  /** The region of each charged quote's drop-off postcode, by quote id. */
  readonly quotes: ReadonlyMap<string, string>;
  /** The region of each seller's pickup (its approved operating address), by seller id. */
  readonly pickups: ReadonlyMap<Id<'Seller'>, string>;
}

/**
 * Shipping's side of one courier delivery (delivery cost report, PR 1.2). Fleet codes, progress and
 * money (tax included) only: never a carrier reference, a tracking link or a raw carrier status.
 */
export interface DeliveryReportCosts {
  /**
   * The live courier booking; null when none is recorded. One an admin replaced (a rebook) is
   * never answered, the booking that replaced it is.
   */
  readonly booking: { readonly fleet: string; readonly progress: CarrierProgress } | null;
  /**
   * The fleet booked instead of the one the buyer was charged for, and its price as booked. A null
   * `price` could not be read: the cost is UNKNOWN, never zero and never the quote. Null with no
   * fallback: the quote frozen on the seller order is the price.
   */
  readonly fallback: { readonly fleet: string; readonly price: Money | null } | null;
  /** The sum of the fees fleets reported (cancel, waiting, return, other); null when none. */
  readonly fees: Money | null;
}

/**
 * What `reporting` may read of shipping (dashboards v2, phase 1; delivery cost report). Rule
 * `system`: only reporting's worker, nightly reconcile and backfill call it, as the Market's system
 * actor. Not exposed over HTTP. It answers region codes (1 to 3 capital letters or digits, from the
 * Market's `shipping.postcodeRegions`) and what fleets cost the platform: never a postcode, an
 * address, a name or an account.
 */
export interface ShippingReportingFacade {
  /**
   * The region of the drop-off of each quote, and of the pickup of each seller (at most
   * {@link MAX_REPORT_REGIONS} of each). An unknown quote (or one already removed), another
   * Market's, a seller without an approved pickup postcode and a postcode in no configured range
   * are absent.
   */
  deliveryRegions(
    context: CallContext,
    request: {
      readonly quoteIds: readonly string[];
      readonly pickupSellerIds: readonly Id<'Seller'>[];
    },
  ): Promise<Result<DeliveryRegions, ShippingReportingFailure>>;

  /**
   * The courier booking, the fallback price and the fleet fees of each seller order (at most
   * {@link MAX_REPORT_DELIVERIES}). One with none of the three, unknown or of another Market is
   * absent.
   */
  deliveryReportCosts(
    context: CallContext,
    request: { readonly sellerOrderIds: readonly Id<'SellerOrder'>[] },
  ): Promise<Result<ReadonlyMap<Id<'SellerOrder'>, DeliveryReportCosts>, ShippingReportingFailure>>;
}

/** Nest token of the {@link ShippingReportingFacade}, provided and exported by `ShippingModule`. */
export const SHIPPING_REPORTING_FACADE = Symbol('SHIPPING_REPORTING_FACADE');
