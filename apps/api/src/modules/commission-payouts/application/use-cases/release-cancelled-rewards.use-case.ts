import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import type { CommissionPayoutsDependencies } from '../commission-payouts-dependencies';
import { releaseCancelledRewards, type RewardFailure } from '../reward-flow';

/**
 * `commission-payouts.release-cancelled-rewards`: the handler of `ordering.order-cancelled.v1` (rule
 * `system`). What the cancelled order held goes back to the rewards.
 */
export class ReleaseCancelledRewards extends UseCase<
  { readonly delivery: EventDelivery; readonly orderId: string },
  'released' | 'nothing',
  RewardFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.release-cancelled-rewards',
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
    input: { readonly delivery: EventDelivery; readonly orderId: string },
  ) {
    return releaseCancelledRewards(this.deps, context, input);
  }
}
