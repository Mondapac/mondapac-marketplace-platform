import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PROMOTIONS_PROMOTION_MANAGE } from '../../contracts/permissions';
import type { PromotionsFailure } from '../failures';
import { setFreeShippingMode } from '../free-shipping-mode-flow';
import type { FreeShippingModeRecord } from '../ports/settings.repository';
import type { PromotionsDependencies } from '../promotions-dependencies';

type Input = { readonly mode?: unknown; readonly sellerDefaultMinor?: unknown };

/** `promotions.set-free-shipping-mode`: an admin sets how free delivery is earned in the Market and the per-seller default (platform money: a change of mode or a lower default needs a fresh two-step code). */
export class SetFreeShippingMode extends UseCase<Input, FreeShippingModeRecord, PromotionsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.set-free-shipping-mode',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_PROMOTION_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: Input,
  ): Promise<Result<FreeShippingModeRecord, PromotionsFailure>> {
    return setFreeShippingMode(this.deps, context, input);
  }
}
