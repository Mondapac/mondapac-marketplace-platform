import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_CONNECTIONS_VIEW } from '../../contracts/permissions';
import {
  viewMailSending,
  type MailSendingDependencies,
  type MailSendingView,
} from '../mail-sending';
import type { SettingsFailure } from '../settings-flow';

export type { MailSendingView };

/**
 * `settings.view-mail-sending`: an admin reads whether the Market's email goes out through Amazon SES,
 * and what is missing before it can.
 */
export class ViewMailSending extends UseCase<
  Record<string, never>,
  MailSendingView,
  SettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.view-mail-sending',
    rule: { kind: 'permissions', allOf: [SETTINGS_CONNECTIONS_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MailSendingDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<MailSendingView, SettingsFailure>> {
    return viewMailSending(this.deps, context);
  }
}
