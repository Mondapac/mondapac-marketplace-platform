import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LANGUAGES_LANGUAGE_VIEW } from '../../contracts/permissions';
import {
  readLegalSignOffFile,
  type GateDependencies,
  type GateFailure,
  type SignOffFileView,
} from '../gate-flow';

/** `languages.read-legal-sign-off-file`: the lawyer's approval file of one legal-page sign-off of a language of the Market, for download. Rule `permissions [languages.language.view]`. */
export class ReadLegalSignOffFile extends UseCase<
  { readonly language?: unknown; readonly id?: unknown },
  SignOffFileView,
  GateFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.read-legal-sign-off-file',
    rule: { kind: 'permissions', allOf: [LANGUAGES_LANGUAGE_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: GateDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly language?: unknown; readonly id?: unknown },
  ): Promise<Result<SignOffFileView, GateFailure>> {
    return readLegalSignOffFile(this.deps, context, input ?? {});
  }
}
