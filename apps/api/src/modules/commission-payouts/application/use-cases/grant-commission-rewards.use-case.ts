import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { CommissionPayoutsDependencies } from '../commission-payouts-dependencies';
import { grantRewards, type RewardFailure } from '../reward-flow';

/** `commission-payouts.grant-commission-rewards` (marketing plan PR 3.6): rule `system`; no route. */
export class GrantCommissionRewards extends UseCase<
  { readonly source?: unknown; readonly grants?: unknown },
  'granted',
  RewardFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.grant-commission-rewards',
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
    input: { readonly source?: unknown; readonly grants?: unknown },
  ) {
    return grantRewards(this.deps, context, input);
  }
}
