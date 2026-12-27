import { err } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { NOTIFICATIONS_AUTOMATIC_MAIL_MANAGE } from '../../contracts/permissions';
import type { AutomaticMail } from '../../domain/automatic-mail';
import {
  lastTimesChanged,
  type AutomaticMailAdminDependencies,
  type AutomaticMailAdminFailure,
  type AutomaticMailTimesView,
} from '../automatic-mail-switch-flow';
import {
  changeAutomaticMailTimes,
  type AutomaticMailTimesInput,
} from '../automatic-mail-times-flow';

/** `notifications.change-automatic-mail-times`: an admin sets when an automatic email goes out. */
export class ChangeAutomaticMailTimes extends UseCase<
  AutomaticMailTimesInput,
  AutomaticMailTimesView,
  AutomaticMailAdminFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.change-automatic-mail-times',
    rule: { kind: 'permissions', allOf: [NOTIFICATIONS_AUTOMATIC_MAIL_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AutomaticMailAdminDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: AutomaticMailTimesInput,
  ): Promise<Result<AutomaticMailTimesView, AutomaticMailAdminFailure>> {
    const result = await changeAutomaticMailTimes(this.deps, context, input);
    if (result.ok || result.error.code !== 'notifications.conflict') return result;
    // The winning save; the message is known once there is a conflict.
    const lastChanged = await lastTimesChanged(this.deps, context, input.message as AutomaticMail);
    return err({ code: 'notifications.conflict', lastChanged });
  }
}
