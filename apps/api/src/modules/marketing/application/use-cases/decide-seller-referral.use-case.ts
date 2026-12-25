import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MARKETING_SELLER_REFERRAL_MANAGE } from '../../contracts/permissions';
import type { MarketingFailure } from '../failures';
import type { SellerReferralDependencies } from '../seller-referral-dependencies';
import {
  decideSellerReferral,
  type ReferralDetails,
  type DecideReferralInput,
} from '../seller-referral-admin-flow';

/** `marketing.decide-seller-referral`: an admin approves a held referral, or closes an open one with a reason. */
export class DecideSellerReferral extends UseCase<
  DecideReferralInput,
  ReferralDetails,
  MarketingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.decide-seller-referral',
    rule: { kind: 'permissions', allOf: [MARKETING_SELLER_REFERRAL_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerReferralDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: DecideReferralInput) {
    return decideSellerReferral(this.deps, context, input);
  }
}
