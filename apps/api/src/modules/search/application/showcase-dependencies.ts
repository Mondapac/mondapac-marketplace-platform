import type { Clock } from '@mondapac/shared-kernel';
import type { BrandProducts } from './ports/brand-products';
import type { ShowcaseCache } from './showcase-cache';
import type { ShowcaseTiles } from './ports/showcase-tiles';
import type {
  SalesRanks,
  ShowcaseDefinitions,
  ShowcaseDocumentsReader,
} from './ports/showcase-sources';
import type { SpecialsDependencies } from './specials-dependencies';

/**
 * The ports of the showcase reads (showcases phase 1): the specials shelf's ports, plus the live
 * showcase definitions (storefront), the sales ranks (ordering), a brand's products (catalog), the
 * newest and top-rated documents of search's own read model, the server-side answer cache and the
 * clock.
 */
export interface ShowcaseDependencies extends SpecialsDependencies {
  readonly definitions: ShowcaseDefinitions;
  readonly ranks: SalesRanks;
  readonly brands: BrandProducts;
  readonly documents: ShowcaseDocumentsReader;
  readonly tiles: ShowcaseTiles;
  readonly cache: ShowcaseCache;
  readonly clock: Clock;
}
