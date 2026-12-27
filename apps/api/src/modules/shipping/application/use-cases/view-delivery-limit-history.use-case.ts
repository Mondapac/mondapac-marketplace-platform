import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  viewLimitHistory,
  type LimitFailure,
  type LimitHistoryRow,
} from '../../../../platform/dated-limits';
import { SHIPPING_DELIVERY_SETTINGS_VIEW } from '../../contracts/permissions';
import type { DeliveryLimit } from '../../domain/delivery-limits';
import type { DeliveryLimitDependencies } from '../ports/delivery-limit-admin';

/** `shipping.view-delivery-limit-history`: an admin reads the latest changes of the delivery limits. */
export class ViewDeliveryLimitHistory extends UseCase<
  void,
  readonly LimitHistoryRow<DeliveryLimit>[],
  LimitFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'shipping.view-delivery-limit-history',
    rule: { kind: 'permissions', allOf: [SHIPPING_DELIVERY_SETTINGS_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DeliveryLimitDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return viewLimitHistory(this.deps, context);
  }
}
