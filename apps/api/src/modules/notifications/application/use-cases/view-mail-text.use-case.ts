import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { NOTIFICATIONS_MAIL_TEXT_VIEW } from '../../contracts/permissions';
import type { MailTextDependencies, MailTextFailure, MailTextKey } from '../mail-text-editing';
import { viewMailText, type MailTextView } from '../mail-text-read-flow';

export type { MailTextView } from '../mail-text-read-flow';

/** `notifications.view-mail-text`: one email with its default, the text in force and the draft. */
export class ViewMailText extends UseCase<MailTextKey, MailTextView, MailTextFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.view-mail-text',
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
    input: MailTextKey,
  ): Promise<Result<MailTextView, MailTextFailure>> {
    return viewMailText(this.deps, context, input);
  }
}
