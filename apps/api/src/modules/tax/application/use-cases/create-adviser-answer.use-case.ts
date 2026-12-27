import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { TAX_ADVISER_ANSWER_MANAGE } from '../../contracts/permissions';
import {
  createAdviserAnswer,
  type AdviserDependencies,
  type AdviserFailure,
  type AnswerChanged,
} from '../adviser-answer-flow';

/** `tax.create-adviser-answer`: an admin prepares an answer, with or without a letter. It opens nothing. */
export class CreateAdviserAnswer extends UseCase<
  { readonly body: unknown },
  AnswerChanged,
  AdviserFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'tax.create-adviser-answer',
    rule: { kind: 'permissions', allOf: [TAX_ADVISER_ANSWER_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AdviserDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly body: unknown }) {
    return createAdviserAnswer(this.deps, context, input);
  }
}
