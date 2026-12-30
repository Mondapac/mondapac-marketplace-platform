import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_MARKET_COMMISSION_VIEW } from '../../contracts/permissions';
import {
  viewCategoryDifferences,
  type CategoryDifferenceDependencies,
  type CategoryDifferenceFailure,
  type CategoryDifferencesView,
} from '../category-difference-flow';

export type { CategoryDifferencesView };

/** `commission-payouts.view-category-differences`: the commission differences of the categories and their changes (admin). */
export class ViewCategoryDifferences extends UseCase<
  Record<string, never>,
  CategoryDifferencesView,
  CategoryDifferenceFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.view-category-differences',
    rule: { kind: 'permissions', allOf: [COMMISSION_PAYOUTS_MARKET_COMMISSION_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CategoryDifferenceDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return viewCategoryDifferences(this.deps, context);
  }
}
