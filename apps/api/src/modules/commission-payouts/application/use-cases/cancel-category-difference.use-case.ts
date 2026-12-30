import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_MARKET_COMMISSION_MANAGE } from '../../contracts/permissions';
import {
  cancelCategoryDifference,
  type CategoryDifferenceDependencies,
  type CategoryDifferenceFailure,
  type CategoryDifferenceCancelInput,
  type CategoryDifferenceRef,
} from '../category-difference-flow';

/** `commission-payouts.cancel-category-difference`: an admin cancels a waiting one (protected key, bound code). */
export class CancelCategoryDifference extends UseCase<
  CategoryDifferenceCancelInput,
  CategoryDifferenceRef,
  CategoryDifferenceFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.cancel-category-difference',
    rule: { kind: 'permissions', allOf: [COMMISSION_PAYOUTS_MARKET_COMMISSION_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CategoryDifferenceDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: CategoryDifferenceCancelInput) {
    return cancelCategoryDifference(this.deps, context, input);
  }
}
