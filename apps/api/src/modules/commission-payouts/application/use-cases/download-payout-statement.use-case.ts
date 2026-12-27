import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { ExportFile } from '../../../../platform/list-export';
import {
  COMMISSION_PAYOUTS_PAYOUT_VIEW,
  COMMISSION_PAYOUTS_SETTLEMENT_VIEW,
} from '../../contracts/permissions';
import {
  payoutStatement,
  type PayoutOrdersDependencies,
  type PayoutOrdersExportFailure,
} from '../payout-orders-flow';

type Input = Readonly<Record<string, unknown>>;

/** `commission-payouts.download-payout-statement`: an admin downloads the statement of a payout. */
export class DownloadPayoutStatement extends UseCase<Input, ExportFile, PayoutOrdersExportFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.download-payout-statement',
    // The commission, its rate and the refunds are the seller's ledger.
    rule: {
      kind: 'permissions',
      allOf: [COMMISSION_PAYOUTS_PAYOUT_VIEW.key, COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key],
    },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PayoutOrdersDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return payoutStatement(this.deps, context, 'admin', input);
  }
}
