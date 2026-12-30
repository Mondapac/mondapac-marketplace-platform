import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PROMOTIONS_REFERRAL_DECIDE } from '../../contracts/permissions';
import type { PromotionsFailure } from '../failures';
import type { PromotionsDependencies } from '../promotions-dependencies';
import { reopenReferral, type ReferralCheckAsked } from '../referral-check-flow';

type Input = {
  readonly referralId?: unknown;
  readonly reason?: unknown;
  readonly ticketRef?: unknown;
};
type Output = ReferralCheckAsked;

/** `promotions.reopen-referral`: an admin opens a refused referral again, once, with a fresh code. */
export class ReopenReferral extends UseCase<Input, Output, PromotionsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.reopen-referral',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_REFERRAL_DECIDE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input): Promise<Result<Output, PromotionsFailure>> {
    return reopenReferral(this.deps, context, input);
  }
}
