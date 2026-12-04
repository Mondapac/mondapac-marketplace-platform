// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import { PICKUP_COLUMNS, PICKUP_DEFAULT_COLUMNS, cleanColumns } from './shipments-columns.ts';
import { ShipmentsList } from './shipments-list.tsx';
import type { ShipmentCounts, ShipmentRow, ShipmentsPage, Tab } from './shipments-types.ts';

// The Pickups list: the Shipments list over the API's `pickup` tabs (Fulfilment phase 5). The
// shared behaviour (paging, search, selection, export) is tested in shipments.spec.tsx; this file
// holds what is the Pickups list's own: its tabs, its query, its columns, filters and saved list.

const call = vi.mocked(callApi);
const money = (amount: string) => ({ amount, currency: 'AUD' });

const row = (over: Partial<ShipmentRow> = {}): ShipmentRow => ({
  sellerOrderId: '0190a000-0000-7000-8000-0000000000d1',
  reference: 'MP-7K3D-9QXA-1',
  orderId: '0190a000-0000-7000-8000-000000000001',
  sellerId: '0190a000-0000-7000-8000-0000000000b1',
  storeName: 'Halal Bakery',
  accountId: '0190a000-0000-7000-8000-0000000000c1',
  customer: { displayName: 'Fatima R.', email: 'fatima@example.com' },
  paidAt: '2026-11-10T01:30:00.000Z',
  deliveryMethod: 'pickup',
  deliveryWindow: null,
  stage: 'ready',
  fulfilment: 'to-ship',
  acceptedAt: '2026-11-10T01:40:00.000Z',
  acceptBy: null,
  readyAt: '2026-11-10T03:00:00.000Z',
  collectBy: '2026-11-17T03:00:00.000Z',
  cancelledAt: null,
  cancelKind: null,
  rejectReason: null,
  shippedAt: null,
  deliveredAt: null,
  carrier: null,
  trackingRef: null,
  fleet: null,
  deliveryAttention: null,
  costOverCap: false,
  carrierProgress: null,
  shipping: money('0'),
  total: money('1550'),
  refunded: money('0'),
  actions: ['view-order'],
  ...over,
});

const counts = (pickup: ShipmentCounts['pickup']): ShipmentCounts => ({
  awaitingAcceptance: 0,
  toPrepare: 0,
  ready: 0,
  pickupWaiting: 0,
  shipped: 0,
  delivered: 0,
  cancelled: 0,
  refunded: 0,
  attention: 0,
  costOverCap: 0,
  courier: { waiting: 5, problems: 1, booked: 0, 'on-the-way': 0, delivered: 0, all: 6 },
  pickup,
});
const COUNTS = counts({ waiting: 2, collected: 40, uncollected: 3, all: 48 });

const pageOf = (rows: ShipmentRow[], over: Partial<ShipmentsPage> = {}): ShipmentsPage => ({
  shipments: rows,
  counts: COUNTS,
  carrierProgressAvailable: false,
  total: rows.length,
  page: 1,
  pageSize: 25,
  nextCursor: null,
  searchCapped: false,
  searchScope: null,
  ...over,
});

/** The list answers by URL; the saved-filter route is absent unless a test asks for it. */
function serve(answer: (url: string) => ShipmentsPage) {
  call.mockImplementation((_method, path) => {
    if (path.startsWith('lists/admin/saved-filters')) {
      return Promise.resolve({ ok: false, failure: { status: 404, code: 'not-found' } } as never);
    }
    return Promise.resolve({ ok: true, status: 200, body: answer(path) } as never);
  });
}
const listUrls = () =>
  call.mock.calls.map((entry) => entry[1]).filter((url) => !url.startsWith('lists/'));
const lastUrl = () => listUrls()[listUrls().length - 1]!;
const paramsOf = (url: string) => Object.fromEntries(new URL(`http://x/${url}`).searchParams);
const chip = (label: string) => screen.getByRole('button', { name: new RegExp(`^${label}`, 'u') });

function mount(
  options: { tab?: Tab | null; paging?: 'pages' | 'prev-next'; canReissue?: boolean } = {},
) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <ShipmentsList
        scope="pickups"
        paging={options.paging ?? 'pages'}
        accountId="acc-1"
        canReissuePickupCode={options.canReissue ?? false}
        csrfToken="csrf"
        marketId="AU"
        zone="Australia/Brisbane"
        tab={options.tab === undefined ? 'pickup-all' : options.tab}
      />
    </NextIntlClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
});
afterEach(() => cleanup());

describe('Pickups tabs', () => {
  it('shows the pickup tabs with their counts, in the order of the work', async () => {
    serve(() => pageOf([row()]));
    mount();
    await screen.findByText('Halal Bakery');
    expect(
      screen
        .getAllByRole('button')
        .filter((button) => button.hasAttribute('aria-pressed'))
        .map((tab) => tab.textContent),
    ).toEqual(['Waiting for collection (2)', 'Collected (40)', 'Not collected (3)', 'All (48)']);
    expect(chip('All').getAttribute('aria-pressed')).toBe('true');
    expect(chip('Not collected').getAttribute('title')).toMatch(/Cancelled and refunded/);
  });

  it('asks for the pickup tab, never a courier tab, and goes back to page 1', async () => {
    serve(() => pageOf([row()], { total: 80 }));
    mount();
    await screen.findByText('Halal Bakery');
    expect(paramsOf(listUrls()[0]!)).toMatchObject({ pickup: 'all', page: '1' });
    expect(paramsOf(listUrls()[0]!)).not.toHaveProperty('courier');
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(lastUrl()).toContain('page=2'));
    for (const [name, pickup] of [
      ['Collected', 'collected'],
      ['Not collected', 'uncollected'],
      ['Waiting for collection', 'waiting'],
      ['All', 'all'],
    ] as const) {
      fireEvent.click(chip(name));
      await waitFor(() => expect(paramsOf(lastUrl())['pickup']).toBe(pickup));
      expect(paramsOf(lastUrl())).toMatchObject({ page: '1' });
      expect(paramsOf(lastUrl())).not.toHaveProperty('courier');
    }
  });

  it('opens Waiting for collection with the oldest ready mark first, and leaves that sort behind', async () => {
    serve(() => pageOf([row()]));
    mount({ tab: 'pickup-waiting' });
    await screen.findByText('Halal Bakery');
    expect(paramsOf(lastUrl())).toMatchObject({
      pickup: 'waiting',
      sort: 'ready',
      direction: 'asc',
    });
    expect(screen.getByText('Sorted by Ready: Oldest first')).toBeTruthy();
    fireEvent.click(chip('Collected'));
    await waitFor(() => expect(paramsOf(lastUrl())['pickup']).toBe('collected'));
    expect(paramsOf(lastUrl())).toMatchObject({ sort: 'paid', direction: 'desc' });
  });

  it('with no link opens on Waiting for collection when something waits, else on All', async () => {
    serve((url) =>
      pageOf([row()], {
        counts: url.includes('pickup=waiting')
          ? COUNTS
          : counts({ waiting: 2, collected: 40, uncollected: 3, all: 48 }),
      }),
    );
    mount({ tab: null });
    await waitFor(() => expect(paramsOf(lastUrl())['pickup']).toBe('waiting'));
    cleanup();
    call.mockReset();
    serve(() =>
      pageOf([row()], { counts: counts({ waiting: 0, collected: 4, uncollected: 0, all: 4 }) }),
    );
    mount({ tab: null });
    await screen.findByText('Halal Bakery');
    expect(paramsOf(lastUrl())['pickup']).toBe('all');
  });

  it('says what an empty tab means, in pickup words', async () => {
    serve(() => pageOf([]));
    mount({ tab: 'pickup-waiting' });
    expect(await screen.findByText('No pickup is waiting for collection')).toBeTruthy();
    expect(screen.queryByText(/No parcel is waiting for a courier/)).toBeNull();
  });
});

describe('Pickups columns, filters and saved filters', () => {
  it('shows collect by on the waiting tab, and not the courier columns', async () => {
    serve(() => pageOf([row()]));
    mount({ tab: 'pickup-waiting' });
    await screen.findByText('Halal Bakery');
    expect(screen.getByRole('columnheader', { name: /Collect by/ })).toBeTruthy();
    expect(screen.queryByRole('columnheader', { name: /Carrier/ })).toBeNull();
    expect(screen.queryByRole('columnheader', { name: /Delivery$/ })).toBeNull();
  });

  it('offers only the filters of a pickup: Cancelled by and Paid', async () => {
    serve(() => pageOf([row()]));
    mount();
    await screen.findByText('Halal Bakery');
    fireEvent.click(screen.getByRole('button', { name: /^Filter/ }));
    const panel = screen.getByRole('dialog');
    expect(within(panel).getByText('Filter pickups')).toBeTruthy();
    const field = within(panel).getByLabelText('Field');
    const options = [...field.querySelectorAll('option')].map((option) => option.textContent);
    expect(options).toEqual(expect.arrayContaining(['Cancelled by', 'Paid']));
    expect(options).not.toContain('Delivery method');
    expect(options).not.toContain('Delivery problem');
    expect(options).not.toContain('Shipped');
  });

  it('asks for the saved filters of its own list', async () => {
    serve(() => pageOf([row()]));
    mount();
    await screen.findByText('Halal Bakery');
    const saved = call.mock.calls
      .map((entry) => entry[1])
      .filter((url) => url.startsWith('lists/'));
    expect(saved.length).toBeGreaterThan(0);
    expect(saved.every((url) => url.includes('admin.ordering.pickups'))).toBe(true);
  });

  it('keeps its own column choice, from the pickup columns only', () => {
    expect(cleanColumns(undefined, 'pickups')).toEqual(PICKUP_DEFAULT_COLUMNS);
    // A courier column saved by mistake is dropped; a pickup one is kept.
    expect(cleanColumns(['carrier', 'collect-by', 'fleet', 'store'], 'pickups')).toEqual([
      'collect-by',
      'store',
    ]);
    expect(PICKUP_COLUMNS).not.toContain('carrier');
    expect(PICKUP_COLUMNS).not.toContain('fleet');
    expect(PICKUP_COLUMNS).not.toContain('fee');
  });
});

describe('Pickups row action: Issue a new pickup code (BUG-F08)', () => {
  const menuOf = (reference: string) => {
    fireEvent.click(screen.getByRole('button', { name: `Actions for order ${reference}` }));
    return screen.getAllByRole('menuitem').map((item) => item.textContent);
  };

  it('offers it on a ready pickup, only to an admin who may issue codes', async () => {
    serve(() => pageOf([row()]));
    mount({ canReissue: true });
    await screen.findByText('Halal Bakery');
    expect(menuOf('MP-7K3D-9QXA-1')).toEqual(['View order', 'Issue a new pickup code…']);
    cleanup();
    mount();
    await screen.findByText('Halal Bakery');
    expect(menuOf('MP-7K3D-9QXA-1')).toEqual(['View order']);
  });

  it('is not offered on a collected or cancelled pickup', async () => {
    serve(() =>
      pageOf([
        row({
          stage: 'delivered',
          fulfilment: 'delivered',
          deliveredAt: '2026-11-11T02:00:00.000Z',
        }),
      ]),
    );
    mount({ canReissue: true });
    await screen.findByText('Halal Bakery');
    expect(menuOf('MP-7K3D-9QXA-1')).toEqual(['View order']);
  });

  it('asks first, then posts the reissue for that seller order', async () => {
    serve(() => pageOf([row()]));
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
      this.removeAttribute('open');
    };
    mount({ canReissue: true });
    await screen.findByText('Halal Bakery');
    menuOf('MP-7K3D-9QXA-1');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Issue a new pickup code…' }));
    expect(await screen.findByText('Issue a new pickup code?')).toBeTruthy();
    expect(call.mock.calls.some((entry) => String(entry[1]).includes('pickup-code/reissue'))).toBe(
      false,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Issue new code' }));
    await waitFor(() =>
      expect(
        call.mock.calls.some(
          (entry) =>
            entry[0] === 'POST' &&
            entry[1] ===
              'ordering/admin/orders/0190a000-0000-7000-8000-000000000001/seller-orders/0190a000-0000-7000-8000-0000000000d1/pickup-code/reissue',
        ),
      ).toBe(true),
    );
  });
});

describe('Pickups words (BUG-F06, BUG-F09)', () => {
  const collected = row({
    stage: 'delivered',
    fulfilment: 'delivered',
    deliveredAt: '2026-11-11T02:00:00.000Z',
    collectBy: null,
  });

  it('calls a handed-over pickup Collected, with a Collected column on the Collected tab', async () => {
    serve(() => pageOf([collected]));
    mount({ tab: 'pickup-collected' });
    await screen.findByText('Halal Bakery');
    const table = screen.getByRole('table');
    expect(within(table).getAllByText('Collected').length).toBeGreaterThan(0);
    expect(within(table).queryByText('Delivered')).toBeNull();
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((cell) => cell.textContent),
    ).toContain('Collected');
  });

  it('names the table Pickups and offers no tracking reference search', async () => {
    serve(() => pageOf([row()]));
    mount();
    await screen.findByText('Halal Bakery');
    expect(
      within(screen.getByRole('table')).getByText('Pickups', { selector: 'caption' }),
    ).toBeTruthy();
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByRole('option', { name: 'Tracking reference' })).toBeNull();
  });

  it('gives each tab its visible label as its name, and the help text only as a hint', async () => {
    serve(() => pageOf([row()]));
    mount();
    await screen.findByText('Halal Bakery');
    const tab = chip('Not collected');
    expect(tab.getAttribute('aria-label')).toBe('Not collected (3)');
    expect(tab.getAttribute('title')).toMatch(/Cancelled and refunded/);
  });
});
