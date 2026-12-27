import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_SETTLEMENT_VIEW } from '../../contracts/permissions';
import {
  listMarketLedger,
  type MarketLedgerDependencies,
  type MarketLedgerFailure,
  type MarketLedgerPage,
} from '../market-ledger-flow';

export type { MarketLedgerPage };

type Input = Readonly<Record<string, unknown>>;

/** `commission-payouts.view-market-ledger`: an admin reads the ledger rows of every seller of the Market. */
export class ViewMarketLedger extends UseCase<Input, MarketLedgerPage, MarketLedgerFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.view-market-ledger',
    rule: { kind: 'permissions', allOf: [COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MarketLedgerDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return listMarketLedger(this.deps, context, input);
  }
}
