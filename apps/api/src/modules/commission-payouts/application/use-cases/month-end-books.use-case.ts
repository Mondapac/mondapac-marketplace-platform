import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { MonthEndFailure, MonthEndSellerBooks } from '../../contracts/month-end.contract';
import type { MonthEndReader } from '../ports/month-end.reader';

export interface MonthEndDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly reader: MonthEndReader;
}

export interface MonthEndBooksInput {
  readonly from: Temporal.Instant;
  readonly to: Temporal.Instant;
}

/**
 * `commission-payouts.month-end-books` (accounting 3.2): every seller's ledger and payouts of a window, for
 * reporting's month end package. Rule `system`.
 */
export class MonthEndBooksQuery extends UseCase<
  MonthEndBooksInput,
  MonthEndSellerBooks,
  MonthEndFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.month-end-books',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MonthEndDependencies,
  ) {
    super(gate);
  }

  protected handle(
    { market }: CallContext,
    { from, to }: MonthEndBooksInput,
  ): Promise<Result<MonthEndSellerBooks, MonthEndFailure>> {
    if (Temporal.Instant.compare(from, to) >= 0) {
      return Promise.resolve(err({ code: 'validation.failed' }));
    }
    return this.deps.unitOfWork.run<MonthEndSellerBooks, MonthEndFailure>(
      market,
      async () => {
        const books = await this.deps.reader.sellerBooks(market, from, to);
        return books === null ? err({ code: 'too-large' }) : ok(books);
      },
      { readOnly: true },
    );
  }
}
