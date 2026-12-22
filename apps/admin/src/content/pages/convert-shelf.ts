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
    settings: {
      title: text(shelf.title),
      source,
      limit: size,
      minimum: Math.min(4, size),
    },
    chosen,
  };
}

/** The internal name of the new showcase: the page and what the shelf was called. */
export const showcaseNameOf = (pageTitle: string, shelfTitle: unknown, fallback: string): string =>
  `${pageTitle}: ${text(shelfTitle) ?? fallback}`.slice(0, 80);
