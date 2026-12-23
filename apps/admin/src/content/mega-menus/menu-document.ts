import {
  type MenuBarItem,
  type MenuColumn,
  type MenuDocument,
  type MenuImage,
  type MenuItemType,
  type MenuLimits,
  type MenuLink,
  type MenuPanel,
  type MenuPanelKind,
  type MenuTarget,
  type MenuTile,
} from './menu-types.ts';

// Editing a mega menu document without changing the original, and the API's checks made here only
// to save a round trip (the API stays the judge). Pure.

export type MenuCode =
  'required' | 'too-long' | 'markup' | 'format' | 'too-many-links' | 'not-found' | 'invalid';
/** A problem by its place in the document (`items[1].panel.columns[0].title`). */
export type MenuErrors = Readonly<Record<string, MenuCode>>;

// ---- targets --------------------------------------------------------------------------------

export function itemTypeOf(target: MenuTarget): MenuItemType {
  switch (target.kind) {
    case 'category':
      return 'category';
    case 'product':
      return 'product';
    case 'path':
    case 'external':
      return 'custom-link';
    default:
      return 'page';
  }
}

/** What a picker calls a target: a page's ref, or the id of a category or product. */
export function pickOf(target: MenuTarget | null): string | null {
  if (target === null) return null;
  switch (target.kind) {
    case 'site-page':
    case 'info-page':
      return `${target.kind}:${target.key}`;
    case 'landing-page':
      return `landing-page:${target.id}`;
    case 'category':
    case 'product':
      return target.id;
    default:
      return null;
  }
}

/** The target of one pick; a page's pick is its ref (`site-page:offers`). */
export function targetOfPick(type: 'page' | 'category' | 'product', pick: string): MenuTarget {
  if (type !== 'page') return { kind: type, id: pick };
  const colon = pick.indexOf(':');
  const kind = pick.slice(0, colon);
  const rest = pick.slice(colon + 1);
  return kind === 'landing-page'
    ? { kind, id: rest }
    : { kind: kind === 'info-page' ? 'info-page' : 'site-page', key: rest };
}

/** A typed address: a path of this site, or an outside address. */
export const customTarget = (address: string, newTab: boolean): MenuTarget =>
  address.trim().startsWith('/')
    ? { kind: 'path', path: address.trim(), newTab }
    : { kind: 'external', url: address.trim(), newTab };

export const addressOf = (target: MenuTarget | null): string =>
  target?.kind === 'path' ? target.path : target?.kind === 'external' ? target.url : '';

export const sameTarget = (a: MenuTarget | null, b: MenuTarget | null): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

// ---- checks ---------------------------------------------------------------------------------

const MARKUP = /[<>]/u;
const CONTROL = /\p{C}/u;
const SITE_PATH_MAX = 200;
const lengthOf = (value: string): number => [...value.trim()].length;

/** A text of one line; null is right only for an `optional` one. */
export function textCode(value: string | null, max: number, optional = false): MenuCode | null {
  if (value === null || lengthOf(value) === 0) return optional ? null : 'required';
  if (lengthOf(value) > max) return 'too-long';
  return MARKUP.test(value) || CONTROL.test(value) ? 'markup' : null;
}

/** The address of a custom link: `/...` of this site, or `https://...`. */
export function addressCode(address: string, limits: MenuLimits): MenuCode | null {
  const text = address.trim();
  if (text === '') return 'required';
  if (MARKUP.test(text) || CONTROL.test(text) || /\s/u.test(text)) return 'format';
  if (text.startsWith('/')) {
    if (text.length > SITE_PATH_MAX) return 'too-long';
    return text.includes('//') || text.includes('..') ? 'format' : null;
  }
  if (text.length > limits.externalUrl) return 'too-long';
  return /^https:\/\/[^\s/@:]+\.[^\s/@:]+(?:[/?#]\S*)?$/u.test(text) ? null : 'format';
}

/** An entry keeps the live name with a null label; a custom link has none. */
export const labelCode = (
  label: string | null,
  target: MenuTarget | null,
  max: number,
): MenuCode | null => textCode(label, max, target !== null && itemTypeOf(target) !== 'custom-link');

const columnsOf = (panel: MenuPanel | null): readonly MenuColumn[] =>
  panel !== null && (panel.kind === 'columns' || panel.kind === 'columns-banner')
    ? panel.columns
    : [];

/** The checks the API makes on a draft, by place. */
export function validate(document: MenuDocument, limits: MenuLimits): MenuErrors {
  const out: Record<string, MenuCode> = {};
  const set = (path: string, code: MenuCode | null) => {
    if (code !== null) out[path] = code;
  };
  document.items.forEach((item, i) => {
    const at = `items[${i}]`;
    set(`${at}.label`, labelCode(item.label, item.target, limits.itemLabel));
    columnsOf(item.panel).forEach((column, c) => {
      const place = `${at}.panel.columns[${c}]`;
      set(`${place}.title`, textCode(column.title, limits.columnTitle, column.kind === 'category'));
      if (column.kind === 'category' && column.categoryId === '') {
        set(`${place}.categoryId`, 'required');
      }
    });
    if (item.panel?.kind === 'tiles') {
      item.panel.tiles.forEach((tile, n) => {
        if (tile.image === null) return;
        set(`${at}.panel.tiles[${n}].image.alt`, textCode(tile.image.alt, limits.imageAlt));
      });
    }
  });
  if (linkCount(document) > limits.links) set('items', 'too-many-links');
  return out;
}

const CODES: readonly MenuCode[] = [
  'required',
  'too-long',
  'markup',
  'format',
  'too-many-links',
  'not-found',
];
/** The API's problems; its paths start inside the request body (`document.items[0]...`). */
export function mapProblems(
  fields: readonly { readonly path: string; readonly code: string }[],
): MenuErrors {
  const out: Record<string, MenuCode> = {};
  for (const { path, code } of fields) {
    const place = path.replace(/^document\.?/u, '');
    out[place] ??= CODES.find((known) => known === code) ?? 'invalid';
  }
  return out;
}

// ---- counting -------------------------------------------------------------------------------

/** The entries of a menu as the API counts them: an automatic column with its `limit`. */
export function linkCount(document: MenuDocument): number {
  return document.items.reduce((sum, { target, panel }) => {
    const columns = columnsOf(panel).reduce(
      (count, column) => count + (column.kind === 'category' ? column.limit : column.links.length),
      0,
    );
    const rest =
      panel?.kind === 'tiles'
        ? panel.tiles.length
        : panel?.kind === 'list'
          ? panel.links.length
          : panel?.kind === 'columns-banner' && panel.banner !== null
            ? 1
            : 0;
    return sum + (target === null ? 0 : 1) + columns + rest;
  }, 0);
}

/** Every entry with a target by its id, an automatic column by the column's. */
export function entriesOf(document: MenuDocument): [string, MenuTarget][] {
  return document.items.flatMap(({ id, target, panel }): [string, MenuTarget][] => [
    ...(target === null ? [] : [[id, target] as [string, MenuTarget]]),
    ...(panel?.kind === 'columns' || panel?.kind === 'columns-banner'
      ? panel.columns.flatMap((column): [string, MenuTarget][] =>
          column.kind === 'category'
            ? column.categoryId === ''
              ? []
              : [[column.id, { kind: 'category', id: column.categoryId }]]
            : column.links.map((link) => [link.id, link.target]),
        )
      : []),
    ...(panel?.kind === 'columns-banner' && panel.banner !== null
      ? [[panel.banner.id, panel.banner.target] as [string, MenuTarget]]
      : []),
    ...(panel?.kind === 'tiles'
      ? panel.tiles.map((tile): [string, MenuTarget] => [tile.id, tile.target])
      : []),
    ...(panel?.kind === 'list'
      ? panel.links.map((link): [string, MenuTarget] => [link.id, link.target])
      : []),
  ]);
}

// ---- editing --------------------------------------------------------------------------------

export type IdPrefix = 'item' | 'column' | 'link' | 'tile' | 'banner';
/**
 * A new entry's id. Ids are unique in the whole document and feed the translation keys, so a
 * removed entry's id is never given to another one: they are random, not counted.
 */
export function freshId(prefix: IdPrefix): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return `${prefix}-${[...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

export function patchById<T extends { readonly id: string }>(
  list: readonly T[],
  id: string,
  patch: (entry: T) => T,
): readonly T[] {
  return list.map((entry) => (entry.id === id ? patch(entry) : entry));
}

/** `list` in the order of `ids`; an entry `ids` leaves out is removed. */
export function byIds<T extends { readonly id: string }>(
  list: readonly T[],
  ids: readonly string[],
): readonly T[] {
  const known = new Map(list.map((entry) => [entry.id, entry]));
  return ids.flatMap((id) => known.get(id) ?? []);
}

export const newItem = (target: MenuTarget | null, label: string | null): MenuBarItem => ({
  id: freshId('item'),
  label,
  shown: true,
  target,
  panel: null,
});
export const newLink = (target: MenuTarget, label: string | null): MenuLink => ({
  id: freshId('link'),
  label,
  target,
});
export const newTile = (target: MenuTarget, label: string | null): MenuTile => ({
  id: freshId('tile'),
  label,
  target,
  image: null,
});

/** How many subcategories a new automatic column shows; the start from the tree uses it too. */
export const COLUMN_LIMIT = 6;
export const newColumn = (kind: MenuColumn['kind']): MenuColumn =>
  kind === 'category'
    ? { id: freshId('column'), kind, title: null, categoryId: '', limit: COLUMN_LIMIT }
    : { id: freshId('column'), kind, title: '', links: [] };

/**
 * An item's panel after the admin chose another kind. Columns stay when only the banner comes or
 * goes; everything else comes back from `earlier` (what this item held of that kind before), so
 * trying a kind loses nothing until the page is left.
 */
export function panelOfKind(
  kind: MenuPanelKind,
  now: MenuPanel | null,
  earlier: Partial<Record<MenuPanelKind, MenuPanel>>,
): MenuPanel {
  if (now?.kind === kind) return now;
  const columns = columnsOf(now);
  if (kind === 'columns' || kind === 'columns-banner') {
    const kept =
      columns.length > 0
        ? columns
        : columnsOf(earlier.columns ?? earlier['columns-banner'] ?? null);
    const before = earlier['columns-banner'];
    return kind === 'columns'
      ? { kind, columns: kept }
      : {
          kind,
          columns: kept,
          banner: before?.kind === 'columns-banner' ? before.banner : null,
        };
  }
  return earlier[kind] ?? (kind === 'tiles' ? { kind, tiles: [] } : { kind, links: [] });
}

const trimmed = (value: string | null): string | null =>
  value === null || value.trim() === '' ? null : value.trim();
const cleanImage = (image: MenuImage | null): MenuImage | null =>
  image === null ? null : { ...image, alt: image.alt.trim() };
const cleanLink = <T extends MenuLink>(link: T): T => ({ ...link, label: trimmed(link.label) });

/** The document as it is sent: no spaces around a text, and an empty optional text is null. */
export function cleaned(document: MenuDocument): MenuDocument {
  const panelOf = (panel: MenuPanel | null): MenuPanel | null => {
    if (panel === null) return null;
    if (panel.kind === 'tiles') {
      return {
        ...panel,
        tiles: panel.tiles.map((tile) => ({ ...cleanLink(tile), image: cleanImage(tile.image) })),
      };
    }
    if (panel.kind === 'list') return { ...panel, links: panel.links.map(cleanLink) };
    return {
      ...panel,
      columns: panel.columns.map((column) =>
        column.kind === 'category'
          ? { ...column, title: trimmed(column.title) }
          : { ...column, title: column.title.trim(), links: column.links.map(cleanLink) },
      ),
    };
  };
  return {
    items: document.items.map((item) => ({ ...cleanLinkLabel(item), panel: panelOf(item.panel) })),
  };
}
const cleanLinkLabel = (item: MenuBarItem): MenuBarItem => ({
  ...item,
  label: trimmed(item.label),
});

export const sameDocument = (a: MenuDocument, b: MenuDocument): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

/** Where a problem is: the bar item and, inside it, the column, by position. */
export function placeOf(path: string): {
  readonly item: number | null;
  readonly column: number | null;
  readonly entry: number | null;
} {
  const number = (match: RegExpExecArray | null) => (match === null ? null : Number(match[1]));
  return {
    item: number(/^items\[(\d+)\]/u.exec(path)),
    column: number(/\.columns\[(\d+)\]/u.exec(path)),
    entry: number(/\.(?:links|tiles)\[(\d+)\]/u.exec(path)),
  };
}
