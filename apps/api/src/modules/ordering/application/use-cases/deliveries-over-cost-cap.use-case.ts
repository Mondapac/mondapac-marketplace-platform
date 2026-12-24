import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import {
  isPlatformAdminActor,
  UseCase,
  type AccessDeclaration,
  type UseCaseGate,
} from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import {
  MAX_DELIVERIES_OVER_CAP,
  type ReportingReadFailure,
} from '../../contracts/ordering-reporting.facade';
import { ORDERING_ORDER_VIEW } from '../../contracts/permissions';
import type { DeliveryReportReader } from '../ports/delivery-report.reader';

const logger = new Logger('DeliveriesOverCostCap');

export interface DeliveriesOverCostCap {
  readonly sellerOrderIds: readonly Id<'SellerOrder'>[];
  readonly capped: boolean;
}

/**
 * `ordering.deliveries-over-cost-cap` (delivery cost report, PR 2.3): the open courier seller orders
 * whose booked courier passed the Market's cost cap, for the "Cost over cap" tab of the Deliveries
 * list. The flag and what closes it are ordering's. Key `ordering.order.view`, a platform admin.
 */
export class DeliveriesOverCostCapQuery extends UseCase<
  Record<string, never>,
  DeliveriesOverCostCap,
  ReportingReadFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.deliveries-over-cost-cap',
    rule: { kind: 'permissions', allOf: [ORDERING_ORDER_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: {
      readonly unitOfWork: UnitOfWork;
      readonly deliveries: DeliveryReportReader;
    },
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<DeliveriesOverCostCap, ReportingReadFailure>> {
    if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
    const { market } = context;
    const read = await this.deps.unitOfWork.run<readonly Id<'SellerOrder'>[], ReportingReadFailure>(
      market,
      async () => ok(await this.deps.deliveries.overCostCap(market, MAX_DELIVERIES_OVER_CAP + 1)),
      { readOnly: true },
    );
    if (!read.ok) return read;
    const capped = read.value.length > MAX_DELIVERIES_OVER_CAP;
    if (capped) {
      logger.warn({
        msg: 'ordering.deliveries-over-cost-cap.capped',
        max: MAX_DELIVERIES_OVER_CAP,
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
    }
    return ok({ sellerOrderIds: read.value.slice(0, MAX_DELIVERIES_OVER_CAP), capped });
  }
}
