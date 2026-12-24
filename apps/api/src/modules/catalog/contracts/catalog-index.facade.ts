import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { CatalogBatchTooLarge, CatalogValidationFailed } from './catalog.facade';

/** The most Offer ids one {@link CatalogIndexFacade.publishedOfferIds} call returns. */
export const MAX_INDEX_PAGE = 200;

/** The name and short text of a published revision in one locale. */
export interface OfferSearchText {
  readonly locale: string;
  readonly name: string;
  readonly shortDescription: string | null;
}

/**
 * What the index keeps of a product's attributes (attributes A7), built from the PUBLISHED
 * revision and the published definitions. `facets` are `attribute=value` strings (an option code
 * with merges followed, `true`, `brand=<slug>`, `country-of-origin=<iso code>`); `numbers` are the
 * values a range filter reads; `searchText` is words only (brand and its aliases, the country,
 * option labels and text values of searchable attributes). Never a certification claim.
 */
export interface OfferSearchAttributes {
  readonly searchText: string;
  readonly facets: readonly string[];
  readonly numbers: Readonly<Record<string, number>>;
}

/**
 * One published variant of the product's published revision, as the index keeps it (variants V8).
 * `facets` are the variant's axis values as `attribute=value` (option codes, merges followed; only
 * of active definitions that can be a filter). `label` is the automatic label in the asked locale
 * (English fallback) or null. `gtin` is 14 digits or null. No price, stock or selling switch:
 * search reads those from pricing and inventory.
 */
export interface OfferSearchVariant {
  readonly variantId: Id<'Variant'>;
  /** The owner's order (0 first): the default variant is the first in-stock one in this order. */
  readonly position: number;
  readonly label: string | null;
  readonly gtin: string | null;
  readonly facets: readonly string[];
}

/**
 * What a read model (`search`) may know of one Offer: ids, the sellable flag, the text of the
 * product's published revision in the asked locale and its platform categories. No price, stock,
 * Cost or certification: a certification claim never comes from text (CERT rules).
 */
export interface OfferSearchFacts {
  readonly sellerId: Id<'Seller'>;
  readonly productId: Id<'Product'>;
  /** `status = 'published'` and no off-sale cause: exactly the Offer's `listed` flag. */
  readonly sellable: boolean;
  /** Null when the product has no published revision or none in the asked locale. */
  readonly text: OfferSearchText | null;
  readonly categoryIds: readonly Id<'Category'>[];
  /** Empty when the product has no published revision. */
  readonly attributes: OfferSearchAttributes;
  /**
   * The published variants of the published revision, in position order (variants V8); empty when
   * the Offer is not sellable or the product has no published revision. A variant the seller
   * switched off for this Offer (V5 `selling = false`) is left out. Their labels are also in
   * `attributes.searchText`.
   */
  readonly variants: readonly OfferSearchVariant[];
  /**
   * The names and synonyms of the ACTIVE topics (product tags) of the published revision, every
   * language, the asked locale and the names first. Index words only: shown nowhere, and never a
   * certification claim. Empty when the product has no published revision.
   */
  readonly topicWords: readonly string[];
}

/**
 * Per distinct requested Offer id found in the context's Market; an unknown id and an id of
 * another Market are byte-identical: both absent. A deleted Offer is present with
 * `sellable: false`.
 */
export type OfferSearchFactsMap = ReadonlyMap<Id<'Offer'>, OfferSearchFacts>;

export interface PublishedOfferIdsInput {
  /** Only the Offers of this product (a new revision of it changes all of them). */
  readonly productId?: Id<'Product'>;
  /** Only the Offers of this seller (a suspension or reinstatement changes all of them). */
  readonly sellerId?: Id<'Seller'>;
  /** Only the Offers of products whose published revision has this topic (a change of its words). */
  readonly topicId?: Id<'Topic'>;
  /** Keyset: only ids after this one, in id order. */
  readonly after?: Id<'Offer'>;
  /** 1 to {@link MAX_INDEX_PAGE}. */
  readonly limit: number;
}

/** A live platform category, as {@link CatalogIndexFacade.categoryTree} answers it. */
export interface IndexCategory {
  readonly id: Id<'Category'>;
  readonly parentId: Id<'Category'> | null;
  readonly slug: string;
  readonly name: string;
  readonly depth: number;
}

/**
 * A live platform category as a storefront showcase tile needs it ({@link
 * CatalogIndexFacade.showcaseCategories}): the public tree's fields, names in the asked locale.
 */
export interface ShowcaseCategory {
  readonly id: Id<'Category'>;
  readonly parentId: Id<'Category'> | null;
  readonly slug: string;
  readonly name: string;
  readonly depth: number;
  /** The place among its live siblings, from 0. */
  readonly position: number;
  /** The category image, or null: the site then draws its built-in art. */
  readonly imageUrl: string | null;
  /** A product with a listed Offer is on this category or below it. */
  readonly hasLiveProducts: boolean;
  /**
   * Shown in menus: its "Show in menu" switch is on, it has live products and its parent is in
   * the menu too (`PublicCategory.inMenu`). Read by the storefront's mega menus.
   */
  readonly inMenu: boolean;
}

/**
 * The feed of catalog for read models (speed mode, search). The Offer methods and
 * `categoryKeywords` are `system` only: a request actor gets `access.denied`. `categoryTree` is an `anonymous` / `system` pair.
 * Not exposed over HTTP. Runs in read-only units.
 */
export interface CatalogIndexFacade {
  /** The facts of each requested Offer (at most 200 ids) with the text in `locale`. */
  offerSearchFacts(
    context: CallContext,
    offerIds: readonly Id<'Offer'>[],
    locale: string,
  ): Promise<
    Result<OfferSearchFactsMap, AccessDenied | CatalogValidationFailed | CatalogBatchTooLarge>
  >;

  /** Ids of Offers with `status = 'published'` (listed or not), ascending, of all, a product, a seller or a topic. */
  publishedOfferIds(
    context: CallContext,
    input: PublishedOfferIdsInput,
  ): Promise<Result<readonly Id<'Offer'>[], AccessDenied | CatalogValidationFailed>>;

  /**
   * A short text that changes when what the index keeps of the attributes changes (a definition's
   * flags, options or names, a brand or an alias). Search rebuilds its documents when it changes.
   */
  searchIndexStamp(context: CallContext): Promise<Result<string, AccessDenied>>;

  /**
   * The live platform category tree (`catalog.category-tree`), depth first, names in the Market's
   * default locale. An `anonymous` / `system` pair: a request (anonymous or signed in) reaches
   * `catalog.category-tree`, the system actor (search's event handlers and rebuild) its twin
   * `catalog.category-tree-system`; the answer is the same. Any refusal or fault is
   * `catalog.categories-unavailable`, never a partial tree.
   */
  categoryTree(
    context: CallContext,
  ): Promise<Result<readonly IndexCategory[], { readonly code: 'catalog.categories-unavailable' }>>;

  /**
   * The admin's search keywords of each active category that has any (`catalog.category-keywords`),
   * the Market's default language first. `system` only, for the index: keywords are never shown and
   * are part of no public answer.
   */
  categoryKeywords(
    context: CallContext,
  ): Promise<Result<ReadonlyMap<Id<'Category'>, readonly string[]>, AccessDenied>>;

  /**
   * The public category tree for storefront showcases (`catalog.public-category-tree`, the buyer
   * site's own tree), depth first, names in `locale` (else the Market's default). An `anonymous` /
   * `system` pair like {@link categoryTree}; any refusal or fault is
   * `catalog.categories-unavailable`.
   */
  showcaseCategories(
    context: CallContext,
    locale?: string,
  ): Promise<
    Result<readonly ShowcaseCategory[], { readonly code: 'catalog.categories-unavailable' }>
  >;
}

/** Nest token of the {@link CatalogIndexFacade}, provided and exported by `CatalogModule`. */
export const CATALOG_INDEX_FACADE = Symbol('CATALOG_INDEX_FACADE');
