import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { PromotionsFailure } from '../failures';
import {
  viewRewardHistory,
  type RewardHistory,
  type RewardHistoryDependencies,
  type RewardHistoryInput,
} from '../reward-history-flow';

export type { RewardHistory };

/**
 * `promotions.view-reward-history`: the coupons the signed-in customer used and what came to and left
 * their store credit, newest first. Rule `own-resources` (customers only, never acting as one).
 */
export class ViewRewardHistory extends UseCase<
  RewardHistoryInput,
  RewardHistory,
  PromotionsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.view-reward-history',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: RewardHistoryDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: RewardHistoryInput) {
    return viewRewardHistory(this.deps, context, input);
  }
}
