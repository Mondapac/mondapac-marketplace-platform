import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { ExportFile } from '../../../../platform/list-export';
import { COMMISSION_PAYOUTS_EARNINGS_VIEW } from '../../contracts/permissions';
import {
  exportPayoutOrders,
  type PayoutOrdersDependencies,
  type PayoutOrdersExportFailure,
} from '../payout-orders-flow';

type Input = Readonly<Record<string, unknown>>;

/** `commission-payouts.export-own-payout-orders`: the signed-in seller downloads the orders of its payout. */
export class ExportOwnPayoutOrders extends UseCase<Input, ExportFile, PayoutOrdersExportFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.export-own-payout-orders',
    rule: { kind: 'permissions', allOf: [COMMISSION_PAYOUTS_EARNINGS_VIEW.key] },
    whenSellerNotApproved: 'allow',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PayoutOrdersDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return exportPayoutOrders(this.deps, context, 'seller', input);
  }
}
