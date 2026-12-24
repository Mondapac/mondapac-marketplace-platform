import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PROMOTIONS_PROMOTION_VIEW } from '../../contracts/permissions';
import {
  listPromotionPage,
  type PromotionListFailure,
  type PromotionListPage,
} from '../promotion-list-flow';
import type { PromotionListDependencies } from '../promotions-dependencies';

/**
 * `promotions.list-admin-promotions`: one page of the admin Promotions super list. A caller without
 * `promotions.promotion.manage` gets the same rows without funding, budget and money.
 */
export class ListAdminPromotions extends UseCase<
  { readonly query?: unknown },
  PromotionListPage,
  PromotionListFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.list-admin-promotions',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_PROMOTION_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionListDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly query?: unknown }) {
    return listPromotionPage(this.deps, context, input);
  }
}

export {
  PROMOTION_EXPORT_COLUMNS,
  PROMOTION_LIST_SORTS,
  PROMOTION_LIST_VIEWS,
  PROMOTION_OWNERS,
} from '../promotion-list-flow';
export type { PromotionListPage, PromotionListRow } from '../promotion-list-flow';
