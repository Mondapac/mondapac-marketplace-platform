import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { checkSellerReferrals, type ReferralCheckReport } from '../seller-referral-check-flow';
import type { SellerReferralDependencies } from '../seller-referral-dependencies';

/** `marketing.check-seller-referrals`: the worker's check of the shops that shops brought. */
export class CheckSellerReferrals extends UseCase<void, ReferralCheckReport, never> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.check-seller-referrals',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerReferralDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return checkSellerReferrals(this.deps, context);
  }
}
