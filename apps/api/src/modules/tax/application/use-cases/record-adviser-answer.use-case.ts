import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { TAX_ADVISER_ANSWER_MANAGE } from '../../contracts/permissions';
import {
  recordAdviserAnswer,
  type AdviserDependencies,
  type AdviserFailure,
  type AnswerChanged,
  type AnswerDecisionInput,
} from '../adviser-answer-flow';

/** `tax.record-adviser-answer`: an admin records an answer: protected key, reason and two-step code. */
export class RecordAdviserAnswer extends UseCase<
  AnswerDecisionInput & { readonly replacesId: unknown },
  AnswerChanged,
  AdviserFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'tax.record-adviser-answer',
    rule: { kind: 'permissions', allOf: [TAX_ADVISER_ANSWER_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AdviserDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: AnswerDecisionInput & { readonly replacesId: unknown },
  ) {
    return recordAdviserAnswer(this.deps, context, input);
  }
}
