import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { NOTIFICATIONS_AUTOMATIC_MAIL_VIEW } from '../../contracts/permissions';
import {
  viewAutomaticMails,
  type AutomaticMailAdminDependencies,
  type AutomaticMailAdminFailure,
  type AutomaticMailsView,
} from '../automatic-mail-switch-flow';

export type { AutomaticMailsView, AutomaticMailTimesView } from '../automatic-mail-switch-flow';

type Input = Record<string, never>;

/** `notifications.view-automatic-mails`: the automatic emails, their switches and counts. */
export class ViewAutomaticMails extends UseCase<
  Input,
  AutomaticMailsView,
  AutomaticMailAdminFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.view-automatic-mails',
    rule: { kind: 'permissions', allOf: [NOTIFICATIONS_AUTOMATIC_MAIL_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AutomaticMailAdminDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
  ): Promise<Result<AutomaticMailsView, AutomaticMailAdminFailure>> {
    return viewAutomaticMails(this.deps, context);
  }
}
