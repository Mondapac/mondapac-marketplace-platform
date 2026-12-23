import { at, closedObject, code, list, problem, uuid, wholeNumber, type Problems } from './fields';
import { FOOTER_INFO_PAGES, knownPathStatus } from './footer';
import { leftMenuTarget } from './left-menu';
import { flag, plain, unique } from './link-fields';
import {
  MENU_FIXED_PAGES,
  MENU_ITEM_TYPE_OF,
  menuLinkStatus,
  parseTarget,
  type MenuLinkFacts,
  type MenuLinkStatus,
  type MenuTarget,
} from './link-targets';
import type { Placement, Placements } from './placements';

// The two fixed menus of the buyer site, each as one document with its own draft, publish and
// versions (Menus upgrade design v7, sections 6, 7 and 10; john, 23 Dec 2026): the left menu and
// the Browse menu. An entry stores ids and the admin's own words only: whether its target is live,
// its name when the admin wrote none and its address are read from their owners on every read.
// Until a menu has a version of its own, it is read from its part of the older navigation page
// (`siteMenuFromNavigation`). Pure.

export const SITE_MENUS = ['left', 'browse'] as const;
export type SiteMenu = (typeof SITE_MENUS)[number];

/**
 * The menus whose editor is the new one. A menu is edited in one place at any time: its writes
 * opened here in the change that took its section out of the older Menus form, and from then on
 * the older route refuses a change of that section (left: PR 3.1, browse: PR 3.2). Both are open:
 * the older form has nothing left to edit.
 */
export const OPEN_SITE_MENUS: ReadonlySet<SiteMenu> = new Set<SiteMenu>(['left', 'browse']);

export const SITE_MENU_LIMITS = {
  leftItems: 12,
  shortcuts: 8,
  categories: 30,
  label: 40,
  /** The document as JSON (UTF-8). */
  documentBytes: 32_768,
} as const;

/** One link. `label` null: the live name of its page, category or product. */
export interface SiteMenuLink {
  readonly id: string;
  readonly label: string | null;
  /** The name of an icon of the buyer site; one the site does not know is not drawn. */
  readonly icon: string | null;
  readonly target: MenuTarget;
  /** Off: it stays in the menu's document and buyers never get it. */
  readonly shown: boolean;
}

export interface LeftMenuDocument {
  readonly items: readonly SiteMenuLink[];
  /** How many items stand above the "Show more" line; null: no line. */
  readonly showMoreAfter: number | null;
}

/** One category of the Browse menu; its subcategories come with it. */
export interface BrowseCategory {
  readonly id: string;
  readonly categoryId: string;
  /** Null: the category's own name. */
  readonly label: string | null;
  readonly shown: boolean;
}

export interface BrowseMenuDocument {
  readonly shortcuts: readonly SiteMenuLink[];
  readonly categories: {
    /** On: every top category in the menu, kept up to date; `items` waits unused. */
    readonly automatic: boolean;
    readonly items: readonly BrowseCategory[];
  };
}

export type SiteMenuDocument = LeftMenuDocument | BrowseMenuDocument;

const isLeft = (document: SiteMenuDocument): document is LeftMenuDocument => 'items' in document;

// ---- names and defaults ---------------------------------------------------------------------

/**
 * The names the buyer site itself gives its pages (apps/web messages, English), where they differ
 * from the picker's: an entry with no label of its own has this one, and the site shows it in the
 * buyer's language.
 */
const SITE_NAMES: Readonly<Record<string, string>> = {
  'become-seller': 'Sell with us',
  express: 'Express',
  new: 'New this week',
};

/** The English name of a page of the site in these menus; null when the page is not one of them. */
export function sitePageName(target: MenuTarget): string | null {
  if (target.kind !== 'site-page') return null;
  return (
    SITE_NAMES[target.key] ??
    MENU_FIXED_PAGES.find((page) => page.kind === 'site-page' && page.key === target.key)?.title ??
    null
  );
}

const page = (key: string, icon: string, label: string | null = null): SiteMenuLink => ({
  id: key,
  label,
  icon,
  target: { kind: 'site-page', key },
  shown: true,
});

/** What the site shows before an admin publishes a menu, and what "Reset to default" brings back. */
export const DEFAULT_SITE_MENUS: {
  readonly left: LeftMenuDocument;
  readonly browse: BrowseMenuDocument;
} = {
  left: {
    items: [
      page('home', 'home'),
      page('offers', 'tag'),
      page('sellers', 'store'),
      page('become-seller', 'store'),
    ],
    showMoreAfter: null,
  },
  browse: {
    shortcuts: [
      page('offers', 'tag', 'Special prices'),
      page('best-sellers', 'bolt'),
      page('new', 'leaf'),
      page('certified', 'store'),
    ],
    categories: { automatic: true, items: [] },
  },
};

// ---- parsing --------------------------------------------------------------------------------

/**
 * Checks a whole menu document. Every problem is pushed with its path
 * (`items[2].target.url`, `categories.items[0].categoryId`); null when there is any. Ids are short
 * codes the editor keeps, unique in the document: link status and translations are found by them.
 */
export function parseSiteMenu(
  problems: Problems,
  path: string,
  menu: SiteMenu,
  raw: unknown,
): SiteMenuDocument | null {
  const before = problems.length;
  const ids = new Set<string>();
  const idOf = (entryPath: string, value: unknown): string | null => {
    const id = code(problems, at(entryPath, 'id'), value);
    unique(problems, at(entryPath, 'id'), ids, id);
    return id;
  };
  /** An own label; null keeps the live name, which a custom link does not have. */
  const labelOf = (entryPath: string, value: unknown, custom: boolean): string | null =>
    value === null && !custom
      ? null
      : plain(problems, at(entryPath, 'label'), value, SITE_MENU_LIMITS.label);

  const link = (linkPath: string, entry: unknown): SiteMenuLink | null => {
    if (!closedObject(problems, linkPath, entry, ['id', 'label', 'icon', 'target', 'shown'])) {
      return null;
    }
    const id = idOf(linkPath, entry.id);
    const target = parseTarget(problems, at(linkPath, 'target'), entry.target);
    const label = labelOf(
      linkPath,
      entry.label,
      target === null || MENU_ITEM_TYPE_OF[target.kind] === 'custom-link',
    );
    const icon = entry.icon === null ? null : code(problems, at(linkPath, 'icon'), entry.icon);
    const shown = flag(problems, at(linkPath, 'shown'), entry.shown);
    return id === null || target === null || shown === null
      ? null
      : { id, label, icon, target, shown };
  };

  let document: SiteMenuDocument | null = null;
  if (menu === 'left') {
    if (!closedObject(problems, path, raw, ['items', 'showMoreAfter'])) return null;
    const items = list(problems, at(path, 'items'), raw.items, 0, SITE_MENU_LIMITS.leftItems, link);
    // The line never stands above the first item.
    const showMoreAfter =
      raw.showMoreAfter === null
        ? null
        : wholeNumber(
            problems,
            at(path, 'showMoreAfter'),
            raw.showMoreAfter,
            1,
            items?.length ?? SITE_MENU_LIMITS.leftItems,
          );
    if (items !== null) document = { items, showMoreAfter };
  } else {
    if (!closedObject(problems, path, raw, ['shortcuts', 'categories'])) return null;
    const shortcuts = list(
      problems,
      at(path, 'shortcuts'),
      raw.shortcuts,
      0,
      SITE_MENU_LIMITS.shortcuts,
      link,
    );
    const listPath = at(path, 'categories');
    if (closedObject(problems, listPath, raw.categories, ['automatic', 'items'])) {
      const automatic = flag(problems, at(listPath, 'automatic'), raw.categories.automatic);
      const categoryIds = new Set<string>();
      const items = list(
        problems,
        at(listPath, 'items'),
        raw.categories.items,
        0,
        SITE_MENU_LIMITS.categories,
        (entryPath, entry): BrowseCategory | null => {
          if (!closedObject(problems, entryPath, entry, ['id', 'categoryId', 'label', 'shown'])) {
            return null;
          }
          const id = idOf(entryPath, entry.id);
          const categoryId = uuid(problems, at(entryPath, 'categoryId'), entry.categoryId);
          unique(problems, at(entryPath, 'categoryId'), categoryIds, categoryId);
          const label = labelOf(entryPath, entry.label, false);
          const shown = flag(problems, at(entryPath, 'shown'), entry.shown);
          return id === null || categoryId === null || shown === null
            ? null
            : { id, categoryId, label, shown };
        },
      );
      if (shortcuts !== null && automatic !== null && items !== null) {
        document = { shortcuts, categories: { automatic, items } };
      }
    }
  }
  if (problems.length > before || document === null) return null;
  if (new TextEncoder().encode(JSON.stringify(document)).length > SITE_MENU_LIMITS.documentBytes) {
    problem(problems, path, 'size');
    return null;
  }
  return document;
}

/** A stored document read back: checked again, or null (a damaged row is never served). */
export function readStoredSiteMenu(menu: SiteMenu, raw: unknown): SiteMenuDocument | null {
  return parseSiteMenu([], '', menu, raw);
}

// ---- walking --------------------------------------------------------------------------------

interface Entry {
  readonly id: string;
  readonly target: MenuTarget;
}

const linksOf = (document: SiteMenuDocument): readonly SiteMenuLink[] =>
  isLeft(document) ? document.items : document.shortcuts;

const categoriesOf = (document: SiteMenuDocument): readonly BrowseCategory[] =>
  isLeft(document) ? [] : document.categories.items;

/** Every entry with where it goes, the hidden ones too. */
export const siteMenuEntries = (document: SiteMenuDocument): readonly Entry[] => [
  ...linksOf(document).map(({ id, target }) => ({ id, target })),
  ...categoriesOf(document).map(({ id, categoryId }) => ({
    id,
    target: { kind: 'category' as const, id: categoryId },
  })),
];

/** Every text the admin wrote, by path, for the blocked words warning (paths only leave). */
export function siteMenuTextsByPath(document: SiteMenuDocument): Record<string, string> {
  const out: Record<string, string> = {};
  const add = (path: string, entries: readonly { readonly label: string | null }[]) =>
    entries.forEach(({ label }, index) => {
      if (label !== null) out[`${path}[${index}].label`] = label;
    });
  add(isLeft(document) ? 'items' : 'shortcuts', linksOf(document));
  add('categories.items', categoriesOf(document));
  return out;
}

/** What a menu holds, for the list of menus and the audit. */
export interface SiteMenuCounts {
  /** Left menu items, or Browse shortcuts. */
  readonly links: number;
  /** The Browse categories an admin chose; null when they are automatic, or for the left menu. */
  readonly categories: number | null;
}

export const siteMenuCounts = (document: SiteMenuDocument): SiteMenuCounts => ({
  links: linksOf(document).length,
  categories:
    isLeft(document) || document.categories.automatic ? null : document.categories.items.length,
});

/** What differs between two versions of a menu, counted by entry. */
export interface SiteMenuChanges {
  readonly added: number;
  readonly removed: number;
  readonly changed: number;
  /** The entries both hold are in another order. */
  readonly reordered: boolean;
  /** The "Show more" line moved, or "All top categories" was switched. */
  readonly settings: boolean;
}

export function siteMenuChanges(
  before: SiteMenuDocument,
  after: SiteMenuDocument,
): SiteMenuChanges {
  const entries = (document: SiteMenuDocument) => [...linksOf(document), ...categoriesOf(document)];
  const settingOf = (document: SiteMenuDocument) =>
    isLeft(document) ? document.showMoreAfter : document.categories.automatic;
  const [was, now] = [entries(before), entries(after)];
  const old = new Map(was.map((entry) => [entry.id, JSON.stringify(entry)]));
  const nowIds = new Set(now.map((entry) => entry.id));
  const kept = now.filter((entry) => old.has(entry.id));
  const keptBefore = was.filter((entry) => nowIds.has(entry.id));
  return {
    added: now.length - kept.length,
    removed: was.length - kept.length,
    changed: kept.filter((entry) => old.get(entry.id) !== JSON.stringify(entry)).length,
    reordered: kept.some((entry, index) => entry.id !== keptBefore[index]!.id),
    settings: settingOf(before) !== settingOf(after),
  };
}

export const sameSiteMenu = (a: SiteMenuDocument, b: SiteMenuDocument): boolean => {
  const { added, removed, changed, reordered, settings } = siteMenuChanges(a, b);
  return added + removed + changed === 0 && !reordered && !settings;
};

// ---- live or not ----------------------------------------------------------------------------

/** What the entries need to be asked about, so nothing is read for a menu without them. */
export function siteMenuNeeds(document: SiteMenuDocument) {
  const targets = siteMenuEntries(document).map((entry) => entry.target);
  const idsOf = (kind: 'landing-page' | 'product'): string[] => [
    ...new Set(targets.flatMap((to) => (to.kind === kind ? [to.id] : []))),
  ];
  return {
    // A site path may name an information page as well.
    infoPages: targets.some((to) => to.kind === 'info-page' || to.kind === 'path')
      ? FOOTER_INFO_PAGES.map((info) => info.key)
      : [],
    landingPages: idsOf('landing-page'),
    products: idsOf('product'),
    categories: targets.some((to) => to.kind === 'category'),
  };
}

/** The menus' shared rule; a path typed by hand to a page the site knows follows that page. */
export const siteMenuLinkStatus = (target: MenuTarget, facts: MenuLinkFacts): MenuLinkStatus =>
  target.kind === 'path'
    ? knownPathStatus(target.path, facts.publishedInfoPages)
    : menuLinkStatus(target, facts);

// ---- from the older navigation page ---------------------------------------------------------

const FIXED_BY_PATH = new Map(MENU_FIXED_PAGES.map(({ path, kind, key }) => [path, { kind, key }]));

/** A path to a page with a fixed address becomes that page, so it has its name and live rule. */
const asPage = (target: MenuTarget): MenuTarget =>
  target.kind !== 'path'
    ? target
    : (FIXED_BY_PATH.get(target.path) ?? {
        ...target,
        path: target.path.replaceAll(/\/{2,}/gu, '/'),
      });

/** An id built from where the entry goes, so the same page always converts to the same document. */
function entryId(target: MenuTarget, taken: Set<string>): string {
  const tail = (id: string) => id.replaceAll('-', '').slice(-16);
  const base = (() => {
    switch (target.kind) {
      case 'site-page':
      case 'info-page':
        return target.key.slice(0, 28);
      case 'landing-page':
      case 'category':
      case 'product':
        return `${target.kind === 'landing-page' ? 'page' : target.kind}-${tail(target.id)}`;
      default:
        return 'link';
    }
  })();
  let id = base;
  for (let n = 2; taken.has(id); n += 1) id = `${base}-${n}`;
  taken.add(id);
  return id;
}

/** An older label as plain text (it could hold `<` and `>`); null when nothing is left. */
const labelFrom = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  const text = value.replaceAll(/[<>]/gu, '').replaceAll(/\s+/gu, ' ').trim();
  return text === '' ? null : text;
};

function linkFrom(entry: Placement, taken: Set<string>): SiteMenuLink | null {
  const stored = leftMenuTarget(entry.config.target as Parameters<typeof leftMenuTarget>[0]);
  // A page with no address of its own (a product page, an order): the site never showed it.
  if (stored === null) return null;
  const target = asPage(stored);
  const own = labelFrom(entry.config.label);
  const label = own !== null && own === sitePageName(target) ? null : own;
  return {
    id: entryId(target, taken),
    label: label ?? (target.kind === 'path' ? target.path.slice(0, SITE_MENU_LIMITS.label) : null),
    icon: typeof entry.config.icon === 'string' ? entry.config.icon : null,
    target,
    shown: entry.enabled,
  };
}

/**
 * A menu read from its part of the older navigation page: `rail` is the left menu,
 * `drawer-categories` the Browse categories. The same page always gives the same document. Browse
 * shortcuts were fixed in the site, so they are the default ones; a category list with nothing
 * switched on showed every top category, so it becomes the automatic one (its entries are kept).
 */
export function siteMenuFromNavigation(menu: SiteMenu, placements: Placements): SiteMenuDocument {
  const taken = new Set<string>();
  if (menu === 'left') {
    const items = (placements['rail'] ?? [])
      .flatMap((entry) => linkFrom(entry, taken) ?? [])
      .slice(0, SITE_MENU_LIMITS.leftItems);
    // A list with no entry showed the site's own links.
    return items.length === 0 ? DEFAULT_SITE_MENUS.left : { items, showMoreAfter: null };
  }
  const shortcuts = DEFAULT_SITE_MENUS.browse.shortcuts;
  shortcuts.forEach(({ id }) => taken.add(id));
  // The site showed a category once, by its first entry that is switched on.
  const byCategory = new Map<string, Placement>();
  for (const entry of placements['drawer-categories'] ?? []) {
    const categoryId = entry.config.categoryId as string;
    const first = byCategory.get(categoryId);
    if (first === undefined) byCategory.set(categoryId, entry);
    else if (!first.enabled && entry.enabled) {
      byCategory.delete(categoryId);
      byCategory.set(categoryId, entry);
    }
  }
  const items = [...byCategory]
    .slice(0, SITE_MENU_LIMITS.categories)
    .map(([categoryId, entry]) => ({
      id: entryId({ kind: 'category', id: categoryId }, taken),
      categoryId,
      label: labelFrom(entry.config.label),
      shown: entry.enabled,
    }));
  return { shortcuts, categories: { automatic: !items.some((item) => item.shown), items } };
}
