import { describe, expect, it } from 'vitest';
import { mapFiltersFromAddress } from '../sellers/seller-map-filters.ts';
import { COUNTRY, fittingPlace, mapAddressOf, mapHref, sellersHref } from './place.ts';
import type { MapTotals } from './types.ts';

const ACTIVITY = '0190a000-0000-7000-8000-0000000000aa';
const zed = { region: 'ZR', area: 'zed-city' };

describe('the address of the seller map', () => {
  it('keeps the level, the period and the activity, and reads them back', () => {
    const range = { id: 'custom', from: '2026-12-01', to: '2026-12-24' } as const;
    const href = mapHref(zed, ACTIVITY, range);
    expect(href).toBe(
      `/analytics/seller-map?period=custom&from=2026-12-01&to=2026-12-24&region=ZR&area=zed-city&activity=${ACTIVITY}`,
    );
    const back = mapAddressOf(new URL(href, 'http://panel.test').searchParams);
    expect(back).toEqual({ place: zed, activityId: ACTIVITY, view: 'activity' });
  });

  it('keeps the view, and leaves out the first one', () => {
    const href = mapHref(zed, null, { id: '7d' }, 'coverage');
    expect(href).toContain('view=coverage');
    expect(mapAddressOf(new URL(href, 'http://panel.test').searchParams).view).toBe('coverage');
    expect(mapHref(zed, null, { id: '7d' }, 'activity')).not.toContain('view');
  });

  it('tells the country from no level at all', () => {
    const read = (href: string) => mapAddressOf(new URL(href, 'http://panel.test').searchParams);
    expect(read(mapHref(COUNTRY, null, { id: '30d' })).place).toEqual(COUNTRY);
    expect(read(mapHref(null, null, { id: '30d' })).place).toBeNull();
  });

  it('leaves out what it does not know, a postcode too', () => {
    const params = new URLSearchParams({
      region: '<b>',
      area: '../x',
      activity: '1',
      postcode: 'Z1',
      view: 'profit',
    });
    expect(mapAddressOf(params)).toEqual({ place: null, activityId: null, view: 'activity' });
  });
});

describe('the level a page without one opens at', () => {
  const totals = (kind: string, sellers: Record<string, number>, region: string | null = null) =>
    ({
      scope: { level: 'country', region },
      rows: Object.entries(sellers).map(([code, waiting]) => ({
        kind,
        code: code === '-' ? null : code,
        counts: { approved: 0, waiting, suspended: 0 },
      })),
    }) as unknown as MapTotals;

  it('goes down to the only region or area with sellers', () => {
    expect(fittingPlace(totals('region', { ZR: 2, ZS: 0 }))).toEqual({ region: 'ZR', area: null });
    expect(fittingPlace(totals('area', { 'zed-city': 1 }, 'ZR'))).toEqual(zed);
  });
  it('stays with two, with none, and with sellers outside every area', () => {
    expect(fittingPlace(totals('region', { ZR: 2, ZS: 1 }))).toBeNull();
    expect(fittingPlace(totals('region', { ZR: 0 }))).toBeNull();
    expect(fittingPlace(totals('outside', { '-': 1 }))).toBeNull();
  });
});

describe('a link to the Sellers list', () => {
  const read = (href: string) =>
    mapFiltersFromAddress(Object.fromEntries(new URL(href, 'http://panel.test').searchParams));

  it('opens the sellers behind a reason, in the same days and place', () => {
    const href = sellersHref({ status: 'not-selling', reason: 'paused' }, zed, null, { id: '7d' });
    expect(read(href)).toEqual({
      mapStatus: 'not-selling',
      reason: 'paused',
      region: 'ZR',
      areaCode: 'zed-city',
      period: '7d',
    });
  });
  it('has no days beside a status of now', () => {
    const href = sellersHref({ status: 'waiting' }, COUNTRY, ACTIVITY, { id: '7d' });
    expect(href).toBe(`/sellers?map=waiting&activity=${ACTIVITY}`);
  });
});
