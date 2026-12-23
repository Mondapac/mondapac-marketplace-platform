import { describe, expect, it } from 'vitest';
import { BROWSE, BROWSE_DEFAULTS, link, uuid } from '../../../test/site-menus-data.ts';
import {
  asMenuDocument,
  changesOf,
  cleaned,
  defaultsCopy,
  entryOf,
  mapProblems,
  movedBy,
  placeOf,
  reordered,
  validate,
  withAutomatic,
  withCategories,
  withCategory,
  shortcutsChanged,
  withEntryAt,
  withShortcut,
  withoutEntry,
} from './browse-menu-document.ts';
import type { BrowseMenuDocument, SiteMenuLimits } from './site-menu-types.ts';

const LIMITS: SiteMenuLimits = {
  leftItems: 12,
  shortcuts: 8,
  categories: 30,
  label: 40,
  documentBytes: 32768,
};
const shortcutIds = (document: BrowseMenuDocument) => document.shortcuts.map((link) => link.id);
const categoryIds = (document: BrowseMenuDocument) =>
  document.categories.items.map((entry) => entry.categoryId);
const EMPTY: BrowseMenuDocument = {
  shortcuts: [],
  categories: { automatic: true, items: [] },
};

describe('the Browse menu document', () => {
  it('gives the shared reads every shortcut and category, ids unique in the document', () => {
    const items = asMenuDocument(BROWSE).items;
    expect(items.map((item) => item.id)).toEqual([
      'offers',
      'gift-cards',
      'meat',
      'lamb',
      'seasonal',
    ]);
    expect(items[3]).toMatchObject({
      label: 'Lamb cuts',
      target: { kind: 'category', id: uuid(6) },
    });
  });

  it('starts a hand-picked list with the top categories, and keeps the picks when turned on', () => {
    const manual = withAutomatic(EMPTY, false, [uuid(1), uuid(9), uuid(10)], 30);
    expect(manual.categories.automatic).toBe(false);
    expect(categoryIds(manual)).toEqual([uuid(1), uuid(9), uuid(10)]);
    const ids = manual.categories.items.map((entry) => entry.id);
    expect(new Set(ids).size).toBe(3);
    // On again: the picks wait unused; off again: they come back as they were.
    const auto = withAutomatic(manual, true, [uuid(1)], 30);
    expect(auto.categories).toEqual({ automatic: true, items: manual.categories.items });
    expect(withAutomatic(auto, false, [uuid(99)], 30).categories.items).toEqual(
      manual.categories.items,
    );
    // No more than the list takes.
    expect(categoryIds(withAutomatic(EMPTY, false, [uuid(1), uuid(9)], 1))).toEqual([uuid(1)]);
  });

  it('adds categories at the end, never one twice and never past the limit', () => {
    const { document, added } = withCategories(BROWSE, [uuid(9), uuid(1), uuid(10), uuid(9)], 5);
    expect(categoryIds(document)).toEqual([uuid(1), uuid(6), uuid(11), uuid(9), uuid(10)]);
    expect(added.map((entry) => entry.categoryId)).toEqual([uuid(9), uuid(10)]);
    expect(added.every((entry) => entry.label === null && entry.shown)).toBe(true);
    expect(withCategories(BROWSE, [uuid(9)], 3).added).toEqual([]);
    const taken = new Set([
      ...shortcutIds(document),
      ...document.categories.items.map((e) => e.id),
    ]);
    expect(taken.size).toBe(7);
  });

  it('reorders, moves and removes in each list on its own', () => {
    expect(categoryIds(reordered(BROWSE, 'categories', ['seasonal', 'meat', 'lamb']))).toEqual([
      uuid(11),
      uuid(1),
      uuid(6),
    ]);
    expect(shortcutIds(reordered(BROWSE, 'shortcuts', ['gift-cards', 'offers']))).toEqual([
      'gift-cards',
      'offers',
    ]);
    const moved = movedBy(BROWSE, { list: 'categories', id: 'meat' }, 1);
    expect(categoryIds(moved)).toEqual([uuid(6), uuid(1), uuid(11)]);
    expect(movedBy(BROWSE, { list: 'shortcuts', id: 'offers' }, -1)).toEqual(BROWSE);
    const without = withoutEntry(BROWSE, { list: 'categories', id: 'lamb' });
    expect(categoryIds(without)).toEqual([uuid(1), uuid(11)]);
    expect(without.shortcuts).toEqual(BROWSE.shortcuts);
  });

  it('replaces one entry and trims labels, an empty one the live name again', () => {
    const renamed = withCategory(
      withShortcut(BROWSE, { ...BROWSE.shortcuts[1]!, label: '  Gifts ' }),
      { ...BROWSE.categories.items[1]!, label: '   ' },
    );
    const clean = cleaned(renamed);
    expect(clean.shortcuts[1]!.label).toBe('Gifts');
    expect(clean.categories.items[1]!.label).toBeNull();
    expect(clean.categories.automatic).toBe(false);
  });

  it('checks labels and addresses by place, and maps the API problems to the same places', () => {
    const wrong: BrowseMenuDocument = {
      shortcuts: [
        link('a', { label: 'x'.repeat(41) }),
        link('b', {
          target: { kind: 'external', url: 'http://x.example', newTab: true },
          label: 'B',
        }),
      ],
      categories: {
        automatic: false,
        items: [{ id: 'c', categoryId: uuid(1), label: '<b>Meat</b>', shown: true }],
      },
    };
    expect(validate(wrong, LIMITS)).toEqual({
      'shortcuts[0].label': 'too-long',
      'shortcuts[1].target': 'format',
      'categories.items[0].label': 'markup',
    });
    expect(validate(BROWSE, LIMITS)).toEqual({});
    expect(
      mapProblems([
        { path: 'document.shortcuts[1].label', code: 'length' },
        { path: 'document.categories.items[2].categoryId', code: 'uuid' },
        { path: 'document.categories.items', code: 'too-many' },
        { path: 'document', code: 'too-large' },
      ]),
    ).toEqual({
      'shortcuts[1].label': 'too-long',
      'categories.items[2].target': 'invalid',
      'categories.items': 'invalid',
      shortcuts: 'invalid',
    });
    expect(entryOf(BROWSE, 'categories.items[2].label')).toEqual({
      list: 'categories',
      id: 'seasonal',
    });
    expect(entryOf(BROWSE, 'shortcuts[0].target')).toEqual({ list: 'shortcuts', id: 'offers' });
    expect(entryOf(BROWSE, 'shortcuts[9].label')).toBeNull();
    expect(placeOf(BROWSE, { list: 'categories', id: 'lamb' }, 'label')).toBe(
      'categories.items[1].label',
    );
  });

  it('copies the defaults with ids of its own', () => {
    const copy = defaultsCopy(BROWSE_DEFAULTS);
    expect(copy.shortcuts.map((link) => link.target)).toEqual(
      BROWSE_DEFAULTS.shortcuts.map((link) => link.target),
    );
    expect(copy.categories).toEqual({ automatic: true, items: [] });
    expect(new Set(shortcutIds(copy)).size).toBe(4);
  });

  it('names what a publish changes, and when All top categories was switched', () => {
    const before = BROWSE;
    const after = withAutomatic(
      withoutEntry(withShortcut(BROWSE, { ...BROWSE.shortcuts[0]!, label: 'Deals' }), {
        list: 'categories',
        id: 'seasonal',
      }),
      true,
      [],
      30,
    );
    const changes = changesOf(before, {
      ...after,
      shortcuts: [...after.shortcuts, link('sellers')],
    });
    expect(changes.added.map((one) => one.entry.id)).toEqual(['sellers']);
    // All top categories on: the chosen categories wait, so none of them is named.
    expect(changes.removed).toEqual([]);
    expect(changes.changed.map((one) => one.entry.id)).toEqual(['offers']);
    expect(changes.reordered).toBe(false);
    expect(changes.line).toBe(true);
    expect(
      changesOf(BROWSE, reordered(BROWSE, 'categories', ['lamb', 'meat', 'seasonal'])),
    ).toMatchObject({ reordered: true, line: false, added: [], removed: [], changed: [] });
  });

  it('names the categories a hand-picked list loses, and none that only wait (Menus PR 3.2)', () => {
    const manual = withoutEntry(BROWSE, { list: 'categories', id: 'seasonal' });
    expect(changesOf(BROWSE, manual).removed.map((one) => one.entry.id)).toEqual(['seasonal']);
    // Off and on again: the picks wait as they were, and buyers get no change but the line.
    const waiting = withAutomatic(
      withAutomatic(EMPTY, false, [uuid(1), uuid(9)], 30),
      true,
      [],
      30,
    );
    expect(changesOf(EMPTY, waiting)).toEqual({
      added: [],
      removed: [],
      changed: [],
      reordered: false,
      line: false,
    });
  });

  it('counts an entry with a new id but the same content as the same (Reset to default)', () => {
    const before = { ...BROWSE_DEFAULTS };
    const copy = defaultsCopy(BROWSE_DEFAULTS);
    expect(changesOf(before, copy)).toEqual({
      added: [],
      removed: [],
      changed: [],
      reordered: false,
      line: false,
    });
    expect(shortcutsChanged(before, copy)).toBe(false);
    expect(
      shortcutsChanged(
        before,
        withoutEntry(copy, { list: 'shortcuts', id: copy.shortcuts[1]!.id }),
      ),
    ).toBe(true);
    expect(
      shortcutsChanged(BROWSE, withShortcut(BROWSE, { ...BROWSE.shortcuts[0]!, label: 'Deals' })),
    ).toBe(true);
  });

  it('puts a removed entry back at its place into the draft as it is now (Undo)', () => {
    const removed = withoutEntry(BROWSE, { list: 'shortcuts', id: 'offers' });
    const later = withCategory(removed, { ...BROWSE.categories.items[1]!, label: 'Lamb' });
    const undone = withEntryAt(later, { list: 'shortcuts', entry: BROWSE.shortcuts[0]! }, 0);
    expect(shortcutIds(undone)).toEqual(['offers', 'gift-cards']);
    // The change made after the removal stays.
    expect(undone.categories.items[1]!.label).toBe('Lamb');
    // Never twice, and a category already picked again is not added once more.
    expect(withEntryAt(undone, { list: 'shortcuts', entry: BROWSE.shortcuts[0]! }, 0)).toBe(undone);
    const lamb = BROWSE.categories.items[1]!;
    const gone = withoutEntry(BROWSE, { list: 'categories', id: 'lamb' });
    expect(categoryIds(withEntryAt(gone, { list: 'categories', entry: lamb }, 1))).toEqual([
      uuid(1),
      uuid(6),
      uuid(11),
    ]);
    const picked = withCategories(gone, [uuid(6)], 30).document;
    expect(withEntryAt(picked, { list: 'categories', entry: lamb }, 1)).toBe(picked);
  });
});
