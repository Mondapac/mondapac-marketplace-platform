import type { CallContext, Id, Money, Result } from '@mondapac/shared-kernel';
import type { MarketDay } from '../../domain/facts';
import type { ClosedWindow, DeliveryIdPage } from './delivery-cost-sources';
import type { SourcePage, SourceUnavailable } from './report-sources';

/** The most courier invoices one call reads, and one page of changed invoices holds. */
export const INVOICE_BATCH = 100;

/** A courier invoice that was confirmed, as shipping reports it now. */
export interface CourierInvoiceSource {
  readonly invoiceId: Id<'CourierInvoice'>;
  readonly fleet: string;
  /** The day on the invoice. */
  readonly issuedOn: MarketDay;
  /** Its charges in dispute that belong to no known delivery; none once settled or voided. */
  readonly unplaced: { readonly charges: number; readonly amount: Money };
  /** The whole invoice and the tax in it; a null tax is unknown. Zero once voided. */
  readonly billed: { readonly amount: Money; readonly tax: Money | null };
}

/**
 * What reporting reads of courier invoices (delivery cost report, PR 3.3): shipping's reporting
 * facade, with the caller's system-actor context unchanged. Never a number, a reference or a line.
 */
export interface CourierInvoiceSources {
  /** The invoices of at most {@link INVOICE_BATCH} ids that were ever confirmed. */
  invoices(
    context: CallContext,
    invoiceIds: readonly string[],
  ): Promise<Result<readonly CourierInvoiceSource[], SourceUnavailable>>;
  /** The seller orders one invoice bills, by id after `after`, at most `DELIVERY_BATCH` a page. */
  deliveriesOf(
    context: CallContext,
    invoiceId: string,
    after: string | null,
  ): Promise<Result<DeliveryIdPage, SourceUnavailable>>;
  /** The invoices confirmed, voided after that or with a dispute settled in the window, by id. */
  changed(
    context: CallContext,
    window: ClosedWindow,
    after: string | null,
  ): Promise<Result<SourcePage<string>, SourceUnavailable>>;
}

export const COURIER_INVOICE_SOURCES = Symbol('reporting.CourierInvoiceSources');
