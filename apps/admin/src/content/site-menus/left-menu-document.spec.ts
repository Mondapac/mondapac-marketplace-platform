import { describe, expect, it } from 'vitest';
import { DEFAULTS, DOCUMENT, link } from '../../../test/site-menus-data.ts';
import {
  SHOW_MORE_ROW,
  changesOf,
  cleaned,
  defaultsCopy,
  mapProblems,
  movedBy,
  reordered,
  rowIdsOf,
  validate,
  withItemAt,
  withLine,
  withUsualLinks,
  withoutItem,
} from './left-menu-document.ts';
import type { SiteMenuLimits } from './site-menu-types.ts';

const LIMITS: SiteMenuLimits = {
  leftItems: 12,
  shortcuts: 4,
  categories: 30,
  label: 40,
  documentBytes: 32768,
};
const ids = (document: { readonly items: readonly { readonly id: string }[] }) =>
  document.items.map((item) => item.id);

describe('the left menu document', () => {
  it('puts the Show more line among the rows, and reads it back from a new order', () => {
    expect(rowIdsOf(DOCUMENT)).toEqual([
      'offers',
      'sellers',
      SHOW_MORE_ROW,
      'help',
      'gift-cards',
      'blog',
    ]);
    const next = reordered(DOCUMENT, [
      'offers',
      SHOW_MORE_ROW,
      'sellers',
      'help',
      'gift-cards',
      'blog',
    ]);
    expect(next.showMoreAfter).toBe(1);
    expect(ids(next)).toEqual(ids(DOCUMENT));
    // The line never stands above the first item.
    expect(reordered(DOCUMENT, [SHOW_MORE_ROW, ...ids(DOCUMENT)]).showMoreAfter).toBe(1);
  });

  it('moves an item one row at a time: first past the line, then past the next item', () => {
    const below = movedBy(DOCUMENT, 'sellers', 1);
    expect(ids(below)).toEqual(ids(DOCUMENT));
    expect(below.showMoreAfter).toBe(1);
    const next = movedBy(below, 'sellers', 1);
    expect(ids(next)).toEqual(['offers', 'help', 'sellers', 'gift-cards', 'blog']);
    expect(next.showMoreAfter).toBe(1);
    expect(movedBy(DOCUMENT, 'offers', -1)).toBe(DOCUMENT);
  });

  it('switches the line on below the first four, or above the last of a short menu', () => {
    expect(withLine(DOCUMENT, false).showMoreAfter).toBeNull();
    expect(withLine({ ...DOCUMENT, showMoreAfter: null }, true).showMoreAfter).toBe(4);
    const short = { items: DOCUMENT.items.slice(0, 3), showMoreAfter: null };
    expect(withLine(short, true).showMoreAfter).toBe(2);
  });

  it('removes an item and keeps the line among the others', () => {
    expect(withoutItem(DOCUMENT, 'offers').showMoreAfter).toBe(1);
    expect(withoutItem(DOCUMENT, 'blog').showMoreAfter).toBe(2);
    const two = { items: DOCUMENT.items.slice(0, 2), showMoreAfter: 1 };
    // One item left: the line stays below it, the site then shows no button.
    expect(withoutItem(two, 'sellers').showMoreAfter).toBe(1);
  });

  it('puts a removed item back at its place in the draft as it is now', () => {
    const offers = DOCUMENT.items[0]!;
    const without = withoutItem(DOCUMENT, 'offers');
    expect(withItemAt(without, offers, 0, true)).toEqual(DOCUMENT);
    // Removed below the line: it comes back below it.
    const blog = DOCUMENT.items[4]!;
    expect(withItemAt(withoutItem(DOCUMENT, 'blog'), blog, 4, false)).toEqual(DOCUMENT);
    // The draft got shorter since: at most at the end.
    const short = { items: DOCUMENT.items.slice(0, 1), showMoreAfter: null };
    expect(ids(withItemAt(short, blog, 4, false))).toEqual(['offers', 'blog']);
    // Already there: nothing changes.
    expect(withItemAt(DOCUMENT, offers, 3, true)).toBe(DOCUMENT);
  });

  it('adds only the usual links the menu lacks, each after the usual one before it', () => {
    const { document, added } = withUsualLinks(DOCUMENT, DEFAULTS, 12);
    expect(added).toBe(2);
    expect(
      document.items.map((item) =>
        item.target.kind === 'site-page' ? item.target.key : (item.label ?? item.id),
      ),
    ).toEqual(['Home', 'offers', 'sellers', 'become-seller', 'help', 'gift-cards', 'Blog']);
    // Home went above the line, Sell with us below it: the line moved one down.
    expect(document.showMoreAfter).toBe(3);
    // New ids, never the defaults' own.
    expect(document.items[0]!.id).not.toBe('home');
    expect(withUsualLinks(document, DEFAULTS, 12).added).toBe(0);
    expect(withUsualLinks(DOCUMENT, DEFAULTS, 6).added).toBe(1);
  });

  it('copies the defaults with ids of their own', () => {
    const copy = defaultsCopy(DEFAULTS);
    expect(copy.items.map((item) => item.target)).toEqual(
      DEFAULTS.items.map((item) => item.target),
    );
    expect(copy.items.some((item, i) => item.id === DEFAULTS.items[i]!.id)).toBe(false);
  });

  it('trims labels, turns an empty one into the live name, and checks what the API checks', () => {
    const document = cleaned({
      items: [
        link('offers', { label: '  Deals  ' }),
        link('sellers', { label: '   ' }),
        link('blog', {
          target: { kind: 'external', url: 'http://blog.example.com', newTab: true },
          label: '',
        }),
        link('long', { label: 'x'.repeat(41) }),
      ],
      showMoreAfter: 9,
    });
    expect(document.items.map((item) => item.label)).toEqual(['Deals', null, null, 'x'.repeat(41)]);
    expect(document.showMoreAfter).toBe(4);
    expect(validate(document, LIMITS)).toEqual({
      'items[2].label': 'required',
      'items[2].target': 'format',
      'items[3].label': 'too-long',
    });
  });

  it('places the API refusals on their item, and one outside an item on the list', () => {
    expect(
      mapProblems([
        { path: 'document.items[1].label', code: 'length' },
        { path: 'document.items[0].target', code: 'format' },
        { path: 'document.showMoreAfter', code: 'invalid' },
      ]),
    ).toEqual({ 'items[1].label': 'too-long', 'items[0].target': 'format', items: 'invalid' });
  });

  it('names what a publish changes for buyers', () => {
    const before = { items: DOCUMENT.items.slice(0, 3), showMoreAfter: null };
    const changes = changesOf(before, {
      items: [DOCUMENT.items[1]!, { ...DOCUMENT.items[0]!, shown: false }, DOCUMENT.items[3]!],
      showMoreAfter: 2,
    });
    expect(ids({ items: changes.added })).toEqual(['gift-cards']);
    expect(ids({ items: changes.removed })).toEqual(['help']);
    expect(ids({ items: changes.changed })).toEqual(['offers']);
    expect(changes.reordered).toBe(true);
    expect(changes.line).toBe(true);
  });
});
