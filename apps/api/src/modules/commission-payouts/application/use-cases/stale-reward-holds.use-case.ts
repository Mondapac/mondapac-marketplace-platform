import type { CallContext, Id } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { CommissionPayoutsDependencies } from '../commission-payouts-dependencies';
import { staleRewardHolds, type RewardFailure } from '../reward-flow';

/** `commission-payouts.stale-reward-holds`: ordering's sweep asks which orders still hold rewards. */
export class StaleRewardHolds extends UseCase<
  { readonly before?: unknown; readonly limit?: unknown; readonly after?: unknown },
  readonly Id<'Order'>[],
  RewardFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.stale-reward-holds',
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
    input: { readonly before?: unknown; readonly limit?: unknown; readonly after?: unknown },
  ) {
    return staleRewardHolds(this.deps, context, input);
  }
}
