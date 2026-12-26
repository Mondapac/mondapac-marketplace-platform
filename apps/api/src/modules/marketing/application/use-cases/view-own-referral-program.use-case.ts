import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MARKETING_OWN_SELLER_REFERRAL_MANAGE } from '../../contracts/permissions';
import type { MarketingFailure } from '../failures';
import type { SellerReferralDependencies } from '../seller-referral-dependencies';
import { viewOwnReferralProgram } from '../seller-referral-flow';

export interface OwnReferralProgram {
  readonly shown: boolean;
}

/** `marketing.view-own-referral-program`: whether the shop has anything to see of the referrals (PR 3.8). */
export class ViewOwnReferralProgram extends UseCase<void, OwnReferralProgram, MarketingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.view-own-referral-program',
    rule: { kind: 'permissions', allOf: [MARKETING_OWN_SELLER_REFERRAL_MANAGE.key] },
    whenSellerNotApproved: 'allow',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerReferralDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return viewOwnReferralProgram(this.deps, context);
  }
}
