import { resolveRobots } from 'next/dist/build/webpack/loaders/metadata/resolve-route-data.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as SeoSettings from '../src/seo/seo-settings.ts';

// The sample-data lock, switchable per test; the real value is true (src/storefront/source.ts).
const lock = vi.hoisted(() => ({ sampleData: true }));
vi.mock('../src/storefront/source.ts', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  get SAMPLE_DATA() {
    return lock.sampleData;
  },
}));
// The Market's panel switch (SEO settings, phase 3), the third condition of the indexing rule.
const panel = vi.hoisted(() => ({ indexing: true }));
vi.mock('../src/seo/seo-settings.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof SeoSettings>();
  return {
    ...actual,
    loadSiteSeo: async () => ({ ...(await actual.loadSiteSeo()), indexing: panel.indexing }),
    readSiteSeoWith: async (...args: Parameters<typeof actual.readSiteSeoWith>) => ({
      ...(await actual.readSiteSeoWith(...args)),
      indexing: panel.indexing,
    }),
  };
});
vi.mock('next-intl/server', () => ({
  getTranslations: () => Promise.resolve((key: string) => key),
}));

const { indexingOn } = await import('../src/seo/indexing.ts');
const { proxy } = await import('../proxy.ts');
const { generateMetadata } = await import('../app/(shop)/layout.tsx');
const { default: robots } = await import('../app/robots.ts');
const source = await vi.importActual<{ SAMPLE_DATA: boolean }>('../src/storefront/source.ts');

function switchOn(): void {
  vi.stubEnv('STOREFRONT_INDEXING', 'on');
  lock.sampleData = false;
}

afterEach(() => {
  vi.unstubAllEnvs();
  lock.sampleData = true;
  panel.indexing = true;
});

describe('indexing switch', () => {
  it('ships with the sample-data lock closed', () => {
    expect(source.SAMPLE_DATA).toBe(true);
  });

  it('is off without the env', async () => {
    vi.stubEnv('STOREFRONT_INDEXING', undefined);
    lock.sampleData = false;
    expect(await indexingOn()).toBe(false);
  });

  it.each(['off', 'ON', 'yes', 'true', '1', '', ' on'])('is off for %j', async (value) => {
    vi.stubEnv('STOREFRONT_INDEXING', value);
    lock.sampleData = false;
    expect(await indexingOn()).toBe(false);
  });

  it('stays off with `on` while the storefront runs on sample data', async () => {
    vi.stubEnv('STOREFRONT_INDEXING', 'on');
    expect(await indexingOn()).toBe(false);
  });

  it('is on with `on` once sample data is gone and the panel switch is on', async () => {
    switchOn();
    expect(await indexingOn()).toBe(true);
  });

  it('stays off with `on` and real data while the panel switch is off', async () => {
    switchOn();
    panel.indexing = false;
    expect(await indexingOn()).toBe(false);
  });
});

describe('noindex header', () => {
  it('covers every path: the proxy has no matcher', async () => {
    expect(await import('../proxy.ts')).not.toHaveProperty('config');
  });

  it('is set while off', async () => {
    expect((await proxy()).headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
  });

  it('is set while the env says `on` but sample data is still in place', async () => {
    vi.stubEnv('STOREFRONT_INDEXING', 'on');
    expect((await proxy()).headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
  });

  it('is absent while on', async () => {
    switchOn();
    expect((await proxy()).headers.has('X-Robots-Tag')).toBe(false);
  });

  it('is set while the panel switch is off, env and data allowing', async () => {
    switchOn();
    panel.indexing = false;
    expect((await proxy()).headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
  });
});

describe('root metadata', () => {
  it('says noindex, nofollow while off', async () => {
    expect((await generateMetadata()).robots).toEqual({ index: false, follow: false });
  });

  it('sets no robots rule while on', async () => {
    switchOn();
    expect((await generateMetadata()).robots).toBeUndefined();
  });

  it('says noindex, nofollow while the panel switch is off', async () => {
    switchOn();
    panel.indexing = false;
    expect((await generateMetadata()).robots).toEqual({ index: false, follow: false });
  });
});

describe('robots.txt', () => {
  // The text Next serves for app/robots.ts.
  const body = async (): Promise<string> => resolveRobots(await robots());

  it('allows everything, with no sitemap, while off', async () => {
    expect(await body()).toBe('User-Agent: *\nAllow: /\n\n');
  });

  it.each(['off', 'on'])('never disallows the whole site while %s', async (state) => {
    if (state === 'on') switchOn();
    expect(await body()).not.toMatch(/^Disallow: \/$/m);
  });
});
