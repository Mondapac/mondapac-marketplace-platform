// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { DEFAULT_QUERY, listBody, withView, type Filters } from './seller-list-query.ts';
import { payloadOf, queryOf } from './seller-list-saved.ts';
import {
  keepPostcode,
  mapBody,
  mapFiltersFromAddress,
  takePostcode,
} from './seller-map-filters.ts';
import { exportBody } from './sellers-bulk.tsx';
import { SellersList } from './sellers-list.tsx';

// The filters of the seller map in the Sellers list (seller map PR 4): which route answers, what is
// sent, that a postcode is never saved nor in an address, and what an admin without a key sees.

const call = vi.mocked(callApi);
const LIST = 'sellers/admin/sellers/list';
const MAP_LIST = 'dashboard/admin/seller-map/sellers/list';
const OPTIONS = {
  regionLabel: 'State',
  regions: [
    { code: 'QLD', name: 'Queensland' },
    { code: 'NSW', name: 'New South Wales' },
  ],
  postcodeLabel: 'Postcode' as string | null,
  statuses: ['selling', 'not-selling', 'approved', 'waiting', 'suspended'],
  reasons: ['no-product', 'no-order', 'paused', 'recent'],
  mapboxEnabled: false,
};
const PAGE = {
  tab: 'all',
  items: [
    {
      sellerId: '0190a000-0000-7000-8000-000000000001',
      storeName: 'Store 1',
      slug: null,
      status: 'approved',
      owner: null,
      origin: 'self',
      kind: null,
      submittedAt: null,
      serviceAreaCode: 'greater-brisbane',
      serviceAreaName: 'Greater Brisbane',
      timezone: null,
      createdAt: '2026-10-01T00:00:00.000Z',
      lastChangedAt: '2026-10-08T01:00:00.000Z',
      actions: ['open'],
    },
  ],
  total: 1,
  page: 1,
  pageSize: 25,
  paging: 'pages',
  hasNext: false,
  counts: { awaitingReview: { onboarding: 0, identityChange: 0 }, incomplete: 0, all: 9 },
  stateCounts: { notApproved: 0, approved: 1, suspended: 0 },
  areas: [
    { code: 'greater-brisbane', name: 'Greater Brisbane' },
    { code: 'gold-coast', name: 'Gold Coast' },
  ],
  healthUnavailable: false,
};
type Failure = { status: number; code: string };

function serve({
  options = OPTIONS,
  map = {},
}: { options?: typeof OPTIONS | null; map?: object | Failure } = {}) {
  call.mockImplementation((_method, path) => {
    const good = (body: object) => Promise.resolve({ ok: true, status: 200, body } as never);
    const bad = (failure: Failure) => Promise.resolve({ ok: false, failure } as never);
    if (path === LIST) return good(PAGE);
    if (path === MAP_LIST) {
      return 'code' in map ? bad(map) : good({ ...PAGE, selling: null, ...map });
    }
    if (path.endsWith('/filters') && options !== null) return good(options);
    if (path.startsWith('lists/')) return good({ items: [], canShare: false });
    return bad({ status: 403, code: 'access.denied' });
  });
}
const asked = () =>
  call.mock.calls
    .filter(([, path]) => path === LIST || path === MAP_LIST)
    .map(([, path, body]) => ({ path, body: body as Record<string, unknown> }));
const last = () => asked().at(-1)!;

function mount(filters?: Filters, canUseMap = true) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <SellersList
        zone="Australia/Brisbane"
        csrfToken="csrf-1"
        paging="pages"
        accountId="acc-1"
        marketId="AU"
        canUseMap={canUseMap}
        {...(filters === undefined ? {} : { initialFilters: filters })}
      />
    </NextIntlClientProvider>,
  );
}
/** Opens the filter panel and gives its fields. */
async function openPanel() {
  await screen.findByText('Store 1');
  fireEvent.click(screen.getByRole('button', { name: /^Filter/ }));
  await screen.findByRole('heading', { name: 'Filter sellers' });
}
const field = () => screen.getAllByRole('combobox', { name: 'Field' }).at(-1)!;
const optionsOf = (select: HTMLElement) =>
  within(select)
    .getAllByRole('option')
    .map((option) => option.textContent);

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  window.sessionStorage.clear();
  serve();
});
afterEach(cleanup);

describe('the seller map filters of the Sellers list', () => {
  it('asks the map for a state and a status, and the list again once they are removed', async () => {
    mount();
    await openPanel();
    fireEvent.change(field(), { target: { value: 'region' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Value' }), { target: { value: 'QLD' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(last().path).toBe(MAP_LIST));
    expect(last().body).toEqual({
      view: 'all',
      sort: 'queue',
      direction: 'desc',
      map: { region: 'QLD' },
      paging: 'pages',
      page: 1,
      pageSize: 25,
    });
    fireEvent.click(await screen.findByRole('button', { name: /Remove.*State.*Queensland/ }));
    await waitFor(() => expect(last()).toMatchObject({ path: LIST }));
    expect(last().body).not.toHaveProperty('map');
  });

  it('takes a typed postcode and shows it as a chip, never in the saved filter', async () => {
    mount();
    await openPanel();
    fireEvent.change(field(), { target: { value: 'postcode' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Value' }), {
      target: { value: ' 4113 ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(last().body['map']).toEqual({ postcode: '4113' }));
    expect(await screen.findByRole('button', { name: /Remove.*Postcode.*4113/ })).toBeTruthy();
    const query = { ...DEFAULT_QUERY, filters: { region: 'QLD', postcode: '4113' } };
    expect(payloadOf(query)).toEqual({ v: 1, view: 'all', filters: { region: 'QLD' } });
    const forged = { v: 1, view: 'all', filters: { postcode: '4113', region: 'QLD' } } as never;
    expect(queryOf(forged).filters).toEqual({ region: 'QLD' });
    expect(window.location.href).not.toContain('4113');
  });

  it('shows Selling with its days, and changes them', async () => {
    mount({ mapStatus: 'selling' });
    await openPanel();
    expect(
      screen.getByRole('button', { name: /Map status.*Selling \(Last 30 days\)/ }),
    ).toBeTruthy();
    expect(last().body['map']).toEqual({ status: 'selling' });
    const values = screen.getAllByRole<HTMLSelectElement>('combobox', { name: 'Value' });
    expect(values.map(({ value }) => value)).toEqual(['selling', '30d']);
    fireEvent.change(values[1]!, { target: { value: '7d' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(last().body['map']).toEqual({ status: 'selling', period: '7d' }));
  });

  it('takes a period alone as who sold in it', async () => {
    mount();
    await openPanel();
    fireEvent.change(field(), { target: { value: 'period' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Value' }), { target: { value: '7d' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(last().body['map']).toEqual({ status: 'selling', period: '7d' }));
  });

  it('takes a reason alone as who is not selling for it, and saves both', async () => {
    mount();
    await openPanel();
    fireEvent.change(field(), { target: { value: 'reason' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Value' }), {
      target: { value: 'paused' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() =>
      expect(last().body['map']).toEqual({ status: 'not-selling', reason: 'paused' }),
    );
    expect(
      await screen.findByRole('button', { name: /Remove.*Why not selling.*Paused by the store/ }),
    ).toBeTruthy();
    const filters = { mapStatus: 'not-selling', reason: 'paused' };
    const saved = payloadOf({ ...DEFAULT_QUERY, filters });
    expect(saved).toEqual({ v: 1, view: 'all', filters });
    expect(queryOf(saved).filters).toEqual(filters);
    // A reason says nothing about another status.
    expect(mapBody({ mapStatus: 'selling', reason: 'paused' })).toEqual({ status: 'selling' });
  });

  it.each(['selling', 'not-selling'])('removes the status %s with its days', async (mapStatus) => {
    mount({ mapStatus });
    await openPanel();
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove condition' })[0]!);
    expect(screen.getAllByRole<HTMLSelectElement>('combobox', { name: 'Field' })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(last().path).toBe(LIST));
    expect(last().body).not.toHaveProperty('map');
  });

  it('keeps the filters it has no row for when others are applied', async () => {
    serve({ options: null });
    mount({ mapStatus: 'selling', region: 'QLD', period: '7d' });
    await openPanel();
    fireEvent.change(field(), { target: { value: 'areaCode' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Value' }), {
      target: { value: 'gold-coast' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(last().body).toMatchObject({ areaCode: 'gold-coast' }));
    expect(last().body['map']).toEqual({ status: 'selling', region: 'QLD', period: '7d' });
  });

  it('shows no older rows for a postcode the Market cannot have, and cannot save one', async () => {
    serve({ map: { status: 400, code: 'validation.failed' } });
    mount();
    await openPanel();
    fireEvent.change(field(), { target: { value: 'postcode' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Value' }), { target: { value: '41' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(await screen.findByText(/This search can't be run/)).toBeTruthy();
    expect(screen.queryByText('Store 1')).toBeNull();
    expect(screen.queryByRole('button', { name: /Save filter/ })).toBeNull();
  });

  it('keeps the range of a link, and drops the days beside a status without orders', () => {
    const period = '2026-12-01..2026-12-24';
    expect(mapBody({ mapStatus: 'not-selling', period })).toEqual({
      status: 'not-selling',
      period: 'custom',
      from: '2026-12-01',
      to: '2026-12-24',
    });
    expect(mapBody({ mapStatus: 'approved', period })).toEqual({ status: 'approved' });
    expect(mapBody({ mapStatus: 'any' })).toEqual({});
  });

  it('lists every seller on the map with "Any status" alone', async () => {
    mount({ mapStatus: 'any' });
    await screen.findByText('Store 1');
    expect(last()).toMatchObject({ path: MAP_LIST, body: { map: {} } });
  });

  it('names the area by postcode while the map answers, and leaves the map on another tab', async () => {
    mount({ mapStatus: 'approved', areaCode: 'gold-coast' });
    expect(
      await screen.findByRole('button', { name: /Service area by postcode.*Gold Coast/ }),
    ).toBeTruthy();
    expect(last().body).toMatchObject({ areaCode: 'gold-coast', map: { status: 'approved' } });
    const moved = withView(
      { ...DEFAULT_QUERY, filters: { mapStatus: 'approved', areaCode: 'gold-coast' } },
      'incomplete',
    );
    expect(moved.filters).toEqual({ areaCode: 'gold-coast' });
    expect(listBody(moved, 'pages')).not.toHaveProperty('map');
  });

  it('offers only the filters the admin may use', async () => {
    serve({
      options: { ...OPTIONS, postcodeLabel: null, statuses: ['approved', 'waiting', 'suspended'] },
    });
    mount();
    await openPanel();
    expect(optionsOf(field())).toEqual(expect.arrayContaining(['Map status', 'State']));
    expect(optionsOf(field())).not.toContain('Postcode');
    expect(optionsOf(field())).not.toContain('Selling period');
    fireEvent.change(field(), { target: { value: 'mapStatus' } });
    const statuses = optionsOf(screen.getByRole('combobox', { name: 'Value' }));
    expect(statuses).toContain('Approved');
    expect(statuses).not.toContain('Selling');
  });

  it.each([
    ['without the keys of the map', false, OPTIONS],
    ['in a Market without a map', true, null],
  ])('offers none of them %s', async (_name, allowed, options) => {
    serve({ options });
    mount(undefined, allowed);
    await openPanel();
    expect(optionsOf(field())).toEqual(expect.arrayContaining(['Service area']));
    expect(optionsOf(field())).not.toContain('Map status');
    const read = call.mock.calls.some(
      ([, path]) => path.endsWith('/filters') && path.includes('map'),
    );
    expect(read).toBe(allowed);
  });

  it('says a filter is not for this admin, with no rows and a way out', async () => {
    serve({ map: { status: 403, code: 'access.denied' } });
    mount({ mapStatus: 'selling' });
    expect(await screen.findByText(/You don't have access to one of these filters/)).toBeTruthy();
    expect(screen.queryByText('Store 1')).toBeNull();
    // No Try again, and no button without a name in its place.
    expect(screen.queryByRole('button', { name: '' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));
    expect(await screen.findByText('Store 1')).toBeTruthy();
    expect(last().path).toBe(LIST);
  });

  it('says why nobody is selling before the first order', async () => {
    serve({ map: { items: [], total: 0, selling: 'before-first-order' } });
    mount({ mapStatus: 'selling' });
    expect(await screen.findByText(/has no paid order yet/)).toBeTruthy();
  });

  it('exports by the map what the map listed, and ticked rows of a postcode with it', () => {
    const query = { ...DEFAULT_QUERY, filters: { region: 'QLD', postcode: '4113' } };
    const body = (allMatching: boolean, asking = query) =>
      exportBody({
        format: 'csv',
        selection: { ids: ['a', 'b'], allMatching, total: null },
        query: asking,
        columns: [],
      });
    expect(body(true)).toMatchObject({ view: 'all', map: { region: 'QLD', postcode: '4113' } });
    expect(body(false)).toEqual({ format: 'csv', ids: 'a,b', map: { postcode: '4113' } });
    const noPostcode = { ...DEFAULT_QUERY, filters: { region: 'QLD', postcode: undefined } };
    expect(body(false, noPostcode as never)).toEqual({ format: 'csv', ids: 'a,b' });
  });
});

describe('a link of the seller map', () => {
  it('reads the filters it knows from the address', () => {
    expect(
      mapFiltersFromAddress({
        map: 'selling',
        region: 'QLD',
        area: 'greater-brisbane',
        place: 'outside-areas',
        period: 'custom',
        from: '2026-12-01',
        to: '2026-12-24',
      }),
    ).toEqual({
      mapStatus: 'selling',
      region: 'QLD',
      areaCode: 'greater-brisbane',
      selection: 'outside-areas',
      period: '2026-12-01..2026-12-24',
    });
    expect(mapFiltersFromAddress({ region: 'QLD' })).toEqual({});
    expect(
      mapFiltersFromAddress({
        map: 'any',
        region: 'Queensland',
        area: '../x',
        place: 'here',
        period: 'year',
        postcode: '4113',
      }),
    ).toEqual({ mapStatus: 'any' });
  });

  it('hands a postcode over once, through this tab only, before the first load', async () => {
    keepPostcode('4113');
    mount({ mapStatus: 'approved' });
    await screen.findByText('Store 1');
    expect(asked()).toHaveLength(1);
    expect(last().body['map']).toEqual({ status: 'approved', postcode: '4113' });
    expect(window.sessionStorage).toHaveLength(0);
    expect(takePostcode()).toBeUndefined();
  });

  it('forgets a postcode nobody took, and anything it did not write', () => {
    keepPostcode('4113', 0);
    expect(takePostcode(60_000)).toBeUndefined();
    expect(takePostcode(1)).toBeUndefined();
    window.sessionStorage.setItem('mp-sellers-postcode', '{"postcode":4113');
    expect(takePostcode()).toBeUndefined();
    expect(window.sessionStorage).toHaveLength(0);
  });
});
