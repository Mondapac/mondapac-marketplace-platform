import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { LastSettledAt } from '../application/use-cases/last-settled-at.use-case';
import type { SettledCreditOf } from '../application/use-cases/settled-credit-of.use-case';
import type { TakenBackCreditOf } from '../application/use-cases/taken-back-credit-of.use-case';
import type { TakenBackOfGrant } from '../application/use-cases/taken-back-of-grant.use-case';
import type { WalletSettlementFacade } from '../contracts';

/** Passes the caller's `CallContext` unchanged to the use cases, so the gate runs. */
export class WalletSettlementFacadeImplementation implements WalletSettlementFacade {
  constructor(
    private readonly settledCredit: SettledCreditOf,
    private readonly lastSettled: LastSettledAt,
    private readonly takenBackCredit: TakenBackCreditOf,
    private readonly ofGrant: TakenBackOfGrant,
  ) {}

  settled(context: CallContext, settlementId: Id<'WalletCreditSettlement'>) {
    return this.settledCredit.execute(context, { settlementId });
  }

  takenBack(context: CallContext, takeBackId: Id<'WalletCreditSettlement'>) {
    return this.takenBackCredit.execute(context, { takeBackId });
  }

  takenBackOfGrant(context: CallContext, grantJournalId: Id<'WalletJournal'>) {
    return this.ofGrant.execute(context, { grantJournalId });
  }

  lastSettledAt(context: CallContext, customer: Id<'Account'>) {
    return this.lastSettled.execute(context, { customer });
  }
}
