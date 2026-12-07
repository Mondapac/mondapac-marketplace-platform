import type { CallContext, MarketContext } from '@mondapac/shared-kernel';
import type { LiveBlockedWords } from '../../../platform/content-filter/live-blocked-words';
import type { BlockedWordCategories } from '../application/ports/blocked-word-categories';

/**
 * {@link BlockedWordCategories} over the server's snapshot of the live list (the platform's
 * {@link LiveBlockedWords}, which settings keeps current): the reviews words' categories.
 */
export class LiveBlockedWordCategories implements BlockedWordCategories {
  constructor(private readonly live: LiveBlockedWords) {}

  categoriesIn(context: CallContext, text: string): readonly string[] {
    return this.live.categoriesIn(context.market, 'reviews', text);
  }

  categoryName(market: MarketContext, categoryId: string): string | null {
    return this.live.categoryName(market, categoryId, 'en');
  }
}
