import { err } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  NOTIFICATIONS_MAIL_TEXT_VIEW,
  NOTIFICATIONS_MAIL_TEXT_PUBLISH,
} from '../../contracts/permissions';
import { withWinner, type MailTextDependencies, type MailTextFailure } from '../mail-text-editing';
import { publishMailText, type PublishInput, type PublishView } from '../mail-text-publish-flow';

/** `notifications.publish-mail-text`: an admin puts the draft of an email in force, with a two-step code. */
export class PublishMailText extends UseCase<PublishInput, PublishView, MailTextFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.publish-mail-text',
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

  protected async handle(
    context: CallContext,
    input: PublishInput,
  ): Promise<Result<PublishView, MailTextFailure>> {
    const result = await publishMailText(this.deps, context, input);
    return result.ok ? result : err(await withWinner(this.deps, context, input, result.error));
  }
}
