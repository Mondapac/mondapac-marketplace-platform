import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { TAX_ADVISER_ANSWER_MANAGE } from '../../contracts/permissions';
import {
  discardAdviserAnswer,
  type AdviserDependencies,
  type AdviserFailure,
  type AnswerChanged,
  type AnswerInput,
} from '../adviser-answer-flow';

/** `tax.discard-adviser-answer`: an admin discards a prepared answer. */
export class DiscardAdviserAnswer extends UseCase<AnswerInput, AnswerChanged, AdviserFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'tax.discard-adviser-answer',
    rule: { kind: 'permissions', allOf: [TAX_ADVISER_ANSWER_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AdviserDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: AnswerInput) {
    return discardAdviserAnswer(this.deps, context, input);
  }
}
