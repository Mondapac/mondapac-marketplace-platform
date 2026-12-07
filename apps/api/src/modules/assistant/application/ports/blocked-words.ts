import type { MarketContext } from '@mondapac/shared-kernel';

/**
 * The Market's blocked words that act in the assistant (unified blocked words, phase 5; design
 * section 4): the words of every category whose assistant action is not `off`. The assistant has
 * no review queue, so a `hold` category refuses here as well (owner decision Q5). The words never
 * leave the server: nothing logs, stores or echoes one.
 */
export interface AssistantBlockedWords {
  /** The words, any language; empty when the list is not read yet and the Market has none. */
  termsFor(market: MarketContext): readonly string[];
}

export const ASSISTANT_BLOCKED_WORDS = Symbol('ASSISTANT_BLOCKED_WORDS');
