import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { CreditMonth, CreditMonthFailure } from '../../contracts/month-end.contract';
import type { CreditMonthReader } from '../ports/month-end.reader';

export interface CreditMonthInput {
  readonly from: Temporal.Instant;
  readonly to: Temporal.Instant;
  readonly zone: string;
}

/**
 * `wallet.credit-month` (accounting 3.2): what is owed to buyers as store credit at the two ends of a window
 * and what happened in between, for reporting's month end package. Rule `system`.
 */
export class CreditMonthQuery extends UseCase<CreditMonthInput, CreditMonth, CreditMonthFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'wallet.credit-month',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: {
      readonly unitOfWork: UnitOfWork;
      readonly reader: CreditMonthReader;
    },
  ) {
    super(gate);
  }

  protected handle(
    { market }: CallContext,
    { from, to, zone }: CreditMonthInput,
  ): Promise<Result<CreditMonth, CreditMonthFailure>> {
    if (Temporal.Instant.compare(from, to) >= 0) {
      return Promise.resolve(err({ code: 'validation.failed' }));
    }
    return this.deps.unitOfWork.run<CreditMonth, CreditMonthFailure>(
      market,
      async () => ok(await this.deps.reader.creditMonth(market, from, to, zone)),
      { readOnly: true },
    );
  }
}
