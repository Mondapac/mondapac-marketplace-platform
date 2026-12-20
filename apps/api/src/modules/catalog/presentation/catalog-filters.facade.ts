import type { CallContext } from '@mondapac/shared-kernel';
import type { PublicFoodVocabularyQuery } from '../application/use-cases/public-food-vocabulary.use-case';
import type { SearchFiltersQuery } from '../application/use-cases/search-filters.use-case';
import type {
  CatalogFiltersFacade,
  SearchFiltersRequest,
} from '../contracts/catalog-filters.facade';

/** Passes the caller's `CallContext` unchanged to each use case, so the gate runs. */
export class CatalogFiltersFacadeImplementation implements CatalogFiltersFacade {
  constructor(
    private readonly query: SearchFiltersQuery,
    private readonly vocabulary: PublicFoodVocabularyQuery,
  ) {}

  filters(context: CallContext, request: SearchFiltersRequest) {
    return this.query.execute(context, request);
  }

  foodVocabulary(context: CallContext, locale: string) {
    return this.vocabulary.execute(context, { locale });
  }
}
