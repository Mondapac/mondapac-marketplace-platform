import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MARKETING_OWN_SELLER_REFERRAL_MANAGE } from '../../contracts/permissions';
import type { MarketingFailure } from '../failures';
import type { SellerReferralDependencies } from '../seller-referral-dependencies';
import { viewOwnReferrals, type OwnReferrals } from '../seller-referral-flow';

export type { OwnReferrals };

/** `marketing.view-own-referrals`: the shop's invite code, the terms, and how its referrals go without naming a shop. */
export class ViewOwnReferrals extends UseCase<void, OwnReferrals, MarketingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.view-own-referrals',
    rule: { kind: 'permissions', allOf: [MARKETING_OWN_SELLER_REFERRAL_MANAGE.key] },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerReferralDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return viewOwnReferrals(this.deps, context);
  }
}
