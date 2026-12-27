import { Logger } from '@nestjs/common';
import { ConnectionValues } from '../../../platform/connections/connection-values';
import type { ConnectionState } from '../../../platform/connections/connections';
import { testMarketContext } from '@mondapac/shared-kernel/testing';
import { PLATFORM_TENANT_ID } from '../../../platform/market-context/tenant';
import { MapboxAddressSearch, type MapboxFetch } from './mapbox-address-search';
import { connectionsWith } from '../../../../test/support/connections-stub';

const TOKEN = `sk.${'stand-in.'.repeat(4)}`;
const market = testMarketContext('ZZ', PLATFORM_TENANT_ID);
const PIN = { lat: -27.4, lng: 153.03 };

const feature = (type: string, name: string, more: object = {}) => ({
  properties: {
    mapbox_id: `id-${name}`,
    feature_type: type,
    name,
    coordinates: { longitude: PIN.lng, latitude: PIN.lat },
    context: { region: { region_code: 'QLD' }, ...more },
  },
});
const street = feature('address', '12 Example Street', {
  locality: { name: 'Underwood' },
  postcode: { name: '4119' },
});

describe('MapboxAddressSearch', () => {
  let state: ConnectionState;
  let country: string | undefined;
  let answer: (url: URL) => Response | Promise<Response>;
  let asked: { url: URL; headers: Readonly<Record<string, string>> }[];
  let logged: jest.SpyInstance[];
  const fetchFake: MapboxFetch = (url, init) => {
    asked.push({ url: new URL(url), headers: init.headers });
    return Promise.resolve(answer(new URL(url)));
  };
  const search = new MapboxAddressSearch(
    connectionsWith(() => state),
    () => country,
    fetchFake,
  );

  beforeEach(() => {
    state = {
      source: 'panel',
      revision: '1',
      overlap: null,
      values: new ConnectionValues({ token: TOKEN }),
    };
    country = 'NZ';
    asked = [];
    answer = () => Response.json({ features: [street] });
    logged = (['warn', 'error'] as const).map((level) =>
      jest.spyOn(Logger.prototype, level).mockImplementation(),
    );
  });
  afterEach(() => logged.forEach((spy) => spy.mockRestore()));
  const log = () => JSON.stringify(logged.map((spy): unknown => spy.mock.calls));

  it("searches the country of the Market's own addresses, and says nothing about who asks", async () => {
    expect(search.countryOf(market)).toBe('nz');
    expect((await search.streets(market, '12 Exam'))?.map((place) => place.street)).toEqual([
      '12 Example Street',
    ]);
    expect(asked[0]!.url.searchParams.get('country')).toBe('nz');
    expect(asked[0]!.url.searchParams.get('access_token')).toBe(TOKEN);
    expect(asked[0]!.headers).toEqual({ accept: 'application/json' });
  });

  it('asks nothing without a token or a country, and takes a new token at once', async () => {
    const saved = state;
    state = { source: 'none', revision: '2', reason: 'removed' };
    expect(search.countryOf(market)).toBeNull();
    expect(await search.nearest(market, PIN)).toBeNull();
    expect(await search.suggest(market, '12 Exam', null, () => true)).toBeNull();
    state = saved;
    country = undefined;
    expect(search.countryOf(market)).toBeNull();
    expect(await search.storable(market, '12 Example Street')).toBeNull();
    expect(asked).toEqual([]);
  });

  it('asks for the storable answer with `permanent`, and only then', async () => {
    await search.storable(market, '12 Example Street, Underwood');
    await search.nearest(market, PIN);
    await search.streets(market, '12 Exam');
    expect(asked.map(({ url }) => url.searchParams.get('permanent'))).toEqual(['true', null, null]);
  });

  it('looks a suburb up further only while it may ask more', async () => {
    answer = (url) =>
      Response.json({
        features: url.pathname.endsWith('/reverse')
          ? [feature('postcode', '4119')]
          : [feature('locality', 'Underwood'), street],
      });
    const found = await search.suggest(market, 'Underwood', PIN, () => true);
    expect(found?.map(({ suburb, postcode, street: line }) => [suburb, postcode, line])).toEqual([
      ['Underwood', '4119', ''],
      ['Underwood', '4119', '12 Example Street'],
    ]);
    expect(asked).toHaveLength(2);
    const fewer = await search.suggest(market, 'Underwood', PIN, () => false);
    expect(fewer?.map((place) => place.street)).toEqual(['12 Example Street']);
    expect(asked).toHaveLength(3);
  });

  it('answers nothing when Mapbox refuses or fails, and logs neither token nor address', async () => {
    answer = () => new Response('Not Authorized', { status: 401 });
    expect(await search.streets(market, '12 Secret Lane')).toBeNull();
    answer = (url) => Promise.reject(new TypeError(`fetch failed ${url.toString()}`));
    expect(await search.streets(market, '12 Secret Lane')).toBeNull();
    answer = () => new Response('<html>', { status: 200 });
    expect(await search.streets(market, '12 Secret Lane')).toBeNull();
    expect(log()).toContain('shipping.address-search.refused');
    expect(log()).toContain('shipping.address-search.failed');
    expect(log()).not.toMatch(/stand-in|Secret|api\.mapbox/);
  });
});
