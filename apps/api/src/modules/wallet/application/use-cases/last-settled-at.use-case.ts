import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type UseCaseGate,
} from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { CreditSettlementRepository } from '../ports/credit-settlement.repository';

type Input = { readonly customer: Id<'Account'> };

interface Dependencies {
  readonly unitOfWork: UnitOfWork;
  readonly settlements: CreditSettlementRepository;
}

/**
 * `wallet.last-settled-at`: when a customer's credit was last settled, for the deletion of the account: the
 * email about it goes out first. Rule `system`.
 */
export class LastSettledAt extends UseCase<Input, Temporal.Instant | null, AccessDenied> {
  static override readonly access: AccessDeclaration = {
    name: 'wallet.last-settled-at',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: Dependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    { customer }: Input,
  ): Promise<Result<Temporal.Instant | null, AccessDenied>> {
    return this.deps.unitOfWork.run<Temporal.Instant | null, AccessDenied>(
      context.market,
      async () => ok(await this.deps.settlements.lastSettledAt(context.market, customer)),
      { readOnly: true },
    );
  }
}
