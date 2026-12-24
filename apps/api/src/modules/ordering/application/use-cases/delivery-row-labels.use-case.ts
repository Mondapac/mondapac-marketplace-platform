import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import {
  isPlatformAdminActor,
  UseCase,
  type AccessDeclaration,
  type UseCaseGate,
} from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type {
  DeliveryRowLabel,
  DeliveryRowLabels,
  ReportingReadFailure,
} from '../../contracts/ordering-reporting.facade';
import { ORDERING_ORDER_VIEW } from '../../contracts/permissions';
import { settled } from '../order-labels';
import type { DeliveryReportReader } from '../ports/delivery-report.reader';
import type { OrderLabels } from '../ports/order-labels';
import { reportSellerOrderIds } from '../report-seller-order-ids';

export interface DeliveryRowLabelsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly deliveries: DeliveryReportReader;
  readonly labels: OrderLabels;
}

/**
 * `ordering.delivery-row-labels` (delivery cost report, PR 2.3): the order reference, the customer
 * and the "Cost over cap" flag of the rows of the admin Deliveries list, which reporting neither
 * stores nor may store. Key `ordering.order.view`, a platform admin acting as themselves; the
 * customer's name and email are identity's answer to that admin, asked after the unit has closed.
 */
export class DeliveryRowLabelsQuery extends UseCase<
  { readonly sellerOrderIds: readonly string[] },
  DeliveryRowLabels,
  ReportingReadFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.delivery-row-labels',
    rule: { kind: 'permissions', allOf: [ORDERING_ORDER_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DeliveryRowLabelsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly sellerOrderIds: readonly string[] },
  ): Promise<Result<DeliveryRowLabels, ReportingReadFailure>> {
    if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
    const ids = reportSellerOrderIds(input?.sellerOrderIds);
    if (ids === null) return err({ code: 'validation.failed' });
    if (ids.length === 0) return ok({ rows: [], customersFailed: false });
    const read = await this.deps.unitOfWork.run<
      readonly Omit<DeliveryRowLabel, 'customer'>[],
      ReportingReadFailure
    >(context.market, async () => ok(await this.deps.deliveries.rowsOf(context.market, ids)), {
      readOnly: true,
    });
    if (!read.ok) return read;
    const accounts: readonly Id<'Account'>[] = [
      ...new Set(read.value.map(({ accountId }) => accountId)),
    ];
    const [answer] =
      accounts.length === 0
        ? [{ status: 'fulfilled', value: new Map() } as const]
        : await Promise.allSettled([this.deps.labels.customersOf(context, accounts)]);
    const customers = settled(context, 'customers', answer);
    return ok({
      rows: read.value.map((row) => ({
        ...row,
        customer: customers?.get(row.accountId) ?? null,
      })),
      customersFailed: customers === undefined,
    });
  }
}
