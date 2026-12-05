import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_REVIEWS_VIEW } from '../../contracts/permissions';
import {
  viewBlockedWords,
  type BlockedWordsDependencies,
  type BlockedWordView,
} from '../reviews-blocked-words';
import type { SettingsFailure } from '../settings-flow';

/**
 * `settings.view-reviews-blocked-words` (reviews v2 phase 0, PR 1b): an admin holding the Reviews
 * view key reads the Market's live reviews blocked words, by language then word. Only this key
 * shows the words; reviews reads them to check a review and never shows them.
 */
export class ViewReviewsBlockedWords extends UseCase<
  Record<string, never>,
  readonly BlockedWordView[],
  SettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.view-reviews-blocked-words',
    rule: { kind: 'permissions', allOf: [SETTINGS_REVIEWS_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: BlockedWordsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return viewBlockedWords(this.deps, context);
  }
}
