import { money, ok, type CallContext, type Id, type Result } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type UseCaseGate,
} from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { TakenBackCreditView } from '../../contracts/wallet-settlement.facade';
import type { CreditSettlementRepository } from '../ports/credit-settlement.repository';
import type { WalletRepository } from '../ports/wallet.repository';
import { takeBackKeyOf } from '../take-back-ledger';

type Input = { readonly takeBackId: Id<'WalletCreditSettlement'> };

interface Dependencies {
  readonly unitOfWork: UnitOfWork;
  readonly settlements: Pick<CreditSettlementRepository, 'find'>;
  readonly wallet: Pick<WalletRepository, 'findJournal' | 'readBalance'>;
}

/**
 * `wallet.taken-back-credit-of`: one take-back that was carried out, for the email to the customer and
 * for the promotion that gave the credit. Rule `system`.
 */
export class TakenBackCreditOf extends UseCase<Input, TakenBackCreditView | null, AccessDenied> {
  static override readonly access: AccessDeclaration = {
    name: 'wallet.taken-back-credit-of',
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
    { takeBackId }: Input,
  ): Promise<Result<TakenBackCreditView | null, AccessDenied>> {
    const { market } = context;
    return this.deps.unitOfWork.run<TakenBackCreditView | null, AccessDenied>(
      market,
      async () => {
        const row = await this.deps.settlements.find(market, takeBackId);
        if (row === null || row.kind !== 'take-back') return ok(null);
        if (row.status !== 'settled' && row.status !== 'approved') return ok(null);
        const journal = await this.deps.wallet.findJournal(market, takeBackKeyOf(row.id));
        const balance = await this.deps.wallet.readBalance(market, row.walletAccountId);
        // The database keeps the row and its journal together; a wallet always has its balance.
        if (journal === null || balance === null) throw new Error('wallet.take-back: no journal');
        return ok({
          customerAccountId: row.customerAccountId,
          amount: money(row.promoMinor, row.currency),
          available: money(balance.availableMinor, row.currency),
          grantJournalId: row.grantJournalId,
          journalId: journal.id,
        });
      },
      { readOnly: true },
    );
  }
}
