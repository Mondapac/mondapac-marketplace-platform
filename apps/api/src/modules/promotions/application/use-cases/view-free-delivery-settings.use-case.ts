import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PROMOTIONS_PROMOTION_MANAGE } from '../../contracts/permissions';
import type { PromotionsFailure } from '../failures';
import {
  viewFreeDelivery,
  type FreeDeliveryDependencies,
  type FreeDeliveryView,
} from '../free-delivery-flow';

/** `promotions.view-free-delivery-settings`: an admin reads the free-delivery settings of the Market: the switch, how it is earned, the default amounts, the zones and sellers with an amount of their own, the service areas, and what keeps it from buyers. */
export class ViewFreeDeliverySettings extends UseCase<
  Record<string, never>,
  FreeDeliveryView,
  PromotionsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.view-free-delivery-settings',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_PROMOTION_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: FreeDeliveryDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<FreeDeliveryView, PromotionsFailure>> {
    return viewFreeDelivery(this.deps, context);
  }
}

export type { FreeDeliveryView } from '../free-delivery-flow';
