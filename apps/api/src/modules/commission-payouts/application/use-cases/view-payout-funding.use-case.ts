import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  COMMISSION_PAYOUTS_PAYOUT_VIEW,
  COMMISSION_PAYOUTS_SETTLEMENT_VIEW,
} from '../../contracts/permissions';
import type { PayoutFailure } from '../payout-admin-flow';
import type { PayoutDependencies } from '../payout-dependencies';
import { viewPayoutFunding, type PayoutFundingView } from '../payout-funding';

export type { PayoutFundingView };

/**
 * `commission-payouts.view-payout-funding`: what the last payout run found about the platform's
 * Stripe balance. The balance is the platform's own money, so seeing payouts is not enough.
 */
export class ViewPayoutFunding extends UseCase<void, PayoutFundingView | null, PayoutFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.view-payout-funding',
    rule: {
      kind: 'permissions',
      allOf: [COMMISSION_PAYOUTS_PAYOUT_VIEW.key, COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key],
    },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PayoutDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return viewPayoutFunding(this.deps, context);
  }
}
