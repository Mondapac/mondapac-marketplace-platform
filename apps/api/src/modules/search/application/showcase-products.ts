import { Logger } from '@nestjs/common';
import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Money, Temporal } from '@mondapac/shared-kernel';
import type {
  ShowcaseConfig,
  ShowcaseItems,
  ShowcaseProductFilters,
  ShowcaseProductSource,
} from '../../storefront';
import type { OfferHit } from '../domain/offer-document';
import {
  BOUGHT_TOGETHER_LIMIT,
  OFFERS_PER_PRODUCT,
  OPEN_PRODUCT_OFFERS,
  SALES_RANK_PAGE,
  SALES_RANK_READ_LIMIT,
  SHOWCASE_BROWSE_DEPTH,
  SHOWCASE_CANDIDATE_DEPTH,
  SIMILAR_CANDIDATE_CAP,
  SIMILAR_MIN_PRODUCTS,
} from '../domain/showcase-query';
import { matchingUnits, matchVariants, type MatchingUnit } from '../domain/variant-match';
import type { HitSellUnits } from './ports/offer-variant.reader';
import { withCardFacts, type CardFacts } from './card-facts';
import type { WasAsk } from './ports/was-price-check';
import { allowedWasPrices, lowestSaleOf, salesOf, type CardSale } from './sale-facts';
import type { ShelfSpecial } from './ports/shelf-sources';
import { withPrimaryImages } from './product-images';
import type { ShowcaseDependencies } from './showcase-dependencies';
import { itemOf } from './use-cases/list-bestsellers.use-case';
import type { ProductSearchItem } from './use-cases/search-products.use-case';

// The products of one product showcase (design v5, sections 5, 7 and 8). The source gives the
// candidates in its own order; search keeps only indexed Offers that catalog and sellers still
// show, applies the showcase's filters, left-out products, pins, order, per-seller cap and count,
// and falls back to the fallback source (its own title, never rank numbers) when the main source
// is under the minimum. A ranked list comes only from ordering's sales ranks: it is never filled
// with unsold products. Nothing here decides a price, a rank or a seal: prices are pricing's, the
// was price is promotions' rule, seals are catalog's live badges.

/** How many specials are asked of pricing for a specials source or the "specials only" filter. */
export const SHOWCASE_SPECIALS_DEPTH = 200;
/**
 * How many items a showcase answer keeps beyond its count, so a lower showcase of the same page
 * can drop the products an upper one shows and still fill its count (page de-duplication).
 */
export const DEDUPE_SPARE = 12;

/** The special a card shows: the unit it is on, the struck-through price (or null) and its end. */
export interface ShowcaseSpecial {
  readonly variantId: Id<'Variant'>;
  /** Only when the Market's was-price rule allows it and the card shows it; else null. */
  readonly regularPrice: Money | null;
  readonly endsAt: Temporal.Instant;
}

/** One product card of a showcase. */
export interface ShowcaseProductItem extends ProductSearchItem, CardFacts {
  /** The price the card shows (tax included where the Market's prices are); null when none. */
  readonly price: Money | null;
  /** Whether the units differ in price ("From"). */
  readonly priceFrom: boolean;
  /** The one unit the add button carts, else null (the card opens the product page). */
  readonly cartVariantId: Id<'Variant'> | null;
  /** Only for a specials source or the "specials only" filter: the special the price is. */
  readonly special: ShowcaseSpecial | null;
  /** What the card shows instead of `price` while a sale makes a unit the cheapest one, or null. */
  readonly sale: CardSale | null;
  /** 1-based place in a ranked list; null elsewhere (and always on a fallback). */
  readonly rank: number | null;
  /** The product's stars (average to one decimal, count), only when the card shows them. */
  readonly rating: { readonly average: number; readonly count: number } | null;
  /** A pinned product: kept first, never dropped by the page de-duplication. */
  readonly pinned: boolean;
}

/** What a product showcase shows: from its own source, its fallback, or nothing (hidden). */
export interface BuiltProductShowcase {
  readonly from: 'source' | 'fallback' | 'none';
  /** The items in order: up to the count plus {@link DEDUPE_SPARE}. */
  readonly items: readonly ShowcaseProductItem[];
  /** The count the showcase shows, and the fewest it may show (else it is hidden). */
  readonly limit: number;
  readonly minimum: number;
  /** Rank numbers are shown (a ranked list from the sales ranks): no de-duplication. */
  readonly ranked: boolean;
  /** A hand-picked list: no de-duplication. */
  readonly chosen: boolean;
  /** The earliest special or sale end of the items (epoch ms), or null: a cache never outlives it. */
  readonly expiresAt: number | null;
}

interface Candidate {
  readonly hit: OfferHit;
  readonly special: ShelfSpecial | null;
  readonly pinned: boolean;
}

/** A source or check that cannot be read: the showcase is not shown (fail closed). */
const UNAVAILABLE = Symbol('unavailable');
type Unavailable = typeof UNAVAILABLE;

/**
 * The candidates of a personal source (showcases phase 5) for one buyer, already read with that
 * buyer's consent by the personal showcase route: each group is one product's Offers, in the
 * shelf's order. Never kept in a cache and never given to the public answer.
 */
export interface PersonalCandidates {
  readonly groups: readonly (readonly OfferHit[])[];
}

interface Scope {
  readonly context: CallContext;
  readonly deps: ShowcaseDependencies;
  readonly pageCategoryId: Id<'Category'> | null;
  /** A product left out of every list (the product page's own); null elsewhere. */
  readonly excludeProductId: Id<'Product'> | null;
  /** Only on the personal showcase route; null everywhere else (a personal source is empty). */
  readonly personal: PersonalCandidates | null;
  /** The open product's facts, read once per build and only by a related source. */
  open?: Promise<OpenProduct | null | Unavailable>;
}

/**
 * What search knows of the product a buyer has open (related products design v2, sections 3 and
 * 6), read on the server from its own documents and pricing's units: never from the browser. The
 * featured Offer is the one the product page puts first (the lowest unit price, ties by Offer id;
 * without any price, the lowest Offer id). Null for an unknown product or one with no Offer a buyer
 * may see (hidden, archived, its sellers not allowed to sell): all alike, the related rows are empty.
 */
interface OpenProduct {
  readonly productId: Id<'Product'>;
  readonly categoryIds: readonly Id<'Category'>[];
  readonly sellerId: Id<'Seller'>;
  readonly price: Money | null;
  readonly facetCodes: ReadonlySet<string>;
}

const RELATED_KINDS: ReadonlySet<string> = new Set([
  'similar',
  'same-brand',
  'same-seller',
  'bought-together',
  'picked',
]);
const isRelated = (kind: string): boolean => RELATED_KINDS.has(kind);

/** The lowest price of a document's units, or null (none in stock with a price). */
function priceOf(units: HitSellUnits | undefined): Money | null {
  if (units === undefined) return null;
  return matchVariants({ ...units, groups: [], price: null }).price?.from ?? null;
}

/** Lowest price first (no price last), ties by Offer id. */
function cheapestFirst<T extends { readonly hit: OfferHit }>(
  entries: readonly T[],
  units: ReadonlyMap<Id<'Offer'>, HitSellUnits>,
): T[] {
  return [...entries].sort(
    (a, b) =>
      compareAmounts(priceOf(units.get(a.hit.offerId)), priceOf(units.get(b.hit.offerId))) ||
      (a.hit.offerId < b.hit.offerId ? -1 : a.hit.offerId > b.hit.offerId ? 1 : 0),
  );
}

/** The open product's facts (memoised on the scope). */
function openProductOf(scope: Scope): Promise<OpenProduct | null | Unavailable> {
  return (scope.open ??= readOpenProduct(scope));
}

async function readOpenProduct(scope: Scope): Promise<OpenProduct | null | Unavailable> {
  const productId = scope.excludeProductId;
  if (productId === null) return null;
  const { deps, context } = scope;
  const { market } = context;
  const hits = await read(scope, () =>
    deps.shelves.byProductId(market, productId, OPEN_PRODUCT_OFFERS),
  );
  if (hits === UNAVAILABLE) return UNAVAILABLE;
  const own = hits.filter((hit) => hit.productId === productId);
  if (own.length === 0) return null;
  const visible = await deps.visibility.visible(context, own);
  if (visible === null) return UNAVAILABLE;
  const shown = own.filter((hit) => visible.has(hit.offerId));
  if (shown.length === 0) return null;
  const units = await read(scope, () =>
    deps.sellUnits.sellUnitsOf(
      market,
      shown.map((hit) => hit.offerId),
    ),
  );
  if (units === UNAVAILABLE) return UNAVAILABLE;
  const featured = cheapestFirst(
    shown.map((hit) => ({ hit })),
    units,
  )[0]!.hit;
  return {
    productId,
    categoryIds: featured.categoryIds,
    sellerId: featured.sellerId,
    price: priceOf(units.get(featured.offerId)),
    facetCodes: new Set(units.get(featured.offerId)?.facetCodes ?? []),
  };
}

/** Candidate groups, one per product in first-seen order (each group that product's Offers). */
function groupedByProduct(
  hits: readonly OfferHit[],
  keep: (hit: OfferHit) => boolean,
  depth: number,
): Candidate[][] {
  const groups = new Map<Id<'Product'>, Candidate[]>();
  for (const hit of hits) {
    if (!keep(hit)) continue;
    const group = groups.get(hit.productId);
    const candidate = { hit, special: null, pinned: false };
    if (group !== undefined) group.push(candidate);
    else if (groups.size < depth) groups.set(hit.productId, [candidate]);
  }
  return [...groups.values()];
}

/**
 * The candidates of a related source (design v2, sections 3.1 and 3.2), grouped by product: one
 * card per product is chosen later (its cheapest Offer that can be shown). The open product itself
 * is left out by the caller. A product nobody may see gives no candidates (the row is hidden).
 */
async function relatedCandidates(
  scope: Scope,
  kind: string,
  keep: (hit: OfferHit) => boolean,
): Promise<{ readonly candidates: Candidate[][] } | Unavailable> {
  const { deps, context } = scope;
  const { market } = context;
  const depth = SHOWCASE_CANDIDATE_DEPTH;
  const open = await openProductOf(scope);
  if (open === UNAVAILABLE) return UNAVAILABLE;
  if (open === null) return { candidates: [] };
  const others = (hit: OfferHit) => hit.productId !== open.productId && keep(hit);
  switch (kind) {
    case 'similar': {
      // The deepest of the product's live categories; its parent's subtree when it holds too
      // few other products. At most {@link SIMILAR_CANDIDATE_CAP} candidate Offers each read.
      const tree = await deps.tiles.categories(context, null);
      if (tree === null) return UNAVAILABLE;
      const byId = new Map(tree.map((node) => [node.id, node] as const));
      const own = open.categoryIds
        .map((id) => byId.get(id))
        .filter((node) => node !== undefined)
        .sort((a, b) => b.depth - a.depth || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      const deepest = own[0];
      if (deepest === undefined) return { candidates: [] };
      const searchIn = (categoryIds: readonly Id<'Category'>[]) =>
        read(scope, () =>
          deps.reader.search(market, {
            textSearchConfig: deps.policy.settings(market).textSearchConfig,
            text: null,
            categoryIds,
            limit: SIMILAR_CANDIDATE_CAP,
            offset: 0,
          }),
        );
      let hits = await searchIn([deepest.id]);
      if (hits === UNAVAILABLE) return UNAVAILABLE;
      const products = new Set(hits.filter(others).map((hit) => hit.productId));
      if (products.size < SIMILAR_MIN_PRODUCTS && deepest.parentId !== null) {
        const wider = await categoriesOf(scope, deepest.parentId, true);
        if (wider === UNAVAILABLE) return UNAVAILABLE;
        hits = await searchIn(wider);
        if (hits === UNAVAILABLE) return UNAVAILABLE;
      }
      return { candidates: groupedByProduct(hits, others, depth) };
    }
    case 'same-brand': {
      const brands = await deps.tiles.brandsOfProducts(context, [open.productId]);
      if (brands === null) return UNAVAILABLE;
      const brandId = brands.get(open.productId);
      if (brandId === undefined) return { candidates: [] };
      const brand = await deps.brands.productIdsOfBrand(context, brandId);
      if (brand === null) return UNAVAILABLE;
      const hits = await read(scope, () =>
        deps.shelves.browseByProducts(market, brand.productIds, null, SHOWCASE_BROWSE_DEPTH, 0),
      );
      return hits === UNAVAILABLE
        ? UNAVAILABLE
        : { candidates: groupedByProduct(hits, others, depth) };
    }
    case 'same-seller': {
      const hits = await read(scope, () =>
        deps.shelves.browseBySeller(market, open.sellerId, null, SHOWCASE_BROWSE_DEPTH, 0),
      );
      return hits === UNAVAILABLE
        ? UNAVAILABLE
        : { candidates: groupedByProduct(hits, others, depth) };
    }
    case 'picked': {
      // Picked for this product (phase 5): catalog's hand-ordered links, live products only, in
      // the admin's order; search keeps those with an Offer a buyer may see.
      const picked = await deps.tiles.pickedProducts(context, open.productId);
      if (picked === null) return UNAVAILABLE;
      const productIds = picked.filter((id) => id !== open.productId);
      const hits = await read(scope, () =>
        deps.shelves.byProductIds(market, productIds, OFFERS_PER_PRODUCT),
      );
      if (hits === UNAVAILABLE) return UNAVAILABLE;
      return {
        candidates: firstOfEachProduct(productIds, hits)
          .map((offers) =>
            offers.filter(others).map((hit) => ({ hit, special: null, pinned: false })),
          )
          .filter((group) => group.length > 0),
      };
    }
    default: {
      // Bought together: ordering's product pairs, most buyers first.
      const paired = await deps.ranks.boughtTogether(
        context,
        open.productId,
        BOUGHT_TOGETHER_LIMIT,
      );
      if (paired === null) return UNAVAILABLE;
      const productIds = paired.filter((id) => id !== open.productId);
      const hits = await read(scope, () =>
        deps.shelves.byProductIds(market, productIds, OFFERS_PER_PRODUCT),
      );
      if (hits === UNAVAILABLE) return UNAVAILABLE;
      return {
        candidates: firstOfEachProduct(productIds, hits)
          .map((offers) =>
            offers.filter(others).map((hit) => ({ hit, special: null, pinned: false })),
          )
          .filter((group) => group.length > 0),
      };
    }
  }
}

/**
 * The order of "similar" (design v2, section 3.1): shared facets (attributes, brand, country) and
 * a price within half to twice the open product's, most first; the approved diet and free-from
 * facets the open product holds break ties only (never a claim on a card); then the source order.
 */
function similarOrder(
  open: OpenProduct,
  entries: readonly Priced[],
  units: ReadonlyMap<Id<'Offer'>, HitSellUnits>,
): Priced[] {
  const food = (code: string) =>
    code.startsWith('food-diet=') || code.startsWith('food-free-from=');
  const scored = entries.map((entry, index) => {
    let shared = 0;
    let diet = 0;
    for (const code of units.get(entry.candidate.hit.offerId)?.facetCodes ?? []) {
      if (!open.facetCodes.has(code)) continue;
      if (food(code)) diet += 1;
      else if (!code.startsWith('food-')) shared += 1;
    }
    const near =
      open.price !== null &&
      entry.price !== null &&
      entry.price.currency === open.price.currency &&
      entry.price.amount * 2n >= open.price.amount &&
      entry.price.amount <= open.price.amount * 2n;
    return { entry, score: shared + (near ? 1 : 0), diet, index };
  });
  return scored
    .sort((a, b) => b.score - a.score || b.diet - a.diet || a.index - b.index)
    .map((row) => row.entry);
}

/** The categories a category id covers: it and its live subcategories, or itself alone. */
async function categoriesOf(
  scope: Scope,
  categoryId: Id<'Category'>,
  withSubcategories: boolean,
): Promise<readonly Id<'Category'>[] | Unavailable> {
  if (!withSubcategories) return [categoryId];
  return (await scope.deps.categories.subtreeOf(scope.context, categoryId)) ?? UNAVAILABLE;
}

const logger = new Logger('ShowcaseProducts');

/**
 * Runs a read of search's own read model in one read-only unit; a fault is unavailable. It is
 * logged, because the buyer only sees that the row is missing: the error's name, the Market and the
 * correlation id, never its message or a value.
 */
async function read<T>(scope: Scope, work: () => Promise<T>): Promise<T | Unavailable> {
  try {
    const result = await scope.deps.unitOfWork.run(
      scope.context.market,
      async () => ok(await work()),
      { readOnly: true },
    );
    return result.ok ? result.value : UNAVAILABLE;
  } catch (error) {
    logger.warn({
      msg: 'search.showcase-read.failed',
      error: error instanceof Error ? error.name : 'unknown',
      marketId: scope.context.market.marketId,
      correlationId: scope.context.correlationId,
    });
    return UNAVAILABLE;
  }
}

/** The specials in force (the first published unit of each Offer), newest first, by Offer. */
async function specialsOf(
  scope: Scope,
): Promise<ReadonlyMap<Id<'Offer'>, ShelfSpecial> | Unavailable> {
  const specials = await scope.deps.sources.specials(scope.context, SHOWCASE_SPECIALS_DEPTH);
  if (specials === null) return UNAVAILABLE;
  const published = await scope.deps.variants.published(scope.context, [
    ...new Set(specials.map((special) => special.offerId)),
  ]);
  if (published === null) return UNAVAILABLE;
  const firstOf = new Map<Id<'Offer'>, ShelfSpecial>();
  for (const special of specials) {
    if (firstOf.has(special.offerId)) continue;
    if (published.get(special.offerId)?.has(special.variantId) !== true) continue;
    firstOf.set(special.offerId, special);
  }
  return firstOf;
}

/** The first Offer document of each product, in the products' order. */
function firstOfEachProduct(
  productIds: readonly Id<'Product'>[],
  hits: readonly OfferHit[],
): OfferHit[][] {
  const byProduct = new Map<Id<'Product'>, OfferHit[]>();
  for (const hit of hits) {
    const own = byProduct.get(hit.productId) ?? [];
    own.push(hit);
    byProduct.set(hit.productId, own);
  }
  return productIds.map((productId) => byProduct.get(productId) ?? []);
}

/**
 * The candidates of one source, in its order, after the document-level filters (`keep`). Every
 * Offer of a product is a candidate only for hand-picked and pinned products (the first one that
 * can be shown wins); a source of Offers gives Offers.
 */
async function sourceCandidates(
  scope: Scope,
  source: ShowcaseProductSource,
  items: ShowcaseItems,
  keep: (hit: OfferHit) => boolean,
  specials: () => Promise<ReadonlyMap<Id<'Offer'>, ShelfSpecial> | Unavailable>,
): Promise<{ readonly candidates: Candidate[][] } | Unavailable> {
  const { deps, context } = scope;
  const { market } = context;
  const depth = SHOWCASE_CANDIDATE_DEPTH;
  const single = (hits: readonly OfferHit[], special?: ReadonlyMap<Id<'Offer'>, ShelfSpecial>) =>
    hits
      .filter(keep)
      .slice(0, depth)
      .map((hit) => [{ hit, special: special?.get(hit.offerId) ?? null, pinned: false }]);

  switch (source.kind) {
    case 'specials': {
      const firstOf = await specials();
      if (firstOf === UNAVAILABLE) return UNAVAILABLE;
      const hits = await read(scope, () => deps.shelves.byOfferIds(market, [...firstOf.keys()]));
      if (hits === UNAVAILABLE) return UNAVAILABLE;
      const byId = new Map(hits.map((hit) => [hit.offerId, hit] as const));
      const ordered = [...firstOf.keys()].flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []));
      return { candidates: single(ordered, firstOf) };
    }
    case 'bestsellers': {
      // Every rank is read until enough pass the filters (a category filter over all ranks, not
      // the top 100: Mojtaba, design review must 1); only Offers that really sold are ranked.
      const found: OfferHit[] = [];
      let afterRank = 0;
      while (afterRank < SALES_RANK_READ_LIMIT && found.length < depth) {
        const page = await deps.ranks.page(context, source.window, afterRank, SALES_RANK_PAGE);
        if (page === null) return UNAVAILABLE;
        if (page.offerIds.length > 0) {
          const hits = await read(scope, () => deps.shelves.byOfferIds(market, page.offerIds));
          if (hits === UNAVAILABLE) return UNAVAILABLE;
          const byId = new Map(hits.map((hit) => [hit.offerId, hit] as const));
          for (const offerId of page.offerIds) {
            const hit = byId.get(offerId);
            if (hit !== undefined && keep(hit)) found.push(hit);
          }
        }
        if (page.nextAfterRank === null) break;
        afterRank = page.nextAfterRank;
      }
      return { candidates: single(found) };
    }
    case 'new-arrivals': {
      const hits = await read(scope, () =>
        deps.documents.newest(market, null, SHOWCASE_BROWSE_DEPTH),
      );
      return hits === UNAVAILABLE ? UNAVAILABLE : { candidates: single(hits) };
    }
    case 'top-rated': {
      const ranked = await read(scope, async () => {
        const productIds = await deps.documents.topRatedProductIds(market, depth);
        const hits = await deps.shelves.byProductIds(market, productIds, 1);
        return firstOfEachProduct(productIds, hits).flat();
      });
      return ranked === UNAVAILABLE ? UNAVAILABLE : { candidates: single(ranked) };
    }
    case 'category':
    case 'page-context': {
      const categoryId = source.kind === 'category' ? source.categoryId : scope.pageCategoryId;
      // "This page" on a page without a category shows nothing (the showcase is hidden).
      if (categoryId === null) return { candidates: [] };
      const categoryIds = await categoriesOf(
        scope,
        categoryId as Id<'Category'>,
        source.kind === 'category' ? source.includeSubcategories : true,
      );
      if (categoryIds === UNAVAILABLE) return UNAVAILABLE;
      const hits = await read(scope, () =>
        deps.reader.search(market, {
          textSearchConfig: deps.policy.settings(market).textSearchConfig,
          text: null,
          categoryIds,
          limit: SHOWCASE_BROWSE_DEPTH,
          offset: 0,
        }),
      );
      return hits === UNAVAILABLE ? UNAVAILABLE : { candidates: single(hits) };
    }
    case 'brand': {
      const brand = await deps.brands.productIdsOfBrand(context, source.brandId);
      if (brand === null) return UNAVAILABLE;
      const hits = await read(scope, () =>
        deps.shelves.browseByProducts(market, brand.productIds, null, SHOWCASE_BROWSE_DEPTH, 0),
      );
      return hits === UNAVAILABLE ? UNAVAILABLE : { candidates: single(hits) };
    }
    case 'seller': {
      const hits = await read(scope, () =>
        deps.shelves.browseBySeller(
          market,
          source.sellerId as Id<'Seller'>,
          null,
          SHOWCASE_BROWSE_DEPTH,
          0,
        ),
      );
      return hits === UNAVAILABLE ? UNAVAILABLE : { candidates: single(hits) };
    }
    case 'for-you':
    case 'recently-viewed': {
      // One buyer's own shelf, read by the personal route with consent; empty anywhere else.
      if (scope.personal === null) return { candidates: [] };
      return {
        candidates: scope.personal.groups
          .map((offers) =>
            offers.filter(keep).map((hit) => ({ hit, special: null, pinned: false })),
          )
          .filter((group) => group.length > 0)
          .slice(0, depth),
      };
    }
    case 'similar':
    case 'same-brand':
    case 'same-seller':
    case 'bought-together':
    case 'picked':
      // Related to the open product (related products design v2); nothing on a page without one.
      return relatedCandidates(scope, source.kind, keep);
    case 'chosen': {
      // Hand-picked products, in the admin's order; the filters do not narrow them.
      const productIds = items.chosen as readonly Id<'Product'>[];
      const hits = await read(scope, () =>
        deps.shelves.byProductIds(market, productIds, OFFERS_PER_PRODUCT),
      );
      if (hits === UNAVAILABLE) return UNAVAILABLE;
      return {
        candidates: firstOfEachProduct(productIds, hits).map((offers) =>
          offers.map((hit) => ({ hit, special: null, pinned: false })),
        ),
      };
    }
  }
}

/** The document-level filters of a showcase (categories, brand, seller, left-out products). */
async function documentFilter(
  scope: Scope,
  filters: ShowcaseProductFilters | null,
  excluded: ReadonlySet<string>,
): Promise<((hit: OfferHit) => boolean) | Unavailable> {
  let inCategories: ReadonlySet<Id<'Category'>> | null = null;
  if (filters?.categoryId != null) {
    const ids = await categoriesOf(
      scope,
      filters.categoryId as Id<'Category'>,
      filters.includeSubcategories,
    );
    if (ids === UNAVAILABLE) return UNAVAILABLE;
    inCategories = new Set(ids);
  }
  let ofBrand: ReadonlySet<Id<'Product'>> | null = null;
  if (filters?.brandId != null) {
    const brand = await scope.deps.brands.productIdsOfBrand(scope.context, filters.brandId);
    if (brand === null) return UNAVAILABLE;
    ofBrand = new Set(brand.productIds);
  }
  const sellerId = filters?.sellerId ?? null;
  return (hit) =>
    !excluded.has(hit.productId) &&
    (inCategories === null || hit.categoryIds.some((id) => inCategories.has(id))) &&
    (ofBrand === null || ofBrand.has(hit.productId)) &&
    (sellerId === null || hit.sellerId === sellerId);
}

interface Priced {
  readonly candidate: Candidate;
  readonly price: Money | null;
  readonly priceFrom: boolean;
  readonly cartVariantId: Id<'Variant'> | null;
  /** The units `price` is taken from: a sale is looked for on these. */
  readonly units: readonly MatchingUnit[];
  /** The sale that makes one of them the cheapest now, and the earlier price it may ask to show. */
  readonly sale: ReturnType<typeof lowestSaleOf>;
}

/** What the card costs a buyer now. */
const costOf = (entry: Priced): Money | null => entry.sale?.sale.from ?? entry.price;

const compareAmounts = (a: Money | null, b: Money | null): number => {
  if (a === null || b === null) return a === null ? (b === null ? 0 : 1) : -1;
  return a.amount < b.amount ? -1 : a.amount > b.amount ? 1 : 0;
};

/**
 * Builds one source's list: candidates, the visibility re-check, prices, the unit-level filters,
 * the order, the per-seller cap and pins. Returns up to `want` priced entries.
 */
async function listOf(
  scope: Scope,
  config: ShowcaseConfig,
  source: ShowcaseProductSource,
  items: ShowcaseItems,
  usePins: boolean,
  want: number,
  specials: () => Promise<ReadonlyMap<Id<'Offer'>, ShelfSpecial> | Unavailable>,
): Promise<Priced[] | Unavailable> {
  const { deps, context } = scope;
  const { market } = context;
  const filters = source.kind === 'chosen' ? null : config.filters;
  const excluded = new Set<string>(source.kind === 'chosen' ? [] : items.excluded);
  const keep = await documentFilter(scope, filters, excluded);
  if (keep === UNAVAILABLE) return UNAVAILABLE;
  const fromSource = await sourceCandidates(scope, source, items, keep, specials);
  if (fromSource === UNAVAILABLE) return UNAVAILABLE;

  // Pins: the admin's products first, in their order (never on a ranked or hand-picked list).
  let pinnedGroups: Candidate[][] = [];
  if (usePins && items.pinned.length > 0) {
    const productIds = items.pinned as readonly Id<'Product'>[];
    const hits = await read(scope, () =>
      deps.shelves.byProductIds(market, productIds, OFFERS_PER_PRODUCT),
    );
    if (hits === UNAVAILABLE) return UNAVAILABLE;
    pinnedGroups = firstOfEachProduct(productIds, hits).map((offers) =>
      offers.map((hit) => ({ hit, special: null, pinned: true })),
    );
  }

  // The open product is never shown by a showcase of its own page, pinned or hand-picked too.
  const groups = [...pinnedGroups, ...fromSource.candidates].filter(
    (group) =>
      scope.excludeProductId === null || group[0]?.hit.productId !== scope.excludeProductId,
  );
  const all = groups.flat();
  const visible = await deps.visibility.visible(context, [
    ...new Map(all.map((c) => [c.hit.offerId, c.hit] as const)).values(),
  ]);
  if (visible === null) return UNAVAILABLE;

  // A related source shows each product by its cheapest Offer that can be shown (ties by Offer
  // id), so its units are read for every visible Offer of the group (design v2, section 3.2).
  const related = isRelated(source.kind);
  let groupUnits: ReadonlyMap<Id<'Offer'>, HitSellUnits> | null = null;
  if (related) {
    const read_ = await read(scope, () =>
      deps.sellUnits.sellUnitsOf(market, [
        ...new Set(all.filter((c) => visible.has(c.hit.offerId)).map((c) => c.hit.offerId)),
      ]),
    );
    if (read_ === UNAVAILABLE) return UNAVAILABLE;
    groupUnits = read_;
  }

  // One shown Offer per product: the first of its group that can be shown.
  const seenProducts = new Set<Id<'Product'>>();
  const shown: Candidate[] = [];
  for (const group of groups) {
    const showable = group.filter((candidate) => visible.has(candidate.hit.offerId));
    const first = groupUnits === null ? showable[0] : cheapestFirst(showable, groupUnits)[0];
    if (first === undefined || seenProducts.has(first.hit.productId)) continue;
    seenProducts.add(first.hit.productId);
    shown.push(first);
  }

  const units =
    groupUnits ??
    (await read(scope, () =>
      deps.sellUnits.sellUnitsOf(
        market,
        shown.map((candidate) => candidate.hit.offerId),
      ),
    ));
  if (units === UNAVAILABLE) return UNAVAILABLE;
  let onSpecial: ReadonlyMap<Id<'Offer'>, ShelfSpecial> | null = null;
  if (filters?.specialsOnly === true) {
    const map = await specials();
    if (map === UNAVAILABLE) return UNAVAILABLE;
    onSpecial = map;
  }

  let priced: Priced[] = shown.flatMap((candidate) => {
    const special = candidate.special ?? onSpecial?.get(candidate.hit.offerId) ?? null;
    const withSpecial = { ...candidate, special };
    if (special !== null) {
      return [
        {
          candidate: withSpecial,
          price: special.price,
          priceFrom: false,
          cartVariantId: special.variantId,
          units: [{ variantId: special.variantId, price: special.price }],
          sale: null,
        },
      ];
    }
    if (onSpecial !== null && !candidate.pinned) return [];
    const own = units.get(candidate.hit.offerId);
    const match =
      own === undefined
        ? { price: null, cartVariantId: null }
        : matchVariants({ ...own, groups: [], price: null });
    return [
      {
        candidate: withSpecial,
        price: match.price?.from ?? null,
        priceFrom: match.price?.varies === true,
        cartVariantId: match.cartVariantId,
        units: own === undefined ? [] : matchingUnits({ ...own, groups: [], price: null }),
        sale: null,
      },
    ];
  });

  // What each card costs now, before the price filter and the order: both follow the shown price.
  const saleUnits = priced.map(({ candidate: { hit }, units: own }) =>
    own.map((unit) => ({
      ...unit,
      offerId: hit.offerId,
      sellerId: hit.sellerId,
      productId: hit.productId,
    })),
  );
  const sales = await salesOf(deps.sales, context, saleUnits.flat());
  priced = priced.map((entry, index) => ({
    ...entry,
    sale: lowestSaleOf(saleUnits[index]!, sales),
  }));

  // Unit-level filters (pins are the admin's own choice and stay).
  if (filters !== null) {
    priced = priced.filter((entry) => {
      if (entry.candidate.pinned) return true;
      const price = costOf(entry);
      if (filters.inStockOnly && price === null) return false;
      if (filters.priceMin !== null && (price === null || price.amount < BigInt(filters.priceMin)))
        return false;
      if (filters.priceMax !== null && (price === null || price.amount > BigInt(filters.priceMax)))
        return false;
      return true;
    });
  }

  // The order, after the pins (a stable sort: ties keep the source's order).
  const pins = priced.filter((entry) => entry.candidate.pinned);
  let rest = priced.filter((entry) => !entry.candidate.pinned);
  if (source.kind === 'similar' && config.order === 'source') {
    const open = await openProductOf(scope);
    if (open === UNAVAILABLE) return UNAVAILABLE;
    if (open !== null) rest = similarOrder(open, rest, units);
  } else if (config.order === 'cheapest') {
    rest = [...rest].sort((a, b) => compareAmounts(costOf(a), costOf(b)));
  } else if (config.order === 'ending-soonest') {
    const end = (entry: Priced) =>
      entry.candidate.special?.endsAt.epochMilliseconds ?? Number.MAX_SAFE_INTEGER;
    rest = [...rest].sort((a, b) => end(a) - end(b));
  } else if (config.order === 'newest') {
    const listed = await read(scope, () =>
      deps.documents.listedAt(
        market,
        rest.map((entry) => entry.candidate.hit.offerId),
      ),
    );
    if (listed === UNAVAILABLE) return UNAVAILABLE;
    const at = (entry: Priced) => listed.get(entry.candidate.hit.offerId) ?? 0;
    rest = [...rest].sort((a, b) => at(b) - at(a));
  }

  // The per-seller cap (balance); pins count towards it but are never dropped.
  const perSeller = new Map<Id<'Seller'>, number>();
  const capped: Priced[] = [];
  for (const entry of [...pins, ...rest]) {
    const sellerId = entry.candidate.hit.sellerId;
    const count = perSeller.get(sellerId) ?? 0;
    if (
      !entry.candidate.pinned &&
      config.perSellerLimit !== null &&
      count >= config.perSellerLimit
    ) {
      continue;
    }
    perSeller.set(sellerId, count + 1);
    capped.push(entry);
    if (capped.length >= want) break;
  }
  return capped;
}

/** The earlier price a card would show: the regular one of a special, else the one before a sale. */
function wasAskOf({ candidate: { hit, special }, sale }: Priced): WasAsk | null {
  if (special === null) return sale?.was ?? null;
  const { price, regularPrice } = special;
  return regularPrice.currency !== price.currency || regularPrice.amount <= price.amount
    ? null
    : {
        offerId: special.offerId,
        variantId: special.variantId,
        sellerId: hit.sellerId,
        productId: hit.productId,
        price: regularPrice,
      };
}

/** The card facts of the entries: photo, seller name, seals, few left, was price and stars. */
async function cardsOf(
  scope: Scope,
  config: ShowcaseConfig,
  entries: readonly Priced[],
  ranked: boolean,
): Promise<ShowcaseProductItem[] | Unavailable> {
  const card = config.card;
  const base = entries.map((entry) => ({
    ...itemOf(entry.candidate.hit),
    entry,
  }));
  const [pictured, described] = await Promise.all([
    withPrimaryImages(scope.deps.images, scope.context, base),
    withCardFacts(scope.deps.cards, scope.context, base, (item) => item.entry.cartVariantId),
  ]);
  const showWas = card === null || card.wasPrice || card.discountBadge;
  const wasPrices = await allowedWasPrices(
    scope.deps.wasPrice,
    scope.context,
    entries.map((entry) => (showWas ? wasAskOf(entry) : null)),
  );
  let ratings: ReadonlyMap<Id<'Product'>, { count: number; sum: number }> = new Map();
  if (card?.rating === true && entries.length > 0) {
    const read_ = await read(scope, () =>
      scope.deps.documents.ratings(
        scope.context.market,
        entries.map((entry) => entry.candidate.hit.productId),
      ),
    );
    // Stars are a nicety: a failed read shows none rather than hiding the showcase.
    if (read_ !== UNAVAILABLE) ratings = read_;
  }
  return pictured.map((item, index) => {
    const { entry, ...facts } = item;
    const { sellerName, badges, onlyLeft } = described[index]!;
    const special = entry.candidate.special;
    const stars = ratings.get(entry.candidate.hit.productId);
    return {
      ...facts,
      sellerName: card === null || card.sellerName ? sellerName : null,
      badges,
      onlyLeft: card === null || card.fewLeft ? onlyLeft : null,
      price: entry.price,
      priceFrom: entry.priceFrom,
      cartVariantId: entry.cartVariantId,
      special:
        special === null
          ? null
          : {
              variantId: special.variantId,
              regularPrice: wasPrices[index] ?? null,
              endsAt: special.endsAt,
            },
      sale: entry.sale === null ? null : { ...entry.sale.sale, was: wasPrices[index] ?? null },
      rank: ranked ? index + 1 : null,
      rating:
        stars === undefined || stars.count === 0
          ? null
          : { average: Math.round((stars.sum / stars.count) * 10) / 10, count: stars.count },
      pinned: entry.candidate.pinned,
    };
  });
}

interface ChosenEntries {
  readonly from: BuiltProductShowcase['from'];
  readonly entries: readonly Priced[];
  readonly ranked: boolean;
  readonly chosen: boolean;
}

/** The entries a showcase shows now, from its source or its fallback; UNAVAILABLE on a failed read. */
async function chooseEntries(
  scope: Scope,
  config: ShowcaseConfig,
  items: ShowcaseItems,
): Promise<ChosenEntries | Unavailable> {
  // The specials in force are read at most once per showcase, and only when needed.
  let specials: Promise<ReadonlyMap<Id<'Offer'>, ShelfSpecial> | Unavailable> | null = null;
  const specialsOnce = () => (specials ??= specialsOf(scope));
  const want = config.limit + DEDUPE_SPARE;
  const source = config.source as ShowcaseProductSource;
  const ranked = source.kind === 'bestsellers' && config.layout === 'ranked-list';
  const chosen = source.kind === 'chosen';
  const personal = source.kind === 'for-you' || source.kind === 'recently-viewed';
  const usePins = !ranked && !chosen && !personal;

  const main = await listOf(scope, config, source, items, usePins, want, specialsOnce);
  if (main === UNAVAILABLE) return UNAVAILABLE;
  if (main.length >= config.minimum) return { from: 'source', entries: main, ranked, chosen };
  if (config.fallback !== null) {
    const fallback = await listOf(
      scope,
      config,
      config.fallback.source,
      { chosen: [], pinned: [], excluded: items.excluded },
      false,
      want,
      specialsOnce,
    );
    if (fallback === UNAVAILABLE) return UNAVAILABLE;
    if (fallback.length >= config.minimum) {
      return { from: 'fallback', entries: fallback, ranked: false, chosen: false };
    }
  }
  return { from: 'none', entries: [], ranked: false, chosen: false };
}

/**
 * The products of one live product showcase: its source, else its fallback when the source is
 * under the minimum, else nothing (hidden). `null` when a source or check cannot be read: the
 * showcase is then not shown at all (fail closed), and the answer is not cached.
 */
export async function buildProductShowcase(
  deps: ShowcaseDependencies,
  context: CallContext,
  showcase: {
    readonly config: ShowcaseConfig;
    readonly items: ShowcaseItems;
    readonly pageCategoryId: Id<'Category'> | null;
    /** The product page's own product, left out of the list; absent elsewhere. */
    readonly excludeProductId?: Id<'Product'> | null;
    /** Only the personal showcase route passes the buyer's candidates. */
    readonly personal?: PersonalCandidates | null;
  },
): Promise<BuiltProductShowcase | null> {
  const { config, items } = showcase;
  const scope: Scope = {
    deps,
    context,
    pageCategoryId: showcase.pageCategoryId,
    excludeProductId: showcase.excludeProductId ?? null,
    personal: showcase.personal ?? null,
  };
  const picked = await chooseEntries(scope, config, items);
  if (picked === UNAVAILABLE) return null;
  const cards = await cardsOf(scope, config, picked.entries, picked.ranked);
  if (cards === UNAVAILABLE) return null;
  const ends = cards.flatMap(({ special, sale }) =>
    [special?.endsAt, sale?.endsAt].flatMap((end) => (end == null ? [] : [end.epochMilliseconds])),
  );
  return {
    from: picked.from,
    items: cards,
    limit: config.limit,
    minimum: config.minimum,
    ranked: picked.ranked,
    chosen: picked.chosen,
    expiresAt: ends.length === 0 ? null : Math.min(...ends),
  };
}

/**
 * What a product showcase would show now, without its cards (the health check, under the system
 * actor: no photos, seller names, seals or was prices, which are buyer-only reads): where its
 * products come from and how many it shows (at most its count). No page: a "this page" source is
 * not checked by the caller. `null` when a source could not be read.
 */
export async function checkProductShowcase(
  deps: ShowcaseDependencies,
  context: CallContext,
  showcase: { readonly config: ShowcaseConfig; readonly items: ShowcaseItems },
): Promise<{ readonly from: BuiltProductShowcase['from']; readonly count: number } | null> {
  const scope: Scope = {
    deps,
    context,
    pageCategoryId: null,
    excludeProductId: null,
    personal: null,
  };
  const picked = await chooseEntries(scope, showcase.config, showcase.items);
  if (picked === UNAVAILABLE) return null;
  return { from: picked.from, count: Math.min(picked.entries.length, showcase.config.limit) };
}

/**
 * Page de-duplication (design v5, section 5): in the request's order, a product an upper showcase
 * shows is left out of a lower one. Ranked and hand-picked showcases and pinned products are
 * exempt (they keep and still claim their products). When leaving the duplicates out would take a
 * showcase under its minimum, it keeps them. Each answer is cut to its count. Pure.
 */
export function dedupeShowcases<T extends BuiltProductShowcase>(
  showcases: readonly (T | null)[],
): (T | null)[] {
  const seen = new Set<Id<'Product'>>();
  return showcases.map((showcase) => {
    if (showcase === null) return null;
    const exempt = showcase.ranked || showcase.chosen;
    let items = showcase.items.slice(0, showcase.limit);
    if (!exempt) {
      const fresh = showcase.items.filter((item) => item.pinned || !seen.has(item.productId));
      if (fresh.length >= showcase.minimum) items = fresh.slice(0, showcase.limit);
    }
    for (const item of items) seen.add(item.productId);
    return { ...showcase, items };
  });
}
