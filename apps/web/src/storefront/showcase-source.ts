import { isTimeZone } from '../format/instant.ts';
import { cardOf, isObject, safeHref, textOf } from './home-source.ts';
import type { PhotoUrl } from './photos.ts';
import type { ShowcaseCard, ShowcaseColour, ShowcaseLayout, ShowcaseView } from './types.ts';

// The buyer site's read of the showcases of a page (`GET search/showcases?ids=...`, showcases
// phase 1 PR 3). One request answers every showcase of the page: its title, layout, colours, card
// switches and cards. Nothing here is trusted: each field is checked and a showcase with anything
// out of shape is left out whole (never drawn in part). A showcase the answer does not hold (not
// live, paused, ended, too few products) leaves no gap: the page simply has no section for it.
// The countdown and the percent off come only from facts the API sends (the special's real end and
// the regular price the was-price rule allows); nothing is worked out here from a clock or a guess.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
/** The most showcases one page asks for (the API's limit). */
export const MAX_SHOWCASES_PER_PAGE = 8;
/** The most cards a showcase draws. */
const MAX_CARDS = 24;
const HEX = /^#[0-9a-f]{6}$/iu;

const LAYOUTS: ReadonlySet<string> = new Set<ShowcaseLayout>([
  'carousel',
  'grid',
  'ranked-list',
  'deal-band',
]);
const PRESETS: ReadonlySet<string> = new Set(['plain', 'framed', 'soft', 'brand', 'deal', 'dark']);
const ICONS: Readonly<Record<string, NonNullable<ShowcaseView['icon']>>> = {
  flame: 'bolt',
  percent: 'tag',
  star: 'spark',
  new: 'leaf',
  brand: 'store',
};

/** The ids of the showcase modules of a page, in page order, without repeats (at most 8). */
export function showcaseIdsOf(
  placed: readonly {
    readonly module: string;
    readonly config: Readonly<Record<string, unknown>>;
  }[],
): string[] {
  const ids: string[] = [];
  for (const m of placed) {
    const id = m.module === 'showcase' ? m.config.showcaseId : undefined;
    if (typeof id !== 'string' || !UUID.test(id)) continue;
    const lower = id.toLowerCase();
    if (!ids.includes(lower)) ids.push(lower);
  }
  return ids.slice(0, MAX_SHOWCASES_PER_PAGE);
}

/** The path of the one read a page makes for its showcases. */
export const showcasesPath = (ids: readonly string[]): string =>
  `search/showcases?ids=${ids.map(encodeURIComponent).join(',')}`;

/** What the automatic title and link need from the live category tree. */
export interface ShowcaseLookups {
  readonly departments: ReadonlyMap<string, string>;
  readonly slugs: ReadonlyMap<string, string>;
  readonly names: ReadonlyMap<string, string>;
}

const SOURCE_TITLE: Readonly<Record<string, string>> = {
  specials: 'Special prices',
  bestsellers: 'Best sellers',
  'new-arrivals': 'New arrivals',
  'top-rated': 'Top rated',
};
const SOURCE_LINK: Readonly<Record<string, string>> = {
  specials: '/offers',
  bestsellers: '/best-sellers',
  'new-arrivals': '/new',
};

function colourOf(raw: unknown): ShowcaseColour {
  if (!isObject(raw)) return { preset: 'plain' };
  if (typeof raw.preset === 'string' && PRESETS.has(raw.preset)) {
    return { preset: raw.preset as 'plain' };
  }
  if (
    raw.preset === 'custom' &&
    typeof raw.background === 'string' &&
    typeof raw.text === 'string' &&
    HEX.test(raw.background) &&
    HEX.test(raw.text)
  ) {
    return { preset: 'custom', background: raw.background, text: raw.text };
  }
  return { preset: 'plain' };
}

function toggle(card: unknown, key: string): boolean {
  // An answer without the switches shows the details; only an explicit false hides one.
  return !(isObject(card) && card[key] === false);
}

function titleAndLink(
  source: Readonly<Record<string, unknown>>,
  lookups: ShowcaseLookups,
): {
  readonly title: string;
  readonly titleKey?: NonNullable<ShowcaseView['titleKey']>;
  readonly href?: string;
} {
  const kind = typeof source.kind === 'string' ? source.kind : '';
  const categoryId = typeof source.categoryId === 'string' ? source.categoryId : undefined;
  if (kind === 'category' && categoryId !== undefined) {
    const slug = lookups.slugs.get(categoryId);
    return {
      title: lookups.names.get(categoryId) ?? 'Featured products',
      ...(slug === undefined ? {} : { href: `/c/${slug}` }),
    };
  }
  const link = SOURCE_LINK[kind];
  const titleKey: NonNullable<ShowcaseView['titleKey']> =
    kind === 'specials' || kind === 'bestsellers' || kind === 'new-arrivals' || kind === 'top-rated'
      ? kind
      : 'featured';
  return {
    title: SOURCE_TITLE[kind] ?? 'Featured products',
    titleKey,
    ...(link === undefined ? {} : { href: link }),
  };
}

function hrefOf(showAll: unknown, automatic: string | undefined): string | undefined {
  if (!isObject(showAll)) return automatic;
  if (showAll.kind === 'off') return undefined;
  if (showAll.kind === 'path') {
    // Internal pages only: a link to another site is never offered here.
    const path = safeHref(showAll.path);
    return path !== undefined && path.startsWith('/') ? path : undefined;
  }
  return automatic;
}

function cardsOf(
  items: unknown,
  ranked: boolean,
  lookups: ShowcaseLookups,
  photo: PhotoUrl | null,
): ShowcaseCard[] {
  if (!Array.isArray(items)) return [];
  const seen = new Set<string>();
  const cards: ShowcaseCard[] = [];
  for (const item of (items as unknown[]).slice(0, MAX_CARDS)) {
    if (!isObject(item)) continue;
    const special = isObject(item.special) ? item.special : null;
    const endsAt =
      special !== null &&
      typeof special.endsAt === 'string' &&
      !Number.isNaN(Date.parse(special.endsAt))
        ? special.endsAt
        : undefined;
    // The shelf card reads `regularPrice` and `specialEndsAt`; a showcase item nests them in `special`.
    const card = cardOf(
      {
        ...item,
        ...(special === null ? {} : { regularPrice: special.regularPrice }),
        ...(endsAt === undefined ? {} : { specialEndsAt: endsAt }),
        ...(typeof item.cartVariantId === 'string' ? { variantId: item.cartVariantId } : {}),
      },
      lookups.departments,
      photo,
    );
    if (card === null || seen.has(card.id)) continue;
    seen.add(card.id);
    const rank =
      ranked && typeof item.rank === 'number' && Number.isInteger(item.rank) && item.rank >= 1
        ? item.rank
        : undefined;
    const rating =
      isObject(item.rating) &&
      typeof item.rating.average === 'number' &&
      typeof item.rating.count === 'number' &&
      item.rating.count >= 1 &&
      item.rating.average >= 0 &&
      item.rating.average <= 5
        ? { average: item.rating.average, count: Math.floor(item.rating.count) }
        : undefined;
    cards.push({
      ...card,
      ...(rank === undefined ? {} : { rank }),
      ...(endsAt === undefined || card.price === undefined ? {} : { specialEndsAt: endsAt }),
      ...(rating === undefined ? {} : { rating }),
    });
  }
  return cards;
}

/**
 * The showcases of an answer, in the order the API gave (the order of the page, which the API's
 * page de-duplication follows). A showcase that is not a product showcase in a layout drawn today
 * (Tile row waits for brand and category content), or whose cards are all unusable, is left out.
 */
export function showcasesOf(
  body: unknown,
  lookups: ShowcaseLookups,
  photo: PhotoUrl | null = null,
  /** The server's clock (ms) when the page was drawn, unless the answer carries its own. */
  serverNow?: number,
): ShowcaseView[] {
  if (!isObject(body) || !Array.isArray(body.showcases)) return [];
  const views: ShowcaseView[] = [];
  // An answer that carries the API's own clock (`now`) and the Market's zone (`timeZone`) wins.
  const answerNow = typeof body.now === 'string' ? Date.parse(body.now) : Number.NaN;
  const now = Number.isNaN(answerNow) ? serverNow : answerNow;
  const timeZone =
    typeof body.timeZone === 'string' && isTimeZone(body.timeZone) ? body.timeZone : undefined;
  for (const raw of body.showcases as unknown[]) {
    if (!isObject(raw) || typeof raw.id !== 'string' || !UUID.test(raw.id)) continue;
    if (raw.content !== 'product' || typeof raw.layout !== 'string' || !LAYOUTS.has(raw.layout)) {
      continue;
    }
    const layout = raw.layout as ShowcaseLayout;
    const source = isObject(raw.source) ? raw.source : {};
    const auto = titleAndLink(source, lookups);
    // Rank numbers only on a ranked list built from its own source (never the fallback's).
    const ranked = layout === 'ranked-list' && raw.ranked === true && raw.from !== 'fallback';
    const items = cardsOf(raw.items, ranked, lookups, photo);
    if (items.length === 0) continue;
    const rows =
      typeof raw.rows === 'number' && Number.isInteger(raw.rows) && raw.rows >= 1 && raw.rows <= 3
        ? raw.rows
        : 1;
    const icon = typeof raw.icon === 'string' ? ICONS[raw.icon] : undefined;
    const subtitle = textOf(raw.subtitle, 120);
    const href = hrefOf(raw.showAll, auto.href);
    const devices = raw.devices === 'phone' || raw.devices === 'desktop' ? raw.devices : 'all';
    views.push({
      id: raw.id.toLowerCase(),
      layout,
      title: textOf(raw.title, 80) ?? auto.title,
      ...(textOf(raw.title, 80) === undefined && auto.titleKey !== undefined
        ? { titleKey: auto.titleKey }
        : {}),
      ...(subtitle === undefined ? {} : { subtitle }),
      ...(icon === undefined ? {} : { icon }),
      ...(href === undefined ? {} : { href }),
      rows,
      colour: colourOf(raw.colour),
      compact: raw.cardSize === 'compact',
      devices,
      card: {
        discountBadge: toggle(raw.card, 'discountBadge'),
        timeLeft: toggle(raw.card, 'timeLeft'),
        rating: toggle(raw.card, 'rating'),
        addToCart: toggle(raw.card, 'addToCart'),
        ...(now === undefined ? {} : { serverNow: now }),
        ...(timeZone === undefined ? {} : { timeZone }),
      },
      items,
    });
  }
  return views;
}
