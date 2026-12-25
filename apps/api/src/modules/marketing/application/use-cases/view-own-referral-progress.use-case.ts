import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MARKETING_OWN_SELLER_REFERRAL_MANAGE } from '../../contracts/permissions';
import type { MarketingFailure } from '../failures';
import type { SellerReferralDependencies } from '../seller-referral-dependencies';
import { viewOwnReferralProgress, type OwnReferralProgress } from '../seller-referral-flow';

export type { OwnReferralProgress };

/** `marketing.view-own-referral-progress`: how the referral that brought the caller's own shop goes. A new shop is not approved yet. */
export class ViewOwnReferralProgress extends UseCase<
  void,
  OwnReferralProgress | null,
  MarketingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.view-own-referral-progress',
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
    return viewOwnReferralProgress(this.deps, context);
  }
}
