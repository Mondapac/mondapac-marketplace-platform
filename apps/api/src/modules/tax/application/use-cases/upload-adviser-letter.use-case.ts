import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { DocumentRefusal } from '../../../../platform/documents/document';
import { TAX_ADVISER_ANSWER_MANAGE } from '../../contracts/permissions';
import {
  uploadAdviserLetter,
  type AdviserDependencies,
  type AdviserFailure,
  type UploadedLetter,
} from '../adviser-answer-flow';

/** `tax.upload-adviser-letter`: an admin uploads a letter for an answer it is about to prepare. */
export class UploadAdviserLetter extends UseCase<
  { readonly bytes: unknown },
  UploadedLetter,
  AdviserFailure | DocumentRefusal
> {
  static override readonly access: AccessDeclaration = {
    name: 'tax.upload-adviser-letter',
    rule: { kind: 'permissions', allOf: [TAX_ADVISER_ANSWER_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AdviserDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly bytes: unknown }) {
    return uploadAdviserLetter(this.deps, context, input);
  }
}
