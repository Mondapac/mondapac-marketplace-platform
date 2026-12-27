import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { ExportFile } from '../../../../platform/list-export';
import { COMMISSION_PAYOUTS_EARNINGS_VIEW } from '../../contracts/permissions';
import {
  payoutStatement,
  type PayoutOrdersDependencies,
  type PayoutOrdersExportFailure,
} from '../payout-orders-flow';

type Input = Readonly<Record<string, unknown>>;

/** `commission-payouts.download-own-payout-statement`: the signed-in seller downloads the statement of its payout. */
export class DownloadOwnPayoutStatement extends UseCase<
  Input,
  ExportFile,
  PayoutOrdersExportFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.download-own-payout-statement',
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
    return payoutStatement(this.deps, context, 'seller', input);
  }
}
