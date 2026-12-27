import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { LastSettledAt } from '../application/use-cases/last-settled-at.use-case';
import type { SettledCreditOf } from '../application/use-cases/settled-credit-of.use-case';
import type { WalletSettlementFacade } from '../contracts';

/** Passes the caller's `CallContext` unchanged to the use cases, so the gate runs. */
export class WalletSettlementFacadeImplementation implements WalletSettlementFacade {
  constructor(
    private readonly settledCredit: SettledCreditOf,
    private readonly lastSettled: LastSettledAt,
  ) {}

  settled(context: CallContext, settlementId: Id<'WalletCreditSettlement'>) {
    return this.settledCredit.execute(context, { settlementId });
  }

  lastSettledAt(context: CallContext, customer: Id<'Account'>) {
    return this.lastSettled.execute(context, { customer });
  }
}
