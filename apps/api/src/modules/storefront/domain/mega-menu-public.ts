import { fixedPageOf, type MenuTarget } from './link-targets';
import {
  MENU_LIMITS,
  type MenuBanner,
  type MenuColumn,
  type MenuDocument,
  type MenuImage,
  type MenuLink,
  type MenuPanel,
  type MenuTile,
} from './mega-menu';
import { icuLiteral, wordsOf, type PageText } from './page-texts';
import {
  categoryPath,
  siteLinkOf,
  siteNameOf,
  type SiteLink,
  type SiteLinkFacts,
} from './site-links';

// What the buyer site draws of a published mega menu: only what is live, each link with its final
// address, and every text in the buyer's language where a Reviewed translation exists. And the
// menu's texts as translators get them. Pure.

export interface PublicMenuLink extends SiteLink {
  readonly id: string;
  readonly label: string;
}

/**
 * A picture. `path`: a public path of this API (a library picture at its largest size, or the
 * category's own). `product`: the site builds the address from the ids, as for every product photo.
 */
export type PublicMenuImage =
  | { readonly kind: 'library' | 'category'; readonly path: string; readonly alt: string }
  | { readonly kind: 'product'; readonly productId: string; readonly imageId: string };

export interface PublicMenuTile extends PublicMenuLink {
  /** Null: the site's built-in art. */
  readonly image: PublicMenuImage | null;
}

export interface PublicMenuColumn {
  readonly id: string;
  readonly title: string;
  /** The category of an automatic column; null for a column chosen by hand. */
  readonly href: string | null;
  readonly links: readonly PublicMenuLink[];
}

export interface PublicMenuBanner extends PublicMenuLink {
  readonly title: string;
  readonly text: string | null;
  readonly image: PublicMenuImage;
}

export type PublicMenuPanel =
  | {
      readonly kind: 'columns';
      readonly columns: readonly PublicMenuColumn[];
      readonly banner: PublicMenuBanner | null;
    }
  | { readonly kind: 'tiles'; readonly tiles: readonly PublicMenuTile[] }
  | { readonly kind: 'list'; readonly links: readonly PublicMenuLink[] };

/** An item of the bar: a plain link, or a panel whose `link` (when not null) is its "See all". */
export interface PublicMenuItem {
  readonly id: string;
  readonly label: string;
  readonly link: SiteLink | null;
  readonly panel: PublicMenuPanel | null;
}

// ---- texts ----------------------------------------------------------------------------------

/**
 * The key prefix of a menu's texts. `m-` keeps the name starting with a letter, as the key rule
 * asks; a menu's name can change, its id not.
 */
export const menuTextPrefix = (menuId: string): string => `page.m-${menuId}.`;

const keysOf = (menuId: string) => {
  const key = (part: string) => (id: string) => `${menuTextPrefix(menuId)}${id}.${part}`;
  return {
    label: key('label'),
    title: key('title'),
    text: key('text'),
    alt: key('alt'),
  };
};

/**
 * The English of an entry's label where translators word it: the admin's own, or the name of a
 * page of the site. Null for a category or product, whose owner has its name in every language,
 * and for a landing page, whose title has no translation yet.
 */
const englishLabel = (label: string | null, target: MenuTarget | null): string | null =>
  label ?? (target === null ? null : (fixedPageOf(target)?.title ?? null));

/**
 * Every text of a published menu as translatable texts (ICU literals), also of an entry that is
 * not live now: it may be again, with no publish.
 */
export function menuTextsOf(menuId: string, document: MenuDocument): PageText[] {
  const keys = keysOf(menuId);
  const out: PageText[] = [];
  const add = (key: string, english: string | null) => {
    if (english !== null) out.push({ key, english: icuLiteral(english) });
  };
  const link = ({ id, label, target }: MenuLink) =>
    add(keys.label(id), englishLabel(label, target));
  for (const item of document.items) {
    add(keys.label(item.id), englishLabel(item.label, item.target));
    const { panel } = item;
    if (panel === null) continue;
    switch (panel.kind) {
      case 'list':
        panel.links.forEach(link);
        break;
      case 'tiles':
        for (const tile of panel.tiles) {
          link(tile);
          add(keys.alt(tile.id), tile.image?.alt ?? null);
        }
        break;
      case 'columns':
      case 'columns-banner': {
        for (const column of panel.columns) {
          add(keys.title(column.id), column.title);
          if (column.kind === 'links') column.links.forEach(link);
        }
        const banner = panel.kind === 'columns-banner' ? panel.banner : null;
        if (banner !== null) {
          add(keys.title(banner.id), banner.title);
          add(keys.text(banner.id), banner.text);
          add(keys.label(banner.id), banner.linkLabel);
          add(keys.alt(banner.id), banner.image.alt);
        }
      }
    }
  }
  return out;
}

// ---- the public menu ------------------------------------------------------------------------

export interface PublicMenuSources {
  readonly facts: SiteLinkFacts;
  /** Reviewed translations by key; null: the English. */
  readonly translated: Readonly<Record<string, string>> | null;
  /** The public path of a library picture, or null when it is gone. */
  readonly libraryImage: (ref: string) => string | null;
}

/**
 * The menu as buyers see it. An entry whose target is not live is left out, then a column or panel
 * with nothing left in it, then an item that neither leads anywhere nor opens anything. An item
 * keeps its panel when only its own target is gone, if the admin named it.
 */
export function publicMenuOf(
  menuId: string,
  document: MenuDocument,
  { facts, translated, libraryImage }: PublicMenuSources,
): PublicMenuItem[] {
  const keys = keysOf(menuId);
  const say = (key: string, english: string, max: number) => wordsOf(translated, key, english, max);

  const labelOf = (
    { id, label, target }: { id: string; label: string | null; target: MenuTarget | null },
    max: number,
  ): string | null => {
    const english = englishLabel(label, target);
    if (english !== null) return say(keys.label(id), english, max);
    return target === null ? null : siteNameOf(target, facts);
  };
  const linkOf = (entry: MenuLink): PublicMenuLink | null => {
    const link = siteLinkOf(entry.target, facts);
    const label = labelOf(entry, MENU_LIMITS.linkLabel);
    return link === null || label === null ? null : { id: entry.id, label, ...link };
  };
  const linksOf = (links: readonly MenuLink[]) => links.flatMap((entry) => linkOf(entry) ?? []);

  const picture = (id: string, image: MenuImage): PublicMenuImage | null => {
    const path = libraryImage(image.ref);
    return path === null
      ? null
      : { kind: 'library', path, alt: say(keys.alt(id), image.alt, MENU_LIMITS.imageAlt) };
  };
  const ownPicture = (target: MenuTarget): PublicMenuImage | null => {
    if (target.kind === 'category') {
      const path = facts.categories?.get(target.id)?.imageUrl ?? null;
      // The label beside it says the same, so the picture is decoration.
      return path === null ? null : { kind: 'category', path, alt: '' };
    }
    if (target.kind !== 'product') return null;
    const imageId = facts.products?.get(target.id)?.imageId ?? null;
    return imageId === null ? null : { kind: 'product', productId: target.id, imageId };
  };
  const tileOf = (tile: MenuTile): PublicMenuTile | null => {
    const link = linkOf(tile);
    if (link === null) return null;
    const own = tile.image === null ? null : picture(tile.id, tile.image);
    return { ...link, image: own ?? ownPicture(tile.target) };
  };

  const columnOf = (column: MenuColumn): PublicMenuColumn | null => {
    if (column.kind === 'links') {
      const links = linksOf(column.links);
      const title = say(keys.title(column.id), column.title, MENU_LIMITS.columnTitle);
      return links.length === 0 ? null : { id: column.id, title, href: null, links };
    }
    const category = facts.categories?.get(column.categoryId);
    if (category?.inMenu !== true) return null;
    // Catalog's tree is in the admin's order, and so is the map.
    const links = [...facts.categories!.values()]
      .filter((child) => child.parentId === category.id && child.inMenu)
      .slice(0, column.limit)
      .map(({ id, name, slug }) => ({
        id,
        label: name,
        href: categoryPath(slug),
        newTab: false,
        external: false,
      }));
    return links.length === 0
      ? null
      : {
          id: column.id,
          title:
            column.title === null
              ? category.name
              : say(keys.title(column.id), column.title, MENU_LIMITS.columnTitle),
          href: categoryPath(category.slug),
          links,
        };
  };
  const bannerOf = (banner: MenuBanner | null): PublicMenuBanner | null => {
    if (banner === null) return null;
    const link = siteLinkOf(banner.target, facts);
    const image = picture(banner.id, banner.image);
    return link === null || image === null
      ? null
      : {
          id: banner.id,
          title: say(keys.title(banner.id), banner.title, MENU_LIMITS.bannerTitle),
          text:
            banner.text === null
              ? null
              : say(keys.text(banner.id), banner.text, MENU_LIMITS.bannerText),
          label: say(keys.label(banner.id), banner.linkLabel, MENU_LIMITS.bannerLinkLabel),
          ...link,
          image,
        };
  };
  const panelOf = (panel: MenuPanel | null): PublicMenuPanel | null => {
    switch (panel?.kind) {
      case undefined:
        return null;
      case 'list': {
        const links = linksOf(panel.links);
        return links.length === 0 ? null : { kind: 'list', links };
      }
      case 'tiles': {
        const tiles = panel.tiles.flatMap((tile) => tileOf(tile) ?? []);
        return tiles.length === 0 ? null : { kind: 'tiles', tiles };
      }
      case 'columns':
      case 'columns-banner': {
        const columns = panel.columns.flatMap((column) => columnOf(column) ?? []);
        const banner = panel.kind === 'columns-banner' ? bannerOf(panel.banner) : null;
        return columns.length === 0 && banner === null
          ? null
          : { kind: 'columns', columns, banner };
      }
    }
  };

  return document.items.flatMap((item) => {
    const link = item.target === null ? null : siteLinkOf(item.target, facts);
    const label = labelOf(item, MENU_LIMITS.itemLabel);
    const panel = panelOf(item.panel);
    return label === null || (link === null && panel === null)
      ? []
      : [{ id: item.id, label, link, panel }];
  });
}
