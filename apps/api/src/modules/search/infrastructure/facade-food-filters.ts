import type { CallContext } from '@mondapac/shared-kernel';
import type { CatalogFiltersFacade } from '../../catalog';
import type { SettingsFacade } from '../../settings';
import { DIET_FACETS } from '../domain/diet-facets';
import type { FoodFilterSource } from '../application/ports/food-filters';

/** The filter names; the storefront shows its own words by code (like the computed diets). */
const DIET_NAME = 'Diet';
const FREE_FROM_NAME = 'Free from';

/**
 * {@link FoodFilterSource} over settings' `foodDataSettings` (never an error: unreadable is "off")
 * and catalog's public food vocabulary (rule `anonymous`, the caller's context unchanged). The diet
 * options are the declared diets, named, then the computed ones, which carry their code as label
 * (the buyer site names them, as for Food preferences). A refused or failed vocabulary read is
 * `null`.
 */
export class FacadeFoodFilters implements FoodFilterSource {
  constructor(
    private readonly settings: SettingsFacade,
    private readonly catalog: CatalogFiltersFacade,
  ) {}

  async foodFilters(context: CallContext, locale: string) {
    try {
      const settings = await this.settings.foodDataSettings(context);
      if (!settings.buyerDisplay) return { state: 'off' as const };
      const vocabulary = await this.catalog.foodVocabulary(context, locale);
      if (!vocabulary.ok) return null;
      const { allergens, diets, computedDiets } = vocabulary.value;
      return {
        state: 'on' as const,
        set: {
          definitions: [
            {
              code: DIET_FACETS.diet,
              name: DIET_NAME,
              kind: 'choice' as const,
              options: [
                ...diets.map((diet) => ({ code: diet.code, label: diet.name })),
                ...computedDiets.map((code) => ({ code, label: code })),
              ],
              redirects: {},
            },
            {
              code: DIET_FACETS.freeFrom,
              name: FREE_FROM_NAME,
              kind: 'choice' as const,
              options: allergens.map((allergen) => ({ code: allergen.code, label: allergen.name })),
              redirects: {},
            },
          ],
          freeFromCoveragePercent: settings.freeFromCoveragePercent,
        },
      };
    } catch {
      return null;
    }
  }
}
