import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import {
  MAX_REPORT_FACTS,
  type DeliveryReportFacts,
  type ReportingReadFailure,
} from '../../contracts/ordering-reporting.facade';
import type { DeliveryReportReader } from '../ports/delivery-report.reader';

export interface DeliveryReportFactsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly deliveries: DeliveryReportReader;
}

interface Input {
  readonly sellerOrderIds: readonly string[];
}

/**
 * `ordering.delivery-report-facts`: the delivery price, discount, refunds, quote, margin and stage
 * of some seller orders, for reporting's delivery cost report. Rule `system`. Ids and money only.
 * The request is checked whole before any read.
 */
export class DeliveryReportFactsQuery extends UseCase<
  Input,
  readonly DeliveryReportFacts[],
  ReportingReadFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.delivery-report-facts',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DeliveryReportFactsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: Input,
  ): Promise<Result<readonly DeliveryReportFacts[], ReportingReadFailure>> {
    const asked: unknown = input?.sellerOrderIds;
    if (!Array.isArray(asked) || asked.length > MAX_REPORT_FACTS) {
      return err({ code: 'validation.failed' });
    }
    const ids = new Set<Id<'SellerOrder'>>();
    for (const value of asked as readonly unknown[]) {
      const id = parseId<'SellerOrder'>(typeof value === 'string' ? value : '');
      if (!id.ok) return err({ code: 'validation.failed' });
      ids.add(id.value);
    }
    if (ids.size === 0) return ok([]);
    return this.deps.unitOfWork.run<readonly DeliveryReportFacts[], ReportingReadFailure>(
      context.market,
      async () => ok(await this.deps.deliveries.factsOf(context.market, [...ids])),
      { readOnly: true },
    );
  }
}
