import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { LANGUAGES_LANGUAGE_MANAGE } from '../../contracts/permissions';
import {
  addLegalSignOff,
  type AddLegalSignOffInput,
  type GateDependencies,
  type GateFailure,
  type LegalSignOffView,
} from '../gate-flow';

export type { LegalSignOffView } from '../gate-flow';

/** `languages.add-legal-sign-off`: an admin records the lawyer's sign-off of the Market's legal pages, shown in English only in every language (ADR-0068 decision 7): the lawyer's name, the date and the approval file (a PDF, at most 5 MiB, malware-scanned when a scanner is configured). Every legal page must be published, in the English the admin was shown (`legalVersion`); the sign-off holds each page's English fingerprint, so a change of one of them voids it. Audited; refused in acting-as. Rule `permissions [languages.language.manage]` (protected). */
export class AddLegalSignOff extends UseCase<AddLegalSignOffInput, LegalSignOffView, GateFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.add-legal-sign-off',
    rule: { kind: 'permissions', allOf: [LANGUAGES_LANGUAGE_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: GateDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: AddLegalSignOffInput,
  ): Promise<Result<LegalSignOffView, GateFailure>> {
    return addLegalSignOff(this.deps, context, input ?? {});
  }
}
