import type { Id } from '@mondapac/shared-kernel';
import {
  isPersonalShowcaseSource,
  showcaseTextColourOf,
  type ShowcaseConfig,
  type ShowcaseContent,
  type ShowcaseSource,
  type ShowcaseTranslatedTexts,
} from '../../storefront';
import type { BuiltProductShowcase, ShowcaseProductItem } from './showcase-products';
import type { BuiltTileShowcase, ShowcaseTile } from './showcase-tiles';

/**
 * What the buyer site draws of one showcase: how it looks (from the live version) and its items.
 * Only what a buyer sees: never the internal name, the filters, the left-out list or the window.
 */
export interface ShowcaseView {
  readonly id: Id<'StorefrontShowcase'>;
  readonly content: ShowcaseContent;
  /** `source`: the showcase's own source; `fallback`: its fallback (own title, no ranks). */
  readonly from: 'source' | 'fallback';
  /**
   * The admin's own title of what is shown (the fallback's on a fallback), or null: automatic. In
   * the buyer's language where its translation is Reviewed, else the English.
   */
  readonly title: string | null;
  readonly subtitle: string | null;
  /**
   * The source actually shown, for the automatic title and the automatic "Show all" link: its
   * kind and, where it has one, the window or the category, brand or seller id.
   */
  readonly source: ShowcaseSource;
  readonly icon: ShowcaseConfig['icon'];
  readonly showAll: ShowcaseConfig['showAll'];
  readonly layout: ShowcaseConfig['layout'];
  readonly rows: number | null;
  /** A ready colour, or a custom background with its text colour already chosen (`#RRGGBB`). */
  readonly colour:
    | { readonly preset: Exclude<ShowcaseConfig['colour']['preset'], 'custom'> }
    | { readonly preset: 'custom'; readonly background: string; readonly text: string };
  readonly cardSize: ShowcaseConfig['cardSize'];
  /** Which details a card shows (product content); price and "Including GST" always show. */
  readonly card: ShowcaseConfig['card'];
  readonly devices: ShowcaseConfig['devices'];
  readonly ranked: boolean;
  /**
   * A personal source ("for you", "recently viewed"; showcases phase 5): the public answer gives
   * the presentation only, with no items; the buyer site fills it for the buyer, with consent,
   * from `GET search/showcases/:id/personal`, and draws nothing when that answer is empty.
   */
  readonly personal: boolean;
  /**
   * A related source's "when this product is sold out: hide row" switch (the product page only;
   * "bought together" is always true, every other source false). The buyer site hides the row on a
   * product that no seller has in stock.
   */
  readonly hideWhenSoldOut: boolean;
  /** Product content: the product cards; empty for brand and category content. */
  readonly items: readonly ShowcaseProductItem[];
  /** Brand and category content: the tiles; empty for product content. */
  readonly tiles: readonly ShowcaseTile[];
}

/**
 * The title and subtitle shown: the admin's own English, each replaced by its Reviewed translation
 * in the buyer's language where there is one. On a fallback, the fallback's own title (and its own
 * translation) and no subtitle.
 */
function textsShown(
  config: ShowcaseConfig,
  onFallback: boolean,
  translated: ShowcaseTranslatedTexts | null,
): { readonly title: string | null; readonly subtitle: string | null } {
  if (onFallback) {
    const english = config.fallback?.title ?? null;
    return {
      title: english === null ? null : (translated?.fallbackTitle ?? english),
      subtitle: null,
    };
  }
  return {
    title: config.title === null ? null : (translated?.title ?? config.title),
    subtitle: config.subtitle === null ? null : (translated?.subtitle ?? config.subtitle),
  };
}

/** The view of a built product showcase that is shown (never one that is hidden). */
export function showcaseViewOf(
  id: Id<'StorefrontShowcase'>,
  config: ShowcaseConfig,
  built: BuiltProductShowcase & { readonly from: 'source' | 'fallback' },
  translated: ShowcaseTranslatedTexts | null = null,
): ShowcaseView {
  const onFallback = built.from === 'fallback' && config.fallback !== null;
  const colour = config.colour;
  return {
    id,
    content: 'product',
    from: built.from,
    ...textsShown(config, onFallback, translated),
    source: onFallback ? config.fallback.source : config.source,
    icon: config.icon,
    showAll: onFallback ? { kind: 'auto' } : config.showAll,
    layout: config.layout,
    rows: config.rows,
    colour:
      colour.preset === 'custom'
        ? { preset: 'custom', background: colour.background, text: showcaseTextColourOf(colour) }
        : { preset: colour.preset },
    cardSize: config.cardSize,
    card: config.card,
    devices: config.devices,
    ranked: built.ranked,
    personal: !onFallback && isPersonalShowcaseSource(config.source.kind),
    hideWhenSoldOut: config.hideWhenSoldOut === true,
    items: built.items,
    tiles: [],
  };
}

/**
 * The public view of a personal product showcase: how it looks, with no items. Nothing of any
 * buyer is in it, so it is the same for everyone and may be kept like any other answer.
 */
export function personalShowcaseViewOf(
  id: Id<'StorefrontShowcase'>,
  config: ShowcaseConfig,
): ShowcaseView {
  return showcaseViewOf(id, config, {
    from: 'source',
    items: [],
    limit: config.limit,
    minimum: config.minimum,
    ranked: false,
    chosen: false,
    expiresAt: null,
  });
}

/** The view of a built brand or category showcase that is shown. */
export function tileShowcaseViewOf(
  id: Id<'StorefrontShowcase'>,
  content: 'brand' | 'category',
  config: ShowcaseConfig,
  built: BuiltTileShowcase,
  translated: ShowcaseTranslatedTexts | null = null,
): ShowcaseView {
  const colour = config.colour;
  return {
    id,
    content,
    from: 'source',
    ...textsShown(config, false, translated),
    source: config.source,
    icon: config.icon,
    showAll: config.showAll,
    layout: config.layout,
    rows: config.rows,
    colour:
      colour.preset === 'custom'
        ? { preset: 'custom', background: colour.background, text: showcaseTextColourOf(colour) }
        : { preset: colour.preset },
    cardSize: config.cardSize,
    card: null,
    devices: config.devices,
    ranked: false,
    personal: false,
    hideWhenSoldOut: false,
    items: [],
    tiles: built.tiles,
  };
}
