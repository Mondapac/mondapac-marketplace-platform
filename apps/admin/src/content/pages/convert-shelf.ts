import type { ShowcaseConfig } from '../showcases/showcase-types.ts';

// "Convert to showcase" (showcases design v5, section 8): a product shelf of a page becomes a
// draft product showcase with the same source, title and size. The shelf sources a showcase has no
// equal for (a tag, or the personal ones) cannot be converted; the shelf keeps working as it is.

interface ShelfConfig {
  readonly title?: unknown;
  readonly source?: {
    readonly kind?: unknown;
    readonly id?: unknown;
    readonly productIds?: unknown;
  };
  readonly limit?: unknown;
}

export interface ShelfConversion {
  /** What the new showcase shows. */
  readonly content: 'product' | 'category';
  /** The settings to put on top of the new showcase's default ones. */
  readonly settings: Partial<ShowcaseConfig>;
  readonly chosen: readonly string[];
}

const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : null;

/** A shelf's settings as a showcase's, or null when its source has no showcase equal. */
export function convertShelf(config: Readonly<Record<string, unknown>>): ShelfConversion | null {
  const shelf = config as ShelfConfig;
  const kind = shelf.source?.kind;
  const id = text(shelf.source?.id);
  let source: ShowcaseConfig['source'] | null = null;
  let chosen: readonly string[] = [];
  switch (kind) {
    case 'bestsellers':
      // The shelf counted the last 30 days.
      source = { kind: 'bestsellers', window: '30d' };
      break;
    case 'specials':
      source = { kind: 'specials' };
      break;
    case 'linked':
      source = { kind: 'page-context' };
      break;
    case 'category':
      if (id !== null) source = { kind: 'category', categoryId: id, includeSubcategories: true };
      break;
    case 'seller':
      if (id !== null) source = { kind: 'seller', sellerId: id };
      break;
    case 'manual': {
      const ids = Array.isArray(shelf.source?.productIds)
        ? shelf.source.productIds.filter((entry): entry is string => typeof entry === 'string')
        : [];
      if (ids.length > 0) {
        source = { kind: 'chosen' };
        chosen = ids;
      }
      break;
    }
    default:
      break;
  }
  if (source === null) return null;
  const limit = typeof shelf.limit === 'number' ? shelf.limit : 12;
  const size = Math.min(24, Math.max(4, Math.trunc(limit)));
  return {
    content: 'product',
    settings: {
      title: text(shelf.title),
      source,
      limit: size,
      minimum: Math.min(4, size),
    },
    chosen,
  };
}

/**
 * The home category strip with its own categories as a category showcase of the same list. A strip
 * with no categories shows the Market's top-level ones, which a showcase cannot say, so it stays.
 */
export function convertCircles(config: Readonly<Record<string, unknown>>): ShelfConversion | null {
  const ids = Array.isArray(config.categoryIds)
    ? config.categoryIds.filter((entry): entry is string => typeof entry === 'string')
    : [];
  if (ids.length === 0 || ids.length > 16) return null;
  return {
    content: 'category',
    settings: {
      title: text(config.title),
      source: { kind: 'chosen' },
      limit: Math.max(4, ids.length),
      minimum: Math.min(4, ids.length),
    },
    chosen: ids,
  };
}

/** What a module of a page becomes as a showcase, or null when it has no showcase equal. */
export const convertModule = (
  module: string,
  config: Readonly<Record<string, unknown>>,
): ShelfConversion | null =>
  module === 'product-shelf'
    ? convertShelf(config)
    : module === 'category-circles'
      ? convertCircles(config)
      : null;

/** The internal name of the new showcase: the page and what the shelf was called. */
export const showcaseNameOf = (pageTitle: string, shelfTitle: unknown, fallback: string): string =>
  `${pageTitle}: ${text(shelfTitle) ?? fallback}`.slice(0, 80);
