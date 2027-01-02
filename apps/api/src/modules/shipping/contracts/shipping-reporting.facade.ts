import type { CallContext, Id, Money, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { CarrierProgress } from '../domain/carrier-booking';
import type { ChargedDelivery, InvoicedDelivery } from '../domain/courier-invoice-cost';

/** The most quotes, and the most pickup sellers, one {@link ShippingReportingFacade} call takes. */
export const MAX_REPORT_REGIONS = 100;

/** The most seller orders one delivery costs call answers; more is refused. */
export const MAX_REPORT_DELIVERIES = 100;

/** The most seller orders one page of changed deliveries, or of an invoice's deliveries, holds. */
export const MAX_REPORT_DELIVERY_CHANGES = 500;

/** The most courier invoices one call answers, and one page of changed invoices holds. */
export const MAX_REPORT_INVOICES = 100;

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
  /**
   * The sum of the courier fees (cancel, waiting, return, other), as the fleets reported or charged
   * them or, once a confirmed invoice counts one, as it billed it: never both. Null when none.
   */
  readonly fees: Money | null;
  /** What confirmed courier invoices billed for it (PR 3.3); null when none did. */
  readonly invoiced: InvoicedDelivery | null;
  /**
   * What the fleet says it charged beside its fees, without what a confirmed invoice counts already;
   * null when it told nothing (more).
   */
  readonly charged: ChargedDelivery | null;
}

export type { ChargedDelivery, InvoicedDelivery };

/** One courier invoice that was confirmed, whether or not it was voided since (PR 3.3). */
export interface CourierInvoiceReport {
  readonly invoiceId: Id<'CourierInvoice'>;
  readonly fleet: string;
  /** The day on the invoice (`YYYY-MM-DD`). */
  readonly issuedOn: string;
  /**
   * Its charges in dispute for a delivery the platform does not know: no delivery can carry them.
   * None once they are closed or the invoice is voided.
   */
  readonly unplaced: { readonly charges: number; readonly amount: Money };
  /**
   * The whole invoice, tax included, and the tax in it: what an admin read on the paper, else the sum
   * of its lines. `tax` is null when a line does not state one and no admin entered it: do not guess
   * it. A credit note is below zero; both are zero once the invoice is voided.
   */
  readonly billed: { readonly amount: Money; readonly tax: Money | null };
}

export interface CourierInvoicesPage {
  readonly items: readonly Id<'CourierInvoice'>[];
  /** The id to pass as `after` for the next page; null on the last page. */
  readonly next: string | null;
}

/** A half-open window `[from, to)`. */
export interface DeliveryChangesWindow {
  readonly from: Temporal.Instant;
  readonly to: Temporal.Instant;
}

export interface DeliveryChangesPage {
  readonly items: readonly Id<'SellerOrder'>[];
  /** The id to pass as `after` for the next page; null on the last page. */
  readonly next: string | null;
}

/**
 * What `reporting` may read of shipping (dashboards v2, phase 1; delivery cost report), and the
 * ServiceArea of a delivery for `customers`' rule-based groups (marketing plan PR 5.2). Rule
 * `system`: only their workers, nightly reconciles and backfills call it, as the Market's system
 * actor. Not exposed over HTTP. It answers region codes (1 to 3 capital letters or digits, from the
 * Market's `shipping.postcodeRegions`), ServiceArea codes and what fleets cost the platform: never
 * a postcode, an address, a name or an account.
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
   * The code of the ServiceArea each quote's drop-off is in, by quote id (at most
   * {@link MAX_REPORT_REGIONS} quotes). Quotes are kept for about a day, so ask soon after the
   * payment. An unknown or removed quote, another Market's, and a postcode in no area are absent.
   */
  deliveryServiceAreas(
    context: CallContext,
    request: { readonly quoteIds: readonly string[] },
  ): Promise<Result<ReadonlyMap<string, string>, ShippingReportingFailure>>;

  /**
   * The courier booking, the fallback price, the fleet fees and what confirmed courier invoices
   * billed, of each seller order (at most {@link MAX_REPORT_DELIVERIES}). One with none of them,
   * unknown or of another Market is absent.
   */
  deliveryReportCosts(
    context: CallContext,
    request: { readonly sellerOrderIds: readonly Id<'SellerOrder'>[] },
  ): Promise<Result<ReadonlyMap<Id<'SellerOrder'>, DeliveryReportCosts>, ShippingReportingFailure>>;

  /**
   * The seller orders whose courier side changed in the window: a booking made, moved on, cancelled
   * or replaced, a fallback recorded or rewritten, a fleet fee or a charge of the fleet recorded, a courier invoice that bills
   * it confirmed, voided after that, or a dispute of it settled. By seller order id after
   * `after`, at most `limit` (1 to {@link MAX_REPORT_DELIVERY_CHANGES}), each once. For reporting's
   * nightly reconcile: ordering does not see most of these changes, and a fee or a charge has no event.
   */
  deliveriesChanged(
    context: CallContext,
    request: {
      readonly window: DeliveryChangesWindow;
      readonly after: string | null;
      readonly limit: number;
    },
  ): Promise<Result<DeliveryChangesPage, ShippingReportingFailure>>;

  /**
   * The courier invoices of these ids (at most {@link MAX_REPORT_INVOICES}) that were ever confirmed;
   * an open one, one voided before it was confirmed, an unknown one and another Market's are absent.
   */
  courierInvoices(
    context: CallContext,
    request: { readonly invoiceIds: readonly string[] },
  ): Promise<Result<readonly CourierInvoiceReport[], ShippingReportingFailure>>;

  /**
   * The seller orders a courier invoice bills, each once, by id after `after`, at most `limit` (1 to
   * {@link MAX_REPORT_DELIVERY_CHANGES}). Empty for an invoice {@link courierInvoices} does not answer.
   */
  courierInvoiceDeliveries(
    context: CallContext,
    request: {
      readonly invoiceId: string;
      readonly after: string | null;
      readonly limit: number;
    },
  ): Promise<Result<DeliveryChangesPage, ShippingReportingFailure>>;

  /**
   * The courier invoices confirmed, voided after that, or with a dispute settled in the window, by id
   * after `after`, at most `limit` (1 to {@link MAX_REPORT_INVOICES}). For the nightly reconcile.
   */
  courierInvoicesChanged(
    context: CallContext,
    request: {
      readonly window: DeliveryChangesWindow;
      readonly after: string | null;
      readonly limit: number;
    },
  ): Promise<Result<CourierInvoicesPage, ShippingReportingFailure>>;
}

/** Nest token of the {@link ShippingReportingFacade}, provided and exported by `ShippingModule`. */
export const SHIPPING_REPORTING_FACADE = Symbol('SHIPPING_REPORTING_FACADE');
