import { err } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  NOTIFICATIONS_MAIL_TEXT_VIEW,
  NOTIFICATIONS_MAIL_TEXT_EDIT,
} from '../../contracts/permissions';
import { saveDraft, type DraftView, type SaveDraftInput } from '../mail-text-draft-flow';
import { withWinner, type MailTextDependencies, type MailTextFailure } from '../mail-text-editing';

export type { DraftSource, DraftView } from '../mail-text-draft-flow';
export type { MailTextFailure } from '../mail-text-editing';

/**
 * `notifications.save-mail-text-draft`: an admin saves the draft of an email: written, the default's own
 * words, or a text of its history.
 */
export class SaveMailTextDraft extends UseCase<SaveDraftInput, DraftView, MailTextFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.save-mail-text-draft',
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
    input: SaveDraftInput,
  ): Promise<Result<DraftView, MailTextFailure>> {
    const result = await saveDraft(this.deps, context, input);
    return result.ok ? result : err(await withWinner(this.deps, context, input, result.error));
  }
}
