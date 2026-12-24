import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  MAX_REPORT_DELIVERY_CHANGES,
  type DeliveryChangesPage,
  type ShippingReportingFailure,
} from '../../contracts/shipping-reporting.facade';
import type { CourierInvoiceReportDependencies } from '../ports/courier-invoice-report.reader';
import { pageOf, reportIdsOf, reportPageOf } from '../report-ids';

interface Input {
  readonly invoiceId: unknown;
  readonly after: unknown;
  readonly limit: unknown;
}

/**
 * `shipping.courier-invoice-deliveries`: the seller orders a courier invoice bills, page by page, so
 * that reporting reads their cost again (delivery cost report, PR 3.3). Rule `system`. Ids only.
 */
export class CourierInvoiceDeliveriesQuery extends UseCase<
  Input,
  DeliveryChangesPage,
  ShippingReportingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'shipping.courier-invoice-deliveries',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CourierInvoiceReportDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    { market }: CallContext,
    input: Input,
  ): Promise<Result<DeliveryChangesPage, ShippingReportingFailure>> {
    const [invoiceId] = reportIdsOf<'CourierInvoice'>([input?.invoiceId], 1) ?? [];
    const page = reportPageOf<'SellerOrder'>(
      input?.after,
      input?.limit,
      MAX_REPORT_DELIVERY_CHANGES,
    );
    if (invoiceId === undefined || page === null) return err({ code: 'validation.failed' });
    const read = await this.deps.unitOfWork.run<DeliveryChangesPage, ShippingReportingFailure>(
      market,
      async () => {
        const { after, limit } = page;
        const { invoiceReports } = this.deps;
        return ok(
          pageOf(await invoiceReports.deliveriesOf(market, invoiceId, after, limit + 1), limit),
        );
      },
      { readOnly: true },
    );
    return read.ok ? read : err({ code: 'shipping.unavailable' });
  }
}
