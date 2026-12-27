import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_CONNECTIONS_MANAGE } from '../../../settings';
import {
  testEmailSending,
  type MailDeliveryDependencies,
  type EmailSendingTestFailure,
  type EmailSendingTestOutcome,
} from '../mail-delivery-flow';

export type { EmailSendingTestOutcome };

/** `notifications.test-email-sending`: one test through Amazon SES, to the calling admin's own address. */
export class TestEmailSending extends UseCase<
  Record<string, never>,
  { readonly outcome: EmailSendingTestOutcome },
  EmailSendingTestFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.test-email-sending',
    rule: { kind: 'permissions', allOf: [SETTINGS_CONNECTIONS_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MailDeliveryDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return testEmailSending(this.deps, context);
  }
}
