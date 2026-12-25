import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../test/support/test-config';
import { loadMarketConfigs } from './market-config';
import { sellerMapSchema } from './seller-map-config';

// The `sellerMap` section (ADR-0074 decision 2): the words, distances and levels of the seller map
// are Market configuration, so the page never names a country.

const markets = loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS);

interface SellerMapJson {
  regions?: { names: Record<string, Record<string, string>> };
}

function marketJson(code: string): { sellerMap: SellerMapJson } {
  const file = TEST_MARKET_CONFIG_DIRS.map((directory) => path.join(directory, `${code}.json`));
  return JSON.parse(readFileSync(file.find(existsSync)!, 'utf8')) as { sellerMap: SellerMapJson };
}

describe.each(TEST_MARKET_IDS)('seller map settings of market %s', (code) => {
  const config = markets.get(code)!;

  it('names every region a postcode can fall in', () => {
    const names = Object.entries(config.sellerMap?.regions?.names ?? {});
    expect(names.map(([region]) => region).sort()).toEqual(
      Object.keys(config.shipping?.postcodeRegions ?? {}).sort(),
    );
    for (const [, name] of names) expect(name['en']).toBeTruthy();
  });

  it('is refused when a region has no name, an unknown one has, or the level is missing', () => {
    const load = (change: (map: SellerMapJson) => void) => {
      const json = marketJson(code);
      change(json.sellerMap);
      const directory = mkdtempSync(path.join(tmpdir(), 'seller-map-'));
      writeFileSync(path.join(directory, `${code}.json`), JSON.stringify(json));
      return () => loadMarketConfigs([directory], [code]);
    };
    const first = Object.keys(config.shipping!.postcodeRegions!)[0]!;
    expect(load(() => undefined)).not.toThrow();
    expect(load((map) => delete map.regions?.names[first])).toThrow(`region ${first} has no name`);
    expect(load((map) => (map.regions!.names['QQ'] = { en: 'Nowhere' }))).toThrow(
      'region QQ is not in shipping.postcodeRegions',
    );
    expect(load((map) => delete map.regions)).toThrow('sellerMap.regions is required');
  });
});

describe('sellerMap schema', () => {
  const valid = {
    countryName: { en: 'Zedland' },
    postcodeLabel: { en: 'ZIP code' },
    coverage: { unit: 'mi', near: 3, far: 8 },
  };

  it('keeps Mapbox off until a Market says so', () => {
    expect(sellerMapSchema.parse(valid).mapboxEnabled).toBe(false);
  });

  it('refuses a text without English, rings in the wrong order and an unknown unit', () => {
    for (const change of [
      { postcodeLabel: { fa: 'کدپستی' } },
      { coverage: { unit: 'km', near: 10, far: 10 } },
      { coverage: { unit: 'league', near: 1, far: 2 } },
      { mapbox: true },
    ]) {
      expect(sellerMapSchema.safeParse({ ...valid, ...change }).success).toBe(false);
    }
  });
});
