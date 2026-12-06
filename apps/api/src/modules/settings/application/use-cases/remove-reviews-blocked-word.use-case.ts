import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SETTINGS_REVIEWS_MANAGE } from '../../contracts/permissions';
import { removeBlockedWord, type BlockedWordsDependencies } from '../reviews-blocked-words';
import type { SettingsFailure } from '../settings-flow';

/**
 * `settings.remove-reviews-blocked-word` (reviews v2 phase 0, PR 1b): an admin removes one live
 * word of the Market's reviews blocked words. The row stays with who removed it and when. Refused
 * in acting-as; a fresh two-step code (`settings.reviews.change`) spent in the unit; audited.
 * A word that is gone already is the same answer.
 */
export class RemoveReviewsBlockedWord extends UseCase<
  { readonly id?: unknown },
  { readonly id: Id<'ReviewsBlockedWord'> },
  SettingsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.remove-reviews-blocked-word',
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
    input: { readonly id?: unknown },
  ): Promise<Result<{ readonly id: Id<'ReviewsBlockedWord'> }, SettingsFailure>> {
    return removeBlockedWord(this.deps, context, input ?? {});
  }
}
