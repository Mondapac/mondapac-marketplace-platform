import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type {
  OrderDiscountFacts,
  ReportingReadFailure,
} from '../../contracts/ordering-reporting.facade';
import type { OrderDiscountsReader } from '../ports/order-discounts.reader';
import { reportOrderIds } from '../report-seller-order-ids';

export interface OrderDiscountsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly discounts: OrderDiscountsReader;
}

interface Input {
  readonly orderIds: readonly string[];
}

/**
 * `ordering.order-discount-facts` (marketing plan PR 0.8): what the goods discounts of some orders
 * were and how much of them came back with refunds, for reporting's discount uses. Rule `system`.
 * Ids and money only. The request is checked whole before any read.
 */
export class OrderDiscountFactsQuery extends UseCase<
  Input,
  readonly OrderDiscountFacts[],
  ReportingReadFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.order-discount-facts',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OrderDiscountsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: Input,
  ): Promise<Result<readonly OrderDiscountFacts[], ReportingReadFailure>> {
    const ids = reportOrderIds(input?.orderIds);
    if (ids === null) return err({ code: 'validation.failed' });
    if (ids.length === 0) return ok([]);
    return this.deps.unitOfWork.run<readonly OrderDiscountFacts[], ReportingReadFailure>(
      context.market,
      async () => ok(await this.deps.discounts.factsOf(context.market, ids)),
      { readOnly: true },
    );
  }
}
