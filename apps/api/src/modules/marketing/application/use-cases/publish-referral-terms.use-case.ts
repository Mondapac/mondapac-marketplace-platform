import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { MARKETING_SELLER_REFERRAL_MANAGE } from '../../contracts/permissions';
import type { PublishedReferralTerms } from '../../domain/seller-referral';
import type { MarketingFailure } from '../failures';
import type { SellerReferralDependencies } from '../seller-referral-dependencies';
import { publishReferralTerms } from '../seller-referral-admin-flow';

type Input = { readonly expectedVersion?: unknown; readonly terms?: unknown };

/** `marketing.publish-referral-terms`: publishes new terms for shops that join from now on; always needs a fresh two-step code. */
export class PublishReferralTerms extends UseCase<Input, PublishedReferralTerms, MarketingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.publish-referral-terms',
    rule: { kind: 'permissions', allOf: [MARKETING_SELLER_REFERRAL_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerReferralDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return publishReferralTerms(this.deps, context, input);
  }
}
