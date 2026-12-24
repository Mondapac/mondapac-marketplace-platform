import { describe, expect, it } from 'vitest';
import { emptyForm, newRow, sameForm, type PageRow } from './popup-form.ts';
import { pagesView, withPicks, withWhole } from './popup-pages.ts';

const row = (scope: PageRow['scope'], scopeId = '', includeSubcategories = false): PageRow => ({
  ...newRow(scope),
  scopeId,
  includeSubcategories,
});
const plain = (pages: readonly PageRow[]) =>
  pages.map(({ scope, scopeId, includeSubcategories }) => [scope, scopeId, includeSubcategories]);

describe('the pages of a popup', () => {
  it('reads whole kinds, single ones, a category still to choose and what is not served', () => {
    const lamb = row('category', 'lamb', true);
    const wanted = row('category', '', true);
    const seller = row('seller', 's1');
    const view = pagesView([row('home'), row('product'), lamb, wanted, seller]);
    expect(view).toMatchObject({ every: false, whole: ['home', 'product'], products: [] });
    expect(view.categories).toEqual([lamb]);
    expect(view.waiting).toBe(wanted);
    expect(view.unserved).toEqual([seller]);
    expect(pagesView([row('category')])).toMatchObject({ whole: ['category'], waiting: undefined });
  });

  it('takes the single ones out when their whole kind is on, and only the kind when it is off', () => {
    const lamb = row('category', 'lamb', true);
    const on = withWhole([row('home'), lamb], 'category', true);
    expect(plain(on)).toEqual([
      ['home', '', false],
      ['category', '', false],
    ]);
    expect(plain(withWhole([...on, lamb], 'category', false))).toEqual([
      ['home', '', false],
      ['category', 'lamb', true],
    ]);
  });

  it('no longer waits for a category once another page is chosen', () => {
    expect(plain(withWhole([row('category', '', true)], 'home', true))).toEqual([
      ['home', '', false],
    ]);
  });

  it('keeps the row of a pick that stays, and gives a new category its subcategories', () => {
    const lamb = row('category', 'lamb', false);
    const next = withPicks([row('home'), row('category', '', true), lamb], 'category', [
      'lamb',
      'beef',
    ]);
    expect(next).toContain(lamb);
    expect(plain(next)).toEqual([
      ['home', '', false],
      ['category', 'lamb', false],
      ['category', 'beef', true],
    ]);
    expect(plain(withPicks(next, 'product', ['p1'])).at(-1)).toEqual(['product', 'p1', false]);
  });

  it('is no change when a page is taken out and put back', () => {
    const form = { ...emptyForm(new Date(), 'UTC'), pages: [row('home'), row('product', 'p1')] };
    expect(sameForm(form, { ...form, pages: [row('product', 'p1'), row('home')] })).toBe(true);
  });
});
