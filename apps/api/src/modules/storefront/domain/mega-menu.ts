import { FOOTER_INFO_PAGES, FOOTER_SITE_PAGES } from './footer';
import {
  at,
  closedObject,
  code,
  isRecord,
  list,
  oneOf,
  problem,
  uuid,
  wholeNumber,
  type Problems,
} from './fields';
import { externalUrl, flag, ownPath, plain, unique } from './link-fields';

// One mega menu of the buyer site as one document (mega menu design v4, sections 3, 4 and 7;
// john's decisions 23 Dec 2026). A menu is a bar of items; an item is a plain link or opens one of
// four panels (columns, columns with a banner, picture tiles, a short list). Everywhere in the
// menu an entry goes to a page, a category, a product or a custom link. The document stores only
// ids and the admin's own words: whether a target is live, its name when the admin wrote none and
// its address are read from their owners on every read, never from the document. Pure.

/** The four panels an item may open; an item without one is a plain link. */
export const MENU_PANEL_KINDS = ['columns', 'columns-banner', 'tiles', 'list'] as const;
export type MenuPanelKind = (typeof MENU_PANEL_KINDS)[number];

/** The kinds of place an entry may go to. */
export const MENU_TARGET_KINDS = [
  'site-page',
  'info-page',
  'landing-page',
  'category',
  'product',
  'path',
  'external',
] as const;
export type MenuTargetKind = (typeof MENU_TARGET_KINDS)[number];

/** The four item types the admin chooses from (design v4 section 4). */
export const MENU_ITEM_TYPES = ['page', 'category', 'product', 'custom-link'] as const;
export type MenuItemType = (typeof MENU_ITEM_TYPES)[number];

/** Which item type each stored target kind is: the one place that maps them. */
export const MENU_ITEM_TYPE_OF: Readonly<Record<MenuTargetKind, MenuItemType>> = {
  'site-page': 'page',
  'info-page': 'page',
  'landing-page': 'page',
  category: 'category',
  product: 'product',
  path: 'custom-link',
  external: 'custom-link',
};

export const MENU_LIMITS = {
  /** Menus of one Market that are not archived (the table's `slot` CHECK says the same). */
  menus: 30,
  name: 80,
  /** Saves, publishes and restores of one menu; copy the menu to go on after that. */
  versions: 500,
  items: 10,
  itemLabel: 24,
  columns: 5,
  columnsWithBanner: 4,
  columnTitle: 40,
  linksPerColumn: 10,
  linkLabel: 40,
  minTiles: 3,
  tiles: 12,
  listLinks: 10,
  /** Every entry of a menu, an automatic column counted with its `limit`. */
  links: 150,
  bannerTitle: 40,
  bannerText: 100,
  bannerLinkLabel: 24,
  imageAlt: 160,
  externalUrl: 300,
  /** The document as JSON (UTF-8). */
  documentBytes: 65_536,
} as const;

/** The English names of the site and information pages (their page rows may have no title yet). */
const PAGE_TITLES: Readonly<Record<string, string>> = {
  home: 'Home',
  offers: 'Offers',
  sellers: 'Sellers',
  brands: 'Brands',
  'saved-lists': 'Saved lists',
  'track-order': 'Track my order',
  'become-seller': 'Become a seller',
  'seller-sign-in': 'Seller sign in',
  'cookie-settings': 'Cookie settings',
  browse: 'Browse products',
  express: 'Express, same day',
  certified: 'Certified products',
  'best-sellers': 'Best sellers',
  new: 'New products',
  'gift-cards': 'Gift cards',
  recipes: 'Recipes',
  'delivery-area': 'Delivery area',
  help: 'Help centre',
  'help-delivery': 'Delivery and minimum orders',
  'help-returns': 'Returns and refunds',
  'help-contact': 'Contact us',
  'help-certificates': 'Certificate labels',
  about: 'About Mondapac',
  terms: 'Terms',
  privacy: 'Privacy',
  'seller-guidelines': 'Seller guidelines',
  'seller-terms': 'Seller terms',
  'review-policy': 'Review policy',
};

export interface MenuFixedPage {
  readonly kind: 'site-page' | 'info-page';
  readonly key: string;
  readonly title: string;
  readonly path: string;
  /** A site page's own flag; an information page is live once published (asked on every read). */
  readonly live: boolean | null;
}

/** The pages with a fixed address an entry may name: the footer's own lists, with a name. */
export const MENU_FIXED_PAGES: readonly MenuFixedPage[] = [
  ...FOOTER_SITE_PAGES.map((page) => ({
    kind: 'site-page' as const,
    key: page.key,
    title: PAGE_TITLES[page.key] ?? page.key,
    path: page.path,
    live: page.live,
  })),
  ...FOOTER_INFO_PAGES.map((page) => ({
    kind: 'info-page' as const,
    key: page.key,
    title: PAGE_TITLES[page.key] ?? page.key,
    path: page.path,
    live: null,
  })),
];

const FIXED_PAGES = new Map(MENU_FIXED_PAGES.map((page) => [`${page.kind}:${page.key}`, page]));

export type MenuTarget =
  | { readonly kind: 'site-page'; readonly key: string }
  | { readonly kind: 'info-page'; readonly key: string }
  | { readonly kind: 'landing-page'; readonly id: string }
  | { readonly kind: 'category'; readonly id: string }
  | { readonly kind: 'product'; readonly id: string }
  | { readonly kind: 'path'; readonly path: string; readonly newTab: boolean }
  | { readonly kind: 'external'; readonly url: string; readonly newTab: boolean };

/** One entry. `label` null: the live name of the page, category or product (never a custom link). */
export interface MenuLink {
  readonly id: string;
  readonly label: string | null;
  readonly target: MenuTarget;
}

/** A picture of the slide image library, with its alternative text. */
export interface MenuImage {
  readonly ref: string;
  readonly alt: string;
}

export interface MenuTile extends MenuLink {
  /** Null: the target's own picture, or the site's built-in art. */
  readonly image: MenuImage | null;
}

export type MenuColumn =
  | {
      readonly id: string;
      readonly kind: 'category';
      /** Null: the category's own name. */
      readonly title: string | null;
      readonly categoryId: string;
      /** How many of its live subcategories show. */
      readonly limit: number;
    }
  | {
      readonly id: string;
      readonly kind: 'links';
      readonly title: string;
      readonly links: readonly MenuLink[];
    };

export interface MenuBanner {
  readonly id: string;
  readonly image: MenuImage;
  readonly title: string;
  readonly text: string | null;
  readonly linkLabel: string;
  readonly target: MenuTarget;
}

export type MenuPanel =
  | { readonly kind: 'columns'; readonly columns: readonly MenuColumn[] }
  | {
      readonly kind: 'columns-banner';
      readonly columns: readonly MenuColumn[];
      /** Null only in a draft: a publish asks for it. */
      readonly banner: MenuBanner | null;
    }
  | { readonly kind: 'tiles'; readonly tiles: readonly MenuTile[] }
  | { readonly kind: 'list'; readonly links: readonly MenuLink[] };

/** One item of the bar. Without a panel it is a plain link; with one, `target` is its "See all". */
export interface MenuItem {
  readonly id: string;
  /** Null: the live name of its target. */
  readonly label: string | null;
  readonly target: MenuTarget | null;
  readonly panel: MenuPanel | null;
}

export interface MenuDocument {
  readonly items: readonly MenuItem[];
}

export const EMPTY_MENU: MenuDocument = { items: [] };

// ---- parsing --------------------------------------------------------------------------------

const TARGET_KEYS: Readonly<Record<MenuTargetKind, readonly string[]>> = {
  'site-page': ['key'],
  'info-page': ['key'],
  'landing-page': ['id'],
  category: ['id'],
  product: ['id'],
  path: ['path', 'newTab'],
  external: ['url', 'newTab'],
};

function target(problems: Problems, path: string, value: unknown): MenuTarget | null {
  if (!isRecord(value)) {
    problem(problems, path, value === undefined || value === null ? 'required' : 'type');
    return null;
  }
  const kind = oneOf(problems, at(path, 'kind'), value.kind, MENU_TARGET_KINDS);
  if (kind === null) return null;
  if (!closedObject(problems, path, value, ['kind', ...TARGET_KEYS[kind]])) return null;
  switch (kind) {
    case 'site-page':
    case 'info-page': {
      const key = code(problems, at(path, 'key'), value.key);
      if (key === null) return null;
      if (!FIXED_PAGES.has(`${kind}:${key}`)) {
        problem(problems, at(path, 'key'), 'enum');
        return null;
      }
      return { kind, key };
    }
    case 'landing-page':
    case 'category':
    case 'product': {
      const id = uuid(problems, at(path, 'id'), value.id);
      return id === null ? null : { kind, id };
    }
    case 'path': {
      const own = ownPath(problems, at(path, 'path'), value.path);
      const newTab = flag(problems, at(path, 'newTab'), value.newTab);
      return own === null || newTab === null ? null : { kind, path: own, newTab };
    }
    case 'external': {
      const url = externalUrl(problems, at(path, 'url'), value.url, MENU_LIMITS.externalUrl);
      const newTab = flag(problems, at(path, 'newTab'), value.newTab);
      return url === null || newTab === null ? null : { kind, url, newTab };
    }
  }
}

/** An entry's own label: null keeps the live name, which a custom link does not have. */
function label(
  problems: Problems,
  path: string,
  value: unknown,
  to: MenuTarget | null,
  max: number,
): string | null {
  if (value === null && to !== null && MENU_ITEM_TYPE_OF[to.kind] !== 'custom-link') return null;
  return plain(problems, path, value, max);
}

function image(problems: Problems, path: string, value: unknown): MenuImage | null {
  if (value === undefined || value === null) {
    problem(problems, path, 'required');
    return null;
  }
  if (!closedObject(problems, path, value, ['ref', 'alt'])) return null;
  const ref = uuid(problems, at(path, 'ref'), value.ref);
  const alt = plain(problems, at(path, 'alt'), value.alt, MENU_LIMITS.imageAlt);
  return ref === null || alt === null ? null : { ref, alt };
}

/**
 * Checks a whole menu document. Every problem is pushed with its path
 * (`items[1].panel.columns[0].links[2].target.url`); null when there is any. Every upper limit
 * holds here, for a draft too; what a menu still lacks is {@link missingForPublish}. Ids are short
 * codes the editor keeps, unique in the whole document: the status of an entry and its translation
 * are found by them.
 */
export function parseMenu(problems: Problems, path: string, raw: unknown): MenuDocument | null {
  const before = problems.length;
  if (!closedObject(problems, path, raw, ['items'])) return null;
  const ids = new Set<string>();
  const idOf = (entryPath: string, value: unknown): string | null => {
    const id = code(problems, at(entryPath, 'id'), value);
    unique(problems, at(entryPath, 'id'), ids, id);
    return id;
  };

  const link = (linkPath: string, entry: unknown): MenuLink | null => {
    if (!closedObject(problems, linkPath, entry, ['id', 'label', 'target'])) return null;
    const id = idOf(linkPath, entry.id);
    const to = target(problems, at(linkPath, 'target'), entry.target);
    const own = label(problems, at(linkPath, 'label'), entry.label, to, MENU_LIMITS.linkLabel);
    return id === null || to === null ? null : { id, label: own, target: to };
  };

  const tile = (tilePath: string, entry: unknown): MenuTile | null => {
    if (!closedObject(problems, tilePath, entry, ['id', 'label', 'target', 'image'])) return null;
    const { image: picture, ...rest } = entry;
    const checked = link(tilePath, rest);
    if (picture === undefined) problem(problems, at(tilePath, 'image'), 'required');
    const own =
      picture === undefined || picture === null
        ? null
        : image(problems, at(tilePath, 'image'), picture);
    return checked === null ? null : { ...checked, image: own };
  };

  const column = (columnPath: string, entry: unknown): MenuColumn | null => {
    if (!isRecord(entry)) {
      problem(problems, columnPath, 'type');
      return null;
    }
    const kind = oneOf(problems, at(columnPath, 'kind'), entry.kind, ['category', 'links']);
    if (kind === null) return null;
    if (kind === 'category') {
      if (
        !closedObject(problems, columnPath, entry, ['id', 'kind', 'title', 'categoryId', 'limit'])
      )
        return null;
      const id = idOf(columnPath, entry.id);
      const title =
        entry.title === null
          ? null
          : plain(problems, at(columnPath, 'title'), entry.title, MENU_LIMITS.columnTitle);
      const categoryId = uuid(problems, at(columnPath, 'categoryId'), entry.categoryId);
      const limit = wholeNumber(
        problems,
        at(columnPath, 'limit'),
        entry.limit,
        1,
        MENU_LIMITS.linksPerColumn,
      );
      return id === null || categoryId === null || limit === null
        ? null
        : { id, kind, title, categoryId, limit };
    }
    if (!closedObject(problems, columnPath, entry, ['id', 'kind', 'title', 'links'])) return null;
    const id = idOf(columnPath, entry.id);
    const title = plain(problems, at(columnPath, 'title'), entry.title, MENU_LIMITS.columnTitle);
    const links = list(
      problems,
      at(columnPath, 'links'),
      entry.links,
      0,
      MENU_LIMITS.linksPerColumn,
      link,
    );
    return id === null || title === null || links === null ? null : { id, kind, title, links };
  };

  const banner = (bannerPath: string, entry: unknown): MenuBanner | null => {
    if (
      !closedObject(problems, bannerPath, entry, [
        'id',
        'image',
        'title',
        'text',
        'linkLabel',
        'target',
      ])
    )
      return null;
    const id = idOf(bannerPath, entry.id);
    const picture = image(problems, at(bannerPath, 'image'), entry.image);
    const title = plain(problems, at(bannerPath, 'title'), entry.title, MENU_LIMITS.bannerTitle);
    const body = plain(problems, at(bannerPath, 'text'), entry.text, MENU_LIMITS.bannerText, true);
    const linkLabel = plain(
      problems,
      at(bannerPath, 'linkLabel'),
      entry.linkLabel,
      MENU_LIMITS.bannerLinkLabel,
    );
    const to = target(problems, at(bannerPath, 'target'), entry.target);
    return id === null || picture === null || title === null || linkLabel === null || to === null
      ? null
      : { id, image: picture, title, text: body, linkLabel, target: to };
  };

  const panel = (panelPath: string, entry: unknown): MenuPanel | null => {
    if (!isRecord(entry)) {
      problem(problems, panelPath, 'type');
      return null;
    }
    const kind = oneOf(problems, at(panelPath, 'kind'), entry.kind, MENU_PANEL_KINDS);
    if (kind === null) return null;
    switch (kind) {
      case 'columns':
      case 'columns-banner': {
        const withBanner = kind === 'columns-banner';
        const keys = withBanner ? ['kind', 'columns', 'banner'] : ['kind', 'columns'];
        if (!closedObject(problems, panelPath, entry, keys)) return null;
        const columns = list(
          problems,
          at(panelPath, 'columns'),
          entry.columns,
          0,
          withBanner ? MENU_LIMITS.columnsWithBanner : MENU_LIMITS.columns,
          column,
        );
        if (!withBanner) return columns === null ? null : { kind: 'columns', columns };
        if (entry.banner === undefined) problem(problems, at(panelPath, 'banner'), 'required');
        const picture =
          entry.banner === undefined || entry.banner === null
            ? null
            : banner(at(panelPath, 'banner'), entry.banner);
        return columns === null ? null : { kind: 'columns-banner', columns, banner: picture };
      }
      case 'tiles': {
        if (!closedObject(problems, panelPath, entry, ['kind', 'tiles'])) return null;
        const tiles = list(
          problems,
          at(panelPath, 'tiles'),
          entry.tiles,
          0,
          MENU_LIMITS.tiles,
          tile,
        );
        return tiles === null ? null : { kind, tiles };
      }
      case 'list': {
        if (!closedObject(problems, panelPath, entry, ['kind', 'links'])) return null;
        const links = list(
          problems,
          at(panelPath, 'links'),
          entry.links,
          0,
          MENU_LIMITS.listLinks,
          link,
        );
        return links === null ? null : { kind, links };
      }
    }
  };

  const items = list(
    problems,
    at(path, 'items'),
    raw.items,
    0,
    MENU_LIMITS.items,
    (itemPath, entry): MenuItem | null => {
      if (!closedObject(problems, itemPath, entry, ['id', 'label', 'target', 'panel'])) return null;
      const id = idOf(itemPath, entry.id);
      if (entry.target === undefined) problem(problems, at(itemPath, 'target'), 'required');
      if (entry.panel === undefined) problem(problems, at(itemPath, 'panel'), 'required');
      const to =
        entry.target === undefined || entry.target === null
          ? null
          : target(problems, at(itemPath, 'target'), entry.target);
      const own = label(problems, at(itemPath, 'label'), entry.label, to, MENU_LIMITS.itemLabel);
      const opened =
        entry.panel === undefined || entry.panel === null
          ? null
          : panel(at(itemPath, 'panel'), entry.panel);
      return id === null ? null : { id, label: own, target: to, panel: opened };
    },
  );
  if (problems.length > before || items === null) return null;
  const document: MenuDocument = { items };
  if (linkCount(document) > MENU_LIMITS.links)
    problem(problems, at(path, 'items'), 'too-many-links');
  if (new TextEncoder().encode(JSON.stringify(document)).length > MENU_LIMITS.documentBytes) {
    problem(problems, path, 'size');
  }
  return problems.length > before ? null : document;
}

/** A stored document read back: checked again, or null (a damaged row is never served). */
export function readStoredMenu(raw: unknown): MenuDocument | null {
  const problems: Problems = [];
  return parseMenu(problems, '', raw);
}

/** The name an admin gives a menu; buyers never see it. */
export function parseMenuName(problems: Problems, path: string, raw: unknown): string | null {
  return plain(problems, path, raw, MENU_LIMITS.name);
}

// ---- walking --------------------------------------------------------------------------------

const columnsOf = (panel: MenuPanel | null): readonly MenuColumn[] =>
  panel !== null && (panel.kind === 'columns' || panel.kind === 'columns-banner')
    ? panel.columns
    : [];

/** Every entry with a target, by id: bar items, links, tiles, banners, and automatic columns. */
export function menuTargets(
  document: MenuDocument,
): { readonly id: string; readonly target: MenuTarget }[] {
  return document.items.flatMap((item) => {
    const panel = item.panel;
    return [
      ...(item.target === null ? [] : [{ id: item.id, target: item.target }]),
      ...columnsOf(panel).flatMap((column) =>
        column.kind === 'category'
          ? [{ id: column.id, target: { kind: 'category' as const, id: column.categoryId } }]
          : column.links.map(({ id, target: to }) => ({ id, target: to })),
      ),
      ...(panel?.kind === 'columns-banner' && panel.banner !== null
        ? [{ id: panel.banner.id, target: panel.banner.target }]
        : []),
      ...(panel?.kind === 'tiles'
        ? panel.tiles.map(({ id, target: to }) => ({ id, target: to }))
        : []),
      ...(panel?.kind === 'list'
        ? panel.links.map(({ id, target: to }) => ({ id, target: to }))
        : []),
    ];
  });
}

/** The entries of a menu; an automatic column counts with its `limit`. */
export function linkCount(document: MenuDocument): number {
  const automatic = document.items
    .flatMap((item) => columnsOf(item.panel))
    .reduce((sum, column) => (column.kind === 'category' ? sum + column.limit - 1 : sum), 0);
  return menuTargets(document).length + automatic;
}

/** The library pictures of a menu, each with its path from the document. */
export function menuImages(
  document: MenuDocument,
): { readonly path: string; readonly ref: string }[] {
  return document.items.flatMap((item, index) => {
    const path = `items[${index}].panel`;
    if (item.panel?.kind === 'columns-banner' && item.panel.banner !== null) {
      return [{ path: `${path}.banner.image.ref`, ref: item.panel.banner.image.ref }];
    }
    if (item.panel?.kind !== 'tiles') return [];
    return item.panel.tiles.flatMap((tile, at) =>
      tile.image === null ? [] : [{ path: `${path}.tiles[${at}].image.ref`, ref: tile.image.ref }],
    );
  });
}

/** Every text the admin wrote, by path, for the blocked words warning (paths only leave). */
export function menuTextsByPath(document: MenuDocument): Record<string, string> {
  const out: Record<string, string> = {};
  const add = (path: string, text: string | null) => {
    if (text !== null) out[path] = text;
  };
  document.items.forEach((item, index) => {
    const path = `items[${index}]`;
    add(`${path}.label`, item.label);
    columnsOf(item.panel).forEach((column, at) => {
      add(`${path}.panel.columns[${at}].title`, column.title);
      if (column.kind === 'links') {
        column.links.forEach((link, n) =>
          add(`${path}.panel.columns[${at}].links[${n}].label`, link.label),
        );
      }
    });
    if (item.panel?.kind === 'columns-banner' && item.panel.banner !== null) {
      const { title, text, linkLabel, image: picture } = item.panel.banner;
      add(`${path}.panel.banner.title`, title);
      add(`${path}.panel.banner.text`, text);
      add(`${path}.panel.banner.linkLabel`, linkLabel);
      add(`${path}.panel.banner.image.alt`, picture.alt);
    }
    if (item.panel?.kind === 'tiles') {
      item.panel.tiles.forEach((tile, at) => {
        add(`${path}.panel.tiles[${at}].label`, tile.label);
        add(`${path}.panel.tiles[${at}].image.alt`, tile.image?.alt ?? null);
      });
    }
    if (item.panel?.kind === 'list') {
      item.panel.links.forEach((link, at) => add(`${path}.panel.links[${at}].label`, link.label));
    }
  });
  return out;
}

// ---- publishing -----------------------------------------------------------------------------

/**
 * What a draft still lacks before buyers may see it, by path: an empty menu, an item that opens
 * nothing and goes nowhere, an empty panel or column, too few tiles, a banner not filled in.
 */
export function missingForPublish(document: MenuDocument): Problems {
  const problems: Problems = [];
  const lacks = (path: string) => problem(problems, path, 'incomplete');
  if (document.items.length === 0) lacks('items');
  document.items.forEach((item, index) => {
    const path = `items[${index}]`;
    if (item.panel === null) {
      if (item.target === null) lacks(`${path}.target`);
      return;
    }
    switch (item.panel.kind) {
      case 'columns':
      case 'columns-banner':
        if (item.panel.columns.length === 0) lacks(`${path}.panel.columns`);
        item.panel.columns.forEach((column, at) => {
          if (column.kind === 'links' && column.links.length === 0) {
            lacks(`${path}.panel.columns[${at}].links`);
          }
        });
        if (item.panel.kind === 'columns-banner' && item.panel.banner === null) {
          lacks(`${path}.panel.banner`);
        }
        break;
      case 'tiles':
        if (item.panel.tiles.length < MENU_LIMITS.minTiles) lacks(`${path}.panel.tiles`);
        break;
      case 'list':
        if (item.panel.links.length === 0) lacks(`${path}.panel.links`);
    }
  });
  return problems;
}

/** What differs between two versions, counted by bar item. */
export interface MenuChanges {
  readonly added: number;
  readonly removed: number;
  readonly changed: number;
  /** The items both hold are in another order. */
  readonly reordered: boolean;
}

export function menuChanges(before: MenuDocument, after: MenuDocument): MenuChanges {
  const old = new Map(before.items.map((item) => [item.id, JSON.stringify(item)]));
  const now = new Set(after.items.map((item) => item.id));
  const kept = after.items.filter((item) => old.has(item.id));
  const keptBefore = before.items.filter((item) => now.has(item.id));
  return {
    added: after.items.length - kept.length,
    removed: before.items.length - kept.length,
    changed: kept.filter((item) => old.get(item.id) !== JSON.stringify(item)).length,
    reordered: kept.some((item, index) => item.id !== keptBefore[index]!.id),
  };
}

export const sameMenu = (a: MenuDocument, b: MenuDocument): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

// ---- where entries go -----------------------------------------------------------------------

/** What an entry's target is now: `live`, or hidden on the site and why. */
export type MenuLinkStatus =
  | 'live'
  | 'page-not-live'
  | 'category-hidden'
  | 'product-not-live'
  /** Catalog could not answer: hidden, never guessed. */
  | 'unknown';

/** A live platform category as the menu needs it, from catalog's public tree. */
export interface MenuCategory {
  readonly id: string;
  readonly parentId: string | null;
  readonly slug: string;
  readonly name: string;
  /**
   * Catalog's own answer: "Show in menu" is on, a product with a listed Offer is on it or below
   * it, and its parent is in the menu too.
   */
  readonly inMenu: boolean;
}

/** The facts of one read, asked of their owners at that moment; never stored or kept by version. */
export interface MenuLinkFacts {
  readonly publishedInfoPages: ReadonlySet<string>;
  /** The landing pages buyers can open now (published, inside their window, not archived). */
  readonly liveLandingPages: ReadonlySet<string>;
  /** Category id -> row; null when catalog could not answer. */
  readonly categories: ReadonlyMap<string, MenuCategory> | null;
  /** The published products among the asked ones; null when catalog could not answer. */
  readonly products: ReadonlySet<string> | null;
}

/** The one rule for every place that asks: the editor, the preview and the buyer's read. */
export function menuLinkStatus(target: MenuTarget, facts: MenuLinkFacts): MenuLinkStatus {
  switch (target.kind) {
    case 'site-page':
      return FIXED_PAGES.get(`site-page:${target.key}`)?.live === true ? 'live' : 'page-not-live';
    case 'info-page':
      return facts.publishedInfoPages.has(target.key) ? 'live' : 'page-not-live';
    case 'landing-page':
      return facts.liveLandingPages.has(target.id) ? 'live' : 'page-not-live';
    case 'category':
      if (facts.categories === null) return 'unknown';
      return facts.categories.get(target.id)?.inMenu === true ? 'live' : 'category-hidden';
    case 'product':
      if (facts.products === null) return 'unknown';
      return facts.products.has(target.id) ? 'live' : 'product-not-live';
    case 'path':
    case 'external':
      // A custom link is checked for its form only (design section 4).
      return 'live';
  }
}

// ---- starting a menu ------------------------------------------------------------------------

const START_COLUMNS = 4;
const START_LIMIT = 6;

/**
 * "From the category tree": one item per main category in the menu, each with a columns panel
 * filled automatically. A subcategory that has its own subcategories becomes a column; a main
 * category whose subcategories have none gets one column of them; one with no subcategory is a
 * plain link. `rows` is depth first in the admin's order; the column limit shrinks to keep the
 * whole menu inside its link limit.
 */
export function menuFromCategories(rows: readonly MenuCategory[]): MenuDocument {
  const shown = rows.filter((row) => row.inMenu);
  const childrenOf = (id: string) => shown.filter((row) => row.parentId === id);
  const mains = shown.filter((row) => row.parentId === null).slice(0, MENU_LIMITS.items);
  const plan = mains.map((main) => {
    const children = childrenOf(main.id);
    const parents = children.filter((child) => childrenOf(child.id).length > 0);
    const sources = parents.length > 0 ? parents : children.length > 0 ? [main] : [];
    return { main, sources: sources.slice(0, START_COLUMNS) };
  });
  const columnTotal = plan.reduce((sum, { sources }) => sum + sources.length, 0);
  const room = MENU_LIMITS.links - mains.length;
  const limit =
    columnTotal === 0 ? START_LIMIT : Math.min(START_LIMIT, Math.floor(room / columnTotal));
  return {
    items: plan.map(({ main, sources }, index) => ({
      id: `item-${index + 1}`,
      label: null,
      target: { kind: 'category', id: main.id },
      panel:
        sources.length === 0
          ? null
          : {
              kind: 'columns',
              columns: sources.map((source, at) => ({
                id: `item-${index + 1}-column-${at + 1}`,
                kind: 'category',
                title: null,
                categoryId: source.id,
                limit,
              })),
            },
    })),
  };
}
