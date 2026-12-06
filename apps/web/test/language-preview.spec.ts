import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  headers: () => Promise.resolve(new Headers()),
  cookies: () => Promise.resolve({ get: () => undefined }),
}));

import {
  PREVIEW_HEADER,
  PREVIEW_TTL_MS,
  previewCookieName,
  previewOf,
  readPreviewWith,
  resetPreviewSource,
} from '../src/i18n/preview-source.ts';
import { answerPreviewExit, answerPreviewLink } from '../src/i18n/preview-routes.ts';
import { previewMessages } from '../src/i18n/messages.ts';
import { parseStorefrontApiConfig, type StorefrontApiConfig } from '../src/storefront/config.ts';

// The buyer site's side of a staff preview (ADR-0057 decision 10): the link is spent once for an
// HttpOnly, Secure, SameSite=Lax cookie and the token leaves the address (303 to `/`, no-referrer,
// no-store); the cookie goes to the API in a header, never in the address; a preview is reused at
// most 5 seconds; Exit ends it on the API and drops the cookie; a page with the cookie is never
// cached and a cookie the API no longer confirms is dropped.

const config = parseStorefrontApiConfig({
  API_BASE_URL: 'http://localhost:3000',
  STOREFRONT_HOSTS: 'http://storefront.localhost:3003=AU',
}) as StorefrontApiConfig;
const incoming = new Headers({ host: 'storefront.localhost:3003' });
const TOKEN = `mlp1_${'a'.repeat(43)}`;
const COOKIE = `mlc1_${'b'.repeat(43)}`;
const NAME = previewCookieName('AU');

interface Call {
  readonly path: string;
  readonly method: string;
  readonly headers: Headers;
  readonly body: unknown;
  readonly url: string;
}

function api() {
  const state = { valid: true, redeemable: true, calls: [] as Call[] };
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init: RequestInit = {}) => {
      const path = new URL(url).pathname;
      state.calls.push({
        path,
        url,
        method: init.method ?? 'GET',
        headers: new Headers(init.headers),
        body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
      });
      if (path === '/languages/preview/redeem') {
        if (!state.redeemable) {
          return Promise.resolve(
            Response.json({ code: 'languages.preview-invalid' }, { status: 404 }),
          );
        }
        state.redeemable = false;
        return Promise.resolve(
          Response.json({
            cookie: COOKIE,
            language: 'fa',
            expiresAt: new Date(clock + 3_600_000).toISOString(),
          }),
        );
      }
      if (path === '/languages/preview') {
        return Promise.resolve(
          state.valid
            ? Response.json({
                language: 'fa',
                expiresAt: new Date(clock + 3_600_000).toISOString(),
                messages: { 'header.search': 'جستجو' },
              })
            : Response.json({ code: 'languages.preview-invalid' }, { status: 404 }),
        );
      }
      if (path === '/languages/preview/end') return Promise.resolve(Response.json({ ended: true }));
      return Promise.resolve(new Response('{}', { status: 404 }));
    }),
  );
  return state;
}

let clock = 1_800_000_000_000;
const now = () => clock;
const deps = () => ({ config, now });

beforeEach(() => {
  clock = 1_800_000_000_000;
  resetPreviewSource();
});
afterEach(() => vi.unstubAllGlobals());

describe('preview link (ADR-0057 decision 10)', () => {
  it('spends the token once and sets the preview cookie with every flag', async () => {
    const state = api();
    const url = new URL(`http://storefront.localhost:3003/language-preview?token=${TOKEN}`);
    const response = await answerPreviewLink(deps(), incoming, url);
    expect(response.status).toBe(303);
    // The token leaves the address: the browser goes on to `/`.
    expect(response.headers.get('location')).toBe('/');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    expect(response.headers.get('cache-control')).toBe('no-store');
    const cookie = response.headers.get('set-cookie') ?? '';
    expect(cookie).toContain(`${NAME}=${COOKIE}`);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Secure/i);
    expect(cookie).toMatch(/SameSite=lax/i);
    expect(cookie).toMatch(/Path=\//i);
    expect(cookie).toMatch(/Max-Age=3600/i);
    // The token went in the body of a POST, never in an address.
    expect(state.calls).toHaveLength(1);
    expect(state.calls[0]).toMatchObject({ method: 'POST', body: { token: TOKEN } });
    expect(state.calls[0]?.url).not.toContain(TOKEN);
    expect(state.calls[0]?.headers.get('x-market-id')).toBe('AU');

    const again = await answerPreviewLink(deps(), incoming, url);
    expect(again.status).toBe(303);
    expect(again.headers.get('set-cookie')).toBeNull();
  });

  it('sets nothing for a malformed token or an unlisted host, and never calls the API', async () => {
    const state = api();
    const bad = await answerPreviewLink(
      deps(),
      incoming,
      new URL('http://storefront.localhost:3003/language-preview?token=nope'),
    );
    expect(bad.headers.get('set-cookie')).toBeNull();
    const elsewhere = await answerPreviewLink(
      deps(),
      new Headers({ host: 'evil.localhost:3003' }),
      new URL(`http://evil.localhost:3003/language-preview?token=${TOKEN}`),
    );
    expect(elsewhere.headers.get('set-cookie')).toBeNull();
    expect(state.calls).toHaveLength(0);
  });
});

describe('preview reads', () => {
  it('sends the cookie in a header, reuses the answer at most 5 seconds, and stops when refused', async () => {
    const state = api();
    expect(await readPreviewWith(config, incoming, COOKIE, now)).toEqual({
      language: 'fa',
      messages: { 'header.search': 'جستجو' },
    });
    expect(state.calls[0]?.headers.get(PREVIEW_HEADER)).toBe(COOKIE);
    expect(state.calls[0]?.url).not.toContain(COOKIE);
    await readPreviewWith(config, incoming, COOKIE, now);
    expect(state.calls).toHaveLength(1);
    state.valid = false;
    clock += PREVIEW_TTL_MS;
    expect(await readPreviewWith(config, incoming, COOKIE, now)).toBeNull();
    expect(state.calls).toHaveLength(2);
  });

  it('reads nothing without a cookie', async () => {
    const state = api();
    expect(await readPreviewWith(config, incoming, null, now)).toBeNull();
    expect(state.calls).toHaveLength(0);
  });

  it('accepts only a well-formed answer, never the default language', () => {
    expect(previewOf({ language: 'en', messages: {} })).toBeNull();
    expect(previewOf({ language: 'FA', messages: {} })).toBeNull();
    expect(previewOf({ language: 'fa' })).toBeNull();
    expect(previewOf({ language: 'fa', messages: { a: 'x', b: 7 } })).toEqual({
      language: 'fa',
      messages: { a: 'x' },
    });
  });

  it('lays the saved texts over the English catalogue', () => {
    const messages = previewMessages({ 'header.search': 'جستجو' }) as {
      header: Record<string, string>;
      store: Record<string, string>;
    };
    expect(messages.header.search).toBe('جستجو');
    expect(typeof messages.store.title).toBe('string');
  });
});

describe('Exit', () => {
  it('ends the preview on the API and drops the cookie', async () => {
    const state = api();
    const response = await answerPreviewExit(deps(), incoming, (name) =>
      name === NAME ? COOKIE : undefined,
    );
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe('/');
    expect(state.calls).toMatchObject([{ path: '/languages/preview/end', method: 'POST' }]);
    expect(state.calls[0]?.headers.get(PREVIEW_HEADER)).toBe(COOKIE);
    expect(response.headers.get('set-cookie')).toMatch(new RegExp(`${NAME}=;.*Max-Age=0`, 'i'));
  });

  it('ignores a form posted from another site', async () => {
    const state = api();
    const response = await answerPreviewExit(
      deps(),
      new Headers({ host: 'storefront.localhost:3003', 'sec-fetch-site': 'cross-site' }),
      () => COOKIE,
    );
    expect(response.headers.get('set-cookie')).toBeNull();
    expect(state.calls).toHaveLength(0);
  });
});

describe('pages under a preview', () => {
  const at = (path: string, cookie?: string) =>
    new NextRequest(`http://storefront.localhost:3003${path}`, {
      headers: {
        host: 'storefront.localhost:3003',
        ...(cookie === undefined ? {} : { cookie: `${NAME}=${cookie}` }),
      },
    });

  async function proxyWith(live: boolean) {
    vi.resetModules();
    vi.doMock('../src/storefront/config.ts', async (importOriginal) => ({
      ...(await importOriginal<object>()),
      storefrontApiConfig: () => config,
    }));
    vi.doMock('../src/i18n/preview-source.ts', async (importOriginal) => ({
      ...(await importOriginal<object>()),
      readPreviewWith: (_c: unknown, _h: unknown, cookie: string | null) =>
        Promise.resolve(live && cookie !== null ? { language: 'fa', messages: {} } : null),
    }));
    vi.doMock('../src/i18n/catalogue-source.ts', async (importOriginal) => ({
      ...(await importOriginal<object>()),
      readPublishedLocalesWith: () => Promise.resolve(['en']),
    }));
    const { proxy } = await import('../proxy.ts');
    return proxy;
  }

  afterEach(() => {
    vi.doUnmock('../src/storefront/config.ts');
    vi.doUnmock('../src/i18n/preview-source.ts');
    vi.doUnmock('../src/i18n/catalogue-source.ts');
  });

  it('makes a previewed page private, uncacheable and referrer-free', async () => {
    const proxy = await proxyWith(true);
    const page = await proxy(at('/', COOKIE));
    expect(page.headers.get('Cache-Control')).toBe('private, no-store');
    expect(page.headers.get('Referrer-Policy')).toBe('no-referrer');
    expect(page.headers.get('set-cookie')).toBeNull();
  });

  it('drops a cookie the API no longer confirms, and leaves a guest alone', async () => {
    const proxy = await proxyWith(false);
    const page = await proxy(at('/p/brisket', COOKIE));
    expect(page.headers.get('set-cookie')).toMatch(new RegExp(`${NAME}=;`));
    expect(page.headers.get('Cache-Control')).toBe('private, no-store');
    const guest = await proxy(at('/'));
    expect(guest.headers.get('Cache-Control')).toBeNull();
    expect(guest.headers.get('Referrer-Policy')).toBeNull();
  });

  it('leaves the preview routes to set the cookie themselves', async () => {
    const proxy = await proxyWith(false);
    const link = await proxy(at(`/language-preview?token=${TOKEN}`, COOKIE));
    expect(link.headers.get('set-cookie')).toBeNull();
  });
});
