import type { MarketContext } from '@mondapac/shared-kernel';
import type { LiveBlockedWords } from '../../../platform/content-filter/live-blocked-words';
import type { AssistantBlockedWords } from '../application/ports/blocked-words';

/**
 * {@link AssistantBlockedWords} over the server's snapshot of the live list (the platform's
 * {@link LiveBlockedWords}, which settings keeps current): the assistant area's words.
 */
export class LiveAssistantBlockedWords implements AssistantBlockedWords {
  constructor(private readonly live: LiveBlockedWords) {}

  termsFor(market: MarketContext): readonly string[] {
    return this.live.terms(market, 'assistant');
  }
}
