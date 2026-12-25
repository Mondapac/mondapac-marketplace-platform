import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type {
  CommissionRewardsRequest,
  HeldCommissionRewards,
} from '../../contracts/commission-payouts-rewards.facade';
import type { CommissionPayoutsDependencies } from '../commission-payouts-dependencies';
import { holdRewards, type RewardFailure } from '../reward-flow';

/**
 * `commission-payouts.hold-commission-rewards`: checkout holds the rewards the order's quote counted
 * with, in the signed-in customer's context as `commission-rates`. The answer is never sent to them.
 */
export class HoldCommissionRewards extends UseCase<
  CommissionRewardsRequest,
  HeldCommissionRewards,
  RewardFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.hold-commission-rewards',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CommissionPayoutsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: CommissionRewardsRequest) {
    return holdRewards(this.deps, context, input);
  }
}
