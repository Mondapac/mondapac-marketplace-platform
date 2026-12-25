import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MARKETING_SELLER_REFERRAL_VIEW } from '../../contracts/permissions';
import type { MarketingFailure } from '../failures';
import type { SellerReferralDependencies } from '../seller-referral-dependencies';
import { viewSellerReferral, type ReferralDetails } from '../seller-referral-admin-flow';

type Input = { readonly referralId?: unknown };

export type { ReferralDetails };

/** `marketing.view-seller-referral`: one referral with the terms of the day it joined, for admins. */
export class ViewSellerReferral extends UseCase<Input, ReferralDetails, MarketingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.view-seller-referral',
    rule: { kind: 'permissions', allOf: [MARKETING_SELLER_REFERRAL_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerReferralDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return viewSellerReferral(this.deps, context, input);
  }
}
