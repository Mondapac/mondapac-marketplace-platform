import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { NOTIFICATIONS_MAIL_TEXT_VIEW } from '../../contracts/permissions';
import type { MailTextDependencies, MailTextFailure } from '../mail-text-editing';
import { listMailTexts, type MailTextListView } from '../mail-text-list-flow';

export {
  MAIL_TEXT_SORTS,
  MAIL_TEXT_TOPICS,
  MAIL_TEXT_VIEWS,
  type MailTextListView,
} from '../mail-text-list-flow';
export type { MailEditability, MailTextListAttention } from '../mail-text-read-flow';

/** `notifications.list-mail-texts`: every email the platform sends, and what became of its text, one page of a view. */
export class ListMailTexts extends UseCase<
  Readonly<Record<string, unknown>>,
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

  protected handle(
    context: CallContext,
    query: Readonly<Record<string, unknown>>,
  ): Promise<Result<MailTextListView, MailTextFailure>> {
    return listMailTexts(this.deps, context, query ?? {});
  }
}
