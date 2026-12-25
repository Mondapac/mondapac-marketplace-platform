import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { CommissionPayoutsDependencies } from '../commission-payouts-dependencies';
import { settleRewardHolds, type RewardFailure } from '../reward-flow';

/** `commission-payouts.settle-reward-holds`: ordering's sweep says what became of an order. */
export class SettleRewardHolds extends UseCase<
  { readonly orderId?: unknown; readonly outcome?: unknown },
  'released' | 'nothing',
  RewardFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.settle-reward-holds',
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
    input: { readonly orderId?: unknown; readonly outcome?: unknown },
  ) {
    return settleRewardHolds(this.deps, context, input);
  }
}
