import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { readBlockedWords, type BlockedWordsDependencies } from '../reviews-blocked-words';
import type { Unavailable } from './read-reviews-settings.use-case';

/**
 * `settings.read-reviews-blocked-words` (reviews v2 phase 0, PR 1b): every live reviews blocked
 * word of the Market, any language, for `reviews`' profanity check of a buyer's review. Reached
 * only through the settings facade, never by a route: reviews uses the words to hold a review and
 * never returns them. The gate reads it as an anonymous actor, like the reviews settings read. An
 * unreadable store is `settings.unavailable`: reviews then fails closed.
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
    private readonly deps: Pick<BlockedWordsDependencies, 'unitOfWork' | 'words'>,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<readonly string[], Unavailable>> {
    const words = await readBlockedWords(this.deps, context);
    return words === null ? err({ code: 'settings.unavailable' }) : ok(words);
  }
}
