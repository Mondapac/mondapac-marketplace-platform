import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type {
  ReleasedSales,
  ReleasedSalesFailure,
  ReleasedSalesQuery,
} from '../../contracts/commission-payouts-released-sales.facade';
import type { ReleasedSalesReader } from '../ports/released-sales.reader';

export interface ReleasedSalesDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly releasedSales: ReleasedSalesReader;
  readonly clock: Clock;
}

/**
 * `commission-payouts.released-sales`: what a shop sold in a time and keeps, for marketing's shop
 * referral (PR 3.5). Rule `system`. An amount only.
 */
export class ReleasedSalesOf extends UseCase<
  ReleasedSalesQuery,
  ReleasedSales,
  ReleasedSalesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.released-sales',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ReleasedSalesDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    query: ReleasedSalesQuery,
  ): Promise<Result<ReleasedSales, ReleasedSalesFailure>> {
    if (
      typeof query.sellerId !== 'string' ||
      !parseId(query.sellerId).ok ||
      !/^[A-Z]{3}$/.test(query.currency)
    ) {
      return err({ code: 'validation.failed' });
    }
    const { market } = context;
    return this.deps.unitOfWork.run<ReleasedSales, ReleasedSalesFailure>(
      market,
      async () => ok(await this.deps.releasedSales.read(market, query, this.deps.clock.now())),
      { readOnly: true },
    );
  }
}
