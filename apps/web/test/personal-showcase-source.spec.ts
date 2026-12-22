import { describe, expect, it, vi } from 'vitest';
import type * as ConfigModule from '../src/storefront/config.ts';

const request = vi.hoisted(() => ({
  cookies: [] as { name: string; value: string }[],
  headers: {},
  live: true,
}));
vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: () =>
    Promise.resolve({
      get: (name: string) => request.cookies.find((c) => c.name === name),
      getAll: () => request.cookies,
    }),
  headers: () => Promise.resolve(new Headers(request.headers)),
}));
vi.mock('../src/storefront/config.ts', async (actual) => {
  const real = await actual<typeof ConfigModule>();
  const config = real.parseStorefrontApiConfig({
    API_BASE_URL: 'http://localhost:3000',
    STOREFRONT_HOSTS: 'http://storefront.localhost:3003=AU',
  });
  return { ...real, storefrontApiConfig: () => (request.live ? config : null) };
});

const { personalCookieHeader, personalPlaceExpected, personalReadAllowed, personalShowcaseOf } =
  await import('../src/storefront/personal-showcase.ts');
const { showcasesOf } = await import('../src/storefront/showcase-source.ts');

// Personal showcases on the buyer site (phase 5): the shared answer keeps a place with the look
// only; the cards are read for the buyer on the server, with consent, with only the session and
// engagement guest cookies, and checked like every other showcase.

const ID = '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
const LOOKUPS = { departments: new Map(), slugs: new Map(), names: new Map() };
const look = (overrides: Record<string, unknown> = {}) => ({
  id: ID,
  content: 'product',
  layout: 'carousel',
  source: { kind: 'recently-viewed' },
  personal: true,
  items: [],
  ...overrides,
});
const card = (n: number) => ({
  offerId: `0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a${String(n).padStart(2, '0')}`,
  productId: `0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4b${String(n).padStart(2, '0')}`,
  name: `Product ${n}`,
  price: { amount: 450, currency: 'AUD' },
  sellerName: 'Shop',
});

describe('the shared answer', () => {
  it('keeps a personal place with the look and no cards, titled from the site texts', () => {
    const [view] = showcasesOf({ showcases: [look()] }, LOOKUPS);
    expect(view).toMatchObject({
      id: ID,
      personal: true,
      items: [],
      title: 'Recently viewed',
      titleKey: 'recently-viewed',
    });
    expect(
      showcasesOf({ showcases: [look({ source: { kind: 'for-you' } })] }, LOOKUPS)[0],
    ).toMatchObject({ titleKey: 'for-you' });
  });

  it('drops a personal place in a layout personal sources never use, and a non-personal empty one', () => {
    expect(showcasesOf({ showcases: [look({ layout: 'deal-band' })] }, LOOKUPS)).toEqual([]);
    expect(showcasesOf({ showcases: [look({ personal: false })] }, LOOKUPS)).toEqual([]);
    expect(
      showcasesOf({ showcases: [look({ content: 'brand', layout: 'tile-row' })] }, LOOKUPS),
    ).toEqual([]);
  });
});

describe('the personal read', () => {
  it('runs only with Personalization accepted and no Global Privacy Control', () => {
    expect(personalReadAllowed('v2.p1.a0', null)).toBe(true);
    expect(personalReadAllowed('v2.p1.a1', '0')).toBe(true);
    expect(personalReadAllowed('v2.p1.a1', '1')).toBe(false);
    expect(personalReadAllowed('v2.p0.a1', null)).toBe(false);
    expect(personalReadAllowed(undefined, null)).toBe(false);
  });

  it("sends only the Market's session and engagement guest cookies", () => {
    const all = [
      { name: 'sf-consent', value: 'v2.p1.a0' },
      { name: '__Host-session-customer-AU', value: 's' },
      { name: '__Host-cart-guest-AU', value: 'c' },
      { name: '__Host-engagement-guest-AU', value: 'g' },
      { name: '__Host-engagement-guest-NZ', value: 'other-market' },
    ];
    expect(personalCookieHeader(all, 'AU')).toBe(
      '__Host-session-customer-AU=s; __Host-engagement-guest-AU=g',
    );
    expect(personalCookieHeader(all, 'NZ')).toBe('__Host-engagement-guest-NZ=other-market');
    expect(personalCookieHeader([{ name: 'sf-consent', value: 'v2.p1.a0' }], 'AU')).toBeNull();
  });

  it('draws the filled showcase asked for, never an empty or another one', () => {
    const filled = {
      now: '2026-12-22T10:00:00Z',
      timeZone: 'Australia/Brisbane',
      showcase: look({ items: [card(1), card(2), card(3), card(4)] }),
    };
    const view = personalShowcaseOf(filled, ID.toUpperCase(), LOOKUPS, null, 0);
    expect(view?.items.map((item) => item.name)).toEqual([
      'Product 1',
      'Product 2',
      'Product 3',
      'Product 4',
    ]);
    expect(personalShowcaseOf({ ...filled, showcase: null }, ID, LOOKUPS, null, 0)).toBeNull();
    expect(personalShowcaseOf({ ...filled, showcase: look() }, ID, LOOKUPS, null, 0)).toBeNull();
    expect(
      personalShowcaseOf(filled, '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a00', LOOKUPS, null, 0),
    ).toBeNull();
    expect(personalShowcaseOf('not json', ID, LOOKUPS, null, 0)).toBeNull();
  });
});

describe('whether the page keeps a place', () => {
  const set = (cookies: Record<string, string>, headers: Record<string, string> = {}) => {
    request.cookies = Object.entries(cookies).map(([name, value]) => ({ name, value }));
    request.headers = { host: 'storefront.localhost:3003', ...headers };
    request.live = true;
  };

  it('keeps one for a consenting buyer with a session or behaviour cookie', async () => {
    set({ 'sf-consent': 'v2.p1.a0', '__Host-engagement-guest-AU': 'g' });
    expect(await personalPlaceExpected()).toBe(true);
    set({ 'sf-consent': 'v2.p1.a0', '__Host-session-customer-AU': 's' });
    expect(await personalPlaceExpected()).toBe(true);
  });

  it('keeps none without consent, with GPC, without a cookie, off live or on another host', async () => {
    set({ 'sf-consent': 'v2.p0.a0', '__Host-engagement-guest-AU': 'g' });
    expect(await personalPlaceExpected()).toBe(false);
    set({ 'sf-consent': 'v2.p1.a0', '__Host-engagement-guest-AU': 'g' }, { 'sec-gpc': '1' });
    expect(await personalPlaceExpected()).toBe(false);
    set({ 'sf-consent': 'v2.p1.a0', '__Host-cart-guest-AU': 'c' });
    expect(await personalPlaceExpected()).toBe(false);
    set({ 'sf-consent': 'v2.p1.a0', '__Host-engagement-guest-AU': 'g' }, { host: 'evil.example' });
    expect(await personalPlaceExpected()).toBe(false);
    set({ 'sf-consent': 'v2.p1.a0', '__Host-engagement-guest-AU': 'g' });
    request.live = false;
    expect(await personalPlaceExpected()).toBe(false);
  });
});
