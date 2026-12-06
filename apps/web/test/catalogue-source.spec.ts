import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({ headers: () => Promise.resolve(new Headers()) }));

import {
  FAILURE_TTL_MS,
  TTL_MS,
  languagesOf,
  messagesOf,
  readCatalogueWith,
  readPublishedLocalesWith,
  resetCatalogueSource,
} from '../src/i18n/catalogue-source.ts';
import { loadMessages, nestMessages } from '../src/i18n/messages.ts';
import { parseStorefrontApiConfig, type StorefrontApiConfig } from '../src/storefront/config.ts';

const config = parseStorefrontApiConfig({
  API_BASE_URL: 'http://localhost:3000',
  STOREFRONT_HOSTS: 'http://storefront.localhost:3003=AU',
}) as StorefrontApiConfig;
const incoming = new Headers({ host: 'storefront.localhost:3003' });

/** A fake API: languages, the version, and the body, each countable and changeable. */
function api() {
  const state = {
    languages: ['en', 'fa'] as unknown,
    version: 1,
    down: false,
    calls: [] as string[],
  };
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) => {
      const path = new URL(url).pathname;
      state.calls.push(path);
      if (state.down) return Promise.resolve(new Response('x', { status: 503 }));
      if (path === '/languages/catalogue')
        return Promise.resolve(Response.json({ languages: state.languages }));
      if (path === '/languages/catalogue/fa/version')
        return Promise.resolve(Response.json({ language: 'fa', version: state.version }));
      if (path === '/languages/catalogue/fa')
        return Promise.resolve(
          Response.json({
            language: 'fa',
            version: state.version,
            messages: { 'header.search': `v${String(state.version)}` },
          }),
        );
      return Promise.resolve(new Response('{}', { status: 404 }));
    }),
  );
  return state;
}

let clock = 1_000_000;
const now = () => clock;

beforeEach(() => {
  clock = 1_000_000;
  resetCatalogueSource();
});
afterEach(() => vi.unstubAllGlobals());

describe('published languages (ADR-0057 decision 10)', () => {
  it('reads the list and reuses it for at most 5 seconds', async () => {
    const state = api();
    expect(await readPublishedLocalesWith(config, incoming, now)).toEqual(['en', 'fa']);
    await readPublishedLocalesWith(config, incoming, now);
    expect(state.calls).toEqual(['/languages/catalogue']);
    state.languages = ['en'];
    clock += TTL_MS - 1;
    expect(await readPublishedLocalesWith(config, incoming, now)).toEqual(['en', 'fa']);
    clock += 1;
    expect(await readPublishedLocalesWith(config, incoming, now)).toEqual(['en']);
  });

  it('shows English alone when the API fails, and tries again after a moment', async () => {
    const state = api();
    state.down = true;
    expect(await readPublishedLocalesWith(config, incoming, now)).toEqual(['en']);
    state.down = false;
    expect(await readPublishedLocalesWith(config, incoming, now)).toEqual(['en']);
    clock += FAILURE_TTL_MS;
    expect(await readPublishedLocalesWith(config, incoming, now)).toEqual(['en', 'fa']);
  });

  it('is English alone with no API or an unlisted host, and refuses odd codes', async () => {
    expect(await readPublishedLocalesWith(null, incoming, now)).toEqual(['en']);
    expect(await readPublishedLocalesWith(config, new Headers({ host: 'evil.test' }), now)).toEqual(
      ['en'],
    );
    expect(languagesOf({ languages: ['fa', '../x', 7, 'FA', 'fa', 'ar'] })).toEqual([
      'en',
      'fa',
      'ar',
    ]);
    expect(languagesOf(null)).toEqual(['en']);
  });
});

describe('catalogue body', () => {
  it('is read once per version, whatever the number of requests', async () => {
    const state = api();
    for (let i = 0; i < 5; i += 1) {
      expect(await readCatalogueWith(config, incoming, 'fa', now)).toEqual({
        'header.search': 'v1',
      });
    }
    expect(state.calls.filter((path) => path === '/languages/catalogue/fa')).toHaveLength(1);
    expect(state.calls.filter((path) => path.endsWith('/version'))).toHaveLength(1);
  });

  it('follows a new version within 5 seconds', async () => {
    const state = api();
    await readCatalogueWith(config, incoming, 'fa', now);
    state.version = 2;
    clock += TTL_MS;
    expect(await readCatalogueWith(config, incoming, 'fa', now)).toEqual({ 'header.search': 'v2' });
  });

  it('answers null (English) on failure, for the default language and for odd input', async () => {
    const state = api();
    state.down = true;
    expect(await readCatalogueWith(config, incoming, 'fa', now)).toBeNull();
    expect(await readCatalogueWith(config, incoming, 'en', now)).toBeNull();
    expect(await readCatalogueWith(config, incoming, '../etc', now)).toBeNull();
    expect(await readCatalogueWith(null, incoming, 'fa', now)).toBeNull();
  });

  it('keeps only text values of the language asked for', () => {
    expect(messagesOf({ language: 'fa', messages: { a: 'x', b: 3 } }, 'fa')).toEqual({ a: 'x' });
    expect(messagesOf({ language: 'ar', messages: { a: 'x' } }, 'fa')).toBeNull();
    expect(messagesOf({ language: 'fa', messages: null }, 'fa')).toBeNull();
  });
});

describe('message tree', () => {
  it('nests dotted keys and drops unsafe or conflicting ones', () => {
    const tree = nestMessages({
      'a.b': 'x',
      'a.c.d': 'y',
      '__proto__.polluted': 'bad',
      'a.b.c': 'under a text',
      'e..f': 'empty segment',
    });
    expect(tree).toEqual({ a: { b: 'x', c: { d: 'y' } } });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('lays the API catalogue over English, key by key', async () => {
    api();
    const messages = (await loadMessages('fa', async () =>
      nestMessages((await readCatalogueWith(config, incoming, 'fa', now)) ?? {}),
    )) as { header: { search: string } };
    expect(messages.header.search).toBe('v1');
  });
});
