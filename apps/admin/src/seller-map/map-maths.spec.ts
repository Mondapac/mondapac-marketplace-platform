import { describe, expect, it } from 'vitest';
import {
  joinCircles,
  namesWithRoom,
  radiusOf,
  shares,
  splitView,
  spotsOf,
  type Spot,
} from './circles.ts';
import {
  boxOfView,
  fitBox,
  mainBox,
  MAX_ZOOM,
  panBy,
  project,
  toLngLat,
  toWorld,
  zoomAt,
  type Shape,
} from './geo.ts';
import type { Counts, MapTotals } from './types.ts';

// The sums behind the picture of the seller map, on an invented Market: no real place is in them.

const SIZE = { width: 800, height: 600 };
const counts = (over: Partial<Counts> = {}): Counts => ({
  approved: 3,
  selling: 2,
  notSelling: 1,
  waiting: 0,
  suspended: 0,
  orders: 10,
  sellingRateBp: null,
  ...over,
});
const spot = (code: string, lng: number, lat: number, approved = 3): Spot => ({
  kind: 'postcode',
  code,
  name: code,
  at: toWorld([lng, lat]),
  counts: counts({ approved, selling: approved, notSelling: 0 }),
  outside: false,
});

describe('the projection', () => {
  it('turns a place into the picture and back', () => {
    const [lng, lat] = toLngLat(toWorld([20.5, 10.25]));
    expect(lng).toBeCloseTo(20.5, 9);
    expect(lat).toBeCloseTo(10.25, 9);
    expect(project(toWorld([20, 10]), { centre: [20, 10], zoom: 8 }, SIZE)).toEqual([400, 300]);
  });

  it('keeps the place under the pointer while zooming, and never goes past suburb size', () => {
    const view = { centre: [20, 10] as const, zoom: 8 };
    const place = toWorld([20.6, 10.4]);
    const before = project(place, view, SIZE);
    const [x, y] = project(place, zoomAt(view, 10, before, SIZE), SIZE);
    expect(x).toBeCloseTo(before[0], 6);
    expect(y).toBeCloseTo(before[1], 6);
    expect(zoomAt(view, 22, before, SIZE).zoom).toBe(MAX_ZOOM);
  });

  it('moves with the drag and fits a box inside the picture', () => {
    const view = { centre: [20, 10] as const, zoom: 8 };
    const [x, y] = project(toWorld([20, 10]), panBy(view, 30, -20, SIZE), SIZE);
    expect([Math.round(x), Math.round(y)]).toEqual([430, 280]);
    const seen = boxOfView(fitBox([20, 10, 22, 11], SIZE, 20), SIZE);
    expect(seen[0]).toBeLessThan(20);
    expect(seen[1]).toBeLessThan(10);
    expect(seen[2]).toBeGreaterThan(22);
    expect(seen[3]).toBeGreaterThan(11);
  });

  it('leaves a speck far out at sea out of the box of the land', () => {
    const square = (x: number, y: number, side: number) => [
      [
        [x, y],
        [x + side, y],
        [x + side, y + side],
        [x, y + side],
        [x, y],
      ] as [number, number][],
    ];
    const land: Shape = {
      type: 'MultiPolygon',
      coordinates: [square(20, 10, 4), square(60, 10, 0.1)],
    };
    expect(mainBox([land])).toEqual([20, 10, 24, 14]);
    expect(mainBox([])).toBeNull();
  });
});

describe('the names under the circles', () => {
  const at = (
    key: string,
    x: number,
    y: number,
    radius = 15,
    name: string | null = 'Ten lettrs',
  ) => ({
    key,
    name,
    x,
    y,
    radius,
  });

  it('gives the room to the larger circle, and covers no circle', () => {
    // Both names would stand on one line, 50 px apart.
    expect([...namesWithRoom([at('small', 50, 0, 12), at('large', 0, 0, 20)])]).toEqual(['large']);
    expect(namesWithRoom([at('a', 0, 0), at('b', 200, 0)]).size).toBe(2);
    // A circle without a name of its own stands where the name would be.
    expect(namesWithRoom([at('a', 0, 0), at('joined', 10, 30, 15, null)]).size).toBe(0);
  });
});

describe('the circles', () => {
  const near = [spot('Z1', 20, 10, 9), spot('Z2', 20.05, 10, 1), spot('Z9', 25, 10)];

  it('joins what touches, counts nobody twice and puts the circle nearer the larger one', () => {
    const joined = joinCircles(near, 6, 0);
    expect(joined.map(({ members }) => members.map(({ code }) => code))).toEqual([
      ['Z1', 'Z2'],
      ['Z9'],
    ]);
    expect(joined[0]).toMatchObject({ key: 'postcode:Z1', sellers: 10 });
    expect(toLngLat(joined[0]!.at)[0]).toBeCloseTo(20.005, 6);
    expect(joinCircles(near, 13, 0)).toHaveLength(3);
  });

  it('joins wider for a finger', () => {
    const zoom = 9.2;
    expect(joinCircles(near.slice(0, 2), zoom, 0)).toHaveLength(2);
    expect(joinCircles(near.slice(0, 2), zoom, 22)).toHaveLength(1);
  });

  it('zooms to where a joined circle falls apart, and says when it never does', () => {
    const [both] = joinCircles(near.slice(0, 2), 5, 0);
    const split = splitView(both!, { centre: [20, 10], zoom: 5 }, 0)!;
    expect(split.zoom).toBeGreaterThan(5);
    expect(joinCircles(both!.members, split.zoom, 0)).toHaveLength(2);
    const [same] = joinCircles([spot('Z1', 20, 10), spot('Z2', 20, 10)], 5, 0);
    expect(splitView(same!, { centre: [20, 10], zoom: 5 }, 0)).toBeNull();
  });

  it('has the least and the greatest size', () => {
    expect(radiusOf(1)).toBe(11);
    expect(radiusOf(100_000)).toBe(44);
  });

  it('says "Approved" and never "Not selling" while nobody knows who sells', () => {
    const unknown = counts({ selling: null, notSelling: null });
    expect(shares(unknown, 'before-first-order').map(({ tone }) => tone)).toEqual([
      'approved',
      'waiting',
      'suspended',
    ]);
    expect(shares(counts(), 'known').map(({ tone, count }) => [tone, count])).toEqual([
      ['selling', 2],
      ['not-selling', 1],
      ['waiting', 0],
      ['suspended', 0],
    ]);
  });

  it('counts a seller outside every area once: a region already holds it', () => {
    const totals = {
      scope: { level: 'country', region: null, area: null, name: 'Zedland', box: null },
      rowKind: 'region',
      rows: [{ kind: 'region', code: 'ZR', name: 'North', centre: [20, 10], counts: counts() }],
      postcodes: [{ postcode: 'Z9', centre: [20.1, 10], counts: counts({ approved: 1 }) }],
    } as unknown as MapTotals;
    expect(joinCircles(spotsOf(totals), 3, 0).map(({ sellers }) => sellers)).toEqual([3]);
  });

  it('draws areas with a centre and sellers, and dashes a postcode outside every area', () => {
    const figures = { counts: counts(), money: null };
    const totals = {
      scope: { level: 'country', region: null, area: null, name: 'Zedland', box: null },
      rowKind: 'area',
      rows: [
        { ...figures, kind: 'area', code: 'zed-city', name: null, centre: [20, 10] },
        { ...figures, kind: 'area', code: 'no-centre', name: 'No centre', centre: null },
        { ...figures, kind: 'outside', code: null, name: null, centre: null },
        {
          kind: 'area',
          code: 'nobody',
          name: 'Nobody',
          centre: [21, 10],
          money: null,
          counts: counts({ approved: 0, selling: 0, notSelling: 0 }),
        },
      ],
      postcodes: [{ ...figures, postcode: 'Z9', centre: [25, 10] }],
    } as unknown as MapTotals;
    expect(spotsOf(totals).map(({ code, name, outside }) => [code, name, outside])).toEqual([
      ['zed-city', 'zed-city', false],
      ['Z9', 'Z9', true],
    ]);
  });
});
