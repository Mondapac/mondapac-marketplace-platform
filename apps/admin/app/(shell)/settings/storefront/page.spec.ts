import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  keys: [] as string[],
  unavailable: false,
  redirect: vi.fn((to: string) => {
    throw new Error(`redirect:${to}`);
  }),
}));

vi.mock('next/navigation', () => ({ redirect: mocks.redirect }));
vi.mock('../../../../src/server/session.ts', () => ({
  requireSession: () =>
    Promise.resolve(
      mocks.unavailable
        ? { kind: 'unavailable' }
        : { kind: 'ok', session: { permissionKeys: mocks.keys } },
    ),
}));

import StorefrontSettingsPage from './page.tsx';

async function landing(keys: string[]): Promise<string> {
  mocks.keys = keys;
  try {
    await StorefrontSettingsPage();
  } catch (error) {
    return (error as Error).message.replace('redirect:', '');
  }
  throw new Error('no redirect');
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.unavailable = false;
});

describe('Settings › Storefront', () => {
  it('opens on the first page the admin may see', async () => {
    expect(await landing(['storefront.appearance.view', 'settings.social-media.view'])).toBe(
      '/settings/storefront/appearance',
    );
    expect(await landing(['settings.storefront-listing.view'])).toBe(
      '/settings/storefront/listings',
    );
    expect(await landing(['storefront.seo.view', 'settings.social-media.view'])).toBe(
      '/settings/storefront/seo',
    );
    expect(await landing(['settings.social-media.view'])).toBe('/settings/storefront/social-media');
    expect(await landing(['storefront.search-settings.view'])).toBe(
      '/settings/storefront/site-search',
    );
  });

  it('falls back to Appearance, which says what is missing, when no page is allowed', async () => {
    expect(await landing([])).toBe('/settings/storefront/appearance');
    mocks.unavailable = true;
    expect(await landing(['settings.social-media.view'])).toBe('/settings/storefront/appearance');
  });
});
