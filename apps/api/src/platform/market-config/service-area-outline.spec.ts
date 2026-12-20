import path from 'node:path';
import { parseMarketId, type MarketId } from '@mondapac/shared-kernel';
import { TEST_POSTAL_AREA_DIRS } from '../../../test/support/test-config';
import {
  dissolvePolygons,
  MAX_OUTLINE_POINTS,
  MAX_OUTLINE_POSTAL_AREAS,
  PostalAreaOutlines,
  simplifyPolygons,
} from './service-area-outline';

// The server's outline builder (ADR-0060 decision 6, phase 3): the TypeScript twin of
// scripts/service-areas/boundary-geometry.mjs, on the synthetic ZZ file and the bundled AU file.

const market = (code: string): MarketId => {
  const parsed = parseMarketId(code);
  if (!parsed.ok) throw new Error('bad market');
  return parsed.value;
};
const square = (x: number, y: number): [number, number][][] => [
  [
    [x, y],
    [x + 1, y],
    [x + 1, y + 1],
    [x, y + 1],
    [x, y],
  ],
];

describe('dissolvePolygons', () => {
  it('joins two squares that share a side into one outer ring of six points', () => {
    const [polygon, ...rest] = dissolvePolygons([square(10, 10), square(11, 10)]);
    expect(rest).toEqual([]);
    expect(polygon).toHaveLength(1);
    const ring = polygon![0]!;
    expect(ring).toHaveLength(7);
    expect(ring[0]).toEqual(ring[ring.length - 1]);
  });

  it('keeps squares that do not touch apart and finds a hole inside a ring of squares', () => {
    expect(dissolvePolygons([square(0, 0), square(5, 5)])).toHaveLength(2);
    const frame = [];
    for (let x = 0; x < 3; x++)
      for (let y = 0; y < 3; y++) if (x !== 1 || y !== 1) frame.push(square(x, y));
    const [polygon, ...rest] = dissolvePolygons(frame);
    expect(rest).toEqual([]);
    expect(polygon).toHaveLength(2);
  });

  it('drops slivers smaller than about 1 km² when simplifying', () => {
    const tiny: [number, number][][] = [
      [
        [0, 0],
        [0.001, 0],
        [0.001, 0.001],
        [0, 0.001],
        [0, 0],
      ],
    ];
    expect(simplifyPolygons([tiny])).toEqual([]);
    expect(simplifyPolygons([square(0, 0)])).toHaveLength(1);
  });
});

describe('PostalAreaOutlines', () => {
  const outlines = new PostalAreaOutlines(TEST_POSTAL_AREA_DIRS);

  it('builds the ZZ outline of a range and credits the file', () => {
    const built = outlines.build(market('ZZ'), ['3000001-3000003']);
    expect(built).toEqual({
      boundary: { type: 'MultiPolygon', coordinates: [expect.any(Array) as unknown[]] },
      source: { name: 'Synthetic test postal areas', licence: 'CC0', attribution: 'Test data' },
      postalAreas: 3,
      points: expect.any(Number) as number,
    });
  });

  it('answers no postal area for postcodes the file does not hold', () => {
    expect(outlines.build(market('ZZ'), ['4000000'])).toEqual(
      expect.objectContaining({
        postalAreas: 0,
        boundary: { type: 'MultiPolygon', coordinates: [] },
      }) as unknown,
    );
  });

  it('answers null for a Market without a file', () => {
    expect(
      new PostalAreaOutlines([path.join(__dirname, 'no-such-dir')]).build(market('ZZ'), ['1']),
    ).toBeNull();
  });

  it('builds Greater Brisbane from the bundled AU file under the map cap', () => {
    const built = outlines.build(market('AU'), [
      '4000-4179',
      '4205-4207',
      '4300-4306',
      '4500-4521',
    ]);
    expect(built?.postalAreas).toBeGreaterThan(100);
    expect(built?.points).toBeGreaterThan(100);
    expect(built?.points).toBeLessThanOrEqual(MAX_OUTLINE_POINTS);
    expect(built?.source.attribution).toBe(
      'Based on Australian Bureau of Statistics data, CC BY 4.0, simplified',
    );
  });

  it('answers a whole-country list as too large from a count, without dissolving', () => {
    const built = outlines.build(market('AU'), ['0000-9999']);
    expect(built?.postalAreas).toBeGreaterThan(MAX_OUTLINE_POSTAL_AREAS);
    expect(built?.boundary.coordinates).toEqual([]);
    expect(built?.points).toBeGreaterThan(MAX_OUTLINE_POINTS);
  });

  it('answers the same list again from memory, and keeps a missing file as none', () => {
    const fresh = new PostalAreaOutlines(TEST_POSTAL_AREA_DIRS);
    const first = fresh.build(market('ZZ'), ['1000001-1000002']);
    expect(fresh.build(market('ZZ'), ['1000001-1000002'])).toBe(first);
    expect(fresh.build(market('ZZ'), ['3000001'])).not.toBe(first);
    const none = new PostalAreaOutlines([path.join(__dirname, 'no-such-dir')], 10);
    expect(none.build(market('ZZ'), ['1'])).toBeNull();
    expect(none.build(market('ZZ'), ['2'])).toBeNull();
  });
});
