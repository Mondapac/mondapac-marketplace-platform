import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiRead, ReadOptions } from '../src/storefront/api.ts';
import { keepBrandAnswer } from '../src/storefront/page-read-cache.ts';

// The redirect of a merged brand's page (brands upgrade PR 2.4), in the proxy: a real 307 while the
// merge can be undone and a real 308 after that, on this site, the query kept, one shared read;
// the page answers for everything else, and redirects itself when the proxy did not.

const answers = new Map<string, ApiRead<unknown>>();
const asked: { path: string; options: ReadOptions | undefined }[] = [];

vi.mock('../src/storefront/api.ts', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  apiGetWith: (
    _config: unknown,
    _headers: unknown,
    path: string,
    _now?: unknown,
    options?: ReadOptions,
  ) => {
    asked.push({ path, options });
    return Promise.resolve(answers.get(path) ?? { kind: 'off' });
  },
}));

const { proxy } = await import('../proxy.ts');

const request = (path: string, init?: ConstructorParameters<typeof NextRequest>[1]) =>
  new NextRequest(`http://shop.example${path}`, init);
const moved = (redirectTo: unknown, permanent: unknown): ApiRead<unknown> => ({
  kind: 'ok',
  body: { redirectTo, permanent },
});
const brandReads = () => asked.filter(({ path }) => path.startsWith('catalog/brands'));

/**
 * Where the proxy sends the browser. Next.js refuses a relative Location from the proxy (a 500), and
 * sends one on the request's own host site-relative: so it must be absolute, on that host.
 */
const locationOf = (response: Response): string | null => {
  const location = response.headers.get('location');
  if (location === null) return null;
  const url = new URL(location);
  expect(url.origin).toBe('http://shop.example');
  return url.pathname + url.search;
};

beforeEach(() => {
  answers.clear();
  asked.length = 0;
});

describe('merged brands in the proxy', () => {
  it('answers 307 while the merge can be undone: query kept, never stored, one shared read', async () => {
    answers.set('catalog/brands/old-tea', moved('acme-tea', false));

    const response = await proxy(request('/brands/old-tea?all=1&page=2'));

    expect(response.status).toBe(307);
    expect(locationOf(response)).toBe('/brands/acme-tea?all=1&page=2');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
    expect(brandReads()).toHaveLength(1);
    expect(brandReads()[0]!.options?.share).toBe(keepBrandAnswer);
  });

  it('answers 308 once it cannot, which a browser may keep', async () => {
    answers.set('catalog/brands/old-tea', moved('acme-tea', true));

    const response = await proxy(request('/brands/old-tea', { method: 'HEAD' }));

    expect(response.status).toBe(308);
    expect(locationOf(response)).toBe('/brands/acme-tea');
    expect(response.headers.get('cache-control')).toBeNull();
  });

  it('lets the page answer a live, unknown or unreadable brand and a target that is no other slug', async () => {
    answers.set('catalog/brands/acme-tea', { kind: 'ok', body: { slug: 'acme-tea' } });
    answers.set('catalog/brands/gone', { kind: 'failed', status: 404, code: 'brand.not-found' });
    answers.set('catalog/brands/down', { kind: 'failed', status: 503 });
    answers.set('catalog/brands/loop', moved('loop', true));
    answers.set('catalog/brands/evil', moved('//evil.example', true));
    answers.set('catalog/brands/odd', moved('acme-tea', 'yes'));

    for (const slug of ['acme-tea', 'gone', 'down', 'loop', 'evil', 'odd']) {
      const response = await proxy(request(`/brands/${slug}`));
      expect(locationOf(response), slug).toBeNull();
      expect(response.status, slug).toBe(200);
    }
  });

  it('reads nothing for other paths, a non-slug or a server action', async () => {
    for (const path of [
      '/brands',
      '/brands/',
      '/brands/A_B',
      '/brands/%2F%2Fevil.com',
      '/brands/a/b',
    ])
      await proxy(request(path));
    await proxy(request('/brands/old-tea', { method: 'POST' }));
    expect(brandReads()).toEqual([]);
  });
});

describe('what the page may reuse of the read', () => {
  it('keeps a found or merged brand and its own not-found, never a fault or a bare 404', () => {
    expect(keepBrandAnswer(moved('acme-tea', false))).toBe(true);
    expect(keepBrandAnswer({ kind: 'failed', status: 404, code: 'brand.not-found' })).toBe(true);
    expect(keepBrandAnswer({ kind: 'failed', status: 404 })).toBe(false);
    expect(keepBrandAnswer({ kind: 'failed', status: 503, code: 'brand.unavailable' })).toBe(false);
  });
});
