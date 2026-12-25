import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { CommissionPayoutsDependencies } from '../commission-payouts-dependencies';
import { closeRewardSource, type RewardFailure } from '../reward-flow';

/** `commission-payouts.close-commission-rewards` (marketing plan PR 3.6): rule `system`; no route. */
export class CloseCommissionRewards extends UseCase<
  { readonly source?: unknown; readonly reason?: unknown },
  'closed',
  RewardFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.close-commission-rewards',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CommissionPayoutsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly source?: unknown; readonly reason?: unknown },
  ) {
    return closeRewardSource(this.deps, context, input);
  }
}
