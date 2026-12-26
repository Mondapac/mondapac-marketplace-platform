import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { NOTIFICATIONS_MAIL_TEXT_VIEW } from '../../contracts/permissions';
import type { MailTextDependencies, MailTextFailure } from '../mail-text-editing';
import { findMailText, type FindMailTextInput, type MailTextName } from '../mail-text-read-flow';

export type { MailTextName } from '../mail-text-read-flow';

/** `notifications.find-mail-text`: which email a stored text is of, for the links that know only its id. */
export class FindMailText extends UseCase<FindMailTextInput, MailTextName, MailTextFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.find-mail-text',
    rule: { kind: 'permissions', allOf: [NOTIFICATIONS_MAIL_TEXT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MailTextDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: FindMailTextInput,
  ): Promise<Result<MailTextName, MailTextFailure>> {
    return findMailText(this.deps, context, input);
  }
}
