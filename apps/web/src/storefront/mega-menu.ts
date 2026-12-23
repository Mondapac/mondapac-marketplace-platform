// The mega menu the buyer site draws (`GET storefront/mega-menu`, docs/modules/storefront/mega-menu.md
// "The public read"). The answer is checked again before it reaches a page: a link is a site path or
// plain https, a picture is an address this file builds on the media origin, and an entry that is
// not well formed is left out. Labels are plain text, drawn as text only.
import { isObject } from './checks.ts';
import { footerHrefKind } from './footer-page.ts';
import type { PhotoUrl } from './photos.ts';
import { librarySet, type PictureSet } from './picture-set.ts';

export interface MegaLink {
  readonly id: string;
  readonly label: string;
  readonly href: string;
  /** Another site: a plain `<a>`. */
  readonly external: boolean;
  /** Opens in a new tab, with no opener and no referrer. */
  readonly newTab: boolean;
}

export interface MegaPicture {
  readonly src: string;
  readonly alt: string;
  readonly set?: PictureSet;
}

export interface MegaTile extends MegaLink {
  /** Null: the site's own illustration. */
  readonly picture: MegaPicture | null;
}

export interface MegaColumn {
  readonly id: string;
  readonly title: string;
  /** The category of an automatic column; null for a column chosen by hand. */
  readonly href: string | null;
  readonly links: readonly MegaLink[];
}

export interface MegaBanner extends MegaLink {
  readonly title: string;
  readonly text: string | null;
  readonly picture: MegaPicture;
}

export type MegaPanel =
  | {
      readonly kind: 'columns';
      readonly columns: readonly MegaColumn[];
      readonly banner: MegaBanner | null;
    }
  | { readonly kind: 'tiles'; readonly tiles: readonly MegaTile[] }
  | { readonly kind: 'list'; readonly links: readonly MegaLink[] };

/** An item of the bar: a plain link, or a panel whose link (when it has one) is "See all". */
export interface MegaItem {
  readonly id: string;
  readonly label: string;
  readonly link: Omit<MegaLink, 'id' | 'label'> | null;
  readonly panel: MegaPanel | null;
}

export interface MegaMenu {
  readonly id: string;
  readonly version: number;
  readonly items: readonly MegaItem[];
}

/** What a page knows of its menu. */
export interface MegaMenuAnswer {
  /** The address it was asked for (`menuPathOf`). */
  readonly path: string;
  /** Null: no bar on this page. */
  readonly menu: MegaMenu | null;
  /**
   * True when another page may show another menu, or this answer is not one (checkout, a failed
   * read): the browser asks again on the next page.
   */
  readonly varies: boolean;
}

/** No menu here nor anywhere: switched off, or the site runs on sample data. */
export const noMegaMenu = (path: string): MegaMenuAnswer => ({ path, menu: null, varies: false });
/** No bar on this page, and nothing is known of the next one. */
export const unknownMegaMenu = (path: string): MegaMenuAnswer => ({
  path,
  menu: null,
  varies: true,
});

/** What the pictures of a menu are built from. */
export interface MegaPictures {
  readonly mediaOrigin: string | null;
  readonly marketId: string | null;
  readonly photo: PhotoUrl | null;
}

/** The API's own limits (`MENU_LIMITS`); more is ignored. */
const MAX = { items: 10, columns: 5, tiles: 12, links: 10, text: 400 } as const;
const CODE = /^[a-z0-9][a-z0-9-]{0,63}$/iu;
const LIBRARY =
  /^\/storefront\/slide-images\/([A-Z]{2})\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/desktop$/u;
const CATEGORY_PICTURE = /^\/catalog\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+(?:\.[a-z0-9]+)?$/u;

/** The width a tile and a banner are drawn at, for the browser's choice among the sizes. */
const TILE_SIZES = '200px';
const BANNER_SIZES = '260px';

const codeOf = (value: unknown): string | null =>
  typeof value === 'string' && CODE.test(value) ? value : null;

/** One line of text with no control character (joiners stay: Persian words need them). */
function lineOf(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return text === '' || text.length > MAX.text || /\p{Cc}/u.test(text) ? null : text;
}

const each = <T>(value: unknown, max: number, read: (entry: unknown) => T | null): T[] =>
  Array.isArray(value) ? (value as unknown[]).slice(0, max).flatMap((e) => read(e) ?? []) : [];

function addressOf(value: unknown): Omit<MegaLink, 'id' | 'label'> | null {
  if (!isObject(value) || typeof value.href !== 'string') return null;
  // The address itself says whether it leaves the site, not the answer's own flag.
  const kind = footerHrefKind(value.href);
  return kind === null
    ? null
    : { href: value.href, external: kind === 'external', newTab: value.newTab === true };
}

function linkOf(value: unknown): MegaLink | null {
  if (!isObject(value)) return null;
  const id = codeOf(value.id);
  const label = lineOf(value.label);
  const address = addressOf(value);
  return id === null || label === null || address === null ? null : { id, label, ...address };
}

function pictureOf(value: unknown, sizes: string, pictures: MegaPictures): MegaPicture | null {
  const { mediaOrigin, marketId, photo } = pictures;
  if (!isObject(value) || mediaOrigin === null) return null;
  if (value.kind === 'product') {
    if (typeof value.productId !== 'string' || typeof value.imageId !== 'string') return null;
    const { productId, imageId } = value;
    const src = photo?.(productId, imageId, 'thumb');
    if (photo === null || src === undefined) return null;
    const srcSetOf = (suffix: '' | '.avif' | '.webp') =>
      `${photo(productId, imageId, `thumb${suffix}`)} 240w, ${photo(productId, imageId, `medium${suffix}`)} 800w`;
    return {
      src,
      // The label beside it says the same, so the photo is decoration.
      alt: '',
      set: {
        srcSet: srcSetOf(''),
        sizes,
        sources: [
          { type: 'image/avif', srcSet: srcSetOf('.avif') },
          { type: 'image/webp', srcSet: srcSetOf('.webp') },
        ],
      },
    };
  }
  if (typeof value.path !== 'string') return null;
  const alt = lineOf(value.alt) ?? '';
  if (value.kind === 'category') {
    return CATEGORY_PICTURE.test(value.path) ? { src: `${mediaOrigin}${value.path}`, alt } : null;
  }
  if (value.kind !== 'library' || LIBRARY.exec(value.path)?.[1] !== marketId) return null;
  const set = librarySet(mediaOrigin, value.path, sizes);
  return { src: `${mediaOrigin}${value.path}`, alt, ...(set === undefined ? {} : { set }) };
}

function columnOf(value: unknown): MegaColumn | null {
  if (!isObject(value)) return null;
  const id = codeOf(value.id);
  const title = lineOf(value.title);
  const links = each(value.links, MAX.links, linkOf);
  if (id === null || title === null || links.length === 0) return null;
  const href =
    typeof value.href === 'string' && footerHrefKind(value.href) === 'internal' ? value.href : null;
  return { id, title, href, links };
}

function bannerOf(value: unknown, pictures: MegaPictures): MegaBanner | null {
  if (!isObject(value)) return null;
  const link = linkOf(value);
  const title = lineOf(value.title);
  const picture = pictureOf(value.image, BANNER_SIZES, pictures);
  return link === null || title === null || picture === null
    ? null
    : { ...link, title, text: lineOf(value.text), picture };
}

function panelOf(value: unknown, pictures: MegaPictures): MegaPanel | null {
  if (!isObject(value)) return null;
  switch (value.kind) {
    case 'columns': {
      const columns = each(value.columns, MAX.columns, columnOf);
      const banner = bannerOf(value.banner, pictures);
      return columns.length === 0 && banner === null ? null : { kind: 'columns', columns, banner };
    }
    case 'tiles': {
      const tiles = each(value.tiles, MAX.tiles, (entry): MegaTile | null => {
        const link = linkOf(entry);
        return link === null
          ? null
          : {
              ...link,
              picture: pictureOf((entry as { image?: unknown }).image, TILE_SIZES, pictures),
            };
      });
      return tiles.length === 0 ? null : { kind: 'tiles', tiles };
    }
    case 'list': {
      const links = each(value.links, MAX.links, linkOf);
      return links.length === 0 ? null : { kind: 'list', links };
    }
    default:
      return null;
  }
}

function itemOf(value: unknown, pictures: MegaPictures): MegaItem | null {
  if (!isObject(value)) return null;
  const id = codeOf(value.id);
  const label = lineOf(value.label);
  const link = addressOf(value.link);
  const panel = panelOf(value.panel, pictures);
  return id === null || label === null || (link === null && panel === null)
    ? null
    : { id, label, link, panel };
}

/** The answer of the public read for `path`; one that is not well formed draws no bar. */
export function megaMenuOf(body: unknown, path: string, pictures: MegaPictures): MegaMenuAnswer {
  if (!isObject(body) || typeof body.variesByPage !== 'boolean') return unknownMegaMenu(path);
  const varies = body.variesByPage;
  const { menu } = body;
  if (menu === null) return { path, menu: null, varies };
  if (!isObject(menu)) return unknownMegaMenu(path);
  const id = codeOf(menu.id);
  if (id === null || !Number.isSafeInteger(menu.version)) return unknownMegaMenu(path);
  const items = each(menu.items, MAX.items, (entry) => itemOf(entry, pictures));
  return {
    path,
    menu: items.length === 0 ? null : { id, version: menu.version as number, items },
    varies,
  };
}
