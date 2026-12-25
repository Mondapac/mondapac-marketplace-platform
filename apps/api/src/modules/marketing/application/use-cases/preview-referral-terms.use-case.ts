import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MARKETING_SELLER_REFERRAL_VIEW } from '../../contracts/permissions';
import type { MarketingFailure } from '../failures';
import type { SellerReferralDependencies } from '../seller-referral-dependencies';
import { previewReferralTerms, type ReferralTermsCost } from '../seller-referral-admin-flow';

export type { ReferralTermsCost };

type Input = { readonly terms?: unknown };

/** `marketing.preview-referral-terms`: what terms can cost at most; it saves nothing. */
export class PreviewReferralTerms extends UseCase<Input, ReferralTermsCost, MarketingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.preview-referral-terms',
    rule: { kind: 'permissions', allOf: [MARKETING_SELLER_REFERRAL_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerReferralDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return Promise.resolve(previewReferralTerms(this.deps, context, input));
  }
}
