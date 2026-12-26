// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
vi.mock('./mapbox-map.tsx', () => ({ MapboxMap: () => null }));

import { callApi } from '../api/client.ts';
import type { KpiSelection } from '../dashboard/kpi-range.ts';
import { SellerMapPage } from './seller-map-page.tsx';
import type { Counts, MapCoverage, MapTotals } from './types.ts';
import { worthALook } from './worth.ts';

// The Sales and Coverage views and "Worth a look", on an invented Market with miles.

const call = vi.mocked(callApi);
const ACTIVITY = '0190a000-0000-7000-8000-0000000000aa';
const counts = (over: Partial<Counts> = {}): Counts => ({
  approved: 4,
  selling: 3,
  notSelling: 1,
  waiting: 0,
  suspended: 0,
  orders: 9,
  sellingRateBp: null,
  ...over,
});
const shown = (amountMinor: string) => ({
  status: 'shown',
  gmvWithTax: { amountMinor, currency: 'ZAR' },
});
const hidden = (status: string) => ({ status, gmvWithTax: null });
const base = {
  settings: {
    countryName: 'Zedland',
    regionLabel: 'Province',
    councilLabel: null,
    postcodeLabel: 'Zip code',
    coverage: { unit: 'mi', near: 3, far: 6 },
    mapboxEnabled: false,
  },
  selling: 'known',
  money: { status: 'ok', currency: 'ZAR' },
  total: { counts: counts({ waiting: 2 }), money: shown('800000') },
  notOnMap: { counts: counts({ approved: 1 }), money: shown('200000') },
  otherAreas: null,
  areaPostcodes: null,
  withoutCircle: 0,
  postcodesWithSeller: 2,
  postcodesInScope: 3,
  whyNotSelling: null,
} as const;
const region = (code: string, name: string, money: object, lng: number) => ({
  kind: 'region',
  code,
  name,
  centre: [lng, 10],
  counts: counts(),
  money,
});
const COUNTRY = {
  ...base,
  scope: { level: 'country', region: null, area: null, name: 'Zedland', box: [18, 8, 26, 12] },
  rowKind: 'region',
  rows: [
    region('ZR', 'North', shown('600000'), 19),
    region('ZS', 'South', hidden('merged'), 22),
    region('ZT', 'West', hidden('withheld'), 25),
  ],
  otherAreas: { amountMinor: '200000', currency: 'ZAR' },
  postcodes: [],
} as unknown as MapTotals;
const postcode = (code: string, lng: number, money: object) => ({
  postcode: code,
  council: null,
  centre: [lng, 10],
  counts: counts(),
  money,
});
const AREA = {
  ...base,
  scope: {
    level: 'area',
    region: 'ZR',
    area: 'zed-city',
    name: 'Zed City',
    box: [19.8, 9.8, 20.2, 10.2],
  },
  rowKind: null,
  rows: [],
  postcodes: [postcode('Z1', 19.9, shown('600000')), postcode('Z2', 20.1, shown('0'))],
  areaPostcodes: ['Z1', 'Z2', 'Z3'],
} as unknown as MapTotals;
const COVERAGE: MapCoverage = {
  region: 'ZR',
  area: 'zed-city',
  distances: { unit: 'mi', near: 3, far: 6 },
  bands: { near: 1, between: 0, far: 2 },
  postcodes: [
    { postcode: 'Z1', council: null, distance: 0, band: 'near' },
    { postcode: 'Z2', council: null, distance: 7.4, band: 'far' },
    { postcode: 'Z3', council: null, distance: 31.2, band: 'far' },
  ],
  from: [{ postcode: 'Z1', centre: [19.9, 10] }],
};
type Body = Record<string, unknown>;
let area: MapTotals = AREA;
let coverage: object = COVERAGE;

const square = (lng: number) => ({
  type: 'Polygon',
  coordinates: [
    [
      [lng, 9.9],
      [lng + 0.1, 9.9],
      [lng + 0.1, 10.1],
      [lng, 9.9],
    ],
  ],
});
const FILES: Record<string, object> = {
  '/market-map/ZZ/ZR.json': {
    features: ['Z1', 'Z2', 'Z3', 'Z9'].map((code, at) => ({
      properties: { postcode: code },
      geometry: square(19.8 + at / 10),
    })),
  },
};

const page = (keys: { products?: boolean; money?: boolean } = {}, market = 'ZZ') => (
  <NextIntlClientProvider locale="en-GB" messages={messages}>
    <SellerMapPage
      title="Seller map"
      csrfToken="csrf-1"
      marketId={market}
      mapbox={null}
      regions={[]}
      canSeePostcodes
      canSeeProducts={keys.products ?? true}
      canSeeMoney={keys.money ?? true}
      selection={{ id: '30d' }}
      today="2026-12-26"
      zone="Europe/London"
    />
  </NextIntlClientProvider>
);
const asked = (end: string) =>
  call.mock.calls.filter(([, path]) => path.endsWith(end)).map(([, , body]) => body as Body);
const at = (query: string) =>
  window.history.replaceState(null, '', `/analytics/seller-map?period=30d&${query}`);
const IN_AREA = 'region=ZR&area=zed-city';
const paints = () =>
  [...document.querySelectorAll('path[data-paint]')].map((one) => one.getAttribute('data-paint'));

beforeEach(() => {
  vi.clearAllMocks();
  area = AREA;
  coverage = COVERAGE;
  vi.stubGlobal('fetch', (path: string) =>
    Promise.resolve(
      FILES[path] === undefined
        ? new Response('', { status: 404 })
        : new Response(JSON.stringify(FILES[path])),
    ),
  );
  window.matchMedia = ((query: string) => ({
    matches: query.includes('min-width') || query.includes('reduced-motion'),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
  call.mockImplementation((_method, path, body) => {
    const ok = (value: object) => Promise.resolve({ ok: true, status: 200, body: value } as never);
    if (path.endsWith('/totals')) return ok((body as Body)['area'] === undefined ? COUNTRY : area);
    if (path.endsWith('/coverage')) {
      return 'code' in coverage
        ? Promise.resolve({ ok: false, failure: coverage } as never)
        : ok(coverage);
    }
    if (path.startsWith('catalog/')) {
      return ok({
        items: [{ id: ACTIVITY, code: 'butcher', names: { zz: 'Butcher' } }],
        locales: { default: 'zz' },
      });
    }
    if (path.endsWith('/postcode')) {
      return ok({
        postcode: (body as Body)['postcode'] as string,
        hasShape: true,
        centre: [19.9, 10],
        region: { code: 'ZR', name: 'North' },
        area: { code: 'zed-city', name: 'Zed City' },
        council: null,
        selling: 'known',
        money: { status: 'ok' },
        total: { counts: counts(), money: shown('600000') },
        sellers: [],
        reasonsRead: true,
        page: 1,
        pageSize: 50,
        sellerCount: 0,
      });
    }
    return Promise.resolve({ ok: false, failure: { status: 404, code: 'x' } } as never);
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the Sales view', () => {
  it('paints the postcodes of the area by rounded steps, and says the same in words', async () => {
    at(`${IN_AREA}&view=sales`);
    render(page());
    await waitFor(() => expect(paints()).toEqual(['sales-4', 'sales-none', 'sales-none']));
    const legend = screen.getByRole('list', { name: 'Sales by colour' });
    expect(legend.textContent).toMatch(
      /No sales.*Under ZAR.2,000ZAR.2,000 to ZAR.4,000ZAR.4,000 to ZAR.6,000ZAR.6,000 or more/,
    );
    const card = screen.getByRole('heading', { name: 'Highest sales' }).parentElement!;
    expect(within(card).getAllByRole('row')).toHaveLength(2);
    expect(within(card).getByRole('row', { name: /^Z1/ }).textContent).toMatch(/3.*6,000/);
    expect(within(card).getByRole('link', { name: 'Show all 1' }).getAttribute('href')).toBe(
      '/analytics/seller-map/postcodes?period=30d&tab=sales&region=ZR&area=zed-city',
    );
  });

  it('never follows the business activity, and keeps it for the other views', async () => {
    at(`${IN_AREA}&activity=${ACTIVITY}&view=sales`);
    render(page());
    await screen.findByRole('heading', { name: 'Highest sales' });
    expect(asked('/totals').at(-1)).not.toHaveProperty('activityId');
    expect(asked('/coverage')).toEqual([]);
    const select = await screen.findByRole<HTMLSelectElement>('combobox', {
      name: 'Business activity',
    });
    expect(select.disabled).toBe(true);
    expect(screen.getByText('Sales always count every business activity.')).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: 'Activity' }));
    await waitFor(() => expect(asked('/totals').at(-1)).toHaveProperty('activityId', ACTIVITY));
    expect(window.location.search).toContain(`activity=${ACTIVITY}`);
    expect(window.location.search).not.toContain('view');
  });

  it('never shows an amount that is left out as zero', async () => {
    at('level=country&view=sales');
    render(page());
    const table = await screen.findByRole('table');
    const row = (name: string) => within(table).getByRole('row', { name: new RegExp(`^${name}`) });
    expect(row('South').textContent).toContain('In \u201cOther places\u201d');
    expect(row('West').textContent).toContain('Too few sellers to show');
    expect(row('Other places').textContent).toMatch(/2,000/);
    expect(screen.getByRole('button', { name: 'West: Too few sellers to show' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^West/ }).getAttribute('data-paint')).toBe(
      'unknown',
    );
    expect(within(table).getByRole('link', { name: 'North' }).getAttribute('href')).toContain(
      'view=sales',
    );
  });

  it('comes back to circles when the shapes cannot be read', async () => {
    at(`${IN_AREA}&view=sales`);
    render(page({}, 'ZQ'));
    expect((await screen.findByRole('button', { name: /^Zip code Z1: / })).dataset['paint']).toBe(
      'sales-4',
    );
  });

  it('says the sales could not be loaded, and is not there without its key', async () => {
    at(`${IN_AREA}&view=sales`);
    area = { ...AREA, money: { status: 'error', currency: null } };
    const { unmount } = render(page());
    expect(await screen.findAllByText('The sales could not be loaded.')).toHaveLength(2);
    expect(paints()).toEqual([]);
    unmount();
    render(page({ money: false }));
    await screen.findByRole('heading', { name: 'By zip code' });
    expect(screen.queryByRole('radio', { name: 'Sales' })).toBeNull();
  });
});

describe('the Sales view of an area with councils', () => {
  it('makes its steps of the painted postcodes, and accounts for sellers not on the map', async () => {
    at(`${IN_AREA}&view=sales`);
    area = {
      ...AREA,
      rowKind: 'council',
      rows: [
        {
          kind: 'council',
          code: 'z-1',
          name: 'West Zed',
          centre: [20, 10],
          counts: counts(),
          money: shown('6000000'),
        },
      ],
    };
    render(page());
    await waitFor(() => expect(paints()).toEqual(['sales-4', 'sales-none', 'sales-none']));
    expect(screen.getByText(/^Sellers not on the map: ZAR.2,000/)).toBeTruthy();
  });
});

describe('the Coverage view', () => {
  it('stays when an opened postcode closes, with the activity chosen since', async () => {
    at(IN_AREA);
    render(page());
    fireEvent.click(await screen.findByRole('button', { name: 'Z1' }));
    await screen.findByRole('button', { name: 'Close' });
    fireEvent.click(screen.getByRole('radio', { name: 'Coverage' }));
    fireEvent.change(await screen.findByRole('combobox', { name: 'Business activity' }), {
      target: { value: ACTIVITY },
    });
    const entries = window.history.length;
    fireEvent.click(await screen.findByRole('button', { name: 'Close' }));
    await waitFor(() => expect(window.history.state).toBeNull());
    expect(window.history.length).toBe(entries);
    expect(await screen.findByRole('list', { name: 'Distance by colour' })).toBeTruthy();
    expect(window.location.search).toContain('view=coverage');
    expect(window.location.search).toContain(`activity=${ACTIVITY}`);
  });

  it('shows no circles by status while the distances are on their way or failed', async () => {
    at(`${IN_AREA}&view=coverage`);
    coverage = { status: 503, code: 'x' };
    render(page());
    expect(await screen.findAllByText('The distances could not be loaded.')).toHaveLength(2);
    expect(document.querySelector('[data-circle]')).toBeNull();
    expect(screen.queryByRole('list', { name: 'Sellers by status' })).toBeNull();
  });

  it('shows an activity that nobody has as far everywhere, without a message over the map', async () => {
    at(`${IN_AREA}&activity=${ACTIVITY}&view=coverage`);
    const nobody = counts({ approved: 0, selling: 0, notSelling: 0 });
    area = { ...AREA, total: { ...AREA.total, counts: nobody }, postcodes: [] };
    coverage = {
      ...COVERAGE,
      bands: { near: 0, between: 0, far: 3 },
      postcodes: COVERAGE.postcodes.map((one) => ({ ...one, distance: null, band: 'far' })),
      from: [],
    };
    render(page());
    await waitFor(() => expect(paints()).toEqual(['far', 'far', 'far']));
    expect(screen.queryByText('No sellers match these filters')).toBeNull();
  });

  it('says so when the shapes cannot be read', async () => {
    at(`${IN_AREA}&view=coverage`);
    render(page({}, 'ZQ'));
    expect(await screen.findByText(/^The map could not draw the colours/)).toBeTruthy();
  });

  it('paints the distance to the nearest seller of the activity, as of now', async () => {
    at(`${IN_AREA}&activity=${ACTIVITY}&view=coverage`);
    render(page());
    await waitFor(() => expect(paints()).toEqual(['near', 'far', 'far']));
    expect(asked('/coverage')).toEqual([{ region: 'ZR', area: 'zed-city', activityId: ACTIVITY }]);
    const legend = screen.getByRole('list', { name: 'Distance by colour' });
    expect(legend.textContent).toContain('As of now');
    expect(legend.textContent).toContain('Within 3 mi: 1 zip code');
    expect(legend.textContent).toContain('Over 6 mi: 2');
    expect(document.querySelectorAll('[data-coverage-rings] .seller-map-ring')).toHaveLength(2);
    const card = screen.getByRole('heading', { name: 'Butcher: none within 6 mi' }).parentElement!;
    // The farthest first.
    expect(
      within(card)
        .getAllByRole('row')
        .map((row) => row.textContent),
    ).toEqual(['Zip codeNearest seller (Butcher)', 'Z331 mi', 'Z27.4 mi']);
    expect(within(card).getByRole('link', { name: 'Show all 2' }).getAttribute('href')).toBe(
      `/analytics/seller-map/postcodes?period=30d&tab=far&region=ZR&area=zed-city&activity=${ACTIVITY}`,
    );
    expect(screen.getByText(/not a delivery promise/)).toBeTruthy();
  });

  it('has the period switch off, with the reason', async () => {
    at(`${IN_AREA}&view=coverage`);
    render(page());
    await screen.findByRole('list', { name: 'Distance by colour' });
    const period = screen.getByRole<HTMLFieldSetElement>('group', { name: 'Period' });
    expect(period.disabled).toBe(true);
    const note = document.getElementById(period.getAttribute('aria-describedby')!);
    expect(note?.textContent).toBe('Coverage is as of now, so the period does not apply.');
  });

  it('asks for a service area above one', async () => {
    at('level=country&view=coverage');
    render(page());
    expect(await screen.findByText(/^Coverage is measured inside one service area/)).toBeTruthy();
    // The figures here are of the period, so it can be chosen.
    expect(screen.getByRole<HTMLFieldSetElement>('group', { name: 'Period' }).disabled).toBe(false);
    expect(asked('/coverage')).toEqual([]);
    expect(screen.getByRole('link', { name: 'North' }).getAttribute('href')).toContain(
      'view=coverage',
    );
  });

  it('says the distances could not be loaded, and tries again', async () => {
    at(`${IN_AREA}&view=coverage`);
    coverage = { status: 503, code: 'x' };
    render(page());
    await screen.findAllByText('The distances could not be loaded.');
    coverage = COVERAGE;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('list', { name: 'Distance by colour' })).toBeTruthy();
  });

  it('is not there, and asks nothing, without the key of products', async () => {
    at(`${IN_AREA}&view=coverage`);
    render(page({ products: false }));
    await screen.findByRole('heading', { name: 'By zip code' });
    expect(screen.queryByRole('radio', { name: 'Coverage' })).toBeNull();
    expect(asked('/coverage')).toEqual([]);
  });
});

it('lists what is worth a look, and goes there', async () => {
  at(IN_AREA);
  render(page());
  const card = (await screen.findByRole('heading', { name: 'Worth a look' })).parentElement!;
  await within(card).findByText('2 zip codes have no seller within 6 mi');
  expect(within(card).getByText('2 sellers wait for approval in Zed City')).toBeTruthy();
  expect(within(card).getByRole('link', { name: 'Open the list' }).getAttribute('href')).toBe(
    '/sellers?map=waiting&region=ZR&area=zed-city',
  );
  fireEvent.click(within(card).getByRole('button', { name: 'Open coverage' }));
  expect(await screen.findByRole('list', { name: 'Distance by colour' })).toBeTruthy();
  expect(window.location.search).toContain('view=coverage');
  expect(screen.queryByRole('heading', { name: 'Worth a look' })).toBeNull();
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole('group', { name: 'Map of Zed City' })),
  );
});

it('calls nobody quiet for a period of one day', () => {
  const lines = (period: KpiSelection) =>
    worthALook(
      { ...AREA, postcodes: [{ ...AREA.postcodes![0]!, counts: counts({ notSelling: 4 }) }] },
      null,
      period,
    ).map(({ kind }) => kind);
  expect(lines({ id: '7d' })).toEqual(['quiet', 'waiting']);
  expect(lines({ id: 'today' })).toEqual(['waiting']);
  expect(lines({ id: 'custom', from: '2026-12-26', to: '2026-12-26' })).toEqual(['waiting']);
});
