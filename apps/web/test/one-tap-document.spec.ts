import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiRead } from '../src/storefront/api.ts';
import { ONE_TAP_HEADER, clientIdOf, mayMarkDocument } from '../src/one-tap/document-mark.ts';
import { storefrontCsp } from '../src/security/storefront-csp.ts';

// Which documents may load Google One Tap (guest sign-up PR 4.1c): the proxy's one decision writes
// the page's policy and its mark, and the checkout never gets either.

const ID = '3f2b8c1e-9a4d-4e6b-8f10-2d7c5a9b0e11';
const CLIENT = 'client-1.apps.googleusercontent.com';
const PROVIDERS = 'identity/customer/social/providers';
const answers = new Map<string, ApiRead<unknown>>();
const reads: unknown[] = [];
vi.mock('../src/storefront/config.ts', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  storefrontApiConfig: () => ({
    apiBaseUrl: 'https://api.shop.example',
    hosts: [{ origin: 'https://shop.example', host: 'shop.example', marketId: 'AU' }],
    clientAddressKey: null,
  }),
}));
vi.mock('../src/storefront/api.ts', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  apiGetWith: (
    _config: unknown,
    _headers: unknown,
    path: string,
    _now: unknown,
    options: unknown,
  ) => {
    if (path === PROVIDERS) reads.push(options);
    return Promise.resolve(answers.get(path) ?? { kind: 'ok', body: {} });
  },
}));
const { proxy } = await import('../proxy.ts');

/** What the page itself gets: the mark, and whether the policy allows Google's window. */
async function documentAt(path: string, headers: Record<string, string> = {}) {
  const response = await proxy(new NextRequest(`http://shop.example${path}`, { headers }));
  const policy = response.headers.get('content-security-policy') ?? '';
  return {
    status: response.status,
    mark: response.headers.get(`x-middleware-request-${ONE_TAP_HEADER}`),
    google: policy.includes('accounts.google.com'),
  };
}
const NONE = { mark: null, google: false };

beforeEach(() => {
  answers.clear();
  reads.length = 0;
  answers.set(PROVIDERS, { kind: 'ok', body: { providers: [], googleOneTapClientId: CLIENT } });
});

describe('the mark of a document', () => {
  it.each(['/', '/c/bread', '/cart', '/search'])('marks %s, with the policy', async (path) => {
    expect(await documentAt(path)).toMatchObject({ mark: CLIENT, google: true });
  });

  it.each([
    '/checkout',
    '/checkout/',
    '/checkout/confirmation',
    '/checkout/unknown',
    '/%63heckout',
    '//checkout',
    '/page-preview',
    '/blog-preview',
    '/popup-preview',
    '/api/cart',
    '/missing/p/x',
  ])('never marks %s', async (path) => {
    expect(await documentAt(path)).toMatchObject(NONE);
  });

  it('marks nothing with the switch off, a failed read or a bad id', async () => {
    for (const read of [
      { kind: 'ok', body: { providers: ['google'] } },
      { kind: 'ok', body: null },
      { kind: 'ok', body: { googleOneTapClientId: "x'; script-src *" } },
      { kind: 'failed' },
      { kind: 'off' },
    ] satisfies ApiRead<unknown>[]) {
      answers.set(PROVIDERS, read);
      expect(await documentAt('/')).toMatchObject(NONE);
    }
  });

  it('marks nothing for a browser with Global Privacy Control, or a 404 page', async () => {
    expect(await documentAt('/', { 'sec-gpc': '1' })).toMatchObject(NONE);
    answers.set(`search/product-detail/${ID}`, { kind: 'failed', status: 404 });
    expect(await documentAt(`/p/x-${ID}`)).toMatchObject({ status: 404, ...NONE });
  });

  it.each(['/checkout', '/page-preview', '/_next/static/x.js'])(
    'drops a mark the browser sent itself: %s',
    async (path) => {
      expect(await documentAt(path, { [ONE_TAP_HEADER]: 'mine' })).toMatchObject(NONE);
    },
  );

  it('costs one shared read of at most a second, and none where nothing is marked', async () => {
    await documentAt('/');
    expect(reads).toEqual([{ share: expect.any(Function) as unknown, timeoutMs: 1000 }]);
    reads.length = 0;
    for (const header of ['next-router-prefetch', 'next-router-segment-prefetch'])
      expect(await documentAt('/', { [header]: '1' })).toMatchObject({ mark: null });
    await documentAt('/', { 'sec-gpc': '1' });
    await documentAt('/checkout');
    expect(reads).toEqual([]);
  });

  it('knows a client id and a path it cannot read', () => {
    expect(clientIdOf(CLIENT)).toBe(CLIENT);
    for (const bad of ['', 'a b', 'a"b', 'a'.repeat(201), 1, null])
      expect(clientIdOf(bad)).toBeNull();
    expect(mayMarkDocument('/%E0%A4%A')).toBe(false);
  });
});

describe('the policy of a marked document', () => {
  it('adds the addresses Google names, and leaves the scripts as they are', () => {
    const directives = (policy: string) =>
      Object.fromEntries(
        policy.split('; ').map((part) => [part.split(' ')[0]!, part.split(' ').slice(1)]),
      );
    const plain = directives(storefrontCsp('n', false, null));
    const marked = directives(storefrontCsp('n', false, null, false, false, null, true));
    for (const [name, sources] of Object.entries(marked)) {
      const added = sources.filter((source) => !plain[name]!.includes(source));
      expect([name, added]).toEqual([
        name,
        name === 'frame-src' || name === 'connect-src'
          ? ['https://accounts.google.com/gsi/']
          : name === 'style-src'
            ? ['https://accounts.google.com/gsi/style']
            : [],
      ]);
    }
  });
});

describe('the layouts', () => {
  const layout = (group: string) =>
    readFileSync(join(import.meta.dirname, `../app/(${group})/layout.tsx`), 'utf8');
  it('only the shop allows One Tap and Google Analytics', () => {
    expect(layout('shop')).toContain('<SiteDocument oneTapAllowed analyticsAllowed>');
    expect(layout('checkout')).not.toMatch(/oneTapAllowed|analyticsAllowed/u);
  });
});
