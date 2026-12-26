import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  NOTIFICATIONS_MAIL_TEXT_VIEW,
  NOTIFICATIONS_MAIL_TEXT_EDIT,
} from '../../contracts/permissions';
import type { MailTextFailure } from '../mail-text-editing';
import {
  testMailTexts,
  type MailTextPreviewDependencies,
  type MailTextTestInput,
  type MailTextTestView,
} from '../mail-text-preview-flow';

export type { MailTextTestView, TestOutcome } from '../mail-text-preview-flow';

/** `notifications.test-mail-texts`: tests of up to ten emails, to the calling admin's own address. */
export class TestMailTexts extends UseCase<MailTextTestInput, MailTextTestView, MailTextFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.test-mail-texts',
    rule: {
      kind: 'permissions',
      allOf: [NOTIFICATIONS_MAIL_TEXT_VIEW.key, NOTIFICATIONS_MAIL_TEXT_EDIT.key],
    },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MailTextPreviewDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: MailTextTestInput,
  ): Promise<Result<MailTextTestView, MailTextFailure>> {
    return testMailTexts(this.deps, context, input);
  }
}
