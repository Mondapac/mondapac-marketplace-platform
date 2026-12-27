import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { viewLimits, type LimitFailure, type LimitsView } from '../../../../platform/dated-limits';
import { SHIPPING_DELIVERY_SETTINGS_VIEW } from '../../contracts/permissions';
import type { DeliveryLimit } from '../../domain/delivery-limits';
import type { DeliveryLimitDependencies } from '../ports/delivery-limit-admin';

/** `shipping.view-delivery-limits`: an admin reads the delivery limits, what is in force and what waits. */
export class ViewDeliveryLimits extends UseCase<void, LimitsView<DeliveryLimit>, LimitFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'shipping.view-delivery-limits',
    rule: { kind: 'permissions', allOf: [SHIPPING_DELIVERY_SETTINGS_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DeliveryLimitDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return viewLimits(this.deps, context);
  }
}
