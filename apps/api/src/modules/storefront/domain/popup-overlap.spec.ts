import { Temporal } from '@mondapac/shared-kernel';
import { sharedPages, sharedWindow } from './popup-overlap';
import type { PopupPage, PopupTargeting } from './popups';

const page = (
  scope: PopupPage['scope'],
  scopeId: string | null = null,
  includeSubcategories = false,
): PopupPage => ({ scope, scopeId, includeSubcategories });
const at = (pages: PopupPage[], extra: Partial<PopupTargeting> = {}): PopupTargeting => ({
  audience: 'everyone',
  devices: 'all',
  areas: [],
  pages,
  holdoutPercent: null,
  ...extra,
});
const parents = new Map<string, string | null>([
  ['meat', null],
  ['lamb', 'meat'],
  ['mince', 'lamb'],
  ['fruit', null],
]);

describe('where two popups meet', () => {
  it.each<[string, PopupPage[], PopupPage[], PopupPage[]]>([
    ['every page and home', [page('all')], [page('home')], [page('home')]],
    ['home and a category', [page('home')], [page('category')], []],
    [
      'every category and one',
      [page('category')],
      [page('category', 'lamb')],
      [page('category', 'lamb')],
    ],
    [
      'a category with its subcategories and one below it',
      [page('category', 'meat', true)],
      [page('category', 'mince')],
      [page('category', 'mince')],
    ],
    [
      'a category alone and one below it',
      [page('category', 'meat')],
      [page('category', 'lamb')],
      [],
    ],
    [
      'the same category, one with subcategories',
      [page('category', 'meat', true)],
      [page('category', 'meat')],
      [page('category', 'meat')],
    ],
    ['two branches', [page('category', 'meat', true)], [page('category', 'fruit', true)], []],
    ['two products', [page('product', 'a')], [page('product', 'b')], []],
    [
      'every page and a store and a landing page',
      [page('all')],
      [page('seller', 's'), page('landing', 'l')],
      [page('seller', 's'), page('landing', 'l')],
    ],
    ['two stores', [page('seller', 's')], [page('seller', 't')], []],
    ['a store and a landing page of one id', [page('seller', 's')], [page('landing', 's')], []],
    [
      'entries inside one another, named once',
      [page('all'), page('home')],
      [page('home'), page('category', 'meat', true), page('category', 'lamb')],
      [page('home'), page('category', 'meat', true)],
    ],
  ])('%s', (_name, a, b, expected) => {
    expect(sharedPages(at(a), at(b), parents)).toEqual(expected);
    expect(sharedPages(at(b), at(a), parents)).toEqual(expected);
  });

  it('never meet on other screens, in other areas, or in an area no buyer is in', () => {
    const home = [page('home')];
    expect(
      sharedPages(at(home, { devices: 'desktop' }), at(home, { devices: 'mobile' }), parents),
    ).toEqual([]);
    const inAreas = (...areas: string[]) => at(home, { areas });
    const old = '01990000-0000-7000-8000-0000000000a1';
    expect(sharedPages(inAreas('north'), at(home), parents)).toEqual(home);
    expect(sharedPages(inAreas('north', 'south'), inAreas('south'), parents)).toEqual(home);
    expect(sharedPages(inAreas('north'), inAreas('south'), parents)).toEqual([]);
    expect(sharedPages(inAreas(old), at(home), parents)).toEqual([]);
    expect(sharedPages(inAreas(old), inAreas(old), parents)).toEqual([]);
    expect(sharedPages(at(home, { devices: 'desktop' }), at(home), parents)).toEqual(home);
  });

  it('does not guess a parent without the tree', () => {
    const wide = at([page('category', 'meat', true)]);
    expect(sharedPages(wide, at([page('category', 'lamb')]), null)).toEqual([]);
    expect(sharedPages(wide, wide, null)).toEqual(wide.pages);
  });

  it('share only the time both are open', () => {
    const day = (n: number) => Temporal.Instant.from('2026-12-01T00:00:00Z').add({ hours: 24 * n });
    const window = (from: number, to: number) => ({ startsAt: day(from), endsAt: day(to) });
    expect(sharedWindow(window(0, 3), window(2, 5))).toEqual(window(2, 3));
    expect(sharedWindow(window(0, 2), window(2, 5))).toBeNull();
  });
});
