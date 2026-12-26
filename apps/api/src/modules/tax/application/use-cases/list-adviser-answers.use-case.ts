import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { TAX_ADVISER_ANSWER_VIEW } from '../../contracts/permissions';
import {
  listAdviserAnswers,
  type AdviserAnswersView,
  type AdviserDependencies,
  type AdviserFailure,
} from '../adviser-answer-flow';

export type { AdviserAnswersView, AnswerStep, AnswerView } from '../adviser-answer-flow';

/** `tax.list-adviser-answers`: an admin reads every topic with the answers of the tax adviser. */
export class ListAdviserAnswers extends UseCase<
  Record<string, never>,
  AdviserAnswersView,
  AdviserFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'tax.list-adviser-answers',
    rule: { kind: 'permissions', allOf: [TAX_ADVISER_ANSWER_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AdviserDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return listAdviserAnswers(this.deps, context);
  }
}
