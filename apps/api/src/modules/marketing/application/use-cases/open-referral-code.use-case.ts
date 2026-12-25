import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { MarketingFailure } from '../failures';
import type { SellerReferralDependencies } from '../seller-referral-dependencies';
import { openReferralCode, type OpenedReferralCode } from '../seller-referral-flow';

type Input = { readonly code?: unknown };

export type { OpenedReferralCode };

/** `marketing.open-referral-code`: what an invite code offers, for the sign-up page: a public store and the published terms (rule
 * `anonymous`: whoever holds the code may read it). */
export class OpenReferralCode extends UseCase<Input, OpenedReferralCode, MarketingFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'marketing.open-referral-code',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerReferralDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return openReferralCode(this.deps, context, input);
  }
}
