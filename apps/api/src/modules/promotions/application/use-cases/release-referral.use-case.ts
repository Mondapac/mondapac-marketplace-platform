import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PROMOTIONS_REFERRAL_DECIDE } from '../../contracts/permissions';
import type { PromotionsFailure } from '../failures';
import type { PromotionsDependencies } from '../promotions-dependencies';
import { requestReferralRelease, type ReferralCheckAsked } from '../referral-check-flow';

type Input = { readonly referralId?: unknown; readonly seenCheckAt?: unknown };
type Output = ReferralCheckAsked;

/** `promotions.release-referral`: an admin wants a held referral rewarded; the worker checks it once
 * more and pays. */
export class ReleaseReferral extends UseCase<Input, Output, PromotionsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.release-referral',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_REFERRAL_DECIDE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input): Promise<Result<Output, PromotionsFailure>> {
    return requestReferralRelease(this.deps, context, input);
  }
}
