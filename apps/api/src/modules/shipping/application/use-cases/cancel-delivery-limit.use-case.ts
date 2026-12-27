import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  cancelLimit,
  type LimitFailure,
  type LimitVersion,
} from '../../../../platform/dated-limits';
import { SHIPPING_DELIVERY_SETTINGS_MANAGE } from '../../contracts/permissions';
import type { DeliveryLimit } from '../../domain/delivery-limits';
import type { DeliveryLimitDependencies } from '../ports/delivery-limit-admin';

/** `shipping.cancel-delivery-limit`: an admin cancels a change before its start. */
export class CancelDeliveryLimit extends UseCase<
  { readonly id: unknown; readonly reason: unknown },
  LimitVersion<DeliveryLimit>,
  LimitFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'shipping.cancel-delivery-limit',
    rule: { kind: 'permissions', allOf: [SHIPPING_DELIVERY_SETTINGS_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DeliveryLimitDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly id: unknown; readonly reason: unknown },
  ) {
    return cancelLimit(this.deps, context, input);
  }
}
