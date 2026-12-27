import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_CONNECTIONS_MANAGE } from '../../contracts/permissions';
import {
  changeMailSending,
  type MailSendingDependencies,
  type MailSendingFailure,
} from '../mail-sending';
import type { SettingChangeView } from '../settings-flow';

interface Input {
  readonly changes?: unknown;
  /** The note for the reviewer (System requests); needed only where the area is reviewed. */
  readonly note?: unknown;
}

/**
 * `settings.change-mail-sending`: an admin starts or stops email through Amazon SES, from the version
 * they saw. Starting is refused while the server's set-up, the key or its good test is missing. Refused
 * in acting-as; every change spends a fresh two-step code in the unit (`settings.mail-sending.change`),
 * is audited and reviewed where the Market reviews the area.
 */
export class ChangeMailSending extends UseCase<
  Input,
  readonly SettingChangeView[],
  MailSendingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.change-mail-sending',
    rule: { kind: 'permissions', allOf: [SETTINGS_CONNECTIONS_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MailSendingDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: Input,
  ): Promise<Result<readonly SettingChangeView[], MailSendingFailure>> {
    return changeMailSending(this.deps, context, input);
  }
}
