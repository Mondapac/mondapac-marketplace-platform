import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The locale of a request (src/i18n/request.ts) carries the region of the Market whose host it came to.

const site = vi.hoisted(
  (): {
    host: string;
    config: unknown;
    published: string[];
    profile: string | null;
    cookie: string | undefined;
    header: string[];
  } => ({
    host: 'shop.example',
    config: null,
    published: ['en'],
    profile: null,
    cookie: undefined,
    header: [],
  }),
);
const loadLook = vi.hoisted(() => vi.fn());

vi.mock('next/headers', () => ({
  headers: () => Promise.resolve(new Headers({ host: site.host })),
  cookies: () =>
    Promise.resolve({
      get: (name: string) =>
        name === 'sf-language' && site.cookie !== undefined ? { value: site.cookie } : undefined,
    }),
}));
vi.mock('../src/preferences/appearance-source.ts', () => ({ loadLook }));
vi.mock('../src/i18n/messages.ts', () => ({
  loadMessages: () => Promise.resolve({}),
  previewMessages: () => ({}),
}));
vi.mock('next-intl/server', () => ({ getRequestConfig: (read: unknown) => read }));
vi.mock('../src/storefront/config.ts', async (original) => ({
  ...(await original<object>()),
  storefrontApiConfig: () => site.config,
}));
vi.mock('../src/i18n/catalogue-source.ts', async (original) => ({
  ...(await original<object>()),
  readPublishedLocales: () => Promise.resolve(site.published),
}));
vi.mock('../src/i18n/profile-locale.ts', () => ({
  readProfileLocale: () => Promise.resolve(site.profile),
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

beforeEach(() => {
  loadLook.mockReset();
  loadLook.mockImplementation(() => Promise.resolve({ headerLanguages: site.header }));
});
afterEach(() => {
  site.config = null;
  site.published = ['en'];
  site.profile = null;
  site.cookie = undefined;
  site.header = [];
});

describe('the locale of a request', () => {
  it("carries the region of the host's Market", async () => {
    site.config = { hosts };
    site.host = 'au.example';
    expect(await localeOf()).toBe('en-u-ca-gregory-nu-latn-rg-auzzzz');
    site.host = 'zz.example';
    expect(await localeOf()).toBe('en-u-ca-gregory-nu-latn-rg-zzzzzz');
  });

  it('has none for an unlisted host, or without the API', async () => {
    site.config = { hosts };
    site.host = 'other.example';
    expect(await localeOf()).toBe('en-u-ca-gregory-nu-latn');
    site.config = null;
    expect(await localeOf()).toBe('en-u-ca-gregory-nu-latn');
  });
});

describe('the language picked in the store header', () => {
  const language = async () => (await localeOf()).split('-')[0];

  it('counts for a guest while the admin offers it and it is published', async () => {
    site.published = ['en', 'fa', 'ar'];
    site.header = ['en', 'fa'];
    expect(await language()).toBe('en');
    site.cookie = 'fa';
    expect(await language()).toBe('fa');
  });

  it.each([
    ['unticked', ['en', 'fa', 'ar'], ['en', 'ar'], 'fa'],
    ['no longer published', ['en', 'ar'], ['en', 'fa', 'ar'], 'fa'],
    ['left alone with English', ['en', 'fa', 'ar'], ['en'], 'fa'],
    ['switched off with the picker', ['en', 'fa'], [], 'fa'],
    ['not a language code', ['en', 'fa'], ['en', 'fa'], 'fa-IR'],
  ])('reads in English when it was %s', async (_case, published, header, cookie) => {
    Object.assign(site, { published, header, cookie });
    expect(await language()).toBe('en');
  });

  it("never replaces the account's language, ticked or not, nor one that was turned off", async () => {
    site.published = ['en', 'fa', 'ar'];
    site.header = ['en', 'fa'];
    site.cookie = 'fa';
    site.profile = 'ar';
    expect(await language()).toBe('ar');
    site.profile = 'ko';
    expect(await language()).toBe('en');
  });

  it('asks nothing more while only English is published, or without a cookie', async () => {
    site.cookie = 'fa';
    site.header = ['en', 'fa'];
    expect(await language()).toBe('en');
    site.published = ['en', 'fa'];
    site.cookie = undefined;
    expect(await language()).toBe('en');
    expect(loadLook).not.toHaveBeenCalled();
  });
});
