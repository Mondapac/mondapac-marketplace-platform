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

/** `languages.add-legal-sign-off`: an admin records a lawyer's sign-off of one legal page's translation (design 5.2): the lawyer's name, the date and the approval file (a PDF, at most 5 MiB, malware-scanned when a scanner is configured). The page needs English and every text Reviewed; the sign-off holds the page's English fingerprint, so a change of that English voids it. Audited; refused in acting-as. Rule `permissions [languages.language.manage]` (protected). */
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
