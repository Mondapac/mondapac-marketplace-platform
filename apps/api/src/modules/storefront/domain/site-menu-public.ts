import type { MenuTarget } from './link-targets';
import { icuLiteral, wordsOf, type PageText } from './page-texts';
import { siteLinkOf, siteNameOf, type SiteLink, type SiteLinkFacts } from './site-links';
import {
  SITE_MENU_LIMITS,
  siteMenuLinkStatus,
  sitePageName,
  type BrowseMenuDocument,
  type LeftMenuDocument,
  type SiteMenu,
  type SiteMenuLink,
} from './site-menu';

// What the buyer site draws of the published left menu and Browse menu (Menus upgrade design v7,
// section 10, PR 2.2): only what is live, each link with its final address, and every text the
// admin wrote in the buyer's language where a Reviewed translation exists. And those texts as
// translators get them. Addresses and names come from ./site-links, the rule the mega menus use
// too; whether an entry is live from ./site-menu's `siteMenuLinkStatus`. Pure.

export interface PublicSiteMenuLink extends SiteLink {
  readonly id: string;
  readonly label: string;
  /** The name of an icon of the buyer site, or null; the site draws only the ones it knows. */
  readonly icon: string | null;
  /**
   * The admin wrote no label: `label` is the live name of the page, category or product. For a page
   * of the site it is the site's own English name, which the site shows in the buyer's language.
   */
  readonly ownName: boolean;
}

export interface PublicLeftMenu {
  readonly links: readonly PublicSiteMenuLink[];
  /**
   * How many of `links` stand above "Show more"; null for no line. Never 0 and never all of them:
   * a line with no live link above or below it is not drawn.
   */
  readonly showMoreAfter: number | null;
}

export interface PublicBrowseCategory {
  readonly id: string;
  readonly categoryId: string;
  /** The admin's own words, translated where reviewed; null: the category's own name. */
  readonly label: string | null;
  readonly href: string;
}

export interface PublicBrowseMenu {
  readonly shortcuts: readonly PublicSiteMenuLink[];
  readonly categories: {
    /**
     * Every top category, kept up to date: the admin chose so, or none of the chosen ones is live
     * now. `items` is then empty.
     */
    readonly automatic: boolean;
    readonly items: readonly PublicBrowseCategory[];
  };
}

// ---- texts ----------------------------------------------------------------------------------

/** The key prefix of a menu's texts: `page.sm-left.` or `page.sm-browse.`. */
export const siteMenuTextPrefix = (menu: SiteMenu): string => `page.sm-${menu}.`;

const labelKey = (menu: SiteMenu, id: string): string => `${siteMenuTextPrefix(menu)}${id}.label`;

const isLeft = (document: LeftMenuDocument | BrowseMenuDocument): document is LeftMenuDocument =>
  'items' in document;

/**
 * The labels an admin wrote, as translatable texts (ICU literals), also of an entry that is hidden
 * or not live now: it may be again, with no publish. A label left empty has no text: the site and
 * catalog name the page, category or product in every language themselves.
 */
export function siteMenuTextsOf(
  menu: SiteMenu,
  document: LeftMenuDocument | BrowseMenuDocument,
): PageText[] {
  const entries: readonly { readonly id: string; readonly label: string | null }[] = isLeft(
    document,
  )
    ? document.items
    : [...document.shortcuts, ...document.categories.items];
  return entries.flatMap(({ id, label }) =>
    label === null ? [] : [{ key: labelKey(menu, id), english: icuLiteral(label) }],
  );
}

// ---- the public menus -----------------------------------------------------------------------

export interface PublicSiteMenuSources {
  readonly facts: SiteLinkFacts;
  /** Reviewed translations by key; null: the English. */
  readonly translated: Readonly<Record<string, string>> | null;
}

/** Where an entry leads now, or null while it is not live: the entry is then left out. */
const liveLink = (target: MenuTarget, facts: SiteLinkFacts): SiteLink | null =>
  siteMenuLinkStatus(target, facts) === 'live' ? siteLinkOf(target, facts) : null;

function linksOf(
  menu: SiteMenu,
  entries: readonly SiteMenuLink[],
  { facts, translated }: PublicSiteMenuSources,
): (PublicSiteMenuLink | null)[] {
  return entries.map(({ id, label, icon, target, shown }) => {
    if (!shown) return null;
    const link = liveLink(target, facts);
    if (link === null) return null;
    if (label !== null) {
      const words = wordsOf(translated, labelKey(menu, id), label, SITE_MENU_LIMITS.label);
      return { id, label: words, icon, ownName: false, ...link };
    }
    const name = sitePageName(target) ?? siteNameOf(target, facts);
    return name === null ? null : { id, label: name, icon, ownName: true, ...link };
  });
}

/** The left menu as buyers see it. No live link: none; the site then shows its usual links. */
export function publicLeftMenuOf(
  document: LeftMenuDocument,
  sources: PublicSiteMenuSources,
): PublicLeftMenu {
  const drawn = linksOf('left', document.items, sources);
  const links = drawn.flatMap((link) => link ?? []);
  const above =
    document.showMoreAfter === null
      ? null
      : drawn.slice(0, document.showMoreAfter).filter((link) => link !== null).length;
  return {
    links,
    showMoreAfter: above === null || above === 0 || above >= links.length ? null : above,
  };
}

/** The Browse menu as buyers see it. */
export function publicBrowseMenuOf(
  document: BrowseMenuDocument,
  sources: PublicSiteMenuSources,
): PublicBrowseMenu {
  const shortcuts = linksOf('browse', document.shortcuts, sources).flatMap((link) => link ?? []);
  const { facts, translated } = sources;
  const items = document.categories.automatic
    ? []
    : document.categories.items.flatMap(({ id, categoryId, label, shown }) => {
        if (!shown) return [];
        const link = liveLink({ kind: 'category', id: categoryId }, facts);
        if (link === null) return [];
        return [
          {
            id,
            categoryId,
            label:
              label === null
                ? null
                : wordsOf(translated, labelKey('browse', id), label, SITE_MENU_LIMITS.label),
            href: link.href,
          },
        ];
      });
  return { shortcuts, categories: { automatic: items.length === 0, items } };
}
