import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { MarketingFailure } from '../failures';
import type { SellerReferralDependencies } from '../seller-referral-dependencies';
import { closeRewardsOf } from '../seller-referral-reward-flow';

/** `marketing.close-referral-rewards`: takes back what is left of a closed referral's rewards. */
export class CloseReferralRewards extends UseCase<
  { readonly referralId: string },
  'closed' | 'nothing',
  MarketingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.close-referral-rewards',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerReferralDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly referralId: string }) {
    return closeRewardsOf(this.deps, context, input.referralId);
  }
}
