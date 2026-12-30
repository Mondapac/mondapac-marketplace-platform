import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_MARKET_COMMISSION_MANAGE } from '../../contracts/permissions';
import {
  scheduleCategoryDifference,
  type CategoryDifferenceDependencies,
  type CategoryDifferenceFailure,
  type CategoryDifferenceScheduleInput,
  type CategoryDifferenceRef,
} from '../category-difference-flow';

/** `commission-payouts.schedule-category-difference`: an admin schedules a difference (protected key, bound code). */
export class ScheduleCategoryDifference extends UseCase<
  CategoryDifferenceScheduleInput,
  CategoryDifferenceRef,
  CategoryDifferenceFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.schedule-category-difference',
    rule: { kind: 'permissions', allOf: [COMMISSION_PAYOUTS_MARKET_COMMISSION_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CategoryDifferenceDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: CategoryDifferenceScheduleInput) {
    return scheduleCategoryDifference(this.deps, context, input);
  }
}
