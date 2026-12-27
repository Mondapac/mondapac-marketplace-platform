import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { TAX_ADVISER_ANSWER_MANAGE } from '../../contracts/permissions';
import {
  withdrawAdviserAnswer,
  type AdviserDependencies,
  type AdviserFailure,
  type AnswerChanged,
  type AnswerDecisionInput,
} from '../adviser-answer-flow';

/** `tax.withdraw-adviser-answer`: an admin closes a topic again: reason and two-step code. */
export class WithdrawAdviserAnswer extends UseCase<
  AnswerDecisionInput,
  AnswerChanged,
  AdviserFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'tax.withdraw-adviser-answer',
    rule: { kind: 'permissions', allOf: [TAX_ADVISER_ANSWER_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AdviserDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: AnswerDecisionInput) {
    return withdrawAdviserAnswer(this.deps, context, input);
  }
}
