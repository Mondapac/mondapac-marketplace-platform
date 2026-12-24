import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { ExportFile } from '../../../../platform/list-export';
import { PROMOTIONS_PROMOTION_VIEW } from '../../contracts/permissions';
import { exportPromotionList, type PromotionListFailure } from '../promotion-list-flow';
import type { PromotionListDependencies } from '../promotions-dependencies';

/**
 * `promotions.export-admin-promotions`: the admin Promotions list as a CSV or XLSX file, the chosen
 * rows or what the tab and filters match (at most 10,000). Same key as the list.
 */
export class ExportAdminPromotions extends UseCase<
  { readonly query?: unknown },
  ExportFile,
  PromotionListFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.export-admin-promotions',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_PROMOTION_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionListDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly query?: unknown }) {
    return exportPromotionList(this.deps, context, input);
  }
}
