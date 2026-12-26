import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { NOTIFICATIONS_MAIL_TEXT_VIEW } from '../../contracts/permissions';
import type { MailTextDependencies, MailTextFailure } from '../mail-text-editing';
import {
  viewMailTextHistory,
  type HistoryInput,
  type MailTextHistoryView,
} from '../mail-text-read-flow';

export type { MailTextHistoryView } from '../mail-text-read-flow';

/** `notifications.view-mail-text-history`: who changed the text of an email, when, and which words. */
export class ViewMailTextHistory extends UseCase<
  HistoryInput,
  MailTextHistoryView,
  MailTextFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.view-mail-text-history',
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
    input: HistoryInput,
  ): Promise<Result<MailTextHistoryView, MailTextFailure>> {
    return viewMailTextHistory(this.deps, context, input);
  }
}
