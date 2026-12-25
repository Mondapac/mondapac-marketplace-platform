import { err } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { NOTIFICATIONS_AUTOMATIC_MAIL_MANAGE } from '../../contracts/permissions';
import type { AutomaticMail } from '../../domain/automatic-mail';
import {
  lastSwitched,
  switchAutomaticMail,
  type AutomaticMailAdminDependencies,
  type AutomaticMailAdminFailure,
  type SwitchInput,
} from '../automatic-mail-switch-flow';
import type { AutomaticMailSwitch } from '../ports/automatic-mail.repository';

/** `notifications.switch-automatic-mail`: an admin switches one automatic email on or off. */
export class SwitchAutomaticMail extends UseCase<
  SwitchInput,
  AutomaticMailSwitch,
  AutomaticMailAdminFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.switch-automatic-mail',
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
    input: SwitchInput,
  ): Promise<Result<AutomaticMailSwitch, AutomaticMailAdminFailure>> {
    const result = await switchAutomaticMail(this.deps, context, input);
    if (result.ok || result.error.code !== 'notifications.conflict') return result;
    // The winning save, for the message of the screen; the message is known once there is a conflict.
    const lastChanged = await lastSwitched(this.deps, context, input.message as AutomaticMail);
    return err({ code: 'notifications.conflict', lastChanged });
  }
}
