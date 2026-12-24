import type { MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { CourierInvoiceSource } from './courier-invoice-sources';

export interface CourierInvoiceFact {
  readonly source: CourierInvoiceSource;
  /** Taken before shipping was read: a later read never loses to an earlier one. */
  readonly readAt: Temporal.Instant;
}

/** An invoice whose deliveries are still to be read again, and how far that is. */
export interface CourierInvoiceSync {
  readonly invoiceId: string;
  readonly requestedAt: Temporal.Instant;
  /** The last seller order read; null at the start. */
  readonly after: string | null;
  readonly failedFacts: number;
}

/**
 * The confirmed courier invoices (table `reporting.courier_invoices`). Every method runs inside the
 * caller's unit and is scoped to its Market.
 */
export interface CourierInvoiceStore {
  /**
   * Writes each fact over the stored one, unless that one was read later. Throws
   * `ReportingFactConflict` when a stored fact names another fleet, currency or day.
   */
  put(market: MarketContext, facts: readonly CourierInvoiceFact[]): Promise<void>;
  /** Asks for the invoice's deliveries to be read again, from the first one. */
  requestSync(
    market: MarketContext,
    invoiceId: string,
    requestedAt: Temporal.Instant,
  ): Promise<void>;
  /** The invoices with deliveries still to read, the longest waiting first, at most `limit`. */
  pending(market: MarketContext, limit: number): Promise<readonly CourierInvoiceSync[]>;
  /**
   * Moves the sync on from `from`. False, and nothing written, when the invoice was asked for again
   * or another run moved it on meanwhile.
   */
  advance(
    market: MarketContext,
    from: CourierInvoiceSync,
    to: {
      readonly after: string | null;
      readonly failedFacts: number;
      readonly finished: boolean;
    },
  ): Promise<boolean>;
}

export const COURIER_INVOICE_STORE = Symbol('reporting.CourierInvoiceStore');
