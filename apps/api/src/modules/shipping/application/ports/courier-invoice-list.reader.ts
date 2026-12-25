import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { SortDirection } from '../../../../platform/list-query';
import type {
  CourierInvoice,
  CourierInvoiceLine,
  InvoiceLineGst,
  InvoiceStatus,
} from '../../domain/courier-invoice';
import type {
  InvoiceLineFilter,
  InvoiceLineSort,
  InvoiceLineTally,
  InvoiceListFilter,
  InvoiceSort,
} from '../../domain/courier-invoice-list';
import type { FleetCode } from '../../domain/fleet';

export interface ListOrder<S extends string> {
  readonly sort: S;
  readonly direction: SortDirection;
}

export interface ListWindow {
  readonly offset: number;
  readonly limit: number;
}

/**
 * The reads of the two courier invoice lists. Every method runs inside the caller's read unit and is
 * scoped by the Market; a line is read only through its invoice.
 */
export interface CourierInvoiceListReader {
  invoices(
    market: MarketContext,
    filter: InvoiceListFilter,
    order: ListOrder<InvoiceSort>,
    window: ListWindow,
  ): Promise<readonly CourierInvoice[]>;
  countInvoices(market: MarketContext, filter: InvoiceListFilter): Promise<number>;
  countByStatus(market: MarketContext): Promise<ReadonlyMap<InvoiceStatus, number>>;
  /** The invoices of these ids that the Market has, in any order. */
  invoicesByIds(
    market: MarketContext,
    ids: readonly Id<'CourierInvoice'>[],
  ): Promise<readonly CourierInvoice[]>;

  lines(
    market: MarketContext,
    invoiceId: Id<'CourierInvoice'>,
    filter: InvoiceLineFilter,
    order: ListOrder<InvoiceLineSort>,
    window: ListWindow,
  ): Promise<readonly CourierInvoiceLine[]>;
  countLines(
    market: MarketContext,
    invoiceId: Id<'CourierInvoice'>,
    filter: InvoiceLineFilter,
  ): Promise<number>;
  tally(
    market: MarketContext,
    invoiceId: Id<'CourierInvoice'>,
  ): Promise<readonly InvoiceLineTally[]>;
  /** What the lines of an invoice say about GST, whatever was decided on them. */
  lineGst(market: MarketContext, invoiceId: Id<'CourierInvoice'>): Promise<InvoiceLineGst>;
  /** The lines of these ids on this invoice, in the order of the file. */
  linesByIds(
    market: MarketContext,
    invoiceId: Id<'CourierInvoice'>,
    ids: readonly Id<'CourierInvoiceLine'>[],
  ): Promise<readonly CourierInvoiceLine[]>;

  /**
   * How many live bookings of the fleet made from `from` up to `to` (not included) have no line on
   * any invoice that is not voided.
   */
  countUnbilled(
    market: MarketContext,
    fleet: FleetCode,
    from: Temporal.Instant,
    to: Temporal.Instant,
  ): Promise<number>;
}

export const COURIER_INVOICE_LIST_READER = Symbol('COURIER_INVOICE_LIST_READER');
