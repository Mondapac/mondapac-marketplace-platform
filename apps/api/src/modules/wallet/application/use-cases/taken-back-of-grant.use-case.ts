import { ok, type CallContext, type Id, type Result } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type UseCaseGate,
} from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { CreditSettlementRepository } from '../ports/credit-settlement.repository';

type Input = { readonly grantJournalId: Id<'WalletJournal'> };

interface Dependencies {
  readonly unitOfWork: UnitOfWork;
  readonly settlements: Pick<CreditSettlementRepository, 'takenBack'>;
}

/**
 * `wallet.taken-back-of-grant`: what admins took back so far of the credit one grant gave, in minor
 * units; a request that waits does not count. Rule `system`.
 */
export class TakenBackOfGrant extends UseCase<Input, bigint, AccessDenied> {
  static override readonly access: AccessDeclaration = {
    name: 'wallet.taken-back-of-grant',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: Dependencies,
  ) {
    super(gate);
  }

  protected handle(
    { market }: CallContext,
    { grantJournalId }: Input,
  ): Promise<Result<bigint, AccessDenied>> {
    return this.deps.unitOfWork.run<bigint, AccessDenied>(
      market,
      async () =>
        ok(
          await this.deps.settlements.takenBack(market, { creditRequestId: null, grantJournalId }),
        ),
      { readOnly: true },
    );
  }
}
