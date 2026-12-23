import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { PublicVisibility } from './ports/public-visibility';
import type { PublishedVariants } from './ports/published-variants';
import type { SearchPolicy } from './ports/search-policy';
import type { ShelfDocumentsReader } from './ports/shelf-documents.reader';
import type { SpecialPrices } from './ports/special-prices';
import type { WasPriceCheck } from './ports/was-price-check';

/** What `search.describe-product-specials` reads (slider PR 1.5). */
export interface ProductSpecialsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly shelves: ShelfDocumentsReader;
  readonly visibility: PublicVisibility;
  readonly variants: PublishedVariants;
  readonly prices: SpecialPrices;
  readonly wasPrice: WasPriceCheck;
  readonly policy: SearchPolicy;
}
