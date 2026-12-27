import type { GeoPoint } from '../application/ports/address-search';
import {
  forwardUrl,
  isPostcodeQuery,
  keepUrl,
  localityOf,
  localityUrl,
  placeOfFeature,
  placesOf,
  placesWithPostcodes,
  postcodeOf,
  postcodeUrl,
  reverseUrl,
  streetUrl,
} from './mapbox-geocoding';

const TOKEN = 'pk.test-token-not-real-0123456789';

/** A Mapbox Geocoding v6 locality (suburb) feature: no postcode of its own. */
function locality(name: string, lng: number, lat: number) {
  return {
    type: 'Feature',
    properties: {
      mapbox_id: `loc-${name}`,
      feature_type: 'locality',
      name,
      coordinates: { longitude: lng, latitude: lat },
      context: { place: { name: 'Brisbane' }, region: { name: 'Queensland', region_code: 'QLD' } },
    },
  };
}

/** A Mapbox Geocoding v6 address feature, shaped like the API's answer. */
function feature(
  id: string,
  street: string,
  suburb: string,
  postcode: string,
  lng = 153.03,
  lat = -27.4,
) {
  return {
    type: 'Feature',
    properties: {
      mapbox_id: id,
      feature_type: 'address',
      name: street,
      coordinates: { longitude: lng, latitude: lat },
      context: {
        locality: { name: suburb },
        place: { name: 'Brisbane' },
        postcode: { name: postcode },
        region: { name: 'Queensland', region_code: 'QLD' },
        country: { country_code: 'AU' },
      },
    },
  };
}

describe('Mapbox requests and answers', () => {
  it('searches street addresses and suburbs in the Market country only', () => {
    const url = new URL(forwardUrl(TOKEN, 'nz', '12 Example St'));
    expect(url.origin + url.pathname).toBe('https://api.mapbox.com/search/geocode/v6/forward');
    expect(url.searchParams.get('q')).toBe('12 Example St');
    expect(url.searchParams.get('country')).toBe('nz');
    expect(url.searchParams.get('types')).toBe('address,locality');
    expect(url.searchParams.get('autocomplete')).toBe('true');
    expect(url.searchParams.has('proximity')).toBe(false);
  });

  it('searches postcodes when only 3 or 4 digits are typed', async () => {
    expect(['4116', ' 411 '].map(isPostcodeQuery)).toEqual([true, true]);
    expect(['41', '41160', '4116 St', '12 Main'].map(isPostcodeQuery)).toEqual([
      false,
      false,
      false,
      false,
    ]);
    expect(new URL(forwardUrl(TOKEN, 'au', '4116')).searchParams.get('types')).toBe('postcode');
    expect(new URL(forwardUrl(TOKEN, 'au', 'Kedron')).searchParams.get('types')).toBe(
      'address,locality',
    );
    const url = new URL(localityUrl(TOKEN, 'au', { lat: -27.6, lng: 153.1 }));
    expect(url.pathname).toBe('/search/geocode/v6/reverse');
    expect(url.searchParams.get('types')).toBe('locality');
    expect(
      localityOf({ features: [{ properties: { feature_type: 'locality', name: 'Calamvale' } }] }),
    ).toBe('Calamvale');
    expect(localityOf({ features: [] })).toBe('');
    const postcode = {
      type: 'Feature',
      properties: {
        mapbox_id: 'pc-4116',
        feature_type: 'postcode',
        name: '4116',
        coordinates: { longitude: 153.04, latitude: -27.62 },
        context: { region: { name: 'Queensland', region_code: 'QLD' } },
      },
    };
    const places = await placesWithPostcodes(
      { features: [postcode] },
      () => Promise.resolve(''),
      () => Promise.resolve('Calamvale'),
    );
    expect(places.map((p) => `${p.suburb}|${p.postcode}|${p.id}|${p.street}`)).toEqual([
      'Calamvale|4116|4116:Calamvale|',
    ]);
    // No suburb found for the postcode: left out.
    expect(await placesWithPostcodes({ features: [postcode] }, () => Promise.resolve(''))).toEqual(
      [],
    );
  });

  it('ranks towards the pin when one is given', () => {
    const url = new URL(
      forwardUrl(TOKEN, 'au', '100 Queen St', { lat: -27.46981, lng: 153.02512 }),
    );
    expect(url.searchParams.get('proximity')).toBe('153.03,-27.47');
  });

  it('finds the postcode of a suburb at its centre', async () => {
    const url = new URL(postcodeUrl(TOKEN, 'au', { lat: -27.5424, lng: 153.0727 }));
    expect(url.pathname).toBe('/search/geocode/v6/reverse');
    expect(url.searchParams.get('types')).toBe('postcode');
    expect(
      postcodeOf({ features: [{ properties: { feature_type: 'postcode', name: '4122' } }] }),
    ).toBe('4122');
    expect(postcodeOf({ features: [{ properties: { feature_type: 'place', name: 'x' } }] })).toBe(
      '',
    );
    expect(postcodeOf(null)).toBe('');
    const asked: GeoPoint[] = [];
    const places = await placesWithPostcodes(
      {
        features: [
          locality('Mount Gravatt', 153.0727, -27.5424),
          feature('m1', '1 Logan Rd', 'Mount Gravatt', '4122'),
          locality('Mount Gravatt East', 153.0839, -27.5328),
          locality('Upper Mount Gravatt', 153.08, -27.55),
        ],
      },
      (point) => {
        asked.push(point);
        return Promise.resolve(point.lng === 153.0839 ? '' : '4122');
      },
    );
    // At most two suburbs are looked up; one without a postcode is left out.
    expect(asked).toHaveLength(2);
    // Suburbs first, then streets.
    expect(places.map((p) => `${p.street}|${p.suburb}|${p.postcode}|${p.id}`)).toEqual([
      '|Mount Gravatt|4122|4122:Mount Gravatt',
      '1 Logan Rd|Mount Gravatt|4122|m1',
    ]);
    const reordered = await placesWithPostcodes(
      {
        features: [
          feature('m1', '1 Logan Rd', 'Mount Gravatt', '4122'),
          locality('Kedron', 153.03, -27.4),
        ],
      },
      () => Promise.resolve('4031'),
    );
    expect(reordered.map((p) => p.suburb + (p.street ? ' street' : ''))).toEqual([
      'Kedron',
      'Mount Gravatt street',
    ]);
  });

  it('reverse geocodes a point to one address', () => {
    const url = new URL(reverseUrl(TOKEN, 'au', { lat: -27.4, lng: 153.03 }));
    expect(url.pathname).toBe('/search/geocode/v6/reverse');
    expect(url.searchParams.get('latitude')).toBe('-27.400000');
    expect(url.searchParams.get('longitude')).toBe('153.030000');
    expect(url.searchParams.get('limit')).toBe('1');
  });

  it('turns a feature into a place with suburb, region and postcode', () => {
    expect(placeOfFeature(feature('m1', '12 Example Street', 'Kedron', '4031'))).toEqual({
      id: 'm1',
      street: '12 Example Street',
      suburb: 'Kedron',
      region: 'QLD',
      postcode: '4031',
      point: { lat: -27.4, lng: 153.03 },
    });
  });

  it('drops features without a suburb, postcode or position, and duplicates', () => {
    const noPostcode = feature('m2', '1 A St', 'Kedron', '');
    const noPoint = {
      properties: { ...feature('m3', '1 A St', 'Kedron', '4031').properties, coordinates: {} },
    };
    const body = {
      features: [
        feature('m1', '1 A St', 'Kedron', '4031'),
        noPostcode,
        noPoint,
        feature('m1', '1 A St', 'Kedron', '4031'),
        null,
        'x',
      ],
    };
    expect(placesOf(body).map((p) => p.id)).toEqual(['m1']);
    expect(placesOf(null)).toEqual([]);
    expect(placesOf({ features: 'no' })).toEqual([]);
  });

  it('searches streets alone for a seller', () => {
    const url = new URL(streetUrl(TOKEN, 'nz', '12 Example St'));
    expect(url.searchParams.get('types')).toBe('address');
    expect(url.searchParams.get('country')).toBe('nz');
    expect(url.searchParams.has('permanent')).toBe(false);
  });

  it('builds a permanent forward request for one street address', () => {
    const url = new URL(keepUrl(TOKEN, 'nz', '1 Queen Street, Auckland 1010'));
    expect(url.searchParams.get('permanent')).toBe('true');
    expect(url.searchParams.get('autocomplete')).toBe('false');
    expect(url.searchParams.get('limit')).toBe('1');
    expect(url.searchParams.get('country')).toBe('nz');
  });
});
