import { createTranslator } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import type { ApiRead } from '../src/storefront/api.ts';
import type { SiteSeo } from '../src/seo/seo-settings.ts';

const VERSION = '0b1d0f5e-4c1e-4f0a-9d44-1c3a5b7e9f21';
const IMAGE = '/storefront/seo-images/AU/0b1d0f5e-4c1e-4f0a-9d44-1c3a5b7e9f21/share';

// What the request, the config and the settings are, per test.
const world = vi.hoisted(
  (): { site: unknown; imageOrigin: string | null; host: string | null } => ({
    site: undefined,
    imageOrigin: 'https://img.shop.example',
    host: 'shop.example',
  }),
);

vi.mock('next/headers', () => ({
  headers: () => Promise.resolve(new Headers(world.host === null ? {} : { host: world.host })),
}));
vi.mock('next-intl/server', () => ({
  getTranslations: (namespace: string) =>
    Promise.resolve(createTranslator({ locale: 'en', messages, namespace: namespace as 'store' })),
}));
vi.mock('../src/storefront/config.ts', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  storefrontApiConfig: () => ({
    apiBaseUrl: 'https://api.shop.example',
    hosts: [{ origin: 'https://shop.example', host: 'shop.example', marketId: 'AU' }],
    clientAddressKey: null,
    imageOrigin: world.imageOrigin,
  }),
}));
vi.mock('../src/seo/seo-settings.ts', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  loadSiteSeo: () => Promise.resolve(world.site as SiteSeo),
}));

const settings = await import('../src/seo/seo-settings.ts');
const { pageMetadata, siteShareImage } = await import('../src/seo/metadata.ts');
const { pageTitle, titleTemplate } = await import('../src/seo/defaults.ts');
const { headIcons, manifestIcons, uploadedIconUrl } = await import('../src/seo/site-icons.ts');
const { systemPageSeoOf } = await import('../src/storefront/system-page-seo.ts');
const favicon = await import('../app/favicon.ico/route.ts');

const answer = (seo: Record<string, unknown>) => ({ seo });

describe('reading the public SEO answer', () => {
  it('keeps the code defaults for an answer that is not well formed', () => {
    for (const body of [null, 'x', [], {}, { seo: 'x' }, { seo: [] }]) {
      expect(settings.siteSeoOf(body, 'AU')).toEqual(settings.DEFAULT_SITE_SEO);
    }
  });

  it('reads the site texts, the share image, the icon and the templates', () => {
    const site = settings.siteSeoOf(
      answer({
        siteName: '  Monda Pac ',
        titleTemplate: '{title} - {site}',
        defaultDescription: 'A marketplace for local sellers.',
        shareImage: { ref: 'x', alt: 'The shop front', url: IMAGE },
        siteIcon: { version: VERSION, hasIcon: true },
        templates: { category: { title: 'Buy {category}', description: null } },
      }),
      'AU',
    );
    expect(site.siteName).toBe('Monda Pac');
    expect(site.titleTemplate).toBe('{title} - {site}');
    expect(site.defaultDescription).toBe('A marketplace for local sellers.');
    expect(site.shareImage).toEqual({ path: IMAGE, alt: 'The shop front' });
    expect(site.siteIcon).toEqual({ marketId: 'AU', version: VERSION });
    expect(site.templates.category).toEqual({ title: 'Buy {category}', description: null });
    expect(site.templates.home).toEqual({ title: null, description: null });
  });

  it('leaves out anything it does not trust', () => {
    const site = settings.siteSeoOf(
      answer({
        siteName: 'x'.repeat(61),
        titleTemplate: 'no placeholder',
        defaultDescription: 7,
        // A link to another host, a path of another route and a missing alt are no image.
        shareImage: { alt: 'a', url: 'https://evil.example/share' },
        siteIcon: { version: '../../etc', hasIcon: true },
        templates: { product: { title: 5, description: '<b>x</b>'.repeat(40) } },
      }),
      'AU',
    );
    expect(site.siteName).toBeNull();
    expect(site.titleTemplate).toBeNull();
    expect(site.defaultDescription).toBeNull();
    expect(site.shareImage).toBeNull();
    expect(site.siteIcon).toBeNull();
    expect(site.templates.product.title).toBeNull();
    expect(
      settings.siteSeoOf(answer({ shareImage: { alt: '', url: IMAGE } }), 'AU').shareImage,
    ).toBeNull();
    expect(
      settings.siteSeoOf(answer({ shareImage: { alt: 'a', url: `${IMAGE}/../x` } }), 'AU')
        .shareImage,
    ).toBeNull();
  });
});

describe('the phase 3 fields of the answer', () => {
  const FULL = {
    indexing: 'on',
    verification: { google: 'abcDEF_123-xyz', bing: '0123456789ABCDEF' },
    analyticsId: 'G-ABC123XYZ9',
    organization: {
      tradingName: 'Mondapac',
      legalName: 'MONDA PAC PTY LTD',
      abn: '53004085616',
      postalAddress: {
        street: 'U 10 80 Hornibrook Esp',
        city: 'Clontarf',
        state: 'QLD',
        postcode: '4019',
        country: 'AU',
      },
      contactEmail: 'support@mondapac.com.au',
      contactPhone: '+61712345678',
      sameAs: ['https://www.instagram.com/x'],
    },
  };

  it('reads the switch, the verification codes, the analytics id and the business facts', () => {
    const site = settings.siteSeoOf(answer(FULL), 'AU');
    expect(site.indexing).toBe(true);
    expect(site.verification).toEqual({ google: 'abcDEF_123-xyz', bing: '0123456789ABCDEF' });
    expect(site.analyticsId).toBe('G-ABC123XYZ9');
    expect(site.organization).toEqual({
      tradingName: 'Mondapac',
      legalName: 'MONDA PAC PTY LTD',
      postalAddress: FULL.organization.postalAddress,
      contactEmail: 'support@mondapac.com.au',
      contactPhone: '+61712345678',
    });
  });

  it('opens the index only for a confirmed `on`', () => {
    for (const indexing of ['off', 'ON', true, 1, null, undefined, 'on ']) {
      expect(settings.siteSeoOf(answer({ ...FULL, indexing }), 'AU').indexing).toBe(false);
    }
    expect(settings.DEFAULT_SITE_SEO.indexing).toBe(false);
  });

  it('leaves out a code, an id or a fact outside the API bounds', () => {
    const site = settings.siteSeoOf(
      answer({
        verification: { google: '"><script>', bing: 'short' },
        analyticsId: 'UA-12345-1',
        organization: {
          legalName: 'x'.repeat(151),
          tradingName: 'y'.repeat(101),
          postalAddress: { ...FULL.organization.postalAddress, country: 'Australia' },
          contactEmail: 'not an email',
          contactPhone: '0712345678',
        },
      }),
      'AU',
    );
    expect(site.verification).toEqual({ google: null, bing: null });
    expect(site.analyticsId).toBeNull();
    expect(site.organization).toEqual({
      legalName: null,
      tradingName: null,
      postalAddress: null,
      contactEmail: null,
      contactPhone: null,
    });
  });
});

describe('the 60 second cache', () => {
  beforeEach(() => settings.clearSiteSeoCache());
  const ok = (name: string): ApiRead<unknown> => ({ kind: 'ok', body: answer({ siteName: name }) });

  it('reads once a minute and shares a read that is running', async () => {
    const read = vi.fn(() => Promise.resolve(ok('One')));
    const [a, b] = await Promise.all([
      settings.readSiteSeo('AU', read, 1000),
      settings.readSiteSeo('AU', read, 1000),
    ]);
    expect(a.siteName).toBe('One');
    expect(b.siteName).toBe('One');
    await settings.readSiteSeo('AU', read, 1000 + settings.SEO_TTL_MS - 1);
    expect(read).toHaveBeenCalledTimes(1);
    await settings.readSiteSeo('AU', read, 1000 + settings.SEO_TTL_MS);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('keeps a Market apart from another', async () => {
    const read = vi.fn((name: string) => Promise.resolve(ok(name)));
    expect((await settings.readSiteSeo('AU', () => read('AU'), 1)).siteName).toBe('AU');
    expect((await settings.readSiteSeo('NZ', () => read('NZ'), 1)).siteName).toBe('NZ');
  });

  it.each([
    ['refused', (): Promise<ApiRead<unknown>> => Promise.resolve({ kind: 'failed', status: 500 })],
    ['off', (): Promise<ApiRead<unknown>> => Promise.resolve({ kind: 'off' })],
    ['broken', (): Promise<ApiRead<unknown>> => Promise.reject(new Error('down'))],
  ])(
    'answers the defaults on a %s first read and tries again after ten seconds',
    async (_, fail) => {
      const read = vi.fn(fail);
      expect(await settings.readSiteSeo('AU', read, 0)).toEqual(settings.DEFAULT_SITE_SEO);
      await settings.readSiteSeo('AU', read, settings.SEO_FAILURE_TTL_MS - 1);
      expect(read).toHaveBeenCalledTimes(1);
      await settings.readSiteSeo('AU', read, settings.SEO_FAILURE_TTL_MS);
      expect(read).toHaveBeenCalledTimes(2);
    },
  );

  it('keeps the last good answer through a short fault, never past ten minutes', async () => {
    const on: ApiRead<unknown> = { kind: 'ok', body: answer({ indexing: 'on', siteName: 'Kept' }) };
    const failed: ApiRead<unknown> = { kind: 'failed', status: 503 };
    expect((await settings.readSiteSeo('AU', () => Promise.resolve(on), 0)).indexing).toBe(true);
    // The refresh fails: the last good answer (indexing on) stands, so no crawler sees noindex.
    const t1 = settings.SEO_TTL_MS;
    const kept = await settings.readSiteSeo('AU', () => Promise.resolve(failed), t1);
    expect(kept.indexing).toBe(true);
    expect(kept.siteName).toBe('Kept');
    // Still failing after the ten minutes: the defaults, indexing off.
    const late = settings.SEO_STALE_MS;
    const gone = await settings.readSiteSeo('AU', () => Promise.reject(new Error('down')), late);
    expect(gone).toEqual(settings.DEFAULT_SITE_SEO);
  });

  it('keeps the last good answer through a chain of failures, then takes a new answer', async () => {
    const good: ApiRead<unknown> = { kind: 'ok', body: answer({ siteName: 'First' }) };
    const failed = (): Promise<ApiRead<unknown>> =>
      Promise.resolve({ kind: 'failed', status: 503 });
    await settings.readSiteSeo('AU', () => Promise.resolve(good), 0);
    let at = settings.SEO_TTL_MS;
    // Refreshes every ten seconds keep failing; the first answer stands while it is young enough.
    while (at < settings.SEO_STALE_MS) {
      expect((await settings.readSiteSeo('AU', failed, at)).siteName).toBe('First');
      at += settings.SEO_FAILURE_TTL_MS;
    }
    expect(await settings.readSiteSeo('AU', failed, at)).toEqual(settings.DEFAULT_SITE_SEO);
    at += settings.SEO_FAILURE_TTL_MS;
    const next: ApiRead<unknown> = { kind: 'ok', body: answer({ siteName: 'Back' }) };
    expect((await settings.readSiteSeo('AU', () => Promise.resolve(next), at)).siteName).toBe(
      'Back',
    );
  });

  it('never turns indexing on from a failure', async () => {
    const off: ApiRead<unknown> = { kind: 'ok', body: answer({ indexing: 'off' }) };
    await settings.readSiteSeo('AU', () => Promise.resolve(off), 0);
    const site = await settings.readSiteSeo(
      'AU',
      () => Promise.resolve({ kind: 'failed', status: 500 }),
      settings.SEO_TTL_MS,
    );
    expect(site.indexing).toBe(false);
  });
});

describe('templates', () => {
  it('fills a template in one pass and leaves it out when a value is missing', () => {
    const values = { category: '{parent} Rice', parent: 'Pantry' };
    expect(settings.fillTemplate('Buy {category} in {parent}', values)).toBe(
      'Buy {parent} Rice in Pantry',
    );
    expect(settings.fillTemplate('Buy {category} ({count})', values)).toBeNull();
    expect(settings.fillTemplate('Buy {parent}', { parent: '  ' })).toBeNull();
    expect(settings.fillTemplate(null, values)).toBeNull();
  });

  it('builds titles from the admin title template without reading a value as a pattern', () => {
    expect(pageTitle('Rice', 'Shop')).toBe('Rice | Shop');
    expect(pageTitle('Rice', 'Shop', '{title} - {site}')).toBe('Rice - Shop');
    expect(pageTitle('{site} %s', '{title}', '{title} | {site}')).toBe('{site} %s | {title}');
    expect(titleTemplate('Shop', '{site}: {title}')).toBe('Shop: %s');
  });
});

describe('the head tags from the settings', () => {
  afterEach(() => {
    world.site = undefined;
    world.imageOrigin = 'https://img.shop.example';
    world.host = 'shop.example';
  });
  const site = (over: Partial<SiteSeo>): SiteSeo => ({ ...settings.DEFAULT_SITE_SEO, ...over });
  const titleOf = (m: Awaited<ReturnType<typeof pageMetadata>>) =>
    (m.title as { absolute: string }).absolute;

  it('uses the site name and the title template', async () => {
    world.site = site({ siteName: 'Monda Pac', titleTemplate: '{title} - {site}' });
    const m = await pageMetadata({ name: 'Rice', description: 'd', path: '/x' });
    expect(titleOf(m)).toBe('Rice - Monda Pac');
    expect(m.openGraph).toMatchObject({ siteName: 'Monda Pac' });
    expect(titleOf(await pageMetadata({ description: 'd', path: '/' }))).toBe('Monda Pac');
  });

  it('keeps the catalogue title and the code template with the defaults', async () => {
    world.site = settings.DEFAULT_SITE_SEO;
    const m = await pageMetadata({ name: 'Rice', description: 'd', path: '/x' });
    expect(titleOf(m)).toBe('Rice | Mondapac');
  });

  it('applies the page type template where the page has no text of its own', async () => {
    world.site = site({
      templates: {
        ...settings.DEFAULT_SITE_SEO.templates,
        category: { title: 'Buy {category} online', description: 'Shop {category} at {site}.' },
      },
    });
    const base = { name: 'Rice', description: 'Plain.', path: '/c/rice' } as const;
    const m = await pageMetadata({
      ...base,
      template: { type: 'category', values: { category: 'Rice' } },
    });
    expect(titleOf(m)).toBe('Buy Rice online | Mondapac');
    expect(m.description).toBe('Shop Rice at Mondapac.');
    // The category's own title stays, and a placeholder without a value leaves the template out.
    const own = await pageMetadata({
      ...base,
      template: { type: 'category', values: { category: 'Rice' }, title: false },
    });
    expect(titleOf(own)).toBe('Rice | Mondapac');
    const none = await pageMetadata({
      ...base,
      template: { type: 'category', values: {}, description: true },
    });
    expect(none.description).toBe('Plain.');
  });

  it('makes the home template and an admin home title the whole title', async () => {
    world.site = site({
      templates: {
        ...settings.DEFAULT_SITE_SEO.templates,
        home: { title: '{site}: groceries delivered', description: null },
      },
    });
    const home = { description: 'd', path: '/', template: { type: 'home', values: {} } } as const;
    expect(titleOf(await pageMetadata(home))).toBe('Mondapac: groceries delivered');
    expect(titleOf(await pageMetadata({ ...home, absoluteTitle: 'Written in the editor' }))).toBe(
      'Written in the editor',
    );
  });

  it('shares the site image on the image origin where the page has none', async () => {
    world.site = site({ shareImage: { path: IMAGE, alt: 'The shop front' } });
    const m = await pageMetadata({ description: 'd', path: '/' });
    const url = `https://img.shop.example${IMAGE}`;
    expect(m.openGraph).toMatchObject({ images: [{ url, alt: 'The shop front' }] });
    expect(m.twitter).toMatchObject({ card: 'summary_large_image', images: [url] });
    const own = await pageMetadata({
      description: 'd',
      path: '/',
      image: 'https://cdn.example/p.jpg',
    });
    expect(own.openGraph).toMatchObject({ images: [{ url: 'https://cdn.example/p.jpg' }] });
    world.imageOrigin = null;
    expect(siteShareImage(world.site as SiteSeo)).toBeUndefined();
    expect((await pageMetadata({ description: 'd', path: '/' })).twitter).toMatchObject({
      card: 'summary',
    });
  });
});

describe('icons', () => {
  afterEach(() => {
    world.imageOrigin = 'https://img.shop.example';
  });
  const uploaded: SiteSeo = {
    ...settings.DEFAULT_SITE_SEO,
    siteIcon: { marketId: 'AU', version: VERSION },
  };

  it('links the leaf set until an icon is uploaded, with /favicon.ico fixed', () => {
    const icons = headIcons(settings.DEFAULT_SITE_SEO);
    expect(icons).toMatchObject({
      icon: [{ url: '/favicon.ico' }],
      apple: [{ url: '/icons/apple-touch-icon.png' }],
    });
    expect(manifestIcons(settings.DEFAULT_SITE_SEO).map((i) => i.src)).toEqual([
      '/icons/icon-192.png',
      '/icons/icon-512.png',
      '/icons/icon-512-maskable.png',
      '/icons/apple-touch-icon.png',
    ]);
  });

  it('links the uploaded set on the image origin, versioned', () => {
    const base = `https://img.shop.example/storefront/site-icons/AU/${VERSION}`;
    expect(uploadedIconUrl(uploaded, 'icon-96.png')).toBe(`${base}/icon-96.png`);
    expect(headIcons(uploaded)).toMatchObject({
      icon: [
        { url: '/favicon.ico' },
        { url: `${base}/icon-48.png`, sizes: '48x48' },
        { url: `${base}/icon-96.png`, sizes: '96x96' },
      ],
      apple: [{ url: `${base}/apple-180.png` }],
    });
    const manifest = manifestIcons(uploaded);
    expect(manifest.find((i) => i.purpose === 'maskable')?.src).toBe(`${base}/maskable-512.png`);
  });

  it('keeps the leaf set when there is no image origin to link to', () => {
    world.imageOrigin = null;
    expect(uploadedIconUrl(uploaded, 'icon-48.png')).toBeUndefined();
    expect(manifestIcons(uploaded)[0]?.src).toBe('/icons/icon-192.png');
  });

  it('answers /favicon.ico with the leaf icon (it was a 404) and five minutes of cache', async () => {
    world.site = settings.DEFAULT_SITE_SEO;
    const response = await favicon.GET();
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/x-icon');
    expect(response.headers.get('cache-control')).toBe('public, max-age=300');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    const bytes = new Uint8Array(await response.arrayBuffer());
    // An .ico starts with reserved 0, type 1 and three sizes (16, 32, 48).
    expect(Array.from(bytes.slice(0, 6))).toEqual([0, 0, 1, 0, 3, 0]);
  });
});

describe('the SEO text written for a system page', () => {
  const page = (seo: unknown) => ({ kind: 'page', page: { versionNo: 2, seo } });

  it('reads the title and description the editor saved', () => {
    expect(systemPageSeoOf(page({ title: 'Our offers', description: 'Specials.' }))).toEqual({
      title: 'Our offers',
      description: 'Specials.',
    });
    expect(systemPageSeoOf(page({ title: ' ', description: 'Specials.' }))).toEqual({
      description: 'Specials.',
    });
    expect(systemPageSeoOf(page({ title: 'x'.repeat(90) })).title).toHaveLength(70);
  });

  it('answers nothing for anything that is not a page', () => {
    for (const body of [null, 'x', {}, { kind: 'redirect' }, { kind: 'page', page: {} }]) {
      expect(systemPageSeoOf(body)).toEqual({});
    }
  });
});
