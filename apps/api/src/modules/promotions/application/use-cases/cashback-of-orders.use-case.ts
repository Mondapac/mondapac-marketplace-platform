import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type {
  CreditReportFailure,
  CreditReportRow,
} from '../../contracts/promotions-reporting.facade';
import {
  cashbackOfOrders,
  type CreditReportDependencies,
  type CashbackOfOrdersInput,
} from '../credit-report-flow';

/**
 * `promotions.cashback-of-orders` (Net revenue PR 1.2): the cashback of some orders, for
 * reporting's worker. Rule `system`. Ids, codes and money only.
 */
export class CashbackOfOrdersQuery extends UseCase<
  CashbackOfOrdersInput,
  readonly CreditReportRow[],
  CreditReportFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.cashback-of-orders',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CreditReportDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: CashbackOfOrdersInput,
  ): Promise<Result<readonly CreditReportRow[], CreditReportFailure>> {
    return cashbackOfOrders(this.deps, context, input);
  }
}
