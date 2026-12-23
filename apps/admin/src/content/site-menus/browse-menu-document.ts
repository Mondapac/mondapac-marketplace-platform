import {
  addressCode,
  itemTypeOf,
  labelCode,
  textCode,
  type MenuCode,
  type MenuErrors,
} from '../mega-menus/menu-document.ts';
import type { MenuDocument, MenuTarget } from '../mega-menus/menu-types.ts';
import { linkLimitsOf, newLinkId, type PublishChanges } from './left-menu-document.ts';
import type {
  BrowseCategory,
  BrowseMenuDocument,
  SiteMenuLimits,
  SiteMenuLink,
} from './site-menu-types.ts';

// Editing the Browse menu document without changing the original, and the API's checks made here
// only to save a round trip (the API stays the judge; storefront domain/site-menu.ts). Pure.

/** The two lists of the menu, as the places of its errors name them. */
export type BrowseList = 'shortcuts' | 'categories';

/** The entry an editor has open: a shortcut or a category, by id. */
export interface BrowseEntryRef {
  readonly list: BrowseList;
  readonly id: string;
}

const PLACE: Readonly<Record<BrowseList, string>> = {
  shortcuts: 'shortcuts',
  categories: 'categories.items',
};

/** Where a category entry goes, as the shared name and live-state reads know it. */
export const categoryTarget = (entry: BrowseCategory): MenuTarget => ({
  kind: 'category',
  id: entry.categoryId,
});

/**
 * The shortcuts and the chosen categories as entries of a mega menu bar, so the shared name and
 * live-state reads know them. Ids are unique in the whole document.
 */
export const asMenuDocument = (document: BrowseMenuDocument): MenuDocument => ({
  items: [
    ...document.shortcuts.map(({ id, label, shown, target }) => ({
      id,
      label,
      shown,
      target,
      panel: null,
    })),
    ...document.categories.items.map((entry) => ({
      id: entry.id,
      label: entry.label,
      shown: entry.shown,
      target: categoryTarget(entry),
      panel: null,
    })),
  ],
});

/** Every id the document holds, for a new one that is unique in it. */
const idsOf = (document: BrowseMenuDocument): readonly { readonly id: string }[] => [
  ...document.shortcuts,
  ...document.categories.items,
];

export const sameBrowseMenu = (a: BrowseMenuDocument, b: BrowseMenuDocument): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

const trimmed = (label: string | null): string | null => {
  const text = label?.trim() ?? '';
  return text === '' ? null : text;
};

/** Labels trimmed, an empty one the live name again. */
export const cleaned = (document: BrowseMenuDocument): BrowseMenuDocument => ({
  shortcuts: document.shortcuts.map((link) => ({ ...link, label: trimmed(link.label) })),
  categories: {
    automatic: document.categories.automatic,
    items: document.categories.items.map((entry) => ({ ...entry, label: trimmed(entry.label) })),
  },
});

/** The checks the API makes on a draft, by place (`shortcuts[1].label`, `categories.items[0].label`). */
export function validate(document: BrowseMenuDocument, limits: SiteMenuLimits): MenuErrors {
  const out: Record<string, MenuCode> = {};
  document.shortcuts.forEach((link, index) => {
    const label = labelCode(link.label, link.target, limits.label);
    if (label !== null) out[`shortcuts[${index}].label`] = label;
    if (itemTypeOf(link.target) === 'custom-link') {
      const address =
        link.target.kind === 'path'
          ? link.target.path
          : link.target.kind === 'external'
            ? link.target.url
            : '';
      const code = addressCode(address, linkLimitsOf(limits));
      if (code !== null) out[`shortcuts[${index}].target`] = code;
    }
  });
  document.categories.items.forEach((entry, index) => {
    const label = textCode(entry.label, limits.label, true);
    if (label !== null) out[`categories.items[${index}].label`] = label;
  });
  return out;
}

const codeOf = (code: string): MenuCode =>
  code === 'required'
    ? 'required'
    : code === 'too-long' || code === 'length'
      ? 'too-long'
      : code === 'markup'
        ? 'markup'
        : code === 'format'
          ? 'format'
          : 'invalid';

/** The API's field problems by place; one outside an entry is kept on its list. */
export function mapProblems(
  fields: readonly { readonly path: string; readonly code: string }[],
): MenuErrors {
  const out: Record<string, MenuCode> = {};
  for (const { path, code } of fields) {
    const entry =
      /^document\.((?:shortcuts|categories\.items)\[\d+\]\.(?:label|target|categoryId))/u.exec(
        path,
      )?.[1];
    const place =
      entry?.replace(/\.categoryId$/u, '.target') ??
      (path.startsWith('document.categories') ? 'categories.items' : 'shortcuts');
    out[place] = codeOf(code);
  }
  return out;
}

/** The entry a place names, or null. */
export function entryOf(document: BrowseMenuDocument, path: string): BrowseEntryRef | null {
  const found = /^(shortcuts|categories\.items)\[(\d+)\]/u.exec(path);
  if (found === null) return null;
  const list: BrowseList = found[1] === 'shortcuts' ? 'shortcuts' : 'categories';
  const entries = list === 'shortcuts' ? document.shortcuts : document.categories.items;
  const entry = entries[Number(found[2])];
  return entry === undefined ? null : { list, id: entry.id };
}

/** The place of an entry's field, as the errors name it. */
export const placeOf = (document: BrowseMenuDocument, ref: BrowseEntryRef, field: string) => {
  const entries: readonly { readonly id: string }[] =
    ref.list === 'shortcuts' ? document.shortcuts : document.categories.items;
  return `${PLACE[ref.list]}[${entries.findIndex((entry) => entry.id === ref.id)}].${field}`;
};

export const newShortcut = (
  target: MenuTarget,
  label: string | null,
  document: BrowseMenuDocument,
  added: readonly SiteMenuLink[] = [],
): SiteMenuLink => ({
  id: newLinkId([...idsOf(document), ...added]),
  label,
  icon: null,
  target,
  shown: true,
});

/** A change of either list, kept to the entries it was given. */
type ListChange = <T extends { readonly id: string }>(entries: readonly T[]) => readonly T[];

const withList = (
  document: BrowseMenuDocument,
  list: BrowseList,
  change: ListChange,
): BrowseMenuDocument =>
  list === 'shortcuts'
    ? { ...document, shortcuts: change(document.shortcuts) }
    : {
        ...document,
        categories: { ...document.categories, items: change(document.categories.items) },
      };

/** One list in a new order, by id. */
export const reordered = (
  document: BrowseMenuDocument,
  list: BrowseList,
  ids: readonly string[],
): BrowseMenuDocument =>
  withList(document, list, (entries) => {
    const byId = new Map(entries.map((entry) => [entry.id, entry]));
    return ids.flatMap((id) => byId.get(id) ?? []);
  });

/** Moves one entry a place up or down in its list. */
export function movedBy(
  document: BrowseMenuDocument,
  ref: BrowseEntryRef,
  by: -1 | 1,
): BrowseMenuDocument {
  return withList(document, ref.list, (entries) => {
    const at = entries.findIndex((entry) => entry.id === ref.id);
    const to = at + by;
    if (at === -1 || to < 0 || to >= entries.length) return entries;
    const next = [...entries];
    [next[at], next[to]] = [next[to]!, next[at]!];
    return next;
  });
}

export const withoutEntry = (document: BrowseMenuDocument, ref: BrowseEntryRef) =>
  withList(document, ref.list, (entries) => entries.filter((entry) => entry.id !== ref.id));

/**
 * An entry put back at its place, into the document as it is now (the Undo of a removal): later
 * changes stay. One already in its list (by id, or a category by its category) is not added twice.
 */
export function withEntryAt(
  document: BrowseMenuDocument,
  removed: BrowseEntry,
  at: number,
): BrowseMenuDocument {
  if (removed.list === 'shortcuts') {
    if (document.shortcuts.some((link) => link.id === removed.entry.id)) return document;
    const shortcuts = [...document.shortcuts];
    shortcuts.splice(Math.min(Math.max(at, 0), shortcuts.length), 0, removed.entry);
    return { ...document, shortcuts };
  }
  const entry = removed.entry;
  const taken = document.categories.items.some(
    (one) => one.id === entry.id || one.categoryId === entry.categoryId,
  );
  if (taken) return document;
  const items = [...document.categories.items];
  items.splice(Math.min(Math.max(at, 0), items.length), 0, entry);
  return { ...document, categories: { ...document.categories, items } };
}

/** A shortcut replaced by its id. */
export const withShortcut = (document: BrowseMenuDocument, next: SiteMenuLink) => ({
  ...document,
  shortcuts: document.shortcuts.map((link) => (link.id === next.id ? next : link)),
});

/** A category entry replaced by its id. */
export const withCategory = (document: BrowseMenuDocument, next: BrowseCategory) => ({
  ...document,
  categories: {
    ...document.categories,
    items: document.categories.items.map((entry) => (entry.id === next.id ? next : entry)),
  },
});

/**
 * Categories added at the end of the list, in the order given: one already in the list is passed
 * over, and no more than the list takes.
 */
export function withCategories(
  document: BrowseMenuDocument,
  categoryIds: readonly string[],
  max: number,
): { readonly document: BrowseMenuDocument; readonly added: readonly BrowseCategory[] } {
  const items = [...document.categories.items];
  const added: BrowseCategory[] = [];
  const there = new Set(items.map((entry) => entry.categoryId));
  for (const categoryId of categoryIds) {
    if (items.length >= max) break;
    if (there.has(categoryId)) continue;
    there.add(categoryId);
    const entry: BrowseCategory = {
      id: newLinkId([...idsOf(document), ...added]),
      categoryId,
      label: null,
      shown: true,
    };
    items.push(entry);
    added.push(entry);
  }
  return { document: { ...document, categories: { ...document.categories, items } }, added };
}

/**
 * "All top categories" switched. Off with nothing chosen yet, the list starts with the top
 * categories buyers see now, so the admin does not start from nothing (design v7, section 7). On,
 * the chosen ones wait in the draft unused.
 */
export function withAutomatic(
  document: BrowseMenuDocument,
  on: boolean,
  topCategoryIds: readonly string[],
  max: number,
): BrowseMenuDocument {
  const switched = { ...document, categories: { ...document.categories, automatic: on } };
  if (on || document.categories.items.length > 0) return switched;
  return withCategories(switched, topCategoryIds, max).document;
}

/** A copy of the default menu with ids of its own. */
export function defaultsCopy(defaults: BrowseMenuDocument): BrowseMenuDocument {
  const shortcuts: SiteMenuLink[] = [];
  for (const link of defaults.shortcuts) shortcuts.push({ ...link, id: newLinkId(shortcuts) });
  const items: BrowseCategory[] = [];
  for (const entry of defaults.categories.items) {
    items.push({ ...entry, id: newLinkId([...shortcuts, ...items]) });
  }
  return { shortcuts, categories: { automatic: defaults.categories.automatic, items } };
}

/** One entry of either list, by name in the publish summary. */
export type BrowseEntry =
  | { readonly list: 'shortcuts'; readonly entry: SiteMenuLink }
  | { readonly list: 'categories'; readonly entry: BrowseCategory };

const entriesOf = (document: BrowseMenuDocument): readonly BrowseEntry[] => [
  ...document.shortcuts.map((entry) => ({ list: 'shortcuts' as const, entry })),
  ...document.categories.items.map((entry) => ({ list: 'categories' as const, entry })),
];

/** The entries buyers get from: with the automatic list on, the chosen categories only wait. */
const buyerEntriesOf = (document: BrowseMenuDocument): readonly BrowseEntry[] =>
  document.categories.automatic
    ? entriesOf(document).filter((one) => one.list === 'shortcuts')
    : entriesOf(document);

/** An entry by what it holds, its id left out. */
const contentOf = (one: BrowseEntry): string => {
  return `${one.list}:${JSON.stringify({ ...one.entry, id: null })}`;
};

/** True when a publish changes the shortcuts (by content, so a Reset alone is no change). */
export const shortcutsChanged = (before: BrowseMenuDocument, after: BrowseMenuDocument): boolean =>
  before.shortcuts.length !== after.shortcuts.length ||
  before.shortcuts.some(
    (link, index) =>
      contentOf({ list: 'shortcuts', entry: link }) !==
      contentOf({ list: 'shortcuts', entry: after.shortcuts[index]! }),
  );

/**
 * What a publish changes for buyers, by entry: added, removed and changed, by name. Chosen
 * categories that wait behind the automatic list are no change for buyers: with the list on after
 * the publish, its line alone says what happens to the categories. An entry with a new id
 * but the same content as one that went (Reset to default makes new ids) counts as the same entry.
 */
export function changesOf(
  before: BrowseMenuDocument,
  after: BrowseMenuDocument,
): PublishChanges<BrowseEntry> {
  // With the automatic list on after the publish, neither side's chosen categories reach buyers.
  const was = after.categories.automatic
    ? entriesOf(before).filter((one) => one.list === 'shortcuts')
    : buyerEntriesOf(before);
  const wasIds = new Set(was.map((one) => one.entry.id));
  const afterIds = new Set(buyerEntriesOf(after).map((one) => one.entry.id));
  const spare = was.filter((one) => !afterIds.has(one.entry.id));
  const now = buyerEntriesOf(after).map((one): BrowseEntry => {
    if (wasIds.has(one.entry.id)) return one;
    const at = spare.findIndex((other) => contentOf(other) === contentOf(one));
    if (at === -1) return one;
    const [same] = spare.splice(at, 1);
    return { ...one, entry: { ...one.entry, id: same!.entry.id } } as BrowseEntry;
  });
  const old = new Map(was.map((one) => [one.entry.id, JSON.stringify(one.entry)]));
  const nowIds = new Set(now.map((one) => one.entry.id));
  const kept = now.filter((one) => old.has(one.entry.id));
  const keptBefore = was.filter((one) => nowIds.has(one.entry.id));
  return {
    added: now.filter((one) => !old.has(one.entry.id)),
    removed: was.filter((one) => !nowIds.has(one.entry.id)),
    changed: kept.filter((one) => JSON.stringify(one.entry) !== old.get(one.entry.id)),
    reordered: kept.some((one, index) => one.entry.id !== keptBefore[index]?.entry.id),
    line: before.categories.automatic !== after.categories.automatic,
  };
}
