import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  isPlatformAdminActor,
  UseCase,
  type AccessDeclaration,
  type UseCaseGate,
} from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import {
  type ReportingReadFailure,
  type SellerOrderReference,
} from '../../contracts/ordering-reporting.facade';
import { ORDERING_ORDER_VIEW } from '../../contracts/permissions';
import { reportSellerOrderIds } from '../report-seller-order-ids';
import type { DeliveryReportReader } from '../ports/delivery-report.reader';

export interface SellerOrderReferencesDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly deliveries: DeliveryReportReader;
}

interface Input {
  readonly sellerOrderIds: readonly string[];
}

/**
 * `ordering.seller-order-references` (delivery cost report, PR 1.4): the references of some seller
 * orders, to name the rows of an admin report that stores ids only. Key `ordering.order.view`, a
 * platform admin acting as themselves. The request is checked whole before the read.
 */
export class SellerOrderReferencesQuery extends UseCase<
  Input,
  readonly SellerOrderReference[],
  ReportingReadFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.seller-order-references',
    rule: { kind: 'permissions', allOf: [ORDERING_ORDER_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerOrderReferencesDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: Input,
  ): Promise<Result<readonly SellerOrderReference[], ReportingReadFailure>> {
    if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
    const ids = reportSellerOrderIds(input?.sellerOrderIds);
    if (ids === null) return err({ code: 'validation.failed' });
    if (ids.length === 0) return ok([]);
    return this.deps.unitOfWork.run<readonly SellerOrderReference[], ReportingReadFailure>(
      context.market,
      async () => ok(await this.deps.deliveries.referencesOf(context.market, ids)),
      { readOnly: true },
    );
  }
}
