import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { NOTIFICATIONS_MAIL_TEXT_VIEW } from '../../contracts/permissions';
import type { MailTextDependencies, MailTextFailure } from '../mail-text-editing';
import { listMailTexts, type MailTextListView } from '../mail-text-read-flow';

export type { MailEditability, MailTextListView } from '../mail-text-read-flow';

/** `notifications.list-mail-texts`: every email the platform sends, and what became of its text. */
export class ListMailTexts extends UseCase<
  Record<string, never>,
  MailTextListView,
  MailTextFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.list-mail-texts',
    rule: { kind: 'permissions', allOf: [NOTIFICATIONS_MAIL_TEXT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MailTextDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<MailTextListView, MailTextFailure>> {
    return listMailTexts(this.deps, context);
  }
}
