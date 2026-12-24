import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  MAX_REPORT_INVOICES,
  type CourierInvoiceReport,
  type ShippingReportingFailure,
} from '../../contracts/shipping-reporting.facade';
import type { CourierInvoiceReportDependencies } from '../ports/courier-invoice-report.reader';
import { reportIdsOf } from '../report-ids';

interface Input {
  readonly invoiceIds: unknown;
}

/**
 * `shipping.courier-invoices-for-report`: the fleet, the day and the charges no delivery carries, of
 * some courier invoices that were ever confirmed, for reporting (delivery cost report, PR 3.3). Rule
 * `system`. Never a number or a line of the file.
 */
export class CourierInvoicesForReportQuery extends UseCase<
  Input,
  readonly CourierInvoiceReport[],
  ShippingReportingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'shipping.courier-invoices-for-report',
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
  ): Promise<Result<readonly CourierInvoiceReport[], ShippingReportingFailure>> {
    const ids = reportIdsOf<'CourierInvoice'>(input?.invoiceIds, MAX_REPORT_INVOICES);
    if (ids === null) return err({ code: 'validation.failed' });
    if (ids.length === 0) return ok([]);
    const read = await this.deps.unitOfWork.run<
      readonly CourierInvoiceReport[],
      ShippingReportingFailure
    >(market, async () => ok(await this.deps.invoiceReports.invoices(market, ids)), {
      readOnly: true,
    });
    return read.ok ? read : err({ code: 'shipping.unavailable' });
  }
}
