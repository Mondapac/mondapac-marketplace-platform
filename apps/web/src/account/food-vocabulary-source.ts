import 'server-only';
import { apiGet } from '../storefront/api.ts';
import {
  foodVocabularyOf,
  SAMPLE_FOOD_VOCABULARY,
  type FoodVocabulary,
} from './food-vocabulary.ts';

/**
 * The words of the Food preferences page (`GET catalog/food-vocabulary?locale=`, public): the
 * Market's allergens and diets in the buyer's language. The sample list while API_BASE_URL is
 * empty; null when the read fails or the answer is not one (the page then offers only delete).
 */
export async function loadFoodVocabulary(locale: string): Promise<FoodVocabulary | null> {
  const read = await apiGet<unknown>(
    `catalog/food-vocabulary?locale=${encodeURIComponent(locale)}`,
  );
  if (read.kind === 'off') return SAMPLE_FOOD_VOCABULARY;
  return read.kind === 'ok' ? foodVocabularyOf(read.body) : null;
}
