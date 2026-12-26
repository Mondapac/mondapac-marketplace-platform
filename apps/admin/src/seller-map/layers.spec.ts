import { describe, expect, it } from 'vitest';
import { distanceText } from './distance.ts';
import { scaleAt } from './geo.ts';
import { groundPixels, salesStep, salesTone } from './layers.ts';
import type { Counts, MapCoverage, MapTotals } from './types.ts';
import { worthALook } from './worth.ts';

describe('the steps of the Sales view', () => {
  it('are round, and the largest amount is always in the darkest', () => {
    expect(salesStep([2_150_000, 1_000])).toBe(500_000);
    for (const most of [1, 2, 7, 99, 300, 1_499, 60_000, 123_456_789]) {
      const step = salesStep([most])!;
      expect(String(step)).toMatch(/^[125]0*$/);
      // Three minor units are the least that has four steps.
      if (most >= 3) expect(salesTone(most, step)).toBe('sales-4');
    }
  });

  it('tell nothing sold from an amount that is not shown', () => {
    expect(salesStep([0, 0])).toBeNull();
    expect(salesTone(0, 100)).toBe('sales-none');
    expect(salesTone(null, 100)).toBe('unknown');
    expect([1, 100, 200, 300, 9_000].map((amount) => salesTone(amount, 100))).toEqual([
      'sales-1',
      'sales-2',
      'sales-3',
      'sales-4',
      'sales-4',
    ]);
  });
});

it('draws a distance as long as the map is there', () => {
  // A full turn of the equator is the whole width of the world.
  expect(groundPixels(40_030.23, 'km', [0, 0], 3)).toBeCloseTo(scaleAt(3));
  expect(groundPixels(10, 'km', [0, 60], 8)).toBeCloseTo(2 * groundPixels(10, 'km', [0, 0], 8));
  expect(groundPixels(5, 'mi', [0, 0], 8)).toBeCloseTo(groundPixels(8.0467, 'km', [0, 0], 8), 1);
});

it('writes a distance with a decimal only while it says something', () => {
  expect(distanceText(5.4, 'km', 'en-AU')).toBe('5.4 km');
  expect(distanceText(88.4, 'km', 'en-AU')).toBe('88 km');
  expect(distanceText(5, 'mi', 'en-US')).toBe('5 mi');
});

describe('Worth a look', () => {
  const counts = (notSelling: number | null, waiting = 0) =>
    ({ approved: 9, notSelling, waiting, suspended: 0 }) as Counts;
  const totals = (over: object): MapTotals =>
    ({
      selling: 'known',
      scope: { level: 'region', region: 'ZR', area: null },
      rowKind: 'area',
      rows: [
        { kind: 'area', code: 'a', name: 'A', centre: null, counts: counts(3) },
        { kind: 'area', code: 'b', name: 'B', centre: null, counts: counts(5) },
        { kind: 'outside', code: null, name: null, centre: null, counts: counts(9) },
      ],
      postcodes: null,
      total: { counts: counts(17, 4) },
      ...over,
    }) as unknown as MapTotals;
  const coverage = { bands: { near: 1, between: 0, far: 6 } } as MapCoverage;
  const kinds = (...args: Parameters<typeof worthALook>) =>
    worthALook(...args).map(({ kind }) => kind);

  it('has at most three lines, the place with the most quiet sellers first', () => {
    expect(worthALook(totals({}), coverage, { id: '30d' })).toEqual([
      { kind: 'quiet', count: 5, name: 'B', target: { place: { region: 'ZR', area: 'b' } } },
      { kind: 'far', count: 6 },
      { kind: 'waiting', count: 4 },
    ]);
  });

  it('names a postcode where there are no councils, and only from three quiet sellers', () => {
    const area = (quiet: number) =>
      totals({ rowKind: null, rows: [], postcodes: [{ postcode: 'Z1', counts: counts(quiet) }] });
    expect(worthALook(area(3), null, { id: '30d' })[0]).toMatchObject({
      target: { postcode: 'Z1' },
    });
    expect(kinds(area(2), null, { id: '30d' })).toEqual(['waiting']);
  });

  it('calls nobody quiet for one day, before the first order, or when it is not known', () => {
    expect(kinds(totals({}), null, { id: 'today' })).toEqual(['waiting']);
    for (const selling of ['before-first-order', 'error', 'hidden']) {
      expect(kinds(totals({ selling }), null, { id: '30d' })).toEqual(['waiting']);
    }
  });

  it('is empty when there is nothing', () => {
    const none = totals({ rows: [], total: { counts: counts(0) } });
    const near = { bands: { near: 1, between: 2, far: 0 } } as MapCoverage;
    expect(worthALook(none, near, { id: '30d' })).toEqual([]);
  });
});
