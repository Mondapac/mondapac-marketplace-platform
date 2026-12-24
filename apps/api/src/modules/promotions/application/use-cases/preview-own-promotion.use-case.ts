import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PROMOTIONS_OWN_PROMOTION_MANAGE } from '../../contracts/permissions';
import type { PromotionsFailure } from '../failures';
import { sampleOwnSale, type OwnPromotionSample } from '../own-promotion-flow';
import type { PromotionsDependencies } from '../promotions-dependencies';

/** `promotions.preview-own-promotion`: what the seller receives from a sample sale under a promotion that is not saved. */
export class PreviewOwnPromotion extends UseCase<
  { readonly promotion?: unknown; readonly lines?: unknown },
  OwnPromotionSample,
  PromotionsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.preview-own-promotion',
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
    input: { readonly promotion?: unknown; readonly lines?: unknown },
  ): Promise<Result<OwnPromotionSample, PromotionsFailure>> {
    return sampleOwnSale(this.deps, context, input);
  }
}

export type { OwnPromotionSample } from '../own-promotion-flow';
