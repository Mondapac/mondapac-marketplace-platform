import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_MARKET_COMMISSION_MANAGE } from '../../contracts/permissions';
import {
  previewCategoryDifference,
  type CategoryDifferenceDependencies,
  type CategoryDifferenceFailure,
  type CategoryDifferenceChangeInput,
  type CategoryDifferencePreview,
} from '../category-difference-flow';

export type { CategoryDifferencePreview };

/** `commission-payouts.preview-category-difference`: what a difference would do; stores nothing (protected key). */
export class PreviewCategoryDifference extends UseCase<
  CategoryDifferenceChangeInput,
  CategoryDifferencePreview,
  CategoryDifferenceFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.preview-category-difference',
    rule: { kind: 'permissions', allOf: [COMMISSION_PAYOUTS_MARKET_COMMISSION_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CategoryDifferenceDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: CategoryDifferenceChangeInput) {
    return previewCategoryDifference(this.deps, context, input);
  }
}
