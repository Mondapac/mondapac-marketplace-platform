import type { Id, MarketContext, Money, Temporal } from '@mondapac/shared-kernel';
import type {
  CourierInvoice,
  CourierInvoiceLine,
  InvoiceLineResult,
} from '../../domain/courier-invoice';
import type { FleetCode } from '../../domain/fleet';

/** A booking of the fleet as its invoice is checked against it. */
export interface InvoiceBooking {
  readonly id: Id<'CarrierBooking'>;
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly carrierReference: string;
  /** False for a booking an admin replaced and for one that was cancelled. */
  readonly live: boolean;
  readonly bookedAt: Temporal.Instant;
}

/**
 * The fallback booking of a seller order: the fleet that took it over and its price then (null: not
 * known). The buyer's quote is another fleet's price, so it is no estimate for this one.
 */
export interface InvoiceFallback {
  readonly fleet: FleetCode;
  readonly price: Money | null;
}

/** `${bookingId}|${kind}`: one charge of one delivery. */
export type ChargeKey = `${string}|${string}`;

/**
 * The courier invoices of one Market (`shipping.courier_invoices`, `shipping.courier_invoice_lines`)
 * and what of shipping's own a check reads. Every method runs inside the caller's unit of work and
 * is scoped by the Market.
 */
export interface CourierInvoiceRepository {
  /** Serialises the invoices of one fleet until the unit ends. Taken before any read of a write unit. */
  lockFleet(market: MarketContext, fleet: FleetCode): Promise<void>;

  /** Whether an invoice of the fleet that is not voided has this number, whatever its letter case. */
  numberTaken(market: MarketContext, fleet: FleetCode, number: string): Promise<boolean>;

  /** The fleet's bookings with these references of its own or for these seller orders. */
  bookingsOf(
    market: MarketContext,
    fleet: FleetCode,
    by: {
      readonly carrierReferences?: readonly string[];
      readonly sellerOrderIds?: readonly Id<'SellerOrder'>[];
    },
  ): Promise<readonly InvoiceBooking[]>;

  /** The fallback of each of these seller orders that has one. */
  fallbacksOf(
    market: MarketContext,
    sellerOrderIds: readonly Id<'SellerOrder'>[],
  ): Promise<ReadonlyMap<Id<'SellerOrder'>, InvoiceFallback>>;

  /**
   * The charges of these bookings that stand on invoices that are not voided. A disputed or closed
   * line holds no charge, and neither does one that is `already-billed` itself.
   */
  chargesOf(
    market: MarketContext,
    bookingIds: readonly Id<'CarrierBooking'>[],
  ): Promise<ReadonlySet<ChargeKey>>;

  insert(
    market: MarketContext,
    invoice: CourierInvoice,
    lines: readonly CourierInvoiceLine[],
  ): Promise<void>;

  /** Writes what a decision changes on these lines of the invoice. */
  saveDecisions(
    market: MarketContext,
    invoiceId: Id<'CourierInvoice'>,
    lines: readonly DecidedLine[],
  ): Promise<void>;

  /** Writes the state of the invoice; false when it is no longer at `fromVersion`. */
  saveState(market: MarketContext, invoice: CourierInvoice, fromVersion: number): Promise<boolean>;

  /**
   * Confirm: the matched and accepted charges of the invoice count from now on. A charge another
   * invoice counts already would break the unique index: ask {@link countedElsewhere} first.
   */
  startCounting(market: MarketContext, invoiceId: Id<'CourierInvoice'>): Promise<void>;

  /** Void: nothing of the invoice counts any more. */
  stopCounting(market: MarketContext, invoiceId: Id<'CourierInvoice'>): Promise<void>;

  /** The once-per-delivery charges of these bookings that another invoice counts. */
  countedElsewhere(
    market: MarketContext,
    invoiceId: Id<'CourierInvoice'>,
    bookingIds: readonly Id<'CarrierBooking'>[],
  ): Promise<ReadonlySet<ChargeKey>>;
}

/** The columns of a line a decision may change. */
export interface DecidedLine extends Pick<
  CourierInvoiceLine,
  'id' | 'kind' | 'fileKind' | 'decision' | 'decidedAt' | 'decidedBy'
> {
  readonly result: InvoiceLineResult;
  readonly counts: boolean;
}

export const COURIER_INVOICE_REPOSITORY = Symbol('COURIER_INVOICE_REPOSITORY');
