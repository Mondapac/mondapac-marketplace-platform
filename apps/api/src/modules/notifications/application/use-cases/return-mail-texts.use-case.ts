import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  NOTIFICATIONS_MAIL_TEXT_VIEW,
  NOTIFICATIONS_MAIL_TEXT_PUBLISH,
} from '../../contracts/permissions';
import type { MailTextDependencies, MailTextFailure } from '../mail-text-editing';
import { returnAllMailTexts } from '../mail-text-publish-flow';

/** `notifications.return-mail-texts`: every email back on its default at once, with a two-step code. */
export class ReturnMailTexts extends UseCase<
  Record<string, never>,
  { readonly mails: number },
  MailTextFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.return-mail-texts',
    rule: {
      kind: 'permissions',
      allOf: [NOTIFICATIONS_MAIL_TEXT_VIEW.key, NOTIFICATIONS_MAIL_TEXT_PUBLISH.key],
    },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MailTextDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
  ): Promise<Result<{ readonly mails: number }, MailTextFailure>> {
    return returnAllMailTexts(this.deps, context);
  }
}
