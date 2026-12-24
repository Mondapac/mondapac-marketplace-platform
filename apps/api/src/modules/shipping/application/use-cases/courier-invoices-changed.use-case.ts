import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  MAX_REPORT_INVOICES,
  type CourierInvoicesPage,
  type DeliveryChangesWindow,
  type ShippingReportingFailure,
} from '../../contracts/shipping-reporting.facade';
import type { CourierInvoiceReportDependencies } from '../ports/courier-invoice-report.reader';
import { isReportWindow, pageOf, reportPageOf } from '../report-ids';

interface Input {
  readonly window: DeliveryChangesWindow;
  readonly after: unknown;
  readonly limit: unknown;
}

/**
 * `shipping.courier-invoices-changed`: the courier invoices confirmed, voided after that, or with a
 * dispute settled in a window, for reporting's nightly reconcile (delivery cost report, PR 3.3).
 * Rule `system`. Ids only; the request is checked whole before any read.
 */
export class CourierInvoicesChangedQuery extends UseCase<
  Input,
  CourierInvoicesPage,
  ShippingReportingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'shipping.courier-invoices-changed',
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
  ): Promise<Result<CourierInvoicesPage, ShippingReportingFailure>> {
    const window = input?.window;
    const page = reportPageOf<'CourierInvoice'>(input?.after, input?.limit, MAX_REPORT_INVOICES);
    if (page === null || !isReportWindow(window)) return err({ code: 'validation.failed' });
    const read = await this.deps.unitOfWork.run<CourierInvoicesPage, ShippingReportingFailure>(
      market,
      async () => {
        const { after, limit } = page;
        const ids = await this.deps.invoiceReports.changedIn(market, window, after, limit + 1);
        return ok(pageOf(ids, limit));
      },
      { readOnly: true },
    );
    return read.ok ? read : err({ code: 'shipping.unavailable' });
  }
}
