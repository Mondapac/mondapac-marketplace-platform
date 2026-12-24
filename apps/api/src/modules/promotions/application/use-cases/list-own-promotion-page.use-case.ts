import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PROMOTIONS_OWN_PROMOTION_MANAGE } from '../../contracts/permissions';
import { listOwnPromotionPage, type OwnPromotionListPage } from '../own-promotion-list-flow';
import type { PromotionListFailure } from '../promotion-list-flow';
import type { PromotionsDependencies } from '../promotions-dependencies';

/** `promotions.list-own-promotion-page`: one page of the seller's own promotions as a super list. */
export class ListOwnPromotionPage extends UseCase<
  { readonly query?: unknown },
  OwnPromotionListPage,
  PromotionListFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.list-own-promotion-page',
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
  ): Promise<Result<OwnPromotionListPage, PromotionListFailure>> {
    return listOwnPromotionPage(this.deps, context, input);
  }
}

export { OWN_PROMOTION_EXPORT_COLUMNS, OWN_PROMOTION_VIEWS } from '../own-promotion-list-flow';
export type { OwnPromotionListPage, OwnPromotionListRow } from '../own-promotion-list-flow';
