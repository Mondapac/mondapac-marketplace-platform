import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PROMOTIONS_PROMOTION_MANAGE } from '../../contracts/permissions';
import type { PromotionsFailure } from '../failures';
import {
  setFreeDelivery,
  type FreeDeliveryDependencies,
  type FreeDeliveryInput,
  type FreeDeliveryView,
} from '../free-delivery-flow';

/** `promotions.set-free-delivery-settings`: an admin changes them in one request (platform money: turning free delivery on, another mode or a lower amount anywhere needs a fresh two-step code). */
export class SetFreeDeliverySettings extends UseCase<
  FreeDeliveryInput,
  FreeDeliveryView,
  PromotionsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.set-free-delivery-settings',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_PROMOTION_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: FreeDeliveryDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: FreeDeliveryInput,
  ): Promise<Result<FreeDeliveryView, PromotionsFailure>> {
    return setFreeDelivery(this.deps, context, input);
  }
}

export type { FreeDeliveryView } from '../free-delivery-flow';
