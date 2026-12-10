import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PROMOTIONS_PROMOTION_MANAGE } from '../../contracts/permissions';
import type { PromotionsFailure } from '../failures';
import { viewFreeShippingMode, type FreeShippingModeView } from '../free-shipping-mode-flow';
import type { PromotionsDependencies } from '../promotions-dependencies';

/** `promotions.view-free-shipping-mode`: an admin reads how free delivery is earned (whole cart or per seller), the per-seller default and the sellers with a number of their own. */
export class ViewFreeShippingMode extends UseCase<
  Record<string, never>,
  FreeShippingModeView,
  PromotionsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.view-free-shipping-mode',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_PROMOTION_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<FreeShippingModeView, PromotionsFailure>> {
    return viewFreeShippingMode(this.deps, context);
  }
}

export type { FreeShippingModeView } from '../free-shipping-mode-flow';
