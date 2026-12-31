// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
// Mapbox itself needs WebGL; what the page does without it is tested here.
vi.mock('./mapbox-map.tsx', () => ({
  MapboxMap: ({ onFail }: { readonly onFail: () => void }) => (
    <button type="button" onClick={onFail}>
      street map
    </button>
  ),
}));

import { callApi } from '../api/client.ts';
import type { KpiSelection } from '../dashboard/kpi-range.ts';
import { takePostcode } from '../sellers/seller-map-filters.ts';
import type { SellerMapConfig } from '../server/seller-map-config.ts';
import { SellerMapPage } from './seller-map-page.tsx';
import type { Counts, MapTotals, OpenedPostcode } from './types.ts';

// The seller map page on an invented Market: two regions, one service area, postcodes with letters.

const call = vi.mocked(callApi);
const counts = (over: Partial<Counts> = {}): Counts => ({
  approved: 4,
  selling: 3,
  notSelling: 1,
  waiting: 1,
  suspended: 0,
  orders: 9,
  sellingRateBp: null,
  ...over,
});
const NOBODY = counts({ approved: 0, selling: 0, notSelling: 0, waiting: 0, orders: 0 });
const WHY = { status: 'ok', noProduct: 0, noOrder: 1, paused: 0, recent: 0, unknown: 0 } as const;
const base = {
  settings: {
    countryName: 'Zedland',
    regionLabel: 'Province',
    councilLabel: null,
    postcodeLabel: 'Zip code',
    coverage: { unit: 'mi', near: 3, far: 6 },
    mapboxEnabled: true,
  },
  selling: 'known',
  money: null,
  total: { counts: counts(), money: null },
  otherAreas: null,
  areaPostcodes: null,
  notOnMap: { counts: counts({ approved: 0 }), money: null },
  withoutCircle: 0,
  postcodesWithSeller: 2,
  postcodesInScope: 7,
  whyNotSelling: WHY,
} as const;
const row = (
  kind: 'region' | 'area' | 'council',
  code: string,
  name: string,
  of: Counts,
  lng = 20,
) => ({
  kind,
  code,
  name,
  centre: [lng, 10] as const,
  counts: of,
  money: null,
});
const COUNTRY: MapTotals = {
  ...base,
  scope: { level: 'country', region: null, area: null, name: 'Zedland', box: [18, 8, 26, 12] },
  rowKind: 'region',
  rows: [row('region', 'ZR', 'North', counts()), row('region', 'ZS', 'South', NOBODY, 24)],
  postcodes: [],
};
const REGION: MapTotals = {
  ...base,
  scope: { level: 'region', region: 'ZR', area: null, name: 'North', box: [18, 8, 22, 12] },
  rowKind: 'area',
  rows: [row('area', 'zed-city', 'Zed City', counts())],
  postcodes: [],
};
const AREA: MapTotals = {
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
  postcodes: [
    {
      postcode: 'Z1A',
      council: null,
      centre: [19.9, 10],
      counts: counts({ approved: 3, waiting: 0 }),
      money: null,
    },
    {
      postcode: 'Z2B',
      council: null,
      centre: [20.1, 10],
      counts: counts({ approved: 1, selling: 0, notSelling: 1, orders: 0 }),
      money: null,
    },
  ],
};
const OPENED: OpenedPostcode = {
  postcode: 'Z1A',
  hasShape: true,
  centre: [19.9, 10],
  region: { code: 'ZR', name: 'North' },
  area: { code: 'zed-city', name: 'Zed City' },
  council: null,
  selling: 'known',
  money: null,
  total: { counts: counts({ approved: 3, waiting: 0 }), money: null },
  sellers: [
    {
      sellerId: 's-1',
      storeName: 'Corner store',
      status: 'selling',
      since: '2026-10-01T00:00:00.000Z',
      mainActivityId: 'a-1',
      orders: 9,
      reason: null,
      pausedUntil: null,
      pausedZone: null,
    },
    {
      sellerId: 's-2',
      storeName: null,
      status: 'not-selling',
      since: '2026-10-01T00:00:00.000Z',
      mainActivityId: null,
      orders: 0,
      reason: 'paused',
      // Already 2 January in the store's zone, still 1 January in the reader's.
      pausedUntil: '2027-01-01T20:00:00.000Z',
      pausedZone: 'Pacific/Auckland',
    },
  ],
  reasonsRead: true,
  page: 1,
  pageSize: 50,
  sellerCount: 2,
};
/** What the API answers for a well-formed postcode that is nowhere: 200, without shape or sellers. */
const NOWHERE: OpenedPostcode = {
  ...OPENED,
  postcode: 'SHOP786',
  hasShape: false,
  centre: null,
  region: null,
  area: null,
  total: { counts: NOBODY, money: null },
  sellers: [],
  sellerCount: 0,
};
type Body = Record<string, unknown>;
type Failure = { status: number; code: string; details?: object };

const levelOf = (body: Body): MapTotals =>
  body['area'] !== undefined ? AREA : body['region'] !== undefined ? REGION : COUNTRY;

function serve({
  totals = levelOf,
  postcode = () => OPENED,
  stores = [],
}: {
  totals?: (body: Body) => MapTotals | Failure;
  postcode?: (body: Body) => OpenedPostcode | Failure;
  stores?: readonly object[];
} = {}) {
  call.mockImplementation((_method, path, body) => {
    const answer = (value: object) =>
      Promise.resolve(
        ('code' in value
          ? { ok: false, failure: value }
          : { ok: true, status: 200, body: value }) as never,
      );
    if (path.endsWith('/totals')) return answer(totals(body as Body));
    if (path.endsWith('/postcode')) return answer(postcode(body as Body));
    if (path.endsWith('sellers/list')) return answer({ items: stores, total: stores.length });
    if (path.startsWith('catalog/')) {
      return answer({
        items: [{ id: 'a-1', code: 'bakery', names: { zz: 'Bakery' } }],
        locales: { default: 'zz' },
      });
    }
    return answer({ status: 404, code: 'x' });
  });
}
const asked = (end: string) =>
  call.mock.calls.filter(([, path]) => path.endsWith(end)).map(([, , body]) => body as Body);

function page(
  selection: KpiSelection = { id: '30d' },
  canSeePostcodes = true,
  mapbox: SellerMapConfig | null = null,
) {
  return (
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <SellerMapPage
        title="Seller map"
        csrfToken="csrf-1"
        marketId="ZZ"
        mapbox={mapbox}
        regions={[{ code: 'ZR', name: 'North' }]}
        canSeePostcodes={canSeePostcodes}
        canSeeProducts={false}
        canSeeMoney={false}
        selection={selection}
        today="2026-12-26"
        zone="Europe/London"
      />
    </NextIntlClientProvider>
  );
}
let desktop = true;
const at = (address: string) => window.history.replaceState(null, '', address);
const AREA_ADDRESS = '/analytics/seller-map?period=30d&region=ZR&area=zed-city';
const circle = (name: RegExp) => screen.findByRole('button', { name });

beforeEach(() => {
  vi.clearAllMocks();
  window.sessionStorage.clear();
  at('/analytics/seller-map');
  // No map files in this Market: the picture has circles only, the page works all the same.
  vi.stubGlobal('fetch', () => Promise.resolve(new Response('', { status: 404 })));
  window.matchMedia = ((query: string) => ({
    matches: (desktop && query.includes('min-width')) || query.includes('reduced-motion'),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
  desktop = true;
  serve();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the levels of the seller map', () => {
  it('opens at the only place with sellers, and says so in the address', async () => {
    render(page());
    await circle(/Zip code Z1A: 3 sellers/);
    expect(asked('/totals')).toEqual([
      { period: '30d' },
      { period: '30d', region: 'ZR' },
      { period: '30d', region: 'ZR', area: 'zed-city' },
    ]);
    expect(window.location.search).toBe('?period=30d&region=ZR&area=zed-city');
  });

  it('keeps the level of a link, goes down by a circle and up by Back', async () => {
    at('/analytics/seller-map?period=30d&level=country');
    render(page());
    fireEvent.click(await circle(/^North: 5 sellers\. Selling 3, Not selling 1, Waiting/));
    await circle(/^Zed City/);
    expect(window.location.search).toBe('?period=30d&region=ZR');
    expect(await screen.findByText('Showing North: 5 sellers')).toBeTruthy();
    act(() => window.history.back());
    await circle(/^North/);
    expect(window.location.search).toContain('level=country');
  });

  it('goes to a place by the breadcrumb and by a row of the table', async () => {
    at(AREA_ADDRESS);
    render(page());
    const trail = await screen.findByRole('navigation', { name: 'Map level' });
    fireEvent.click(within(trail).getByRole('link', { name: 'Zedland' }));
    const table = (await screen.findByRole('heading', { name: 'By province' })).parentElement!;
    // A place without sellers is in the table, in words.
    expect(within(table).getByRole('row', { name: /South/ }).textContent).toBe('South0None');
    fireEvent.click(within(table).getByRole('link', { name: 'South' }));
    expect(window.location.search).toBe('?period=30d&region=ZS');
  });

  it('stays in the service area when the circle of a council is pressed', async () => {
    at(AREA_ADDRESS);
    serve({
      totals: () => ({
        ...AREA,
        rowKind: 'council',
        rows: [
          row('council', 'z-1', 'West Zed', counts(), 19.9),
          row('council', 'z-2', 'East Zed', counts(), 20.1),
        ],
        // A viewer who may not see a postcode gets the councils on the map.
        postcodes: null,
      }),
    });
    render(page({ id: '30d' }, false));
    const placed = async () => (await circle(/^West Zed: 5 sellers/)).style.transform;
    const before = await placed();
    fireEvent.click(await circle(/^West Zed: 5 sellers/));
    // It moves to the middle, with the focus; the level, its answer and the address stay.
    await waitFor(async () => expect(await placed()).not.toBe(before));
    expect((document.activeElement as HTMLElement).dataset['circle']).toBe('z-1');
    expect(asked('/totals')).toEqual([{ period: '30d', region: 'ZR', area: 'zed-city' }]);
    expect(window.location.pathname + window.location.search).toBe(AREA_ADDRESS);
  });

  it('shows the country for a link to a place that is gone', async () => {
    at('/analytics/seller-map?period=30d&region=XX');
    serve({
      totals: (body) =>
        body['region'] === 'XX'
          ? {
              status: 400,
              code: 'validation.failed',
              details: { fields: [{ path: 'region', code: 'value' }] },
            }
          : levelOf(body),
    });
    render(page());
    await circle(/^North/);
    expect(window.location.search).toBe('?period=30d&level=country');
  });
});

describe('an opened postcode', () => {
  // A day names its year only when that is not the store's year of today: the clock decides it.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-26T00:00:00.000Z') });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('is never in the address or the history, and Escape gives the focus back', async () => {
    at(AREA_ADDRESS);
    render(page());
    fireEvent.click(await circle(/Zip code Z1A/));
    const heading = await screen.findByRole('heading', { name: 'Zip code Z1A' });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(asked('/postcode')).toEqual([{ postcode: 'Z1A', period: '30d', page: 1 }]);
    expect(window.location.href + JSON.stringify(window.history.state)).not.toContain('Z1A');
    expect(screen.getByText('Selling · Bakery · 9 orders')).toBeTruthy();
    expect(screen.getByText('Not selling · Paused by the store until 2 Jan 2027')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Corner store' }).getAttribute('href')).toBe(
      '/sellers/s-1',
    );
    fireEvent.keyDown(heading, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('heading', { name: /Z1A/ })).toBeNull());
    await waitFor(() =>
      expect((document.activeElement as HTMLElement).dataset['circle']).toContain('Z1A'),
    );
  });

  it('leaves the year out as soon as it is the year of today in the zone of the store', async () => {
    // One hour into 2027 in Auckland, still 2026 for the reader.
    vi.setSystemTime(new Date('2026-12-31T12:00:00.000Z'));
    at(AREA_ADDRESS);
    render(page());
    fireEvent.click(await circle(/Zip code Z1A/));
    expect(await screen.findByText('Not selling · Paused by the store until 2 Jan')).toBeTruthy();
  });

  it('goes to the Sellers list through this tab, not through a link', async () => {
    at(AREA_ADDRESS);
    render(page());
    fireEvent.click(await circle(/Zip code Z1A/));
    const open = await screen.findByRole('button', { name: 'Open these 2 in Sellers' });
    fireEvent.click(open);
    expect(takePostcode()).toBe('Z1A');
  });

  it('is read again for another period, and never shows figures of the old one', async () => {
    at(AREA_ADDRESS);
    const { rerender } = render(page());
    fireEvent.click(await circle(/Zip code Z1A/));
    await screen.findByRole('heading', { name: 'Zip code Z1A' });
    serve({ postcode: () => ({ status: 500, code: 'x' }) });
    rerender(page({ id: '7d' }));
    await waitFor(() => expect(screen.queryByRole('heading', { name: /Z1A/ })).toBeNull());
    expect(asked('/postcode').at(-1)).toEqual({ postcode: 'Z1A', period: '7d', page: 1 });
  });
});

describe('an opened postcode while its filters change', () => {
  /** Answers a postcode only when told to, in the order asked. */
  function hold() {
    const waiting: (() => void)[] = [];
    const usual = call.getMockImplementation()!;
    call.mockImplementation((method, path, body, ...rest) =>
      path.endsWith('/postcode')
        ? new Promise((resolve) => {
            waiting.push(() => void usual(method, path, body, ...rest).then(resolve));
          })
        : usual(method, path, body, ...rest),
    );
    return async () => {
      await waitFor(() => expect(waiting.length).toBeGreaterThan(0));
      await act(async () => {
        waiting.shift()!();
        await Promise.resolve();
      });
    };
  }

  it('asks again when the period changed before the answer came', async () => {
    at(AREA_ADDRESS);
    const { rerender } = render(page());
    const pressed = await circle(/Zip code Z1A/);
    const answer = hold();
    fireEvent.click(pressed);
    rerender(page({ id: '7d' }));
    await answer();
    expect(screen.queryByRole('heading', { name: 'Zip code Z1A' })).toBeNull();
    await answer();
    await screen.findByRole('heading', { name: 'Zip code Z1A' });
    expect(asked('/postcode').map(({ period }) => period)).toEqual(['30d', '7d']);
    expect(window.location.search).toContain('period=7d');
  });

  it('comes back by Back with the activity it had', async () => {
    at(AREA_ADDRESS);
    render(page());
    fireEvent.click(await circle(/Zip code Z1A/));
    await screen.findByRole('heading', { name: 'Zip code Z1A' });
    fireEvent.click(screen.getByRole('link', { name: 'North' }));
    await circle(/^Zed City/);
    fireEvent.change(screen.getByRole('combobox', { name: 'Business activity' }), {
      target: { value: 'a-1' },
    });
    await waitFor(() => expect(asked('/totals').at(-1)).toHaveProperty('activityId', 'a-1'));
    act(() => window.history.back());
    await screen.findByRole('heading', { name: 'Zip code Z1A' });
    expect(asked('/postcode').at(-1)).toEqual({ postcode: 'Z1A', period: '30d', page: 1 });
  });

  it('opens nothing for an entry of an earlier load of the page', async () => {
    at(AREA_ADDRESS);
    render(page());
    fireEvent.click(await circle(/Zip code Z1A/));
    await screen.findByRole('heading', { name: 'Zip code Z1A' });
    fireEvent.click(screen.getByRole('link', { name: 'North' }));
    cleanup();
    vi.mocked(call).mockClear();
    render(page());
    await circle(/^Zed City/);
    // Another postcode of this load must not answer to the mark of the earlier one.
    fireEvent.click(await circle(/^Zed City/));
    fireEvent.click(await circle(/Zip code Z2B/));
    await waitFor(() => expect(asked('/postcode')).toHaveLength(1));
    // Z2B, its area, the region, then the entry of the earlier load.
    for (let steps = 0; steps < 3; steps += 1) {
      await act(async () => {
        const back = new Promise((resolve) => {
          window.addEventListener('popstate', resolve, { once: true });
        });
        window.history.back();
        await back;
      });
    }
    await circle(/Zip code Z1A/);
    expect(asked('/postcode').map(({ postcode }) => postcode)).toEqual(['Z2B']);
    expect(screen.queryByRole('heading', { name: /^Zip code/ })).toBeNull();
  });

  it.each([
    ['the search first', true, () => NOWHERE],
    ['the new period first', false, () => NOWHERE],
    ['the new period first, and the search fails', false, () => ({ status: 500, code: 'x' })],
  ])('closes when a search overtakes its new figures: %s', async (_name, searchFirst, postcode) => {
    at(AREA_ADDRESS);
    const { rerender } = render(page());
    fireEvent.click(await circle(/Zip code Z1A/));
    await screen.findByRole('heading', { name: 'Zip code Z1A' });
    serve({ postcode });
    const answer = hold();
    const search = () => {
      const box = screen.getByRole('searchbox', { name: 'Find a zip code or store' });
      fireEvent.change(box, { target: { value: 'Z9Z' } });
      fireEvent.submit(box.closest('form')!);
    };
    if (searchFirst) search();
    rerender(page({ id: '7d' }));
    if (!searchFirst) search();
    await waitFor(() => expect(asked('/postcode').length).toBeGreaterThan(1));
    await answer();
    await answer();
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Zip code Z1A' })).toBeNull());
  });

  it('turns its pages, and says what of it could not be read', async () => {
    at(AREA_ADDRESS);
    serve({
      postcode: (body) => ({
        ...OPENED,
        page: body['page'] as number,
        pageSize: 1,
        reasonsRead: false,
        money: { status: 'error' },
      }),
    });
    render(page());
    fireEvent.click(await circle(/Zip code Z1A/));
    expect(await screen.findByText('The reasons could not be loaded.')).toBeTruthy();
    expect(screen.getByText('The sales could not be loaded.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByText('Page 2 of 2')).toBeTruthy();
    expect(asked('/postcode').at(-1)).toMatchObject({ postcode: 'Z1A', page: 2 });
  });

  it('closes when the period changes while its next page cannot be read', async () => {
    at(AREA_ADDRESS);
    serve({ postcode: () => ({ ...OPENED, pageSize: 1 }) });
    const { rerender } = render(page());
    fireEvent.click(await circle(/Zip code Z1A/));
    const next = await screen.findByRole('button', { name: 'Next' });
    serve({ postcode: () => ({ status: 500, code: 'x' }) });
    const answer = hold();
    fireEvent.click(next);
    rerender(page({ id: '7d' }));
    await answer();
    await answer();
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Zip code Z1A' })).toBeNull());
  });

  it('is a sheet on a phone', async () => {
    desktop = false;
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
      this.removeAttribute('open');
    };
    at(AREA_ADDRESS);
    render(page());
    const row = await screen.findByRole('button', { name: 'Z1A' });
    // As a press in a browser does.
    row.focus();
    fireEvent.click(row);
    const sheet = await screen.findByRole('dialog', { name: 'Zip code Z1A' });
    expect(within(sheet).getByRole('link', { name: 'Corner store' })).toBeTruthy();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Corner store' })).toBeNull());
    // Back where it was opened from.
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Z1A' })),
    );
  });
});

describe('the search', () => {
  const find = async (text: string) => {
    fireEvent.change(await screen.findByRole('searchbox'), { target: { value: text } });
    fireEvent.click(screen.getByRole('button', { name: 'Find' }));
  };

  it('opens a postcode of another place at its own level', async () => {
    at('/analytics/seller-map?period=30d&level=country');
    render(page());
    await find('z1a');
    await screen.findByRole('heading', { name: 'Zip code Z1A' });
    expect(window.location.search).toBe('?period=30d&region=ZR&area=zed-city');
  });

  it('says a postcode is not found, without a circle or a new address', async () => {
    at(AREA_ADDRESS);
    serve({
      postcode: () => ({ ...OPENED, hasShape: false, total: { counts: NOBODY, money: null } }),
    });
    render(page());
    await find('Z9Z');
    expect(await screen.findByText('Zip code not found')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: /Z1A/ })).toBeNull();
  });

  it.each([
    ['', () => NOWHERE],
    ['&activity=a-1', () => NOWHERE],
    ['', () => ({ status: 400, code: 'validation.failed' })],
  ])('finds a store whose name looks like a postcode %#', async (activity, postcode) => {
    at(`${AREA_ADDRESS}${activity}`);
    serve({ stores: [{ sellerId: 's-8', storeName: 'Shop 786' }], postcode });
    render(page());
    await find('Shop 786');
    expect(await screen.findByRole('button', { name: 'Shop 786' })).toBeTruthy();
  });

  it('finds a store by its name, and says when it is not on the map', async () => {
    at(AREA_ADDRESS);
    const store = { sellerId: 's-7', storeName: 'Far store' };
    serve({
      stores: [store],
      postcode: () => ({
        status: 400,
        code: 'validation.failed',
        details: { fields: [{ path: 'sellerId', code: 'not-on-map' }] },
      }),
    });
    render(page());
    await find('far');
    fireEvent.click(await screen.findByRole('button', { name: 'Far store' }));
    expect(await screen.findByText(/This store is not on the map/)).toBeTruthy();
    expect(asked('/postcode')).toEqual([{ sellerId: 's-7', period: '30d', page: 1 }]);
    expect(screen.getByRole('link', { name: 'Open Far store' }).getAttribute('href')).toBe(
      '/sellers/s-7',
    );
  });

  it('is not there without the key of postcodes', async () => {
    at(AREA_ADDRESS);
    render(page({ id: '30d' }, false));
    await screen.findByRole('navigation', { name: 'Map level' });
    expect(screen.queryByRole('searchbox')).toBeNull();
  });
});

describe('the states of the seller map', () => {
  it('shows the plain map and a notice when the street map cannot start', async () => {
    at(AREA_ADDRESS);
    render(page({ id: '30d' }, true, { token: 'pk.x', lightStyle: 'l', darkStyle: 'd' }));
    fireEvent.click(await screen.findByRole('button', { name: 'street map' }));
    expect(await screen.findByText(/The street map could not be loaded/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'street map' })).toBeNull();
    expect(await circle(/Zip code Z1A/)).toBeTruthy();
  });

  it('says the reasons could not be loaded, never zero', async () => {
    at(AREA_ADDRESS);
    const none = { noProduct: null, noOrder: null, paused: null, recent: null, unknown: null };
    serve({ totals: () => ({ ...AREA, whyNotSelling: { status: 'error', ...none } }) });
    render(page());
    expect(await screen.findByText('The reasons could not be loaded.')).toBeTruthy();
    expect(screen.queryByText('Paused by the store')).toBeNull();
  });

  it('links each reason and each figure to the same sellers in the list', async () => {
    at(AREA_ADDRESS);
    render(page());
    const place = 'region=ZR&area=zed-city&period=30d';
    const reason = await screen.findByRole('link', { name: 'On sale, no order yet' });
    expect(reason.getAttribute('href')).toBe(`/sellers?map=not-selling&why=no-order&${place}`);
    // Nobody behind a reason: a word, not a link to an empty list.
    expect(screen.queryByRole('link', { name: 'No product on sale' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Selling' }).getAttribute('href')).toBe(
      `/sellers?map=selling&${place}`,
    );
  });

  it('never says "Not selling" before the first paid order', async () => {
    at(AREA_ADDRESS);
    const early = counts({ selling: null, notSelling: null, orders: null });
    serve({
      totals: () => ({
        ...AREA,
        selling: 'before-first-order',
        total: { counts: early, money: null },
        postcodes: AREA.postcodes!.map((one) => ({ ...one, counts: early })),
        whyNotSelling: null,
      }),
    });
    render(page());
    expect(await screen.findByRole('heading', { name: 'No orders yet' })).toBeTruthy();
    expect(screen.queryByText('Not selling')).toBeNull();
    expect(screen.getByRole('link', { name: 'Approved' }).getAttribute('href')).toContain(
      'map=approved',
    );
  });

  it('keeps the rest when the orders could not be read, and tries again', async () => {
    at(AREA_ADDRESS);
    const unknown = counts({ selling: null, notSelling: null, orders: null });
    serve({
      totals: () => ({
        ...AREA,
        selling: 'error',
        total: { counts: unknown, money: null },
        postcodes: [],
        whyNotSelling: null,
      }),
    });
    render(page());
    await screen.findByRole('heading', { name: 'Orders could not be loaded' });
    serve();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByRole('heading', { name: 'Why 1 is not selling' });
  });

  it('says nothing matches an activity, with a way back', async () => {
    const activity = '0190a000-0000-7000-8000-0000000000aa';
    at(`${AREA_ADDRESS}&activity=${activity}`);
    serve({
      totals: (body) =>
        body['activityId'] === undefined
          ? AREA
          : { ...AREA, total: { counts: NOBODY, money: null }, postcodes: [], whyNotSelling: null },
    });
    render(page());
    await screen.findByText('No sellers match these filters');
    fireEvent.click(screen.getByRole('button', { name: 'Show all activities' }));
    await circle(/Zip code Z1A/);
    expect(window.location.search).not.toContain('activity');
  });

  it.each([
    ['unavailable', { status: 500, code: 'x' }, 'The figures could not be loaded.'],
    [
      'a Market without a map',
      { status: 404, code: 'seller-map.not-available' },
      /no map for this/,
    ],
  ])('says so when the figures are %s', async (_name, failure, text) => {
    serve({ totals: () => failure });
    render(page());
    expect(await screen.findByText(text)).toBeTruthy();
  });

  it('asks nothing for days that cannot be, and shows the way back', async () => {
    render(page({ id: 'custom', from: '2026-12-24', to: '2026-12-01' }));
    expect((await screen.findByRole('link', { name: /30 days/ })).getAttribute('href')).toContain(
      'period=30d',
    );
    expect(asked('/totals')).toEqual([]);
  });

  it('counts who is not on the map and links to them', async () => {
    at(AREA_ADDRESS);
    serve({ totals: () => ({ ...AREA, withoutCircle: 3 }) });
    render(page());
    expect((await screen.findByRole('link', { name: 'Show them' })).getAttribute('href')).toBe(
      '/sellers?map=any&region=ZR&area=zed-city&place=not-on-map',
    );
  });
});
