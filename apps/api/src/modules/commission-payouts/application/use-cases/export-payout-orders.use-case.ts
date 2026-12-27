import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { ExportFile } from '../../../../platform/list-export';
import {
  COMMISSION_PAYOUTS_PAYOUT_VIEW,
  COMMISSION_PAYOUTS_SETTLEMENT_VIEW,
} from '../../contracts/permissions';
import {
  exportPayoutOrders,
  type PayoutOrdersDependencies,
  type PayoutOrdersExportFailure,
} from '../payout-orders-flow';

type Input = Readonly<Record<string, unknown>>;

/** `commission-payouts.export-payout-orders`: an admin downloads the orders of a payout. */
export class ExportPayoutOrders extends UseCase<Input, ExportFile, PayoutOrdersExportFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.export-payout-orders',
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
    return exportPayoutOrders(this.deps, context, 'admin', input);
  }
}
