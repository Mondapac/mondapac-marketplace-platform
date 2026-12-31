import { err } from '@mondapac/shared-kernel';
import type { CallContext, Temporal } from '@mondapac/shared-kernel';
import {
  isPlatformAdminActor,
  UseCase,
  type AccessDeclaration,
  type PermissionKey,
  type UseCaseGate,
} from '../../../../platform/authz';
import type {
  AccountFeeTotal,
  PaymentsReportFailure,
} from '../../contracts/payments-reporting.facade';
import { accountFeeTotal, type AccountFeeDependencies } from '../account-fee-flow';

/**
 * The key of commission-payouts that opens Mondapac's own money figures. Written out: that module
 * imports this one, so its contract cannot be imported here.
 */
const SETTLEMENT_VIEW_KEY = 'commission-payouts.settlement.view' as PermissionKey;

/**
 * `payments.account-fee-total`: what Stripe's own bills of a period cost, for the net revenue
 * breakdown of `reporting`. Only a platform admin acting as themselves; stored rows only.
 */
export class AccountFeeTotalQuery extends UseCase<
  { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
  AccountFeeTotal,
  PaymentsReportFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'payments.account-fee-total',
    rule: { kind: 'permissions', allOf: [SETTLEMENT_VIEW_KEY] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AccountFeeDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    window: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
  ) {
    if (!isPlatformAdminActor(context.actor)) {
      return Promise.resolve(err({ code: 'access.denied' as const }));
    }
    return accountFeeTotal(this.deps, context, window);
  }
}
