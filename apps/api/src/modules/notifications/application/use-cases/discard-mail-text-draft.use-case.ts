import { err } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  NOTIFICATIONS_MAIL_TEXT_VIEW,
  NOTIFICATIONS_MAIL_TEXT_EDIT,
} from '../../contracts/permissions';
import type { MailTextRow } from '../../domain/mail-text';
import { discardDraft, type DiscardDraftInput } from '../mail-text-draft-flow';
import { withWinner, type MailTextDependencies, type MailTextFailure } from '../mail-text-editing';

/** `notifications.discard-mail-text-draft`: an admin throws the draft of an email away. */
export class DiscardMailTextDraft extends UseCase<
  DiscardDraftInput,
  Pick<MailTextRow, 'version'>,
  MailTextFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.discard-mail-text-draft',
    rule: {
      kind: 'permissions',
      allOf: [NOTIFICATIONS_MAIL_TEXT_VIEW.key, NOTIFICATIONS_MAIL_TEXT_EDIT.key],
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
    input: DiscardDraftInput,
  ): Promise<Result<Pick<MailTextRow, 'version'>, MailTextFailure>> {
    const result = await discardDraft(this.deps, context, input);
    return result.ok ? result : err(await withWinner(this.deps, context, input, result.error));
  }
}
