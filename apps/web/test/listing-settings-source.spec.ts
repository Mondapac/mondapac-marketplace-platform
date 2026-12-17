import { describe, expect, it, vi } from 'vitest';
import { FALLBACK_LISTING_SETTINGS } from '../src/catalog/listing-settings.ts';
import { loadListingSettings } from '../src/catalog/listing-settings-source.ts';

vi.mock('server-only', () => ({}));

describe('loadListingSettings', () => {
  it('reads the public route', async () => {
    const paths: string[] = [];
    const read = (path: string) => {
      paths.push(path);
      return Promise.resolve({
        kind: 'ok' as const,
        body: { style: 'load-more', pageSize: 48, autoLoads: 5, maxProducts: 480 },
      });
    };
    expect(await loadListingSettings(read)).toEqual({
      style: 'load-more',
      pageSize: 48,
      autoLoads: 5,
      maxProducts: 480,
    });
    expect(paths).toEqual(['settings/public/storefront-listing']);
  });

  it('means numbered pages when the API is off, refuses or answers nonsense', async () => {
    expect(await loadListingSettings(() => Promise.resolve({ kind: 'off' }))).toEqual(
      FALLBACK_LISTING_SETTINGS,
    );
    expect(await loadListingSettings(() => Promise.resolve({ kind: 'failed' }))).toEqual(
      FALLBACK_LISTING_SETTINGS,
    );
    expect(await loadListingSettings(() => Promise.resolve({ kind: 'ok', body: 'nope' }))).toEqual(
      FALLBACK_LISTING_SETTINGS,
    );
  });
});
