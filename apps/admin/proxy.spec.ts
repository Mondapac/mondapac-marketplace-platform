import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { config, proxy } from './proxy.ts';

// The panel proxy sets the nonce and the security headers of PAGES. It must not run for the BFF
// relay: for each request it matches, Next buffers the body up to 10 MB and cuts the rest, which
// broke the 14.5 MB import upload and buffered bodies before authentication (Hassan I-585-5).

const matches = (path: string): boolean => {
  const source = config.matcher[0]?.source;
  if (source === undefined) throw new Error('no matcher');
  return new RegExp(`^${source}$`).test(path);
};

describe('proxy matcher', () => {
  it('covers pages', () => {
    for (const path of [
      '/',
      '/catalog/products',
      '/catalog/products/import',
      '/settings/delivery',
      '/analytics/seller-map',
      '/vendor/mapbox-gl-csp-worker.js',
    ]) {
      expect(matches(path)).toBe(true);
    }
  });

  it('leaves the BFF relay and the static assets out', () => {
    for (const path of [
      '/api/catalog/admin/platform-imports',
      '/api/identity/admin/sign-in',
      '/_next/static/chunks/a.js',
      '/_next/image',
      '/favicon.ico',
    ]) {
      expect(matches(path)).toBe(false);
    }
  });
});

describe('the policy of the seller map', () => {
  afterEach(() => vi.unstubAllEnvs());
  const policy = (path: string): string =>
    proxy(new NextRequest(`https://admin.example${path}`)).headers.get('content-security-policy') ??
    '';

  it('reaches Mapbox from the map and its worker alone, and only with a token', () => {
    vi.stubEnv('PANEL_MAPBOX_TOKEN', `pk.${'a'.repeat(40)}`);
    expect(policy('/analytics/seller-map?region=ZA')).toContain('https://api.mapbox.com');
    expect(policy('/vendor/mapbox-gl-csp-worker.js')).toContain('https://api.mapbox.com');
    for (const path of ['/', '/sellers', '/analytics/sellers', '/analytics/seller-map/x']) {
      expect(policy(path)).not.toContain('mapbox');
    }
    vi.stubEnv('PANEL_MAPBOX_TOKEN', '');
    expect(policy('/analytics/seller-map')).not.toContain('mapbox');
  });
});
