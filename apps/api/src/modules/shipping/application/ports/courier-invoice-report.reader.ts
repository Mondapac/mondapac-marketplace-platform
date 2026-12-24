import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type {
  CourierInvoiceReport,
  DeliveryChangesWindow,
} from '../../contracts/shipping-reporting.facade';
import type { InvoicedCharge } from '../../domain/courier-invoice-cost';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';

/**
 * What reporting reads of the courier invoices that were ever confirmed (delivery cost report, PR
 * 3.3). Every method runs in a read-only unit and is scoped to the Market. Ids, codes, days and money
 * only: never a reference, a number or a word of the file.
 */
export interface CourierInvoiceReportReader {
  /** The charges on confirmed invoices, counted or in dispute, of these seller orders' bookings. */
  chargesOf(
    market: MarketContext,
    sellerOrderIds: readonly Id<'SellerOrder'>[],
  ): Promise<ReadonlyMap<Id<'SellerOrder'>, readonly InvoicedCharge[]>>;

  /** The invoices of these ids that were ever confirmed; a voided one leaves nothing open. */
  invoices(
    market: MarketContext,
    invoiceIds: readonly Id<'CourierInvoice'>[],
  ): Promise<readonly CourierInvoiceReport[]>;

  /** The seller orders an invoice bills, each once, by id after `after`, at most `limit`. */
  deliveriesOf(
    market: MarketContext,
    invoiceId: Id<'CourierInvoice'>,
    after: Id<'SellerOrder'> | null,
    limit: number,
  ): Promise<readonly Id<'SellerOrder'>[]>;

  /** The invoices ever confirmed that changed in the window, by id after `after`, at most `limit`. */
  changedIn(
    market: MarketContext,
    window: DeliveryChangesWindow,
    after: Id<'CourierInvoice'> | null,
    limit: number,
  ): Promise<readonly Id<'CourierInvoice'>[]>;
}

/** What the use cases that read invoices for reporting need. */
export interface CourierInvoiceReportDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly invoiceReports: CourierInvoiceReportReader;
}

export const COURIER_INVOICE_REPORT_READER = Symbol('COURIER_INVOICE_REPORT_READER');
