import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  checkCampaignBudgets,
  type BudgetCheckDependencies,
  type BudgetCheckReport,
} from '../budget-check-flow';

/** `marketing.check-campaign-budgets`: the worker's check of what running campaigns spent. */
export class CheckCampaignBudgets extends UseCase<void, BudgetCheckReport, never> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.check-campaign-budgets',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: BudgetCheckDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return checkCampaignBudgets(this.deps, context);
  }
}
