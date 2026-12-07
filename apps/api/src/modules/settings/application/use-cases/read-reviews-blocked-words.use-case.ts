import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { BlockedWordTerms } from '../ports/blocked-word-terms';
import type { Unavailable } from './read-reviews-settings.use-case';

/**
 * `settings.read-reviews-blocked-words` (reviews v2 phase 0, PR 1b; unified blocked words phase 2):
 * the Market's live blocked words that act in reviews and seller replies (their category's reviews
 * action is not `off`), any language, for `reviews`' profanity check. Reached only through the
 * settings facade, never by a route: reviews uses the words to hold a review or refuse a reply and
 * never returns them. The gate reads it as an anonymous actor, like the reviews settings read.
 * Never unavailable since phase 2: an unreadable store answers the last snapshot, or the Market
 * file's list (design section 3: no form fails because the list could not be read).
 */
export class ReadReviewsBlockedWords extends UseCase<
  Record<string, never>,
  readonly string[],
  Unavailable
> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.read-reviews-blocked-words',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly terms: Pick<BlockedWordTerms, 'termsFor'>,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<readonly string[], Unavailable>> {
    return ok(await this.terms.termsFor(context.market, 'reviews'));
  }
}
