import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StorefrontApiConfig } from '../src/storefront/config.ts';

// The locale of a request (src/i18n/request.ts) carries the region of the Market whose host it came to.

const site = vi.hoisted(() => ({ host: 'shop.example', config: null as unknown }));

vi.mock('next/headers', () => ({
  headers: () => Promise.resolve(new Headers({ host: site.host })),
}));
vi.mock('next-intl/server', () => ({ getRequestConfig: (read: unknown) => read }));
vi.mock('../src/storefront/config.ts', async (original) => ({
  ...(await original<object>()),
  storefrontApiConfig: () => site.config,
}));
vi.mock('../src/i18n/catalogue-source.ts', async (original) => ({
  ...(await original<object>()),
  readPublishedLocales: () => Promise.resolve(['en']),
}));
vi.mock('../src/i18n/profile-locale.ts', () => ({
  readProfileLocale: () => Promise.resolve(null),
}));
vi.mock('../src/i18n/preview-source.ts', async (original) => ({
  ...(await original<object>()),
  readPreview: () => Promise.resolve(null),
}));

const localeOf = async () => {
  const read = (await import('../src/i18n/request.ts')).default as unknown as () => Promise<{
    locale: string;
  }>;
  return (await read()).locale;
};
const hosts = ['AU', 'ZZ'].map((marketId) => ({
  origin: `https://${marketId.toLowerCase()}.example`,
  host: `${marketId.toLowerCase()}.example`,
  marketId,
}));

afterEach(() => {
  site.config = null;
});

describe('the locale of a request', () => {
  it("carries the region of the host's Market", async () => {
    site.config = { hosts } as unknown as StorefrontApiConfig;
    site.host = 'au.example';
    expect(await localeOf()).toBe('en-u-ca-gregory-nu-latn-rg-auzzzz');
    site.host = 'zz.example';
    expect(await localeOf()).toBe('en-u-ca-gregory-nu-latn-rg-zzzzzz');
  });

  it('has none for an unlisted host, or without the API', async () => {
    site.config = { hosts } as unknown as StorefrontApiConfig;
    site.host = 'other.example';
    expect(await localeOf()).toBe('en-u-ca-gregory-nu-latn');
    site.config = null;
    expect(await localeOf()).toBe('en-u-ca-gregory-nu-latn');
  });
});
