import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  changeLimit,
  type ChangeLimitInput,
  type LimitFailure,
  type LimitVersion,
} from '../../../../platform/dated-limits';
import { SHIPPING_DELIVERY_SETTINGS_MANAGE } from '../../contracts/permissions';
import type { DeliveryLimit } from '../../domain/delivery-limits';
import type { DeliveryLimitDependencies } from '../ports/delivery-limit-admin';

/** `shipping.change-delivery-limit`: an admin changes one of the delivery limits: protected key, reason and two-step code. */
export class ChangeDeliveryLimit extends UseCase<
  ChangeLimitInput,
  LimitVersion<DeliveryLimit>,
  LimitFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'shipping.change-delivery-limit',
    rule: { kind: 'permissions', allOf: [SHIPPING_DELIVERY_SETTINGS_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DeliveryLimitDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: ChangeLimitInput) {
    return changeLimit(this.deps, context, input);
  }
}
