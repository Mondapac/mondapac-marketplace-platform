import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { ShowcaseCategory } from '../../catalog';
import type { ShowcaseConfig, ShowcaseItems, ShowcaseRankWindow } from '../../storefront';
import { SHOWCASE_TILE_RANKS } from '../domain/showcase-query';
import type { OfferHit } from '../domain/offer-document';
import type { ShowcaseDependencies } from './showcase-dependencies';

/**
 * One tile of a brand or category showcase: a brand (its logo by image id; the site builds the URL
 * by code) or a category (its image URL from catalog, or null: the site's built-in art). Public
 * catalog fields only.
 */
export interface ShowcaseTile {
  readonly id: Id<'Brand'> | Id<'Category'>;
  readonly slug: string;
  readonly name: string;
  /** Brands: the logo image and its alt text; null for categories and brands without a logo. */
  readonly logoImageId: string | null;
  readonly logoAlt: string | null;
  /** Categories: the category image; null for brands and categories without one. */
  readonly imageUrl: string | null;
}

/** A built brand or category showcase; tiles have no fallback (design v5: products only). */
export interface BuiltTileShowcase {
  readonly from: 'source' | 'none';
  readonly tiles: readonly ShowcaseTile[];
}

/**
 * The tiles of a brand or category showcase now (design v5, sections 3 and 5): `chosen` in the
 * admin's order, `subcategories` of one category in the tree's order, `bestselling` brands or
 * categories by how many of their products are in the first {@link SHOWCASE_TILE_RANKS} sales
 * ranks of the window (a tie by the best rank), never filled with unsold ones. Only active brands
 * and categories with live products; cut to the showcase's count. Under its minimum the showcase
 * is hidden (`none`). `null` when a source could not be read: the caller leaves it out.
 */
export async function buildTileShowcase(
  deps: ShowcaseDependencies,
  context: CallContext,
  showcase: {
    readonly content: 'brand' | 'category';
    readonly config: ShowcaseConfig;
    readonly items: ShowcaseItems;
    /** The buyer's language for category names; absent or null: the Market's default. */
    readonly language?: string | null;
  },
): Promise<BuiltTileShowcase | null> {
  const { config } = showcase;
  const tiles =
    showcase.content === 'brand'
      ? await brandTiles(deps, context, config, showcase.items)
      : await categoryTiles(deps, context, config, showcase.items, showcase.language ?? null);
  if (tiles === null) return null;
  const cut = tiles.slice(0, config.limit);
  return cut.length < config.minimum ? { from: 'none', tiles: [] } : { from: 'source', tiles: cut };
}

async function brandTiles(
  deps: ShowcaseDependencies,
  context: CallContext,
  config: ShowcaseConfig,
  items: ShowcaseItems,
): Promise<ShowcaseTile[] | null> {
  let brandIds: readonly string[];
  if (config.source.kind === 'chosen') {
    brandIds = items.chosen;
  } else if (config.source.kind === 'bestselling') {
    const ranked = await rankedProducts(deps, context, config.source.window);
    if (ranked === null) return null;
    const brandOf = await deps.tiles.brandsOfProducts(
      context,
      ranked.map((entry) => entry.productId),
    );
    if (brandOf === null) return null;
    brandIds = byCount(
      ranked.flatMap((entry) => {
        const brandId = brandOf.get(entry.productId);
        return brandId === undefined ? [] : [{ key: brandId, ...entry }];
      }),
    ).slice(0, config.limit);
  } else {
    return [];
  }
  if (brandIds.length === 0) return [];
  const cards = await deps.tiles.brandCards(context, brandIds);
  if (cards === null) return null;
  return cards.map((card) => ({
    id: card.id,
    slug: card.slug,
    name: card.name,
    logoImageId: card.logoImageId,
    logoAlt: card.logoAlt,
    imageUrl: null,
  }));
}

async function categoryTiles(
  deps: ShowcaseDependencies,
  context: CallContext,
  config: ShowcaseConfig,
  items: ShowcaseItems,
  language: string | null,
): Promise<ShowcaseTile[] | null> {
  const tree = await deps.tiles.categories(context, language);
  if (tree === null) return null;
  const live = new Map(
    tree.filter((category) => category.hasLiveProducts).map((category) => [category.id, category]),
  );
  let chosen: ShowcaseCategory[];
  const source = config.source;
  if (source.kind === 'chosen') {
    chosen = items.chosen.flatMap((id) => {
      const category = live.get(id as Id<'Category'>);
      return category === undefined ? [] : [category];
    });
  } else if (source.kind === 'subcategories') {
    chosen = [...live.values()]
      .filter((category) => category.parentId === source.categoryId)
      .sort((a, b) => a.position - b.position || a.name.localeCompare(b.name));
  } else if (source.kind === 'bestselling') {
    const ranked = await rankedProducts(deps, context, source.window);
    if (ranked === null) return null;
    chosen = byCount(
      ranked.flatMap((entry) =>
        entry.categoryIds.filter((id) => live.has(id)).map((id) => ({ key: id, ...entry })),
      ),
    ).flatMap((id) => {
      const category = live.get(id as Id<'Category'>);
      return category === undefined ? [] : [category];
    });
  } else {
    return [];
  }
  return chosen.map((category) => ({
    id: category.id,
    slug: category.slug,
    name: category.name,
    logoImageId: null,
    logoAlt: null,
    imageUrl: category.imageUrl,
  }));
}

interface RankedProduct {
  readonly productId: Id<'Product'>;
  readonly categoryIds: readonly Id<'Category'>[];
  /** 0 for the best seller. */
  readonly rank: number;
}

/**
 * The products of the first {@link SHOWCASE_TILE_RANKS} sales ranks of the window, best rank
 * first, once each, re-checked with catalog and sellers. `null` when a read failed.
 */
async function rankedProducts(
  deps: ShowcaseDependencies,
  context: CallContext,
  window: ShowcaseRankWindow,
): Promise<RankedProduct[] | null> {
  const page = await deps.ranks.page(context, window, 0, SHOWCASE_TILE_RANKS);
  if (page === null) return null;
  if (page.offerIds.length === 0) return [];
  let hits: readonly OfferHit[];
  try {
    const read = await deps.unitOfWork.run(
      context.market,
      async () => ok(await deps.shelves.byOfferIds(context.market, page.offerIds)),
      { readOnly: true },
    );
    if (!read.ok) return null;
    hits = read.value;
  } catch {
    return null;
  }
  const visible = await deps.visibility.visible(context, hits);
  if (visible === null) return null;
  const hitOf = new Map(hits.map((hit) => [hit.offerId, hit]));
  const seen = new Set<Id<'Product'>>();
  const ranked: RankedProduct[] = [];
  page.offerIds.forEach((offerId, rank) => {
    const hit = hitOf.get(offerId);
    if (hit === undefined || !visible.has(offerId) || seen.has(hit.productId)) return;
    seen.add(hit.productId);
    ranked.push({ productId: hit.productId, categoryIds: hit.categoryIds, rank });
  });
  return ranked;
}

/** Keys by how many products name them, most first; a tie by the best rank, then the key. */
function byCount(entries: readonly { readonly key: string; readonly rank: number }[]): string[] {
  const tally = new Map<string, { count: number; best: number }>();
  for (const { key, rank } of entries) {
    const current = tally.get(key);
    if (current === undefined) tally.set(key, { count: 1, best: rank });
    else tally.set(key, { count: current.count + 1, best: Math.min(current.best, rank) });
  }
  return [...tally.entries()]
    .sort(([ka, a], [kb, b]) => b.count - a.count || a.best - b.best || ka.localeCompare(kb))
    .map(([key]) => key);
}
