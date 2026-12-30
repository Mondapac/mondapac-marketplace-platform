import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { MonthEndChecks, MonthEndFailure } from '../../contracts/month-end.contract';
import type { MonthEndDependencies } from './month-end-books.use-case';

export interface MonthEndChecksInput {
  readonly firstDay: string;
  readonly lastDay: string;
}

/** `commission-payouts.month-end-checks` (accounting 3.2): what the money checks say of some days. */
export class MonthEndChecksQuery extends UseCase<
  MonthEndChecksInput,
  MonthEndChecks,
  MonthEndFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.month-end-checks',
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
    input: MonthEndChecksInput,
  ): Promise<Result<MonthEndChecks, MonthEndFailure>> {
    const [firstDay, lastDay] = [input.firstDay, input.lastDay].map((day) =>
      Temporal.PlainDate.from(day),
    ) as [Temporal.PlainDate, Temporal.PlainDate];
    if (Temporal.PlainDate.compare(firstDay, lastDay) > 0) {
      return Promise.resolve(err({ code: 'validation.failed' }));
    }
    return this.deps.unitOfWork.run<MonthEndChecks, MonthEndFailure>(
      market,
      async () => ok(await this.deps.reader.checks(market, firstDay, lastDay)),
      { readOnly: true },
    );
  }
}
