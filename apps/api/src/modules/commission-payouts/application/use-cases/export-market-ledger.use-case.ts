import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { ExportFile } from '../../../../platform/list-export';
import { COMMISSION_PAYOUTS_SETTLEMENT_VIEW } from '../../contracts/permissions';
import {
  exportMarketLedger,
  type MarketLedgerDependencies,
  type MarketLedgerExportFailure,
} from '../market-ledger-flow';

type Input = Readonly<Record<string, unknown>>;

/** `commission-payouts.export-market-ledger`: an admin downloads ledger rows of any sellers of the Market. */
export class ExportMarketLedger extends UseCase<Input, ExportFile, MarketLedgerExportFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.export-market-ledger',
    rule: { kind: 'permissions', allOf: [COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MarketLedgerDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return exportMarketLedger(this.deps, context, input);
  }
}
