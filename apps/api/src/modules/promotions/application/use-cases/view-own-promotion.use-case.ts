import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PROMOTIONS_OWN_PROMOTION_MANAGE } from '../../contracts/permissions';
import type { PromotionsFailure } from '../failures';
import { viewOwn } from '../own-promotion-flow';
import type { OwnPromotionDetailView } from '../views';
import type { PromotionsDependencies } from '../promotions-dependencies';

export type { OwnPromotionDetailView } from '../views';

/** `promotions.view-own-promotion`: one of the seller's own promotions with its use and its state. */
export class ViewOwnPromotion extends UseCase<
  { readonly promotionId?: unknown },
  OwnPromotionDetailView,
  PromotionsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.view-own-promotion',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_OWN_PROMOTION_MANAGE.key] },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly promotionId?: unknown },
  ): Promise<Result<OwnPromotionDetailView, PromotionsFailure>> {
    return viewOwn(this.deps, context, input);
  }
}
