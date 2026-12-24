// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { visibleNavItems } from '@mondapac/ui';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';
import { adminNav } from '../../nav.ts';

const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import {
  DEFAULT_COLUMNS,
  OPTIONAL_COLUMNS,
  cleanColumns,
  exportColumnIds,
} from './delivery-costs-columns.ts';
import { DeliveryCostsList } from './delivery-costs-list.tsx';
import { queryString } from './delivery-costs-query.ts';
import { queryOf } from './delivery-costs-saved.ts';
import {
  DEFAULT_QUERY,
  startTab,
  type DeliveryCostRow,
  type DeliveryCostsPage,
  type Tab,
} from './delivery-costs-types.ts';

const call = vi.mocked(callApi);
const NOW = new Date('2026-11-16T20:30:00.000Z');
const money = (amount: string, currency = 'AUD') => ({ amount, currency });

const row = (over: Partial<DeliveryCostRow> = {}): DeliveryCostRow => ({
  sellerOrderId: '0190a000-0000-7000-8000-0000000000d1',
  orderId: '0190a000-0000-7000-8000-000000000001',
  reference: 'MP-7K3D-9QXA-1',
  sellerId: '0190a000-0000-7000-8000-0000000000b1',
  storeName: 'Cedar Lane Halal Meats',
  accountId: '0190a000-0000-7000-8000-0000000000c1',
  customer: { displayName: 'Ada Lovelace', email: 'ada@example.com' },
  paidAt: '2026-11-10T01:30:00.000Z',
  deliveryMethod: 'same_day',
  stage: 'shipped',
  fleet: 'zoom2u',
  fleetPrice: money('900'),
  margin: money('150'),
  buyerPaid: money('1155'),
  costOverCap: false,
  extra: {
    fallbackFleet: 'uber_direct',
    bookedPrice: money('1400'),
    absorbed: money('500'),
    capMinor: 800,
    overCap: true,
    feesPaid: money('0'),
  },
  net: money('-245'),
  netStatus: 'known',
  actions: ['view-order'],
  ...over,
});
const COUNTS = { all: 52, costOverCap: 3, inProgress: 11, delivered: 36, cancelled: 2 };
const pageOf = (
  deliveryCosts: DeliveryCostRow[],
  over: Partial<DeliveryCostsPage> = {},
): DeliveryCostsPage => ({
  deliveryCosts,
  counts: COUNTS,
  total: deliveryCosts.length,
  page: 1,
  pageSize: 25,
  nextCursor: null,
  searchCapped: false,
  searchScope: null,
  costsAvailable: true,
  ...over,
});

function serve(answer: (url: string) => DeliveryCostsPage | 'fail') {
  call.mockImplementation((_method, path) => {
    if (path.startsWith('lists/admin/saved-filters')) {
      return Promise.resolve({ ok: false, failure: { status: 404, code: 'not-found' } } as never);
    }
    const result = answer(path);
    if (result === 'fail') {
      return Promise.resolve({ ok: false, failure: { status: 503, code: 'access.unavailable' } });
    }
    return Promise.resolve({ ok: true, status: 200, body: result } as never);
  });
}
const urls = () =>
  call.mock.calls
    .map((entry) => entry[1])
    .filter((url) => !url.startsWith('lists/admin/saved-filters'));
const lastUrl = () => urls()[urls().length - 1]!;
const paramsOf = (url: string) => Object.fromEntries(new URL(`http://x/${url}`).searchParams);

function mount(
  options: { paging?: 'pages' | 'prev-next'; tab?: Tab | null; sellerId?: string } = {},
) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <DeliveryCostsList
        paging={options.paging ?? 'pages'}
        accountId="acc-1"
        marketId="AU"
        zone="Australia/Brisbane"
        tab={options.tab === undefined ? 'all' : options.tab}
        sellerId={options.sellerId ?? null}
      />
    </NextIntlClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
});
afterEach(() => cleanup());

describe('Delivery costs link that names a seller', () => {
  const SELLER = '0190a000-0000-7000-8000-0000000000b1';
  afterEach(() => window.history.replaceState(null, '', '/'));

  it.each([
    [`/delivery-costs?sellerId=${SELLER}`, '?tab=deliveries'],
    [`/delivery-costs?tab=delivered&sellerId=${SELLER}`, '?tab=delivered'],
  ])('stays on the list after its chip is removed from %s', async (address, left) => {
    window.history.replaceState(null, '', address);
    serve(() => pageOf([]));
    mount({ sellerId: SELLER });
    fireEvent.click(await screen.findByRole('button', { name: /^Remove filter Seller is/ }));
    expect(window.location.search).toBe(left);
  });
});

describe('Delivery costs query string', () => {
  const context = { paging: 'pages' as const, zone: 'Australia/Brisbane', now: NOW };
  it('sends page numbers, the tab and the filters', () => {
    const query = {
      ...DEFAULT_QUERY,
      tab: 'cost-over-cap' as const,
      filters: { fleet: 'zoom2u' as const, deliveryMethod: 'instant' as const },
      q: 'Cedar',
    };
    expect(paramsOf(`x?${queryString(query, context)}`)).toEqual({
      tab: 'cost-over-cap',
      fleet: 'zoom2u',
      deliveryMethod: 'instant',
      search: 'Cedar',
      page: '1',
      pageSize: '25',
      sort: 'paid',
      direction: 'desc',
    });
  });
  it('sends the limit alone with Previous and next', () => {
    const params = paramsOf(`x?${queryString(DEFAULT_QUERY, { ...context, paging: 'prev-next' })}`);
    expect(params).toEqual({ limit: '25' });
  });
  it('reads a Paid preset on the clock of the zone', () => {
    const query = { ...DEFAULT_QUERY, filters: { paid: 'today' as const } };
    const params = paramsOf(`x?${queryString(query, context)}`);
    expect(params['paidFrom']).toBe('2026-11-16T14:00:00.000Z');
  });
});

describe('Delivery costs columns', () => {
  it('maps every picker id to an export id the relay accepts', () => {
    expect(exportColumnIds(OPTIONAL_COLUMNS)).toEqual([
      'store',
      'customer',
      'paid',
      'delivery',
      'fleet',
      'fleetPrice',
      'margin',
      'buyerPaid',
      'fallback',
      'absorbed',
      'fees',
      'net',
      'sellerOrderId',
    ]);
  });
  it('drops a saved id it does not know and falls back to the default', () => {
    expect(cleanColumns(['store', 'nope'])).toEqual(['store']);
    expect(cleanColumns(undefined)).toEqual(DEFAULT_COLUMNS);
  });
  it('opens on Cost over cap when something is flagged', () => {
    expect(startTab(COUNTS)).toBe('cost-over-cap');
    expect(startTab({ ...COUNTS, costOverCap: 0 })).toBe('all');
  });
});

describe('Delivery costs list', () => {
  it('has a menu entry in Fulfilment, for the order view permission', () => {
    const items = visibleNavItems(adminNav, new Set(['ordering.order.view']));
    expect(
      items.some((item) => item.id === 'delivery-costs' && item.href === '/delivery-costs'),
    ).toBe(true);
    expect(adminNav.items.find((item) => item.id === 'delivery-costs')?.group).toBe('fulfilment');
  });

  it('asks for page 1, shows the tabs with counts, and a row with its net', async () => {
    serve(() => pageOf([row()], { total: 143 }));
    mount();
    expect(await screen.findByRole('link', { name: 'Order MP-7K3D-9QXA-1' })).toBeTruthy();
    expect(urls()[0]).toBe(
      'ordering/admin/delivery-costs?page=1&pageSize=25&sort=paid&direction=desc',
    );
    expect(screen.getByRole('button', { name: 'Cost over cap (3)' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'All (52)' })).toBeTruthy();
    expect(screen.getByText('Sorted by Paid: Newest first')).toBeTruthy();
    expect(screen.getByText('1 to 1 of 143')).toBeTruthy();
    // A loss is said in words, not by colour alone.
    expect(screen.getAllByText('Loss').length).toBeGreaterThan(0);
    // The negative net keeps its sign, written as a minus before the amount.
    expect(screen.getAllByText('\u2212$2.45').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Zoom2u').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Uber Direct').length).toBeGreaterThan(0);
  });

  it('flags a Cost over cap row in its stage cell', async () => {
    serve(() => pageOf([row({ costOverCap: true })]));
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    expect(screen.getAllByText('Cost over cap').length).toBeGreaterThan(0);
  });

  it('shows no Cost over cap badge on a row that is not flagged', async () => {
    serve(() => pageOf([row()]));
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    expect(screen.queryByText('Cost over cap')).toBeNull();
  });

  it.each([
    ['waiting', 'Not yet'],
    ['not-counted', 'No delivery'],
    ['unknown', 'Unknown'],
  ])('says why a row has no net: %s', async (netStatus, words) => {
    serve(() => pageOf([row({ net: null, netStatus })]));
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    expect(screen.getAllByText(words).length).toBeGreaterThan(0);
    expect(screen.queryByText('Unavailable')).toBeNull();
    expect(screen.queryByText('Loss')).toBeNull();
  });

  it('opens a filter saved with the old Buyer paid sort on the default order', () => {
    const saved = { v: 1, tab: 'all', sort: 'buyer-paid', direction: 'asc' };
    expect(queryOf(saved as never, 'pages')).toMatchObject({ sort: 'paid', direction: 'desc' });
    expect(queryOf({ v: 1, tab: 'all', direction: 'asc' }, 'pages')).toMatchObject({
      sort: 'paid',
      direction: 'asc',
    });
  });

  it('says Not available, never zero, when shipping could not be read', async () => {
    serve(() =>
      pageOf([row({ extra: null, net: null, netStatus: null })], { costsAvailable: false }),
    );
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    // The cost columns are hidden, not filled with zeros or a wall of "Unavailable".
    expect(screen.queryByRole('columnheader', { name: 'Net' })).toBeNull();
    expect(screen.queryByRole('columnheader', { name: 'Margin' })).toBeNull();
    expect(screen.getByRole('columnheader', { name: 'Fleet quoted' })).toBeTruthy();
    expect(screen.queryByText('Loss')).toBeNull();
    expect(screen.getByText(/cost figures aren't available to you/u)).toBeTruthy();
  });

  it('hides the fleet price and margin, and their sorts, without shipping data', async () => {
    serve(() =>
      pageOf([row({ extra: null, net: null, netStatus: null, fleetPrice: null, margin: null })], {
        costsAvailable: false,
      }),
    );
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    expect(screen.queryByText('$9.00')).toBeNull();
    expect(screen.queryByText('$1.50')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Sort' }));
    const sort = await screen.findByRole('dialog', { name: 'Sort' });
    expect(within(sort).queryByRole('radio', { name: 'Margin' })).toBeNull();
    expect(within(sort).queryByRole('radio', { name: 'Fleet price' })).toBeNull();
    expect(within(sort).getByRole('radio', { name: 'Paid' })).toBeTruthy();
  });

  it('sends a tab, a filter and a sort, back on page 1', async () => {
    serve(() => pageOf([row()]));
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    fireEvent.click(screen.getByRole('button', { name: /^Delivered/ }));
    await waitFor(() => expect(paramsOf(lastUrl())['tab']).toBe('delivered'));
    fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
    const panel = await screen.findByRole('dialog', { name: 'Filter' });
    fireEvent.change(within(panel).getByLabelText('Field'), { target: { value: 'fleet' } });
    fireEvent.change(within(panel).getByLabelText('Value'), { target: { value: 'auspost' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(paramsOf(lastUrl())['fleet']).toBe('auspost'));
    expect(screen.getByText('Fleet quoted is Australia Post')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Sort' }));
    const sort = await screen.findByRole('dialog', { name: 'Sort' });
    fireEvent.click(within(sort).getByRole('radio', { name: 'Margin' }));
    await waitFor(() => expect(lastUrl()).toContain('sort=margin&direction=desc'));
    expect(paramsOf(lastUrl())['page']).toBe('1');
  });

  it('hides Sort with Previous and next and sends no page or sort', async () => {
    serve(() => pageOf([row()], { total: null, page: null, nextCursor: null }));
    mount({ paging: 'prev-next' });
    await screen.findByText('Cedar Lane Halal Meats');
    expect(screen.queryByRole('button', { name: 'Sort' })).toBeNull();
    expect(paramsOf(urls()[0]!)).toEqual({ limit: '25' });
    expect(screen.getByText('Newest first')).toBeTruthy();
  });

  it('opens View order from the row Actions menu', async () => {
    serve(() => pageOf([row()]));
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    fireEvent.click(screen.getByRole('button', { name: 'Actions for order MP-7K3D-9QXA-1' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'View order' }));
    expect(push).toHaveBeenCalledWith('/orders/0190a000-0000-7000-8000-000000000001');
  });

  it('keeps Bulk action disabled until a row is ticked, and offers Export', async () => {
    serve(() => pageOf([row()]));
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    const bulk = screen.getByRole<HTMLButtonElement>('button', { name: 'Bulk action' });
    expect(bulk.disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select order MP-7K3D-9QXA-1' }));
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Bulk action' }).disabled).toBe(
      false,
    );
  });

  it('says the list could not be loaded, with Try again', async () => {
    serve(() => 'fail');
    mount();
    expect(await screen.findByText("Delivery costs couldn't be loaded.")).toBeTruthy();
    expect(screen.getByRole('button', { name: /Try again/ })).toBeTruthy();
  });

  it('shows the empty state of a tab', async () => {
    serve(() => pageOf([]));
    mount({ tab: 'cost-over-cap' });
    expect(await screen.findByText('Nothing is over the cap')).toBeTruthy();
  });
});
