import type { MarketContext } from '@mondapac/shared-kernel';
import type { VocabularyOption } from '../../domain/food-vocabulary';

/**
 * The read behind the buyer's food vocabulary (DA5): the options of the published revision of
 * each named attribute definition of this Market. Runs in the caller's read-only unit through the
 * Market-scoped client.
 */
export interface FoodVocabularyReader {
  /**
   * Per code, the options of the definition's published revision; a code with no active
   * definition, or one with no published revision, is absent from the map.
   */
  publishedOptions(
    market: MarketContext,
    codes: readonly string[],
  ): Promise<ReadonlyMap<string, readonly VocabularyOption[]>>;
}

export const FOOD_VOCABULARY_READER = Symbol('FOOD_VOCABULARY_READER');
