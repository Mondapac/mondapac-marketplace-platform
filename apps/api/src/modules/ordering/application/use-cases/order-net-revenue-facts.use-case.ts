import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import {
  type OrderNetRevenueFacts,
  type ReportingReadFailure,
} from '../../contracts/ordering-reporting.facade';
import type { NetRevenueReader } from '../ports/net-revenue.reader';
import { reportOrderIds } from '../report-seller-order-ids';

export interface OrderNetRevenueFactsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly netRevenue: NetRevenueReader;
}

interface Input {
  readonly orderIds: readonly string[];
}

/**
 * `ordering.order-net-revenue-facts`: the platform's share of the goods discounts, the succeeded
 * refunds with who bears them, and what the seller ledger already holds, of some paid orders, for
 * reporting's net revenue. Rule `system`. Ids and money only. The request is checked whole before
 * any read.
 */
export class OrderNetRevenueFactsQuery extends UseCase<
  Input,
  readonly OrderNetRevenueFacts[],
  ReportingReadFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.order-net-revenue-facts',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OrderNetRevenueFactsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: Input,
  ): Promise<Result<readonly OrderNetRevenueFacts[], ReportingReadFailure>> {
    const ids = reportOrderIds(input?.orderIds);
    if (ids === null) return err({ code: 'validation.failed' });
    if (ids.length === 0) return ok([]);
    return this.deps.unitOfWork.run<readonly OrderNetRevenueFacts[], ReportingReadFailure>(
      context.market,
      async () => ok(await this.deps.netRevenue.factsOf(context.market, ids)),
      { readOnly: true },
    );
  }
}
