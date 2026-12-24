import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { ExportFile } from '../../../../platform/list-export';
import { PROMOTIONS_OWN_PROMOTION_MANAGE } from '../../contracts/permissions';
import { exportOwnPromotionList } from '../own-promotion-list-flow';
import type { PromotionListFailure } from '../promotion-list-flow';
import type { PromotionListDependencies } from '../promotions-dependencies';

/** `promotions.export-own-promotions`: the seller's own promotions as a CSV or XLSX file (at most 10,000). */
export class ExportOwnPromotions extends UseCase<
  { readonly query?: unknown },
  ExportFile,
  PromotionListFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.export-own-promotions',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_OWN_PROMOTION_MANAGE.key] },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionListDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly query?: unknown },
  ): Promise<Result<ExportFile, PromotionListFailure>> {
    return exportOwnPromotionList(this.deps, context, input);
  }
}
