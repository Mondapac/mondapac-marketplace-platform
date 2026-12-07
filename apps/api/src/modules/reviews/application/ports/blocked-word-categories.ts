import type { CallContext, MarketContext } from '@mondapac/shared-kernel';

/**
 * The categories of the live blocked words list (unified blocked words phase 4), so a review held
 * for a blocked word names its category: which categories' words a text holds, and a category's
 * name. Answers from the server's snapshot of the list; never a word.
 */
export interface BlockedWordCategories {
  /** The ids of the categories whose reviews words the text holds; empty when none or unknown. */
  categoriesIn(context: CallContext, text: string): readonly string[];
  /** A category's English name (the admin panel is English), or null when unknown. */
  categoryName(market: MarketContext, categoryId: string): string | null;
}

export const BLOCKED_WORD_CATEGORIES = Symbol('REVIEWS_BLOCKED_WORD_CATEGORIES');
