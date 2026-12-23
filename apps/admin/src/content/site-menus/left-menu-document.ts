import {
  addressCode,
  itemTypeOf,
  labelCode,
  sameTarget,
  type MenuCode,
  type MenuErrors,
} from '../mega-menus/menu-document.ts';
import type { MenuDocument, MenuLimits, MenuTarget } from '../mega-menus/menu-types.ts';
import type { LeftMenuDocument, SiteMenuLimits, SiteMenuLink } from './site-menu-types.ts';

// Editing the left menu document without changing the original, and the API's checks made here
// only to save a round trip (the API stays the judge; storefront domain/site-menu.ts). Pure.

/** The row of the "Show more" line among the items of the list. */
export const SHOW_MORE_ROW = 'show-more-line';

/** The longest address the API takes for an outside link (link-targets TARGET_URL_MAX). */
const EXTERNAL_URL_MAX = 300;

/**
 * The limits the shared link dialogs of the mega menus read (a label, an address); the others are
 * not used by a link of this menu.
 */
export const linkLimitsOf = (limits: SiteMenuLimits): MenuLimits => ({
  menus: 0,
  name: 0,
  versions: 0,
  items: limits.leftItems,
  itemLabel: limits.label,
  columns: 0,
  columnsWithBanner: 0,
  columnTitle: 0,
  linksPerColumn: 0,
  linkLabel: limits.label,
  minTiles: 0,
  tiles: 0,
  listLinks: 0,
  links: limits.leftItems,
  bannerTitle: 0,
  bannerText: 0,
  bannerLinkLabel: 0,
  imageAlt: 0,
  externalUrl: EXTERNAL_URL_MAX,
});

/** The items as entries of a mega menu bar, so the shared name and live-state reads know them. */
export const asMenuDocument = (document: LeftMenuDocument): MenuDocument => ({
  items: document.items.map(({ id, label, shown, target }) => ({
    id,
    label,
    shown,
    target,
    panel: null,
  })),
});

/** A short id, unique in the document (the API asks a short code). */
export function newLinkId(taken: readonly { readonly id: string }[]): string {
  const used = new Set(taken.map((entry) => entry.id));
  for (;;) {
    const id = `l${Math.random().toString(36).slice(2, 9)}`;
    if (!used.has(id)) return id;
  }
}

export const newLink = (
  target: MenuTarget,
  label: string | null,
  taken: readonly SiteMenuLink[],
): SiteMenuLink => ({ id: newLinkId(taken), label, icon: null, target, shown: true });

export const sameLeftMenu = (a: LeftMenuDocument, b: LeftMenuDocument): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

/** The line stays below the first item and above nothing past the end. */
const lineAt = (showMoreAfter: number | null, count: number): number | null =>
  showMoreAfter === null || count === 0 ? null : Math.min(Math.max(showMoreAfter, 1), count);

/** Labels trimmed, an empty one the live name again; the line where the API takes it. */
export function cleaned(document: LeftMenuDocument): LeftMenuDocument {
  const items = document.items.map((item) => {
    const label = item.label?.trim() ?? '';
    return { ...item, label: label === '' ? null : label };
  });
  return { items, showMoreAfter: lineAt(document.showMoreAfter, items.length) };
}

/** The checks the API makes on a draft, by place (`items[2].label`). */
export function validate(document: LeftMenuDocument, limits: SiteMenuLimits): MenuErrors {
  const out: Record<string, MenuCode> = {};
  document.items.forEach((item, index) => {
    const label = labelCode(item.label, item.target, limits.label);
    if (label !== null) out[`items[${index}].label`] = label;
    if (itemTypeOf(item.target) === 'custom-link') {
      const address =
        item.target.kind === 'path'
          ? item.target.path
          : item.target.kind === 'external'
            ? item.target.url
            : '';
      const code = addressCode(address, linkLimitsOf(limits));
      if (code !== null) out[`items[${index}].target`] = code;
    }
  });
  return out;
}

/** The API's field problems by place; one outside an item is kept on the list. */
export function mapProblems(
  fields: readonly { readonly path: string; readonly code: string }[],
): MenuErrors {
  const out: Record<string, MenuCode> = {};
  for (const { path, code } of fields) {
    const place = /^document\.(items\[\d+\]\.(?:label|target))/u.exec(path)?.[1] ?? 'items';
    out[place] =
      code === 'required'
        ? 'required'
        : code === 'too-long' || code === 'length'
          ? 'too-long'
          : code === 'markup'
            ? 'markup'
            : code === 'format'
              ? 'format'
              : 'invalid';
  }
  return out;
}

/** The index of the item a place names, or null. */
export const itemOf = (path: string): number | null => {
  const found = /^items\[(\d+)\]/u.exec(path);
  return found === null ? null : Number(found[1]);
};

/** The rows of the list: the items, with the line among them when there is one. */
export function rowIdsOf(document: LeftMenuDocument): string[] {
  const ids = document.items.map((item) => item.id);
  const line = lineAt(document.showMoreAfter, ids.length);
  if (line !== null) ids.splice(line, 0, SHOW_MORE_ROW);
  return ids;
}

/** The document after the rows (the items and the line) were put in a new order. */
export function reordered(document: LeftMenuDocument, ids: readonly string[]): LeftMenuDocument {
  const byId = new Map(document.items.map((item) => [item.id, item]));
  const items = ids.flatMap((id) => byId.get(id) ?? []);
  const line = ids.indexOf(SHOW_MORE_ROW);
  return { items, showMoreAfter: line === -1 ? null : lineAt(line, items.length) };
}

/** The line on (below the first four, or above the last item of a short menu), or off. */
export function withLine(document: LeftMenuDocument, on: boolean): LeftMenuDocument {
  if (!on) return { ...document, showMoreAfter: null };
  const count = document.items.length;
  return { ...document, showMoreAfter: lineAt(Math.min(4, Math.max(count - 1, 1)), count) };
}

/** The document without one item; the line keeps its place among the others. */
export function withoutItem(document: LeftMenuDocument, id: string): LeftMenuDocument {
  const index = document.items.findIndex((item) => item.id === id);
  if (index === -1) return document;
  const items = document.items.filter((item) => item.id !== id);
  const line = document.showMoreAfter;
  return {
    items,
    showMoreAfter: line === null ? null : lineAt(index < line ? line - 1 : line, items.length),
  };
}

/**
 * The document with a removed item back at its place (Undo), whatever changed since: at most at the
 * end, and above the line when it stood above it. The same document when the item is there.
 */
export function withItemAt(
  document: LeftMenuDocument,
  item: SiteMenuLink,
  at: number,
  aboveLine: boolean,
): LeftMenuDocument {
  if (document.items.some((entry) => entry.id === item.id)) return document;
  const index = Math.min(Math.max(at, 0), document.items.length);
  const items = [...document.items];
  items.splice(index, 0, item);
  const line = document.showMoreAfter;
  return {
    items,
    showMoreAfter:
      line === null ? null : lineAt(aboveLine && index <= line ? line + 1 : line, items.length),
  };
}

/** Moves one item a place up or down, past the line too: the line keeps its place. */
export function movedBy(document: LeftMenuDocument, id: string, by: -1 | 1): LeftMenuDocument {
  const rows = rowIdsOf(document);
  const at = rows.indexOf(id);
  const to = at + by;
  if (at === -1 || to < 0 || to >= rows.length) return document;
  const next = [...rows];
  [next[at], next[to]] = [next[to]!, next[at]!];
  return reordered(document, next);
}

/**
 * The usual links (the default menu) the draft lacks, each after the usual link before it (first
 * when none is there), so the admin's own order stays. As many as the menu has room for. One that
 * is switched off is there.
 */
export function withUsualLinks(
  document: LeftMenuDocument,
  defaults: LeftMenuDocument,
  max: number,
): { readonly document: LeftMenuDocument; readonly added: number } {
  const items = [...document.items];
  let line = document.showMoreAfter;
  let after = -1;
  let added = 0;
  for (const usual of defaults.items) {
    const found = items.findIndex((item) => sameTarget(item.target, usual.target));
    if (found !== -1) {
      after = found;
      continue;
    }
    if (items.length >= max) break;
    after += 1;
    items.splice(after, 0, { ...usual, id: newLinkId(items) });
    if (line !== null && after < line) line += 1;
    added += 1;
  }
  return { document: { items, showMoreAfter: lineAt(line, items.length) }, added };
}

/** A copy of the default menu with ids of its own. */
export const defaultsCopy = (defaults: LeftMenuDocument): LeftMenuDocument => {
  const items: SiteMenuLink[] = [];
  for (const item of defaults.items) items.push({ ...item, id: newLinkId(items) });
  return { items, showMoreAfter: lineAt(defaults.showMoreAfter, items.length) };
};

/** What a publish changes for buyers, by item: added, removed and changed, by name. */
export interface PublishChanges<T> {
  readonly added: readonly T[];
  readonly removed: readonly T[];
  readonly changed: readonly T[];
  readonly reordered: boolean;
  readonly line: boolean;
}

export function changesOf(
  before: LeftMenuDocument,
  after: LeftMenuDocument,
): PublishChanges<SiteMenuLink> {
  const old = new Map(before.items.map((item) => [item.id, item]));
  const now = new Set(after.items.map((item) => item.id));
  const kept = after.items.filter((item) => old.has(item.id));
  const keptBefore = before.items.filter((item) => now.has(item.id));
  return {
    added: after.items.filter((item) => !old.has(item.id)),
    removed: before.items.filter((item) => !now.has(item.id)),
    changed: kept.filter((item) => JSON.stringify(item) !== JSON.stringify(old.get(item.id))),
    reordered: kept.some((item, index) => item.id !== keptBefore[index]?.id),
    line: before.showMoreAfter !== after.showMoreAfter,
  };
}
