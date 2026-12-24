import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PROMOTIONS_PROMOTION_VIEW } from '../../contracts/permissions';
import {
  countPromotionList,
  type PromotionListFailure,
  type PromotionListCounts,
} from '../promotion-list-flow';
import type { PromotionListDependencies } from '../promotions-dependencies';

/**
 * `promotions.count-admin-promotions`: how many promotions each tab of the admin list holds, and
 * how many running ones have used 80% of their budget (for a manager).
 */
export class CountAdminPromotions extends UseCase<
  { readonly query?: unknown },
  PromotionListCounts,
  PromotionListFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.count-admin-promotions',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_PROMOTION_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionListDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly query?: unknown }) {
    return countPromotionList(this.deps, context, input);
  }
}

export type { PromotionListCounts } from '../promotion-list-flow';
