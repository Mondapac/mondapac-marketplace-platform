import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { TAX_ADVISER_ANSWER_VIEW } from '../../contracts/permissions';
import {
  downloadAdviserLetter,
  type AdviserDependencies,
  type AdviserFailure,
  type DownloadedLetter,
} from '../adviser-answer-flow';

/** `tax.download-adviser-letter`: an admin opens a letter; audited before the bytes are sent. */
export class DownloadAdviserLetter extends UseCase<
  { readonly letterId: unknown },
  DownloadedLetter,
  AdviserFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'tax.download-adviser-letter',
    rule: { kind: 'permissions', allOf: [TAX_ADVISER_ANSWER_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AdviserDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly letterId: unknown }) {
    return downloadAdviserLetter(this.deps, context, input);
  }
}
