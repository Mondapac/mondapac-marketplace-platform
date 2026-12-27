import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { ShippingReportingFacade } from '../../shipping';
import {
  INVOICE_BATCH,
  type CourierInvoiceSource,
  type CourierInvoiceSources,
} from '../application/ports/courier-invoice-sources';
import {
  DELIVERY_BATCH,
  type ClosedWindow,
  type DeliveryIdPage,
} from '../application/ports/delivery-cost-sources';
import type { SourcePage, SourceUnavailable } from '../application/ports/report-sources';
import type { MarketDay } from '../domain/facts';

const unavailable = (cause: string): SourceUnavailable => ({
  code: 'reporting.source-unavailable',
  cause,
});

/** {@link CourierInvoiceSources} on shipping's reporting facade. */
export class FacadeCourierInvoiceSources implements CourierInvoiceSources {
  constructor(
    private readonly shipping: Pick<
      ShippingReportingFacade,
      'courierInvoices' | 'courierInvoiceDeliveries' | 'courierInvoicesChanged'
    >,
  ) {}

  async invoices(
    context: CallContext,
    invoiceIds: readonly string[],
  ): Promise<Result<readonly CourierInvoiceSource[], SourceUnavailable>> {
    const read = await this.shipping.courierInvoices(context, { invoiceIds });
    if (!read.ok) return err(unavailable(`shipping ${read.error.code}`));
    return ok(
      read.value.map(({ invoiceId, fleet, issuedOn, unplaced, billed }) => ({
        invoiceId,
        fleet,
        issuedOn: issuedOn as MarketDay,
        unplaced,
        billed,
      })),
    );
  }

  async deliveriesOf(
    context: CallContext,
    invoiceId: string,
    after: string | null,
  ): Promise<Result<DeliveryIdPage, SourceUnavailable>> {
    const page = await this.shipping.courierInvoiceDeliveries(context, {
      invoiceId,
      after,
      limit: DELIVERY_BATCH,
    });
    return page.ok ? ok(page.value) : err(unavailable(`shipping ${page.error.code}`));
  }

  async changed(
    context: CallContext,
    window: ClosedWindow,
    after: string | null,
  ): Promise<Result<SourcePage<string>, SourceUnavailable>> {
    const page = await this.shipping.courierInvoicesChanged(context, {
      window,
      after,
      limit: INVOICE_BATCH,
    });
    return page.ok ? ok(page.value) : err(unavailable(`shipping ${page.error.code}`));
  }
}
