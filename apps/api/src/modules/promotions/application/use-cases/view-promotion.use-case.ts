import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PROMOTIONS_PROMOTION_MANAGE } from '../../contracts/permissions';
import type { PromotionsFailure } from '../failures';
import { viewOne } from '../read-flow';
import type { PromotionDetailView } from '../views';
import type { PromotionListDependencies } from '../promotions-dependencies';

export type { PromotionDetailView } from '../views';

/** `promotions.view-promotion`: one promotion with its terms, budget and the money used. */
export class ViewPromotion extends UseCase<
  { readonly promotionId?: unknown },
  PromotionDetailView,
  PromotionsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.view-promotion',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_PROMOTION_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionListDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly promotionId?: unknown },
  ): Promise<Result<PromotionDetailView, PromotionsFailure>> {
    return viewOne(this.deps, context, input);
  }
}
