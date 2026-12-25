import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PROMOTIONS_REFERRAL_DECIDE } from '../../contracts/permissions';
import type { PromotionsFailure } from '../failures';
import type { PromotionsDependencies } from '../promotions-dependencies';
import { compareReferralAgain, type ReferralCheckAsked } from '../referral-check-flow';

export type { ReferralCheckAsked };

type Input = { readonly referralId?: unknown };
type Output = ReferralCheckAsked;

/** `promotions.compare-referral-again`: the worker looks at a held referral again. */
export class CompareReferralAgain extends UseCase<Input, Output, PromotionsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.compare-referral-again',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_REFERRAL_DECIDE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input): Promise<Result<Output, PromotionsFailure>> {
    return compareReferralAgain(this.deps, context, input);
  }
}
