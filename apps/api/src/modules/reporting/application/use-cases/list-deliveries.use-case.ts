import { err } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  isPlatformAdminActor,
  UseCase,
  type AccessDeclaration,
  type UseCaseGate,
} from '../../../../platform/authz';
import { ORDERING_ORDER_VIEW } from '../../../ordering';
import {
  listDeliveries,
  type DeliveryListDependencies,
  type DeliveryListFailure,
  type DeliveryListPage,
} from '../delivery-list-flow';
import type { DeliveryListInput } from '../delivery-list-query';

// What the controller needs besides the use case.
export { DELIVERY_FILTER_KEYS, DELIVERY_PAGING_KEYS } from '../delivery-list-query';
export type { DeliveryListPage };

/**
 * `reporting.list-deliveries` (delivery cost report, PR 2.3): the Deliveries list from
 * `reporting.delivery_costs`. Key `ordering.order.view`, as the list has always had, a platform admin
 * acting as themselves; every cost figure also needs `shipping.carrier-delivery.view`.
 */
export class ListDeliveries extends UseCase<
  DeliveryListInput,
  DeliveryListPage,
  DeliveryListFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.list-deliveries',
    rule: { kind: 'permissions', allOf: [ORDERING_ORDER_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DeliveryListDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: DeliveryListInput,
  ): Promise<Result<DeliveryListPage, DeliveryListFailure>> {
    if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
    return listDeliveries(this.deps, context, input ?? {});
  }
}
