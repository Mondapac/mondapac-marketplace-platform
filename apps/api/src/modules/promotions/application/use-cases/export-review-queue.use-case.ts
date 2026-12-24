import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { ExportFile } from '../../../../platform/list-export';
import { PROMOTIONS_PROMOTION_MANAGE } from '../../contracts/permissions';
import type { PromotionListFailure } from '../promotion-list-flow';
import type { PromotionListDependencies } from '../promotions-dependencies';
import { exportReviewList } from '../review-list-flow';

/** `promotions.export-review-queue`: the review queue as a CSV or XLSX file. */
export class ExportReviewQueue extends UseCase<
  { readonly query?: unknown },
  ExportFile,
  PromotionListFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.export-review-queue',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_PROMOTION_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionListDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly query?: unknown }) {
    return exportReviewList(this.deps, context, input);
  }
}
