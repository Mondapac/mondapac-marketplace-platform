import type { Problems } from './fields';
import { sitePlaceOf } from './site-paths';

const ID = '3f2b8c1e-9a4d-4e6b-8f10-2d7c5a9b0e11';
const read = (value: unknown) => {
  const problems: Problems = [];
  return { place: sitePlaceOf(problems, 'path', value), problems };
};
const page = (kind: string, key: string) => ({ kind: 'page', page: { kind, key } });
const other = { kind: 'page', page: { kind: 'other' } };
const checkout = { kind: 'page', page: { kind: 'checkout' } };

describe('sitePlaceOf', () => {
  it.each<[string, object]>([
    ['/', page('site-page', 'home')],
    ['/offers', page('site-page', 'offers')],
    ['/offers/', page('site-page', 'offers')],
    ['/search', page('site-page', 'search')],
    ['/cart', page('site-page', 'cart')],
    ['/sell', page('site-page', 'become-seller')],
    ['/help', page('info-page', 'help')],
    ['/help/returns', page('info-page', 'help-returns')],
    // Every account page has the account's choice; saved lists and orders are two of them.
    ['/account', page('site-page', 'account')],
    ['/account/lists', page('site-page', 'account')],
    [`/account/orders/${ID}`, page('site-page', 'account')],
    ['/checkout', checkout],
    ['/checkout/success', checkout],
    ['/l/ramadan-table', { kind: 'landing-page', slug: 'ramadan-table' }],
    ['/s/al-noor', { kind: 'seller', slug: 'al-noor' }],
    ['/brands/zaytoun', { kind: 'brand', slug: 'zaytoun' }],
    ['/brands', page('site-page', 'brands')],
    ['/c/lamb', { kind: 'category', slug: 'lamb' }],
    ['/c/meat/lamb', { kind: 'category', slug: 'lamb' }],
    [`/p/${ID}`, { kind: 'product', id: ID }],
    [`/p/lamb-shoulder-${ID.toUpperCase()}`, { kind: 'product', id: ID }],
    // Nothing of ours, or not an address of its kind: the default menu.
    ['/nowhere', other],
    ['/sell/sign-in', other],
    ['/c', other],
    ['/c/a/b/c', other],
    ['/s/al-noor/more', other],
    ['/s/Not_a_slug', other],
    ['/p/lamb-shoulder', other],
    ['/constructor/x', other],
    ['//evil.example/c/meat', other],
  ])('%s', (path, place) => {
    expect(read(path)).toEqual({ place, problems: [] });
  });

  it.each([
    [undefined, 'required'],
    [['/a', '/b'], 'type'],
    ['', 'format'],
    ['offers', 'format'],
    ['/offers?x=1', 'format'],
    ['/a b', 'format'],
    ['/a\\b', 'format'],
    ['/a\u0000', 'format'],
    [`/${'a'.repeat(300)}`, 'length'],
  ])('refuses %j', (value, code) => {
    expect(read(value)).toEqual({ place: null, problems: [{ path: 'path', code }] });
  });
});
