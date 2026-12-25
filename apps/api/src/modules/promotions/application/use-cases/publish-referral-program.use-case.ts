import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { ReferralTermsRecord } from '../../domain/referral-terms';
import { PROMOTIONS_REFERRAL_PROGRAM_PUBLISH } from '../../contracts/permissions';
import type { PromotionsFailure } from '../failures';
import type { PromotionsDependencies } from '../promotions-dependencies';
import { publishReferralProgram } from '../referral-program-flow';

type Input = unknown;
type Output = ReferralTermsRecord;

/** `promotions.publish-referral-program`: the next version of the buyer referral reward, with a
 * fresh two-step code spent in the unit that writes it. */
export class PublishReferralProgram extends UseCase<Input, Output, PromotionsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.publish-referral-program',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_REFERRAL_PROGRAM_PUBLISH.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input): Promise<Result<Output, PromotionsFailure>> {
    return publishReferralProgram(this.deps, context, input);
  }
}
