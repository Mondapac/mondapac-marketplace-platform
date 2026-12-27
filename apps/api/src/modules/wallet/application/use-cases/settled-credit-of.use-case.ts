import { money, ok, type CallContext, type Id, type Result } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type UseCaseGate,
} from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { SettledCreditView } from '../../contracts/wallet-settlement.facade';
import type { CreditSettlementRepository } from '../ports/credit-settlement.repository';

type Input = { readonly settlementId: Id<'WalletCreditSettlement'> };

interface Dependencies {
  readonly unitOfWork: UnitOfWork;
  readonly settlements: CreditSettlementRepository;
}

/**
 * `wallet.settled-credit-of`: what was settled, for the email to the customer. Rule `system`.
 */
export class SettledCreditOf extends UseCase<Input, SettledCreditView | null, AccessDenied> {
  static override readonly access: AccessDeclaration = {
    name: 'wallet.settled-credit-of',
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
    { settlementId }: Input,
  ): Promise<Result<SettledCreditView | null, AccessDenied>> {
    return this.deps.unitOfWork.run<SettledCreditView | null, AccessDenied>(
      context.market,
      async () => {
        const row = await this.deps.settlements.findSettled(context.market, settlementId);
        if (row === null) return ok(null);
        const part = (minor: bigint) => (minor === 0n ? null : money(minor, row.currency));
        return ok({
          customerAccountId: row.customerAccountId,
          promo: part(row.promoMinor),
          refund: part(row.refundMinor),
          refundOutcome: row.refundOutcome,
        });
      },
      { readOnly: true },
    );
  }
}
