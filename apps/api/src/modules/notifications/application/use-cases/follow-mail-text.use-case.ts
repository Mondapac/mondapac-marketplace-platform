import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  followMailText,
  followMailTexts,
  type FollowReport,
  type MailTextTranslationsDependencies,
} from '../mail-text-translations-flow';

/** One changed text, or every text that was ever published. */
export type FollowMailTextInput = { readonly textId: Id<'MailText'> } | { readonly textId: null };
export type FollowMailTextFailure = { readonly code: 'access.denied' };

/**
 * `notifications.follow-mail-text`: the translations of the emails follow the English in force. Rule
 * `system`: the subscriber of a changed text and the daily job. It counts a refusal of `languages` and never
 * throws for one.
 */
export class FollowMailText extends UseCase<
  FollowMailTextInput,
  FollowReport,
  FollowMailTextFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.follow-mail-text',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MailTextTranslationsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    { textId }: FollowMailTextInput,
  ): Promise<Result<FollowReport, FollowMailTextFailure>> {
    if (textId === null) return followMailTexts(this.deps, context);
    const outcome = await followMailText(this.deps, context, textId);
    return ok({
      followed: outcome === 'followed' ? 1 : 0,
      refused: outcome === 'followed' || outcome === 'skipped' ? [] : [outcome],
    });
  }
}
