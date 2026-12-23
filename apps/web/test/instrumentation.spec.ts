import { afterEach, describe, expect, it, vi } from 'vitest';
import { register } from '../instrumentation.ts';
import { resetFrameOrigins } from '../src/page-preview/frame-origins.ts';

// The start-up hook: a production server without API_BASE_URL must not start (sample data would
// reach buyers); the build and the local preview must.

afterEach(() => {
  vi.unstubAllEnvs();
  resetFrameOrigins();
});

function server(env: Readonly<Record<string, string>>): void {
  vi.stubEnv('NEXT_RUNTIME', 'nodejs');
  vi.stubEnv('API_BASE_URL', '');
  vi.stubEnv('NEXT_PHASE', '');
  // The other start-up checks run with their features unset, whatever the machine has.
  for (const key of [
    'MAPBOX_SEARCH_TOKEN',
    'MAPBOX_COUNTRIES',
    'MAPBOX_MAP_TOKEN',
    'MAPBOX_MAP_STYLE',
    'EDGE_GEO_COUNTRY_HEADER',
    'EDGE_GEO_REGION_HEADER',
    'STRIPE_TEST_PUBLISHABLE_KEY',
    'STRIPE_PAYMENT_METHOD_CONFIGURATION',
    'SELLER_SIGN_IN_URLS',
    'PAGE_PREVIEW_FRAME_ORIGINS',
  ]) {
    vi.stubEnv(key, '');
  }
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
}

describe('register', () => {
  it('refuses to start in production without API_BASE_URL', async () => {
    server({ NODE_ENV: 'production' });
    await expect(register()).rejects.toThrow(/API_BASE_URL is empty in production/);
  });

  it('starts during next build without API_BASE_URL', async () => {
    server({ NODE_ENV: 'production', NEXT_PHASE: 'phase-production-build' });
    await expect(register()).resolves.toBeUndefined();
  });

  it('starts in production with API_BASE_URL set', async () => {
    server({
      NODE_ENV: 'production',
      API_BASE_URL: 'http://localhost:3000',
      STOREFRONT_HOSTS: 'http://storefront.localhost:3003=AU',
    });
    await expect(register()).resolves.toBeUndefined();
  });

  it('refuses to start with a malformed PAGE_PREVIEW_FRAME_ORIGINS', async () => {
    server({
      NODE_ENV: 'production',
      API_BASE_URL: 'http://localhost:3000',
      STOREFRONT_HOSTS: 'http://storefront.localhost:3003=AU',
      PAGE_PREVIEW_FRAME_ORIGINS: 'AU=http://admin.example.com',
    });
    await expect(register()).rejects.toThrow(/PAGE_PREVIEW_FRAME_ORIGINS/);
  });
});
