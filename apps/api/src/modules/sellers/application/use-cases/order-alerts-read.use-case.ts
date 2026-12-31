import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { sellerActorOf } from '../draft/draft-support';
import {
  guarded,
  orderAlertsView,
  type OrderAlertsFailure,
  type OrderAlertsReadDependencies,
  type OrderAlertsView,
} from '../store-settings/order-alerts';

export type { OrderAlertsView };

/**
 * `order-alerts.read` (panel sound, phase 1): how the shop's panel rings for a waiting order. Any
 * member of the shop's team: every member's panel rings by it, and it holds no more than sounds and
 * times. The seller is `ActorContext.sellerId`, never an id from the request.
 */
export class OrderAlertsRead extends UseCase<
  Record<string, never>,
  OrderAlertsView,
  OrderAlertsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.order-alerts-read',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
    whenActingAs: 'allow',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OrderAlertsReadDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<OrderAlertsView, OrderAlertsFailure>> {
    const owner = sellerActorOf(context);
    if (owner === null) return err({ code: 'access.denied' });
    const { unitOfWork, orderAlerts, platformOrderAlerts } = this.deps;
    return guarded(context, 'sellers.order-alerts-read.failed', async () => {
      const platform = await platformOrderAlerts.read(context);
      return unitOfWork.run<OrderAlertsView, OrderAlertsFailure>(
        context.market,
        async () =>
          ok(orderAlertsView(await orderAlerts.find(context.market, owner.sellerId), platform)),
        { readOnly: true },
      );
    });
  }
}
