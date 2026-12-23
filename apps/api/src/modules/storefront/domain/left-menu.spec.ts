import { knownPathStatus } from './footer';
import { leftMenuTarget } from './left-menu';

const CATEGORY = '01990000-0000-7000-8000-0000000000c1';
const PAGE = '01990000-0000-7000-8000-0000000000a1';

describe('where a left menu entry of the older navigation page goes', () => {
  it.each([
    ['home', { kind: 'site-page', key: 'home' }],
    ['offers', { kind: 'site-page', key: 'offers' }],
    ['sellers', { kind: 'site-page', key: 'sellers' }],
    ['express', { kind: 'site-page', key: 'express' }],
    ['about', { kind: 'info-page', key: 'about' }],
    ['search', { kind: 'path', path: '/search', newTab: false }],
    ['cart', { kind: 'path', path: '/cart', newTab: false }],
    ['account', { kind: 'path', path: '/account', newTab: false }],
    // No address of its own.
    ['category', null],
    ['product', null],
    ['order-confirmation', null],
    ['navigation', null],
    ['no-such-page', null],
  ])('site page %s', (key, target) => {
    expect(leftMenuTarget({ kind: 'system-page', key })).toEqual(target);
  });

  it('keeps a category, a landing page and a typed path', () => {
    expect(leftMenuTarget({ kind: 'category', id: CATEGORY })).toEqual({
      kind: 'category',
      id: CATEGORY,
    });
    expect(leftMenuTarget({ kind: 'page', id: PAGE })).toEqual({ kind: 'landing-page', id: PAGE });
    expect(leftMenuTarget({ kind: 'path', path: '/sell' })).toEqual({
      kind: 'path',
      path: '/sell',
      newTab: false,
    });
  });
});

it('reads a known path the way the site opens it', () => {
  const status = (path: string) => knownPathStatus(path, new Set());
  expect(status('/')).toBe('live');
  expect(status('/express/')).toBe('page-not-live');
  expect(status('/express#top')).toBe('page-not-live');
  expect(status('/expressly')).toBe('live');
});
