import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PROMOTIONS_PROMOTION_MANAGE } from '../../contracts/permissions';
import type { PromotionsFailure } from '../failures';
import { setSellerShippingThreshold } from '../free-shipping-mode-flow';
import type { PromotionsDependencies } from '../promotions-dependencies';

type Input = { readonly sellerId?: unknown; readonly thresholdMinor?: unknown };
type Output = { readonly sellerId: Id<'Seller'>; readonly thresholdMinor: bigint | null };

/** `promotions.set-seller-shipping-threshold`: an admin sets a seller's own free-delivery threshold for the per-seller mode, or returns the seller to the default (below the default needs a fresh two-step code). */
export class SetSellerShippingThreshold extends UseCase<Input, Output, PromotionsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.set-seller-shipping-threshold',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_PROMOTION_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input): Promise<Result<Output, PromotionsFailure>> {
    return setSellerShippingThreshold(this.deps, context, input);
  }
}
