import { describe, expect, it } from 'vitest';
import { popupPageOf } from '../src/popup/popup-page.ts';

const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';

describe('the page a popup is asked for', () => {
  it('knows the home page, a product by its trailing id and a category by its slug', () => {
    expect(popupPageOf('/')).toEqual({ kind: 'home' });
    expect(popupPageOf('/?utm=x')).toEqual({ kind: 'home' });
    expect(popupPageOf(`/p/fresh-dates-${ID.toUpperCase()}`)).toEqual({ kind: 'product', id: ID });
    expect(popupPageOf('/c/fresh-produce')).toEqual({ kind: 'category', slug: 'fresh-produce' });
  });

  it('knows a store and a landing page by its slug', () => {
    expect(popupPageOf('/s/some-store?page=2')).toEqual({ kind: 'seller', slug: 'some-store' });
    expect(popupPageOf('/l/eid-2027')).toEqual({ kind: 'landing', slug: 'eid-2027' });
  });

  it('gives no popup on pages without a kind', () => {
    for (const path of [
      '/cart',
      '/checkout',
      '/account/orders',
      '/privacy',
      '/cookies',
      '/offers',
      '/search?q=dates',
      '/s',
      '/s/Some_Store',
      `/s/${'a'.repeat(51)}`,
      '/s/some-store/images/x/small',
      '/l',
      '/l/eid/2027',
      '/p/no-id-here',
      '/c/Bad_Slug',
      '/c/a/b',
      '/p/%E0%A4%A',
    ]) {
      expect(popupPageOf(path), path).toBeNull();
    }
  });
});
