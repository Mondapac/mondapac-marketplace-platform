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
import { payloadOf, queryOf } from './delivery-costs-saved.ts';
import {
  DEFAULT_QUERY,
  daysOf,
  filtersOf,
  startTab,
  type DeliveryCostRow,
  type DeliveryCosts,
  type DeliveryCostsPage,
} from './delivery-costs-types.ts';
import { linkOf, linkParams, staleLinkParams, type ListLink } from './list-link.ts';

const call = vi.mocked(callApi);
const NOW = new Date('2026-11-16T20:30:00.000Z');
const money = (amount: string, currency = 'AUD') => ({ amount, currency });

const costs = (over: Partial<DeliveryCosts> = {}): DeliveryCosts => ({
  status: 'estimate',
  courier: 'uber_direct',
  fleetPrice: money('900'),
  margin: money('150'),
  fallback: { fleet: 'uber_direct', price: money('1400'), absorbed: money('500') },
  fees: money('0'),
  creditedByMistake: money('0'),
  courierPrice: money('1400'),
  otherInvoiceCharges: money('0'),
  courierCost: money('1400'),
  result: money('-245'),
  wentOverCap: true,
  ...over,
});
/** A row whose courier cost is not known, for the reason `status`. */
const noCost = (status: string) =>
  costs({ status, courierPrice: null, courierCost: null, result: null });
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
  state: 'QLD',
  stage: 'shipped',
  fleet: 'zoom2u',
  deliveryPrice: money('1650'),
  freeDelivery: money('495'),
  freeDeliveryReason: 'offer',
  refunded: money('0'),
  buyerPaid: money('1155'),
  costOverCap: false,
  costs: costs(),
  actions: ['view-order'],
  ...over,
});
const COUNTS = { all: 52, loss: 7, costOverCap: 3, inProgress: 11, delivered: 36, cancelled: 2 };
const pageOf = (
  deliveries: DeliveryCostRow[],
  over: Partial<DeliveryCostsPage> = {},
): DeliveryCostsPage => ({
  deliveries,
  counts: COUNTS,
  total: deliveries.length,
  page: 1,
  pageSize: 25,
  nextCursor: null,
  searchCapped: false,
  searchScope: null,
  costsAvailable: true,
  states: ['NSW', 'QLD'],
  history: { finished: true, completeFrom: '2025-01-01' },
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
  options: {
    paging?: 'pages' | 'prev-next';
    query?: ListLink['query'];
    canSeeCosts?: boolean;
  } = {},
) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <DeliveryCostsList
        paging={options.paging ?? 'pages'}
        accountId="acc-1"
        marketId="AU"
        zone="Australia/Brisbane"
        marketZone="Australia/Brisbane"
        canSeeCosts={options.canSeeCosts ?? true}
        link={{ query: options.query ?? { tab: 'all' } }}
      />
    </NextIntlClientProvider>,
  );
}

beforeEach(() => {
  // jsdom has no modal dialogs.
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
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
    [`/delivery-costs?tab=delivered&sellerId=${SELLER}&period=7d`, '?tab=delivered&period=7d'],
  ])('stays on the list after its chip is removed from %s', async (address, left) => {
    window.history.replaceState(null, '', address);
    serve(() => pageOf([]));
    mount({ query: linkOf(Object.fromEntries(new URL(`http://x${address}`).searchParams)).query });
    fireEvent.click(await screen.findByRole('button', { name: /^Remove filter Seller is/ }));
    expect(window.location.search).toBe(left);
  });
});

describe('Delivery costs query string', () => {
  const context = { paging: 'pages' as const, marketZone: 'Australia/Brisbane', now: NOW };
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
  it.each([
    // 06:30 on 17 November in Brisbane, still the 16th in Los Angeles.
    ['Australia/Brisbane', 'today', { from: '2026-11-17', to: '2026-11-17' }],
    ['America/Los_Angeles', 'today', { from: '2026-11-16', to: '2026-11-16' }],
    ['Australia/Brisbane', 'last-30-days', { from: '2026-10-19', to: '2026-11-17' }],
    ['Australia/Brisbane', 'last-month', { from: '2026-10-01', to: '2026-10-31' }],
    ['Australia/Brisbane', '2026-10-05..2026-10-09', { from: '2026-10-05', to: '2026-10-09' }],
    ['Australia/Brisbane', '2026-10-05..', { from: '2026-10-05', to: undefined }],
  ] as const)('asks for Market days (%s, %s)', (marketZone, paid, days) => {
    const query = { ...DEFAULT_QUERY, filters: { paid } };
    const { from, to } = paramsOf(`x?${queryString(query, { ...context, marketZone })}`);
    expect({ from, to }).toEqual(days);
  });
});

describe('Delivery costs columns', () => {
  it('maps every picker id to an export id the relay accepts', () => {
    expect(exportColumnIds(OPTIONAL_COLUMNS)).toEqual([
      'reference',
      'store',
      'courier',
      'deliveryPrice',
      'freeDelivery',
      'refunded',
      'buyerPaid',
      'courierCost',
      'costStatus',
      'result',
      'paid',
      'customer',
      'delivery',
      'state',
      'freeDeliveryReason',
      'fleet',
      'fleetPrice',
      'margin',
      'fallback',
      'absorbed',
      'courierPrice',
      'priceSource',
      'fees',
      'otherInvoiceCharges',
      'creditedByMistake',
      'sellerOrderId',
    ]);
  });
  it('drops a saved id it does not know and falls back to the default', () => {
    expect(cleanColumns(['store', 'nope'])).toEqual(['store']);
    expect(cleanColumns(undefined)).toEqual(DEFAULT_COLUMNS);
  });
  it('keeps a choice of columns saved before Net was named Result', () => {
    expect(cleanColumns(['store', 'fleet', 'buyer-paid', 'net'])).toEqual([
      'store',
      'fleet',
      'buyer-paid',
      'result',
    ]);
  });
  it('opens on Cost over cap when something is flagged', () => {
    expect(startTab(COUNTS)).toBe('cost-over-cap');
    expect(startTab({ ...COUNTS, costOverCap: 0 })).toBe('all');
    expect(startTab({ ...COUNTS, costOverCap: null })).toBe('all');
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

  it('asks for page 1, shows the tabs with counts, and a row with its figures', async () => {
    serve(() => pageOf([row()], { total: 143 }));
    mount();
    expect(await screen.findByRole('link', { name: 'MP-7K3D-9QXA-1' })).toBeTruthy();
    expect(urls()[0]).toBe(
      'reporting/admin/deliveries?page=1&pageSize=25&sort=paid&direction=desc',
    );
    expect(screen.getByRole('button', { name: 'Cost over cap (3)' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'All (52)' })).toBeTruthy();
    expect(screen.getByText('Sorted by Paid: Newest first')).toBeTruthy();
    expect(screen.getByText('1 to 1 of 143')).toBeTruthy();
    // A loss is said in words, not by colour alone.
    expect(screen.getAllByText('Loss').length).toBeGreaterThan(0);
    // The negative net keeps its sign, written as a minus before the amount.
    expect(screen.getAllByText('\u2212$2.45').length).toBeGreaterThan(0);
    const heads = screen.getAllByRole('columnheader').map((cell) => cell.textContent);
    expect(heads.slice(1)).toEqual([
      'Order',
      'Stage',
      'Store',
      'Courier',
      'Delivery price',
      'Free delivery',
      'Refunded',
      'Buyer paid',
      'Courier cost',
      'Result',
      'Actions',
    ]);
    for (const text of ['Uber Direct', '$16.50', '$4.95', 'None', '$11.55', '$14.00', 'Estimate'])
      expect(screen.getAllByText(text).length, text).toBeGreaterThan(0);
  });

  it('says a cost is confirmed by the invoice, not an estimate', async () => {
    serve(() => pageOf([row({ costs: costs({ status: 'confirmed' }) })]));
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    expect(screen.getAllByText('Confirmed').length).toBeGreaterThan(0);
    expect(screen.queryByText('Estimate')).toBeNull();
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
    ['waiting', ['No courier yet', 'Not yet']],
    ['not-counted', ['No delivery']],
    ['unknown', ['Unknown']],
    ['not-recorded', ['Not recorded']],
  ])('says why a row has no courier cost and no result: %s', async (status, words) => {
    serve(() => pageOf([row({ costs: noCost(status) })]));
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    for (const word of words) expect(screen.getAllByText(word).length).toBeGreaterThan(0);
    expect(screen.queryByText('$0.00')).toBeNull();
    expect(screen.queryByText('Estimate')).toBeNull();
    expect(screen.queryByText('Unavailable')).toBeNull();
    expect(screen.queryByText('Loss')).toBeNull();
  });

  it('names an order and a customer that could not be read by their ids or in words', async () => {
    serve(() => pageOf([row({ reference: null, accountId: null, customer: null })]));
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    expect(screen.getByRole('link', { name: '00000001' }).getAttribute('href')).toBe(
      '/orders/0190a000-0000-7000-8000-000000000001',
    );
  });

  it('opens every filter saved before this version', () => {
    const saved = { v: 1, tab: 'all', sort: 'buyer-paid', direction: 'asc' };
    expect(queryOf(saved as never, 'pages')).toMatchObject({
      sort: 'buyer-paid',
      direction: 'asc',
    });
    const old = {
      v: 1,
      tab: 'cost-over-cap',
      filters: { deliveryMethod: 'instant', fleet: 'zoom2u', paid: 'last-7-days' },
      sort: 'margin',
      direction: 'desc',
    } as const;
    expect(queryOf(old, 'pages')).toMatchObject({
      tab: old.tab,
      filters: old.filters,
      sort: 'margin',
    });
    // A sort the list does not know takes its direction with it.
    expect(queryOf({ ...saved, sort: 'net' } as never, 'pages')).toMatchObject({
      sort: 'paid',
      direction: 'desc',
    });
    expect(queryOf({ v: 1, tab: 'all', direction: 'asc' }, 'pages')).toMatchObject({
      sort: 'paid',
      direction: 'asc',
    });
  });

  it('saves no custom range of paid days', () => {
    const filters = { courier: 'zoom2u' as const, paid: '2026-10-05..2026-10-09' as const };
    expect(payloadOf({ ...DEFAULT_QUERY, tab: 'loss', filters }, 'pages')).toEqual({
      v: 1,
      tab: 'loss',
      filters: { courier: 'zoom2u' },
    });
  });

  it('hides the costs, never as zero, without the costs key', async () => {
    serve(() =>
      pageOf([row({ costs: null })], { costsAvailable: false, counts: { ...COUNTS, loss: null } }),
    );
    mount({ canSeeCosts: false });
    await screen.findByText('Cedar Lane Halal Meats');
    // The cost columns are hidden, not filled with zeros or a wall of "Unavailable".
    for (const name of ['Courier', 'Courier cost', 'Result'])
      expect(screen.queryByRole('columnheader', { name })).toBeNull();
    expect(screen.getByRole('columnheader', { name: 'Buyer paid' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Loss/ })).toBeNull();
    expect(screen.queryByText('Loss')).toBeNull();
    expect(screen.getByText(/They need access to delivery costs/u)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
    const panel = await screen.findByRole('dialog', { name: 'Filter' });
    const field = within(within(panel).getByLabelText('Field'));
    for (const name of ['Courier', 'Cost status'])
      expect(field.queryByRole('option', { name })).toBeNull();
    expect(field.getByRole('option', { name: 'State' })).toBeTruthy();
    fireEvent.click(within(panel).getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sort' }));
    const sort = await screen.findByRole('dialog', { name: 'Sort' });
    for (const name of ['Result', 'Courier cost', 'Fleet price', 'Margin'])
      expect(within(sort).queryByRole('radio', { name })).toBeNull();
    expect(within(sort).getByRole('radio', { name: 'Paid' })).toBeTruthy();
    expect(within(sort).getByRole('radio', { name: 'Buyer paid' })).toBeTruthy();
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
    expect(await screen.findByText("Deliveries couldn't be loaded.")).toBeTruthy();
    expect(screen.getByRole('button', { name: /Try again/ })).toBeTruthy();
  });

  it('shows the empty state of a tab', async () => {
    serve(() => pageOf([]));
    mount({ query: { tab: 'cost-over-cap' } });
    expect(await screen.findByText('Nothing is over the cap')).toBeTruthy();
  });

  it('asks for nothing when a link needs the costs key, and offers the rest', async () => {
    serve(() => pageOf([row({ costs: null })], { costsAvailable: false }));
    mount({
      canSeeCosts: false,
      query: { tab: 'loss', filters: { costStatus: 'estimate', state: 'QLD' } },
    });
    expect(await screen.findByText(/that needs access to delivery costs/)).toBeTruthy();
    expect(urls()).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Show without cost filters' }));
    await screen.findByText('Cedar Lane Halal Meats');
    expect(paramsOf(lastUrl())).toMatchObject({ state: 'QLD' });
    expect(paramsOf(lastUrl())).not.toHaveProperty('costStatus');
    expect(paramsOf(lastUrl())).not.toHaveProperty('tab');
  });

  it('leaves out a count that could not be read', async () => {
    serve(() => pageOf([row()], { counts: { ...COUNTS, costOverCap: null } }));
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    expect(screen.getByRole('button', { name: 'Cost over cap' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Loss (7)' })).toBeTruthy();
  });

  it('says that older deliveries are still missing', async () => {
    serve(() => pageOf([row()], { history: { finished: false, completeFrom: '2026-11-01' } }));
    mount();
    expect(await screen.findByText(/The list is complete from 1 Nov 2026/)).toBeTruthy();
  });

  it('filters by a state of the Market and by a custom range of days', async () => {
    serve(() => pageOf([row()]));
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
    const panel = await screen.findByRole('dialog', { name: 'Filter' });
    fireEvent.change(within(panel).getByLabelText('Field'), { target: { value: 'state' } });
    const values = within(within(panel).getByLabelText('Value')).getAllByRole('option');
    expect(values.slice(1).map((option) => option.textContent)).toEqual([
      'NSW',
      'QLD',
      'Not recorded',
    ]);
    fireEvent.change(within(panel).getByLabelText('Field'), { target: { value: 'paid' } });
    fireEvent.change(within(panel).getByLabelText('Value'), { target: { value: '..' } });
    const asked = urls().length;
    fireEvent.click(within(panel).getByRole('button', { name: 'Apply' }));
    // A range with no day is not applied, and the panel stays open for it.
    expect(within(panel).getByLabelText<HTMLInputElement>('First day').validity.valid).toBe(false);
    expect(urls()).toHaveLength(asked);
    fireEvent.change(within(panel).getByLabelText('First day'), {
      target: { value: '2025-10-05' },
    });
    fireEvent.change(within(panel).getByLabelText('Last day'), {
      target: { value: '2025-10-09' },
    });
    fireEvent.click(within(panel).getByRole('button', { name: 'Apply' }));
    await waitFor(() =>
      expect(paramsOf(lastUrl())).toMatchObject({ from: '2025-10-05', to: '2025-10-09' }),
    );
    expect(screen.getByText('Paid is 5 Oct 2025 to 9 Oct 2025')).toBeTruthy();
  });

  it('exports the shown columns from the same list', async () => {
    serve(() => pageOf([row()]));
    const get = vi.fn(() => Promise.resolve(new Response('', { status: 500 })));
    vi.stubGlobal('fetch', get);
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select order MP-7K3D-9QXA-1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Bulk action' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /^Export/ }));
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Export' }),
    );
    await waitFor(() => expect(get).toHaveBeenCalled());
    const url = String((get.mock.calls[0] as unknown[])[0]);
    expect(url).toContain('reporting/admin/deliveries/export?');
    expect(new URL(url, 'http://x').searchParams.get('columns')).toBe(
      exportColumnIds(DEFAULT_COLUMNS).join(','),
    );
    vi.unstubAllGlobals();
  });
});

describe('the address of the list', () => {
  const link: ListLink = {
    query: {
      tab: 'loss',
      filters: {
        courier: 'zoom2u',
        state: 'QLD',
        freeDelivery: 'offer',
        costStatus: 'estimate',
        paid: '2026-11-24..2026-12-23',
      },
      sellerId: '0190a000-0000-7000-8000-0000000000b1',
      sort: 'result',
      direction: 'asc',
    },
  };

  it('reads back what a link was written from', () => {
    expect(linkOf(Object.fromEntries(linkParams(link)))).toEqual(link);
  });

  it('leaves out what the list does not know', () => {
    expect(
      linkOf({
        tab: 'nope',
        courier: 'pigeon',
        state: 'queensland',
        paidFrom: '2026-02-30',
        sellerId: 'x',
        sort: 'net',
        costStatus: ['estimate', 'unknown'],
      }),
    ).toEqual({ query: {} });
    expect(daysOf('2026-12-23..2026-11-24')).toBeNull();
    expect(filtersOf({ paid: '..' })).toEqual({});
  });

  it('names what no longer holds, never the period of the report', () => {
    const params = linkParams(link);
    params.set('period', '30d');
    const query = { ...DEFAULT_QUERY, ...link.query };
    expect(staleLinkParams(params, query)).toEqual([]);
    expect(staleLinkParams(params, { ...query, tab: 'all', filters: {} })).toEqual([
      'tab',
      'courier',
      'state',
      'freeDelivery',
      'costStatus',
      'paidFrom',
      'paidTo',
    ]);
    expect(staleLinkParams(new URLSearchParams('tab=deliveries&period=7d'), null)).toEqual([]);
  });
});
