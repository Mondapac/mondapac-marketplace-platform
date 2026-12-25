import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MARKETING_OWN_SELLER_REFERRAL_MANAGE } from '../../contracts/permissions';
import type { MarketingFailure } from '../failures';
import type { SellerReferralDependencies } from '../seller-referral-dependencies';
import { joinByReferralCode, type OwnReferralProgress } from '../seller-referral-flow';

type Input = { readonly code?: unknown; readonly termsVersion?: unknown };

/** `marketing.join-by-referral-code`: the caller's new shop names the shop that brought it, before its first approval. Audited. */
export class JoinByReferralCode extends UseCase<Input, OwnReferralProgress, MarketingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.join-by-referral-code',
    rule: { kind: 'permissions', allOf: [MARKETING_OWN_SELLER_REFERRAL_MANAGE.key] },
    whenSellerNotApproved: 'allow',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerReferralDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return joinByReferralCode(this.deps, context, input);
  }
}
