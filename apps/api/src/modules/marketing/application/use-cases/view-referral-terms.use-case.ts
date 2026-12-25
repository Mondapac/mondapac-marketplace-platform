import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MARKETING_SELLER_REFERRAL_VIEW } from '../../contracts/permissions';
import type { MarketingFailure } from '../failures';
import type { SellerReferralDependencies } from '../seller-referral-dependencies';
import { viewReferralTerms, type ReferralTermsView } from '../seller-referral-admin-flow';

export type { ReferralTermsView };

/** `marketing.view-referral-terms`: the terms of the shop referral program and their history, for admins. */
export class ViewReferralTerms extends UseCase<void, ReferralTermsView, MarketingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.view-referral-terms',
    rule: { kind: 'permissions', allOf: [MARKETING_SELLER_REFERRAL_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerReferralDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return viewReferralTerms(this.deps, context);
  }
}
