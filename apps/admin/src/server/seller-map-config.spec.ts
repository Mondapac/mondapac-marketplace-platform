import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DARK_STYLE,
  DEFAULT_LIGHT_STYLE,
  MAP_WORKER_PATH,
  SELLER_MAP_PATH,
  parseSellerMapConfig,
  reachesMapbox,
} from './seller-map-config.ts';

const TOKEN = `pk.${'a'.repeat(40)}`;

describe('the Mapbox configuration of the seller map', () => {
  it('is off without a token, and takes the muted styles of Mapbox with one', () => {
    expect(parseSellerMapConfig({})).toBeNull();
    expect(parseSellerMapConfig({ PANEL_MAPBOX_TOKEN: '  ' })).toBeNull();
    expect(parseSellerMapConfig({ PANEL_MAPBOX_TOKEN: ` ${TOKEN} ` })).toEqual({
      token: TOKEN,
      lightStyle: DEFAULT_LIGHT_STYLE,
      darkStyle: DEFAULT_DARK_STYLE,
    });
  });

  it('takes styles of the owner', () => {
    expect(
      parseSellerMapConfig({
        PANEL_MAPBOX_TOKEN: TOKEN,
        PANEL_MAPBOX_LIGHT_STYLE: 'mapbox://styles/panel/abc123',
      }),
    ).toMatchObject({ lightStyle: 'mapbox://styles/panel/abc123', darkStyle: DEFAULT_DARK_STYLE });
  });

  it.each([
    [{ PANEL_MAPBOX_TOKEN: `sk.${'a'.repeat(40)}` }, /never sk/],
    [{ PANEL_MAPBOX_TOKEN: 'pk.short' }, /not a public/],
    [{ PANEL_MAPBOX_TOKEN: `${TOKEN} x` }, /not a public/],
    [{ PANEL_MAPBOX_LIGHT_STYLE: 'mapbox://styles/a/b' }, /needs PANEL_MAPBOX_TOKEN/],
    [
      { PANEL_MAPBOX_TOKEN: TOKEN, PANEL_MAPBOX_DARK_STYLE: 'https://evil.example/style.json' },
      /PANEL_MAPBOX_DARK_STYLE must be/,
    ],
  ])('fails start-up on %j without repeating the value', (env, message) => {
    expect(() => parseSellerMapConfig(env)).toThrow(message);
    try {
      parseSellerMapConfig(env);
    } catch (error) {
      expect(String(error)).not.toContain('a'.repeat(20));
      expect(String(error)).not.toContain('evil.example');
    }
  });

  it('opens Mapbox for the exact page and the worker alone, and only with a valid token', () => {
    const on = { PANEL_MAPBOX_TOKEN: TOKEN };
    expect(reachesMapbox(SELLER_MAP_PATH, on)).toBe(true);
    expect(reachesMapbox(MAP_WORKER_PATH, on)).toBe(true);
    for (const path of [
      '/',
      '/analytics',
      '/analytics/sellers',
      '/analytics/seller-map/',
      '/analytics/seller-map/x',
      '/analytics/seller-mapx',
      '/vendor/other.js',
      '/sellers',
    ]) {
      expect(reachesMapbox(path, on)).toBe(false);
    }
    expect(reachesMapbox(SELLER_MAP_PATH, {})).toBe(false);
    expect(reachesMapbox(SELLER_MAP_PATH, { PANEL_MAPBOX_TOKEN: `sk.${'a'.repeat(40)}` })).toBe(
      false,
    );
  });
});
