import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PROMOTIONS_OWN_PROMOTION_MANAGE } from '../../contracts/permissions';
import { countOwnPromotionList, type OwnPromotionListCounts } from '../own-promotion-list-flow';
import type { PromotionListFailure } from '../promotion-list-flow';
import type { PromotionsDependencies } from '../promotions-dependencies';

/** `promotions.count-own-promotions`: how many of the seller's own promotions each tab holds, and how many are low on budget. */
export class CountOwnPromotions extends UseCase<
  { readonly query?: unknown },
  OwnPromotionListCounts,
  PromotionListFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.count-own-promotions',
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
    input: { readonly query?: unknown },
  ): Promise<Result<OwnPromotionListCounts, PromotionListFailure>> {
    return countOwnPromotionList(this.deps, context, input);
  }
}

export type { OwnPromotionListCounts } from '../own-promotion-list-flow';
