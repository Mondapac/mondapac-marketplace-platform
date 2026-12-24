import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import {
  MAX_REPORT_DELIVERY_CHANGES,
  type DeliveryChangesPage,
  type DeliveryChangesWindow,
  type ShippingReportingFailure,
} from '../../contracts/shipping-reporting.facade';
import type { DeliveryChangesReader } from '../ports/delivery-changes.reader';
import { isReportWindow, pageOf, reportPageOf } from '../report-ids';

export interface DeliveriesChangedDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly changes: DeliveryChangesReader;
}

interface Input {
  readonly window: DeliveryChangesWindow;
  readonly after: string | null;
  readonly limit: number;
}

/**
 * `shipping.deliveries-changed`: the seller orders whose courier booking, fallback price, fleet
 * fees or confirmed courier invoice changed in a window, for reporting's nightly delivery cost reconcile (delivery cost report,
 * PR 1.3). Rule `system`. Ids only; the request is checked whole before any read.
 */
export class DeliveriesChangedQuery extends UseCase<
  Input,
  DeliveryChangesPage,
  ShippingReportingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'shipping.deliveries-changed',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DeliveriesChangedDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: Input,
  ): Promise<Result<DeliveryChangesPage, ShippingReportingFailure>> {
    const window = input?.window;
    const page = reportPageOf<'SellerOrder'>(
      input?.after,
      input?.limit,
      MAX_REPORT_DELIVERY_CHANGES,
    );
    if (page === null || !isReportWindow(window)) return err({ code: 'validation.failed' });
    const read = await this.deps.unitOfWork.run<DeliveryChangesPage, ShippingReportingFailure>(
      context.market,
      async () => {
        const { after, limit } = page;
        const ids = await this.deps.changes.changedIn(context.market, window, after, limit + 1);
        return ok(pageOf(ids, limit));
      },
      { readOnly: true },
    );
    return read.ok ? read : err({ code: 'shipping.unavailable' });
  }
}
