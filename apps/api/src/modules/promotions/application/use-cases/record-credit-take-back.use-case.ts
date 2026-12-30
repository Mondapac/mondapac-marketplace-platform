import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { recordTakeBack, type ClawbackOutcome, type TakeBackInput } from '../clawback-flow';
import type { CreditFlowFailure } from '../credit-flow';
import type { PromotionsDependencies } from '../promotions-dependencies';

/**
 * `promotions.record-credit-take-back`: the handler of `wallet.credit-taken-back.v1`. When an admin took
 * back cashback or an invite reward, it is written on the credit, and the seller gets back what the
 * take-back took of a cashback the seller paid (rule `system`). Idempotent per take-back; a refusal
 * throws in the subscriber, so the delivery is retried and dead-lettered with an alert after its last
 * attempt.
 */
export class RecordCreditTakeBack extends UseCase<
  TakeBackInput,
  { readonly outcome: ClawbackOutcome },
  CreditFlowFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.record-credit-take-back',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: TakeBackInput,
  ): Promise<Result<{ readonly outcome: ClawbackOutcome }, CreditFlowFailure>> {
    return recordTakeBack(this.deps, context, input);
  }
}
