import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_REVIEWS_MANAGE } from '../../contracts/permissions';
import {
  addBlockedWords,
  type AddBlockedWordsInput,
  type AddedBlockedWords,
  type BlockedWordsDependencies,
} from '../reviews-blocked-words';
import type { SettingsFailure } from '../settings-flow';

/**
 * `settings.add-reviews-blocked-words` (reviews v2 phase 0, PR 1b): an admin adds 1 to 50 words to
 * one language of the Market's reviews blocked words (at most 500 live words a language). Refused
 * in acting-as; a fresh two-step code (`settings.reviews.change`) spent in the unit when a word is
 * new; each word added is audited by its row id. Live at once for new reviews and edits.
 */
export class AddReviewsBlockedWords extends UseCase<
  AddBlockedWordsInput,
  AddedBlockedWords,
  SettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.add-reviews-blocked-words',
    rule: { kind: 'permissions', allOf: [SETTINGS_REVIEWS_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: BlockedWordsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: AddBlockedWordsInput,
  ): Promise<Result<AddedBlockedWords, SettingsFailure>> {
    return addBlockedWords(this.deps, context, input ?? {});
  }
}
