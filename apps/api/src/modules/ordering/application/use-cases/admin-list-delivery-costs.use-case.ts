import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { ORDERING_ORDER_VIEW } from '../../contracts/permissions';
import type { DeliveryCostPage } from '../../domain/admin-delivery-cost-list';
import {
  listDeliveryCosts,
  type AdminDeliveryCostListDependencies,
  type DeliveryCostListInput,
} from '../admin-delivery-cost-list-flow';
import type { ReadFailure } from '../read-flow';

/**
 * The paid seller orders with a courier quote, for the admin Delivery costs list (rule
 * `permissions [ordering.order.view]`: the same seller orders an admin can already open on the
 * order page).
 */
export class AdminListDeliveryCosts extends UseCase<
  DeliveryCostListInput,
  DeliveryCostPage,
  ReadFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.admin-list-delivery-costs',
    rule: { kind: 'permissions', allOf: [ORDERING_ORDER_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AdminDeliveryCostListDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: DeliveryCostListInput) {
    return listDeliveryCosts(this.deps, context, input);
  }
}
