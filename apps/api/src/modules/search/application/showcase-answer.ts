import type { Id } from '@mondapac/shared-kernel';
import {
  isPersonalShowcaseSource,
  showcaseTextColourOf,
  type ShowcaseConfig,
  type ShowcaseContent,
  type ShowcaseSource,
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
  /** The admin's own title of what is shown (the fallback's on a fallback), or null: automatic. */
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
  /** Product content: the product cards; empty for brand and category content. */
  readonly items: readonly ShowcaseProductItem[];
  /** Brand and category content: the tiles; empty for product content. */
  readonly tiles: readonly ShowcaseTile[];
}

/** The view of a built product showcase that is shown (never one that is hidden). */
export function showcaseViewOf(
  id: Id<'StorefrontShowcase'>,
  config: ShowcaseConfig,
  built: BuiltProductShowcase & { readonly from: 'source' | 'fallback' },
): ShowcaseView {
  const onFallback = built.from === 'fallback' && config.fallback !== null;
  const colour = config.colour;
  return {
    id,
    content: 'product',
    from: built.from,
    title: onFallback ? (config.fallback?.title ?? null) : config.title,
    subtitle: onFallback ? null : config.subtitle,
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
): ShowcaseView {
  const colour = config.colour;
  return {
    id,
    content,
    from: 'source',
    title: config.title,
    subtitle: config.subtitle,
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
    items: [],
    tiles: built.tiles,
  };
}
