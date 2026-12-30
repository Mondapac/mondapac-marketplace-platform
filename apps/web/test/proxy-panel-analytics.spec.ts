import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as SeoSettings from '../src/seo/seo-settings.ts';

// The proxy's policy follows the GA4 id of the SEO settings (phase 3), with no env id at all.

const panel = vi.hoisted((): { analyticsId: string | null } => ({ analyticsId: 'G-PANEL12345' }));
vi.mock('../src/seo/seo-settings.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof SeoSettings>();
  return {
    ...actual,
    readSiteSeoWith: (_config: unknown, incoming: { get(name: string): string | null }) =>
      Promise.resolve({
        ...actual.DEFAULT_SITE_SEO,
        // The settings are the Market's own: only the AU host has the id.
        analyticsId:
          incoming.get('host') === 'storefront.localhost:3003' ? panel.analyticsId : null,
      }),
  };
});

const { proxy } = await import('../proxy.ts');

const policy = async (host: string, path = '/') =>
  (await proxy(new NextRequest(`http://${host}${path}`, { headers: { host } }))).headers.get(
    'Content-Security-Policy',
  );

afterEach(() => {
  vi.unstubAllEnvs();
  panel.analyticsId = 'G-PANEL12345';
});

describe('proxy policy with the panel analytics id', () => {
  it('adds the Google hosts for the Market whose settings hold an id, env empty', async () => {
    vi.stubEnv(
      'STOREFRONT_HOSTS',
      'http://storefront.localhost:3003=AU,http://nz.localhost:3003=NZ',
    );
    vi.stubEnv('STOREFRONT_GA4_IDS', '');
    expect(await policy('storefront.localhost:3003')).toContain('https://www.googletagmanager.com');
    expect(await policy('nz.localhost:3003')).not.toMatch(/google/);
  });

  it.each([
    '/checkout',
    '/checkout/',
    '/checkout/confirmation',
    '/CHECKOUT',
    '/%63heckout',
    '//checkout',
  ])('adds none at %s, which holds the card fields', async (path) => {
    vi.stubEnv('STOREFRONT_HOSTS', 'http://storefront.localhost:3003=AU');
    vi.stubEnv('STOREFRONT_GA4_IDS', 'AU=G-ABC123XYZ9');
    expect(await policy('storefront.localhost:3003', path)).not.toMatch(/google/);
    expect(await policy('storefront.localhost:3003', '/checkout-tips')).toMatch(/google/);
  });

  it('adds none once the panel id is removed and the env has none', async () => {
    vi.stubEnv('STOREFRONT_HOSTS', 'http://storefront.localhost:3003=AU');
    vi.stubEnv('STOREFRONT_GA4_IDS', '');
    panel.analyticsId = null;
    expect(await policy('storefront.localhost:3003')).not.toMatch(/google/);
  });
});
