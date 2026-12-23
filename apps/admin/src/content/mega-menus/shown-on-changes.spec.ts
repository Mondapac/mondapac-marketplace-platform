import { describe, expect, it } from 'vitest';
import { pageRow, uuid } from '../../../test/mega-menus-data.ts';
import { addedRow, changesOf, rebase } from './shown-on-changes.ts';

const MENU = uuid(301);
const meat = pageRow(`category:${uuid(1)}`, 'Meat', { includeSubcategories: true });
const offers = pageRow('site-page:offers', 'Offers');
const home = pageRow('site-page:home', 'Home');

describe('what a save of Shown on sends', () => {
  it('sends nothing for rows that are as saved', () => {
    expect(changesOf([meat, offers], [offers, meat], MENU)).toEqual([]);
  });

  it('sends what was taken off, added or changed, and options for a category only', () => {
    const products = { ...meat, includeProducts: true };
    expect(
      changesOf([meat, offers], [products, addedRow(home.target, MENU, 'Home', undefined)], MENU),
    ).toEqual([
      { target: offers.target, choice: null },
      {
        target: meat.target,
        choice: { menuId: MENU, includeSubcategories: true, includeProducts: true },
      },
      { target: home.target, choice: { menuId: MENU } },
    ]);
  });

  it('starts a category with its subcategories, and remembers the menu a page leaves', () => {
    expect(addedRow(meat.target, MENU, 'Meat', undefined)).toMatchObject({
      includeSubcategories: true,
      includeProducts: false,
    });
    expect(addedRow(meat.target, MENU, 'Meat', undefined)).not.toHaveProperty('from');
    expect(addedRow(home.target, MENU, 'x', { ...home, menuId: null })).toMatchObject({
      from: null,
      menuId: MENU,
      title: 'Home',
    });
  });
});

describe('edits after another admin saved first', () => {
  it('keeps the own edits and takes the rest from what is saved now', () => {
    const before = [meat, offers, home];
    // Mine: products of the category on, Offers off, Cart added.
    const cart = addedRow('site-page:cart', MENU, 'Cart', undefined);
    const mine = [{ ...meat, includeProducts: true }, home, cart];
    // Theirs: Home taken off, Search added.
    const search = pageRow('site-page:search', 'Search');
    const next = rebase(before, mine, [meat, offers, search]);
    expect(next.map((row) => row.target)).toEqual([meat.target, search.target, cart.target]);
    expect(next[0]).toMatchObject({ includeProducts: true });
    expect(changesOf([meat, offers, search], next, MENU).map(({ target }) => target)).toEqual([
      offers.target,
      meat.target,
      cart.target,
    ]);
  });
});
