import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { CardFactSource } from './card-facts';
import type { CategorySubtreeSource } from './ports/category-subtree';
import type { OfferSearchReader } from './ports/offer-search.reader';
import type { ProductImages } from './ports/product-images';
import type { OfferVariantReader } from './ports/offer-variant.reader';
import type { PublicVisibility } from './ports/public-visibility';
import type { PublishedVariants } from './ports/published-variants';
import type { SearchPolicy } from './ports/search-policy';
import type { ShelfDocumentsReader } from './ports/shelf-documents.reader';
import type { SalePrices } from './ports/sale-prices';
import type { WasPriceCheck } from './ports/was-price-check';
import type { ShelfSources } from './ports/shelf-sources';

/** The ports of the two shelf reads (storefront reads package). */
export interface ShelfDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly reader: OfferSearchReader;
  readonly shelves: ShelfDocumentsReader;
  readonly sources: ShelfSources;
  readonly visibility: PublicVisibility;
  readonly policy: SearchPolicy;
  readonly variants: PublishedVariants;
  /** The sell units of a shelf's Offers, for the "From" price and the unit a card can cart. */
  readonly sellUnits: OfferVariantReader;
  readonly images: ProductImages;
  readonly categories: CategorySubtreeSource;
  /** The seller name, seals and low stock a card shows (product page sources). */
  readonly cards: CardFactSource;
  /** The sale prices of the units a card is priced from (promotions; marketing plan PR 2.5). */
  readonly sales: SalePrices;
  /** Whether an earlier price may be struck through (promotions). */
  readonly wasPrice: WasPriceCheck;
}
