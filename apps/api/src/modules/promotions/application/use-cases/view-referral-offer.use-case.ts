import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { PromotionsFailure } from '../failures';
import type { PromotionsDependencies } from '../promotions-dependencies';
import { viewReferralOffer, type ReferralOfferView } from '../referral-flow';

export type { ReferralOfferView };

/**
 * `promotions.view-referral-offer`: what a friend's invite gives a new customer, for the page an
 * invite link opens. Anonymous: the reader has no account yet. Takes no code and says nothing of
 * one; a program in test mode is not told.
 */
export class ViewReferralOffer extends UseCase<
  Record<string, never>,
  ReferralOfferView,
  PromotionsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.view-referral-offer',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<ReferralOfferView, PromotionsFailure>> {
    return viewReferralOffer(this.deps, context);
  }
}
