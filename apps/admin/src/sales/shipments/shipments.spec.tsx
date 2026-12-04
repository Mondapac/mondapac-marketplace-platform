// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { Badge, visibleNavItems, toast, Toaster, type BadgeTone } from '@mondapac/ui';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';
import { adminNav } from '../../nav.ts';

const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import { ShipmentsList } from './shipments-list.tsx';
import {
  DEFAULT_COLUMNS,
  OPTIONAL_COLUMNS,
  cleanColumns,
  exportColumnIds,
} from './shipments-columns.ts';
import type { ShipmentRow, ShipmentsPage, Tab } from './shipments-types.ts';

const call = vi.mocked(callApi);
const BRISBANE = 'Australia/Brisbane';
const LOS_ANGELES = 'America/Los_Angeles';
// 2026-11-16 20:30 UTC: already the 17th in Brisbane, still the 16th in Los Angeles.
const NOW = new Date('2026-11-16T20:30:00.000Z');

const ORDER = '0190a000-0000-7000-8000-000000000001';
const SELLER = '0190a000-0000-7000-8000-0000000000b1';
const ACCOUNT = '0190a000-0000-7000-8000-0000000000c1';
const cursor = (n: number) => `${1763300000000 + n}.0190a000-0000-7000-8000-0000000000a${n}`;
const money = (amount: string, currency = 'AUD') => ({ amount, currency });

const row = (over: Partial<ShipmentRow> = {}): ShipmentRow => ({
  sellerOrderId: '0190a000-0000-7000-8000-0000000000d1',
  reference: 'MP-7K3D-9QXA-1',
  orderId: ORDER,
  sellerId: SELLER,
  storeName: 'Cedar Lane Halal Meats',
  accountId: ACCOUNT,
  customer: { displayName: 'Ada Lovelace', email: 'ada@example.com' },
  paidAt: '2026-11-10T01:30:00.000Z',
  deliveryMethod: 'same_day',
  deliveryWindow: null,
  stage: 'shipped',
  fulfilment: 'shipped',
  acceptedAt: '2026-11-10T01:40:00.000Z',
  acceptBy: null,
  readyAt: '2026-11-10T03:00:00.000Z',
  collectBy: null,
  cancelledAt: null,
  cancelKind: null,
  rejectReason: null,
  shippedAt: '2026-11-10T05:00:00.000Z',
  deliveredAt: null,
  carrier: 'Swift Couriers',
  trackingRef: 'SC 4471 99',
  fleet: 'swift',
  deliveryAttention: null,
  costOverCap: false,
  carrierProgress: null,
  shipping: money('990'),
  total: money('12550'),
  refunded: money('0'),
  actions: ['view-order', 'copy-tracking-reference'],
  ...over,
});
const COUNTS = {
  awaitingAcceptance: 6,
  toPrepare: 5,
  ready: 4,
  pickupWaiting: 9,
  shipped: 3,
  delivered: 2,
  cancelled: 8,
  refunded: 1,
  attention: 7,
  costOverCap: 0,
};
const pageOf = (shipments: ShipmentRow[], over: Partial<ShipmentsPage> = {}): ShipmentsPage => ({
  shipments,
  counts: COUNTS,
  carrierProgressAvailable: true,
  total: shipments.length,
  page: 1,
  pageSize: 25,
  nextCursor: null,
  searchCapped: false,
  searchScope: null,
  ...over,
});
/** The answer of Previous and next: no total, no page. */
const cursorPage = (shipments: ShipmentRow[], nextCursor: string | null = null) =>
  pageOf(shipments, { total: null, page: null, nextCursor });

type SavedRoute = (method: string, path: string, body: unknown, csrf?: string) => Promise<never>;
/** Until a test says otherwise the saved-filter route is not there: the controls stay hidden. */
const noSavedRoute: SavedRoute = () =>
  Promise.resolve({ ok: false, failure: { status: 404, code: 'not-found' } } as never);

type Answer = ShipmentsPage | 'fail' | 'denied' | 'unauthenticated' | 'search-down';

/** The list answers by URL, so the order of the calls does not matter. */
function serve(answer: (url: string) => Answer, saved: SavedRoute = noSavedRoute) {
  call.mockImplementation((method, path, body, csrf) => {
    if (path.startsWith('lists/admin/saved-filters')) return saved(method, path, body, csrf);
    const result = answer(path);
    if (result === 'fail') {
      return Promise.resolve({ ok: false, failure: { status: 503, code: 'access.unavailable' } });
    }
    if (result === 'denied') {
      return Promise.resolve({ ok: false, failure: { status: 403, code: 'access.denied' } });
    }
    if (result === 'unauthenticated') {
      return Promise.resolve({ ok: false, failure: { status: 401, code: 'session.invalid' } });
    }
    if (result === 'search-down') {
      return Promise.resolve({
        ok: false,
        failure: { status: 503, code: 'ordering.search-unavailable' },
      });
    }
    return Promise.resolve({ ok: true, status: 200, body: result } as never);
  });
}
/** The list's own requests (the saved-filter routes have their own helper). */
const urls = () =>
  call.mock.calls
    .map((entry) => entry[1])
    .filter((url) => !url.startsWith('lists/admin/saved-filters'));
const lastUrl = () => urls()[urls().length - 1]!;
const paramsOf = (url: string) => Object.fromEntries(new URL(`http://x/${url}`).searchParams);

const GROUP_OF_CHIP: Record<string, string> = {
  'Courier problems': 'Needs action',
  'Awaiting acceptance': 'Needs action',
  'Pickup waiting': 'Needs action',
  'To prepare': 'In progress',
  Ready: 'In progress',
  Shipped: 'In progress',
  Delivered: 'Closed',
  Cancelled: 'Closed',
  Refunded: 'Closed',
};
/** The chip of a stage tab; its group is opened first when another group is on show. */
function chip(label: string): HTMLElement {
  const name = new RegExp(`^${label}`, 'u');
  const found = screen.queryByRole('radio', { name });
  if (found !== null) return found;
  fireEvent.click(screen.getByRole('tab', { name: new RegExp(`^${GROUP_OF_CHIP[label]}`, 'u') }));
  return screen.getByRole('radio', { name });
}

function mount(
  options: {
    paging?: 'pages' | 'prev-next';
    zone?: string;
    marketId?: string;
    sellerId?: string | null;
    tab?: Tab | null;
    locale?: string;
    /** Open as the page does with no link (Needs action rule); other tests start on All. */
    startup?: boolean;
  } = {},
) {
  return render(
    <NextIntlClientProvider locale={options.locale ?? 'en-AU'} messages={messages}>
      <ShipmentsList
        paging={options.paging ?? 'pages'}
        accountId="acc-1"
        marketId={options.marketId ?? 'AU'}
        zone={options.zone ?? BRISBANE}
        sellerId={options.sellerId ?? null}
        tab={options.tab ?? (options.startup === true ? null : 'all')}
      />
      <Toaster labels={{ region: messages.toast.region, close: messages.toast.close }} />
    </NextIntlClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  toast.dismiss();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Shipments page numbers', () => {
  it('asks for page 1, Paid newest first, and shows the header, tabs and sorted line', async () => {
    serve(() => pageOf([row()], { total: 143 }));
    mount();
    expect(await screen.findByRole('link', { name: 'Order MP-7K3D-9QXA-1' })).toBeTruthy();
    expect(urls()[0]).toBe('ordering/admin/shipments?page=1&pageSize=25&sort=paid&direction=desc');
    expect(screen.queryByText(/One row for each seller in each paid order\./u)).toBeNull();
    // The zone is no longer written on the page: it is in the Help panel, the account menu and the row times.
    expect(
      screen.queryByText(/(Times|Dates)( and days)?( are shown)?( are)? in [A-Z]/u),
    ).toBeNull();
    expect(screen.getByText('Sorted by Paid: Newest first')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sort' })).toBeTruthy();
    expect(screen.getByText('1 to 1 of 143')).toBeTruthy();
    // Read only: no Add or Import, and the saved filter UI is hidden.
    expect(screen.queryByRole('button', { name: 'Manage filters' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Save filter/ })).toBeNull();
  });

  it('shows the tab counts: All is the sum of the stages, Courier problems its own count', async () => {
    serve(() => pageOf([row()]));
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    // The group numbers are sums of their stages (Pickup waiting sits inside Ready, so they
    // need not add up to All).
    const group = (name: RegExp) => screen.getByRole('tab', { name });
    expect(group(/^All\s*29$/u).getAttribute('aria-selected')).toBe('true');
    expect(group(/^Needs action\s*22$/u)).toBeTruthy();
    expect(group(/^In progress\s*12$/u)).toBeTruthy();
    expect(group(/^Closed\s*11$/u)).toBeTruthy();
    for (const name of [
      'Courier problems (7)',
      'Awaiting acceptance (6)',
      'Pickup waiting (9)',
      'To prepare (5)',
      'Ready (4)',
      'Shipped (3)',
      'Delivered (2)',
      'Cancelled (8)',
      'Refunded (1)',
    ]) {
      expect(chip(name.replace(/ \(\d+\)$/u, '')).textContent).toBe(name);
    }
    expect(chip('Refunded').getAttribute('title')).toMatch(
      /Not cancelled, but refunded in full before shipping/,
    );
    expect(chip('Awaiting acceptance').getAttribute('title')).toMatch(
      /hasn't accepted or rejected yet/,
    );
  });

  it('sends attention=any for Courier problems and the stage for a stage tab, back on page 1', async () => {
    serve(() => pageOf([row()], { total: 80 }));
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(lastUrl()).toContain('page=2'));
    fireEvent.click(chip('Courier problems'));
    await waitFor(() => expect(paramsOf(lastUrl())['attention']).toBe('any'));
    expect(paramsOf(lastUrl())).toMatchObject({ page: '1' });
    expect(paramsOf(lastUrl())).not.toHaveProperty('stage');
    fireEvent.click(chip('To prepare'));
    await waitFor(() => expect(paramsOf(lastUrl())['stage']).toBe('to-prepare'));
    expect(paramsOf(lastUrl())).not.toHaveProperty('attention');
  });

  it('opens Awaiting acceptance soonest deadline first, and goes back to the default sort after', async () => {
    serve(() => pageOf([row()]));
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    fireEvent.click(chip('Awaiting acceptance'));
    await waitFor(() => expect(paramsOf(lastUrl())['stage']).toBe('awaiting-acceptance'));
    expect(paramsOf(lastUrl())).toMatchObject({ sort: 'accept-by', direction: 'asc' });
    expect(screen.getByText('Sorted by Accept by: Soonest first')).toBeTruthy();
    fireEvent.click(chip('Cancelled'));
    await waitFor(() => expect(paramsOf(lastUrl())['stage']).toBe('cancelled'));
    expect(paramsOf(lastUrl())).toMatchObject({ sort: 'paid', direction: 'desc' });
  });

  it("opens the tab a work-queue link names, with that queue's own sort", async () => {
    serve(() => pageOf([row()]));
    mount({ tab: 'awaiting-acceptance' });
    await screen.findByText('Cedar Lane Halal Meats');
    expect(paramsOf(lastUrl())).toMatchObject({
      stage: 'awaiting-acceptance',
      sort: 'accept-by',
      direction: 'asc',
    });
  });

  it('opens Pickup waiting oldest ready mark first, and goes back to the default sort after', async () => {
    serve(() => pageOf([row()]));
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    fireEvent.click(chip('Pickup waiting'));
    await waitFor(() => expect(paramsOf(lastUrl())['deliveryMethod']).toBe('pickup'));
    expect(paramsOf(lastUrl())).toMatchObject({ stage: 'ready', sort: 'ready', direction: 'asc' });
    expect(screen.getByText('Sorted by Ready: Oldest first')).toBeTruthy();
    fireEvent.click(chip('Shipped'));
    await waitFor(() => expect(paramsOf(lastUrl())['stage']).toBe('shipped'));
    expect(paramsOf(lastUrl())).toMatchObject({ sort: 'paid', direction: 'desc' });
    expect(paramsOf(lastUrl())).not.toHaveProperty('deliveryMethod');
  });

  it('shows when a ready pickup is cancelled if not collected, and a badge once that has passed', async () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    const pickup = {
      stage: 'ready',
      fulfilment: 'to-ship',
      deliveryMethod: 'pickup',
      shippedAt: null,
      carrier: null,
      trackingRef: null,
    } as const;
    serve(() =>
      pageOf([
        row({ ...pickup, collectBy: '2026-11-16T21:00:00.000Z' }),
        row({
          ...pickup,
          sellerOrderId: '0190a000-0000-7000-8000-0000000000d2',
          reference: 'MP-7K3D-9QXA-2',
          collectBy: '2026-11-16T20:00:00.000Z',
        }),
        row({
          ...pickup,
          sellerOrderId: '0190a000-0000-7000-8000-0000000000d3',
          reference: 'MP-7K3D-9QXA-3',
        }),
      ]),
    );
    mount();
    // 21:00 UTC is 7:00 am on the 17th in Brisbane.
    expect(await screen.findByText(/^Cancels if not collected by 17 Nov/)).toBeTruthy();
    expect(screen.getByText(/^Collection time passed 17 Nov/)).toBeTruthy();
    expect(screen.getAllByText(/collected by|Collection time/)).toHaveLength(2);
  });

  it('shows the deadline of an order awaiting acceptance, and who cancelled a cancelled one', async () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    serve(() =>
      pageOf([
        row({
          sellerOrderId: '0190a000-0000-7000-8000-0000000000d2',
          reference: 'MP-7K3D-9QXA-2',
          stage: 'awaiting-acceptance',
          fulfilment: 'to-ship',
          acceptedAt: null,
          acceptBy: '2026-11-16T21:00:00.000Z',
          readyAt: null,
          shippedAt: null,
          carrier: null,
          trackingRef: null,
        }),
        row({
          sellerOrderId: '0190a000-0000-7000-8000-0000000000d3',
          reference: 'MP-7K3D-9QXA-3',
          stage: 'awaiting-acceptance',
          fulfilment: 'to-ship',
          acceptedAt: null,
          acceptBy: '2026-11-16T20:00:00.000Z',
          readyAt: null,
          shippedAt: null,
          carrier: null,
          trackingRef: null,
        }),
        row({
          sellerOrderId: '0190a000-0000-7000-8000-0000000000d4',
          reference: 'MP-7K3D-9QXA-4',
          stage: 'cancelled',
          fulfilment: 'to-ship',
          acceptedAt: null,
          readyAt: null,
          shippedAt: null,
          carrier: null,
          trackingRef: null,
          cancelledAt: '2026-11-16T19:00:00.000Z',
          cancelKind: 'seller-rejected',
          rejectReason: 'closed',
        }),
        row({
          sellerOrderId: '0190a000-0000-7000-8000-0000000000d5',
          reference: 'MP-7K3D-9QXA-5',
          stage: 'cancelled',
          fulfilment: 'to-ship',
          cancelledAt: '2026-11-16T19:30:00.000Z',
          cancelKind: 'something-new',
        }),
      ]),
    );
    mount();
    // 21:00 UTC is 7:00 am on the 17th in Brisbane.
    expect(await screen.findByText(/^Accept by 17 Nov/)).toBeTruthy();
    expect(screen.getByText(/^Deadline passed 17 Nov/)).toBeTruthy();
    expect(screen.getByText('Rejected by the seller: Store closed')).toBeTruthy();
    // A cancel code this panel does not know yet still says Cancelled.
    expect(screen.getAllByText('Cancelled').length).toBeGreaterThan(0);
  });

  it('filters by who cancelled, with its chip', async () => {
    serve(() => pageOf([row()]));
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
    const panel = await screen.findByRole('dialog', { name: 'Filter' });
    fireEvent.change(within(panel).getByLabelText('Field'), { target: { value: 'cancelKind' } });
    fireEvent.change(within(panel).getByLabelText('Value'), { target: { value: 'expired' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(paramsOf(lastUrl())['cancelKind']).toBe('expired'));
    expect(
      screen.getByText('Cancelled by is No answer from the seller in time', { exact: false }),
    ).toBeTruthy();
  });

  it('sorts by Total, highest first, and then lowest first', async () => {
    serve(() => pageOf([row()]));
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    fireEvent.click(screen.getByRole('button', { name: 'Sort' }));
    const panel = await screen.findByRole('dialog', { name: 'Sort' });
    fireEvent.click(within(panel).getByRole('radio', { name: 'Total' }));
    await waitFor(() => expect(lastUrl()).toContain('sort=total&direction=desc'));
    fireEvent.click(within(panel).getByRole('radio', { name: 'Lowest first' }));
    await waitFor(() => expect(lastUrl()).toContain('sort=total&direction=asc'));
    expect(screen.getByText('Sorted by Total: Lowest first')).toBeTruthy();
  });

  it('stops page numbers at row 10,000, with the banner, and sends no page past 400', async () => {
    serve((url) => pageOf([row()], { total: 12_345, page: Number(paramsOf(url)['page']) }));
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    expect(
      screen.getByText(/Page numbers stop at the first 10,000 shipments\. Narrow the filters/),
    ).toBeTruthy();
    expect(screen.getByText('1 to 1 of 12,345')).toBeTruthy();
    // The banner sits above the table, with the other banners.
    const banner = screen.getByText(/Page numbers stop at the first 10,000 shipments/);
    expect(
      banner.compareDocumentPosition(screen.getByRole('table')) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Page 400' }));
    await waitFor(() => expect(lastUrl()).toContain('page=400'));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Next' })).toHaveProperty('disabled', true),
    );
    expect(screen.queryByRole('button', { name: 'Page 401' })).toBeNull();
    // The footer's own "narrow" notice would repeat the banner: only the banner shows.
    expect(screen.queryByText('Narrow the list to see more.')).toBeNull();
  });

  it('has no rows-per-page choice (one size), and keeps the range line', async () => {
    serve(() => pageOf([row()]));
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    expect(screen.queryByLabelText('Rows per page')).toBeNull();
    expect(screen.getByText('1 to 1 of 1')).toBeTruthy();
  });

  it('goes back to the last page that has rows when the page asked for is empty', async () => {
    serve((url) =>
      paramsOf(url)['page'] === '2'
        ? // The second page emptied while the admin was on the first one.
          pageOf([], { total: 25, page: 2 })
        : pageOf([row()], { total: 30, page: 1 }),
    );
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    fireEvent.click(screen.getByRole('button', { name: 'Page 2' }));
    await waitFor(() => expect(urls().some((url) => url.includes('page=2'))).toBe(true));
    await waitFor(() => expect(lastUrl()).toContain('page=1'));
    expect(await screen.findByText('Cedar Lane Halal Meats')).toBeTruthy();
  });
});

describe('Shipments Previous and next', () => {
  it('sends the limit alone, hides Sort, says Newest first and shows no total', async () => {
    serve(() => cursorPage([row()], cursor(1)));
    mount({ paging: 'prev-next' });
    await screen.findByText('Cedar Lane Halal Meats');
    expect(urls()[0]).toBe('ordering/admin/shipments?limit=25');
    expect(screen.queryByRole('button', { name: 'Sort' })).toBeNull();
    expect(screen.getByText('Newest first')).toBeTruthy();
    expect(screen.queryByText(/ of /)).toBeNull();
    expect(screen.queryByRole('navigation', { name: 'Pages' })).toBeNull();
    // The tab counts still show.
    expect(screen.getByRole('tab', { name: /^All\s*29$/u })).toBeTruthy();
  });

  it('walks the cursor stack forward and back, never mixing a cursor with page or sort', async () => {
    serve((url) => {
      const sent = paramsOf(url)['cursor'];
      if (sent === undefined) return cursorPage([row({ storeName: 'First Store' })], cursor(1));
      if (sent === cursor(1)) return cursorPage([row({ storeName: 'Second Store' })], cursor(2));
      return cursorPage([row({ storeName: 'Third Store' })], null);
    });
    mount({ paging: 'prev-next' });
    await screen.findByText('First Store');
    const previous = screen.getByRole('button', { name: 'Previous' });
    expect(previous).toHaveProperty('disabled', true);
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByText('Second Store');
    expect(lastUrl()).toBe(
      `ordering/admin/shipments?limit=25&cursor=${encodeURIComponent(cursor(1))}`,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByText('Third Store');
    expect(screen.getByRole('button', { name: 'Next' })).toHaveProperty('disabled', true);
    fireEvent.click(screen.getByRole('button', { name: 'Previous' }));
    await screen.findByText('Second Store');
    expect(lastUrl()).toContain(`cursor=${encodeURIComponent(cursor(1))}`);
    fireEvent.click(screen.getByRole('button', { name: 'Previous' }));
    await screen.findByText('First Store');
    expect(lastUrl()).toBe('ordering/admin/shipments?limit=25');
    for (const url of urls()) {
      for (const key of ['page', 'pageSize', 'sort', 'direction']) {
        expect(paramsOf(url)).not.toHaveProperty(key);
      }
    }
  });

  it('starts again from the first cursor when a tab or a filter changes', async () => {
    serve((url) =>
      paramsOf(url)['cursor'] === undefined
        ? cursorPage([row()], cursor(1))
        : cursorPage([row()], null),
    );
    mount({ paging: 'prev-next' });
    await screen.findByText('Cedar Lane Halal Meats');
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(lastUrl()).toContain('cursor='));
    fireEvent.click(chip('Shipped'));
    await waitFor(() => expect(lastUrl()).toBe('ordering/admin/shipments?stage=shipped&limit=25'));
    expect(screen.getByRole('button', { name: 'Previous' })).toHaveProperty('disabled', true);
  });

  it('shows no match count with the chips, and offers "Select all matching" without a number', async () => {
    serve(() => cursorPage([row()], cursor(1)));
    mount({ paging: 'prev-next' });
    await screen.findByText('Cedar Lane Halal Meats');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select all shipments on this page' }));
    expect(screen.getByRole('button', { name: 'Select all matching' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Select all matching' }));
    expect(screen.getByText('All matching shipments are selected')).toBeTruthy();
  });
});

describe('Shipments search', () => {
  const ID = '0190a000-0000-7000-8000-0000000000e5';
  const box = () => screen.getByRole('searchbox', { name: 'Search' });

  it('sends a UUID as q on Enter, and a name as search after the typing pause', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    serve(() => pageOf([row()]));
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    fireEvent.change(box(), { target: { value: ` ${ID} ` } });
    fireEvent.keyDown(box(), { key: 'Enter' });
    await waitFor(() => expect(paramsOf(lastUrl())['q']).toBe(ID));
    expect(paramsOf(lastUrl())).not.toHaveProperty('search');
    expect(screen.getByText(`Search: "${ID}"`)).toBeTruthy();

    fireEvent.change(box(), { target: { value: ' Cedar ' } });
    await act(() => vi.advanceTimersByTimeAsync(400));
    await waitFor(() => expect(paramsOf(lastUrl())['search']).toBe('Cedar'));
    expect(paramsOf(lastUrl())).not.toHaveProperty('q');
    expect(screen.getByText('Search: "Cedar"')).toBeTruthy();
  });

  it('shows the one-character hint only after Enter or leaving the box, not at the first keystroke', async () => {
    serve(() => pageOf([row()]));
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    fireEvent.change(box(), { target: { value: 'a' } });
    expect(screen.queryByText('Type at least 2 characters.')).toBeNull();
    fireEvent.blur(box());
    expect(
      screen
        .getAllByRole('status')
        .map((node) => node.textContent)
        .join(''),
    ).toContain('Type at least 2 characters.');
    // Typing again takes it away until the box is left again.
    fireEvent.change(box(), { target: { value: 'b' } });
    expect(screen.queryByText('Type at least 2 characters.')).toBeNull();
  });

  it('asks for nothing from one character and shows the hint under the box', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    serve(() => pageOf([row()]));
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    const before = urls().length;
    fireEvent.change(box(), { target: { value: 'a' } });
    fireEvent.keyDown(box(), { key: 'Enter' });
    await act(() => vi.advanceTimersByTimeAsync(600));
    expect(screen.getByText('Type at least 2 characters.')).toBeTruthy();
    expect(urls()).toHaveLength(before);
    expect(screen.queryByText(/^Search: /)).toBeNull();
    // A second character asks, and the hint goes.
    fireEvent.change(box(), { target: { value: 'ab' } });
    fireEvent.keyDown(box(), { key: 'Enter' });
    await waitFor(() => expect(paramsOf(lastUrl())['search']).toBe('ab'));
    expect(screen.queryByText('Type at least 2 characters.')).toBeNull();
  });

  it('sends the tracking scope as q as typed, even one character, and words its chip', async () => {
    serve(() => pageOf([row()]));
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    fireEvent.change(screen.getByLabelText('Search by'), { target: { value: 'tracking' } });
    expect(box().getAttribute('placeholder')).toBe('Tracking reference, exact');
    fireEvent.change(box(), { target: { value: ' SC 4471 99 ' } });
    fireEvent.keyDown(box(), { key: 'Enter' });
    await waitFor(() => expect(paramsOf(lastUrl())['q']).toBe('SC 4471 99'));
    expect(paramsOf(lastUrl())).not.toHaveProperty('search');
    expect(screen.getByText('Tracking: "SC 4471 99"')).toBeTruthy();
    fireEvent.change(box(), { target: { value: '7' } });
    fireEvent.keyDown(box(), { key: 'Enter' });
    await waitFor(() => expect(paramsOf(lastUrl())['q']).toBe('7'));
    expect(screen.queryByText('Type at least 2 characters.')).toBeNull();
  });

  it.each(['SC/4471', 'AB:12', '-abc', 'abc-', 'x'.repeat(5) + '!'])(
    'does not send %s as a tracking reference, and says which characters are allowed',
    async (text) => {
      serve(() => pageOf([row()]));
      mount();
      await screen.findByText('Cedar Lane Halal Meats');
      fireEvent.change(screen.getByLabelText('Search by'), { target: { value: 'tracking' } });
      const before = urls().length;
      fireEvent.change(box(), { target: { value: text } });
      fireEvent.keyDown(box(), { key: 'Enter' });
      expect(
        screen.getByText('Tracking references use letters, digits, spaces and . _ # -.'),
      ).toBeTruthy();
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
      expect(urls()).toHaveLength(before);
      expect(screen.queryByText(/^Tracking: /)).toBeNull();
    },
  );

  it('sends a tracking reference with spaces and . _ # -, and an id, as q', async () => {
    serve(() => pageOf([row()]));
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    fireEvent.change(screen.getByLabelText('Search by'), { target: { value: 'tracking' } });
    for (const text of ['SC 4471.99_a#b-c', ID]) {
      fireEvent.change(box(), { target: { value: text } });
      fireEvent.keyDown(box(), { key: 'Enter' });
      await waitFor(() => expect(paramsOf(lastUrl())['q']).toBe(text));
    }
    expect(screen.queryByText(/^Tracking references use/)).toBeNull();
  });

  it('drops a one-character search when the scope changes to one that needs two', async () => {
    serve(() => pageOf([row()]));
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    fireEvent.change(screen.getByLabelText('Search by'), { target: { value: 'tracking' } });
    fireEvent.change(box(), { target: { value: '7' } });
    fireEvent.keyDown(box(), { key: 'Enter' });
    await waitFor(() => expect(paramsOf(lastUrl())['q']).toBe('7'));
    fireEvent.change(screen.getByLabelText('Search by'), { target: { value: 'name' } });
    await waitFor(() => expect(paramsOf(lastUrl())).not.toHaveProperty('q'));
    expect(screen.queryByText(/^Tracking: /)).toBeNull();
  });

  it('removes the search with its chip and clears the box', async () => {
    serve(() => pageOf([row()]));
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    fireEvent.change(box(), { target: { value: 'Cedar' } });
    fireEvent.keyDown(box(), { key: 'Enter' });
    await screen.findByText('Search: "Cedar"');
    fireEvent.click(screen.getByRole('button', { name: 'Remove filter Search: "Cedar"' }));
    await waitFor(() => expect(paramsOf(lastUrl())).not.toHaveProperty('search'));
    expect((box() as HTMLInputElement).value).toBe('');
    expect(screen.queryByText('Search: "Cedar"')).toBeNull();
  });

  it('says when only store names were searched, and when the search was capped', async () => {
    serve((url) =>
      url.includes('search=')
        ? pageOf([row()], { searchScope: 'stores', searchCapped: true })
        : pageOf([row()]),
    );
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    expect(screen.queryByText(/Only store names were searched/)).toBeNull();
    fireEvent.change(box(), { target: { value: 'Cedar' } });
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(await screen.findByText(/Only store names were searched\./)).toBeTruthy();
    expect(screen.getByText(/More than 200 customers or stores match/)).toBeTruthy();
  });

  it('replaces the table with a critical banner when name search is down, keeping chips and counts', async () => {
    serve((url) => (url.includes('search=') ? 'search-down' : pageOf([row()])));
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    fireEvent.change(box(), { target: { value: 'Cedar' } });
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(
      await screen.findByText("Name search isn't available right now. Try again, or search by ID."),
    ).toBeTruthy();
    expect(screen.queryByText('Cedar Lane Halal Meats')).toBeNull();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.getByText('Search: "Cedar"')).toBeTruthy();
    expect(screen.getByRole('tab', { name: /^All\s*29$/u })).toBeTruthy();
    // Try again asks the same again; removing the chip gets the list back.
    const before = urls().length;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(urls().length).toBe(before + 1));
    expect(lastUrl()).toContain('search=Cedar');
    fireEvent.click(screen.getByRole('button', { name: 'Remove filter Search: "Cedar"' }));
    expect(await screen.findByText('Cedar Lane Halal Meats')).toBeTruthy();
  });
});

describe('Shipments out-of-order answers', () => {
  type Reply = { ok: true; status: 200; body: ShipmentsPage } | { ok: false; failure: object };
  /** Answers the requests of the tabs by hand: the first one (All) at once, the others later. */
  function held() {
    const waiting = new Map<string, (reply: Reply) => void>();
    call.mockImplementation((_method, path) => {
      if (!path.includes('stage=')) {
        return Promise.resolve({ ok: true, status: 200, body: pageOf([row()]) } as never);
      }
      return new Promise((resolve) => {
        waiting.set(path.match(/stage=([a-z-]+)/)![1]!, resolve);
      }) as never;
    });
    return waiting;
  }
  const body = (storeName: string, total: number, counts = COUNTS) =>
    ({
      ok: true,
      status: 200,
      body: pageOf([row({ storeName })], { total, counts }),
    }) as const;

  it('shows the rows, counts and total of the last tab asked when the answers arrive in reverse', async () => {
    const waiting = held();
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    fireEvent.click(chip('Shipped'));
    await waitFor(() => expect(waiting.has('shipped')).toBe(true));
    fireEvent.click(chip('Delivered'));
    await waitFor(() => expect(waiting.has('delivered')).toBe(true));
    // B (Delivered) answers first, then the older A (Shipped).
    act(() => {
      waiting.get('delivered')!(body('Store B', 2, { ...COUNTS, delivered: 40 }));
    });
    expect(await screen.findByText('Store B')).toBeTruthy();
    act(() => {
      waiting.get('shipped')!(body('Store A', 1, { ...COUNTS, delivered: 99 }));
    });
    expect(screen.getByText('Store B')).toBeTruthy();
    expect(screen.queryByText('Store A')).toBeNull();
    expect(chip('Delivered')).toBeTruthy();
    expect(screen.getByText('1 to 1 of 2')).toBeTruthy();
  });

  it('shows no error when the older request fails after the newer one answered', async () => {
    const waiting = held();
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    fireEvent.click(chip('Shipped'));
    await waitFor(() => expect(waiting.has('shipped')).toBe(true));
    fireEvent.click(chip('Delivered'));
    await waitFor(() => expect(waiting.has('delivered')).toBe(true));
    act(() => {
      waiting.get('delivered')!(body('Store B', 1));
    });
    await screen.findByText('Store B');
    act(() => {
      waiting.get('shipped')!({ ok: false, failure: { status: 503, code: 'access.unavailable' } });
    });
    expect(screen.queryByText("Shipments couldn't be loaded.")).toBeNull();
    expect(screen.getByText('Store B')).toBeTruthy();
  });

  it('drops the answer that arrives after the first load gave up at 30 seconds', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let late: ((reply: Reply) => void) | null = null;
    call.mockImplementation(
      () =>
        new Promise((resolve) => {
          late = resolve;
        }) as never,
    );
    mount();
    await act(() => vi.advanceTimersByTimeAsync(31_000));
    expect(screen.getByText("Shipments couldn't be loaded.")).toBeTruthy();
    act(() => {
      late!(body('Late Store', 1));
    });
    expect(screen.queryByText('Late Store')).toBeNull();
    expect(screen.getByText("Shipments couldn't be loaded.")).toBeTruthy();
  });
});

describe('Shipments query refused by the API', () => {
  it('says the search cannot be run, without a Try again that could never work', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    call.mockImplementation(
      (_method, path) =>
        Promise.resolve(
          path.includes('q=')
            ? { ok: false, failure: { status: 400, code: 'validation.failed' } }
            : { ok: true, status: 200, body: pageOf([row()]) },
        ) as never,
    );
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search' }), {
      target: { value: '0190a000-0000-7000-8000-0000000000e5' },
    });
    fireEvent.keyDown(screen.getByRole('searchbox', { name: 'Search' }), { key: 'Enter' });
    expect(
      await screen.findByText(
        "This search can't be run. Change the text or the filters, or clear them.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText("Shipments couldn't be loaded.")).toBeNull();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    warn.mockRestore();
  });
});

describe('Shipments filters', () => {
  async function applyFilter(field: string, value: string) {
    fireEvent.click(screen.getByRole('button', { name: /^Filter/ }));
    const panel = await screen.findByRole('dialog', { name: 'Filter' });
    fireEvent.change(within(panel).getByLabelText('Field'), { target: { value: field } });
    fireEvent.change(within(panel).getByLabelText('Value'), { target: { value } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Apply' }));
  }

  it('filters by delivery method and problem, as chips that can be removed', async () => {
    serve(() => pageOf([row()]));
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
    const panel = await screen.findByRole('dialog', { name: 'Filter' });
    fireEvent.change(within(panel).getByLabelText('Field'), {
      target: { value: 'deliveryMethod' },
    });
    expect(
      within(within(panel).getByLabelText('Value'))
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['Value', 'Pickup', 'Instant delivery', 'Same-day delivery', 'Scheduled delivery']);
    fireEvent.change(within(panel).getByLabelText('Value'), { target: { value: 'pickup' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Add condition' }));
    fireEvent.change(within(panel).getAllByLabelText('Field')[1]!, {
      target: { value: 'attention' },
    });
    fireEvent.change(within(panel).getAllByLabelText('Value')[1]!, {
      target: { value: 'no-carrier' },
    });
    fireEvent.click(within(panel).getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(paramsOf(lastUrl())['deliveryMethod']).toBe('pickup'));
    expect(paramsOf(lastUrl())['attention']).toBe('no-carrier');
    expect(screen.getByText('Delivery method is Pickup')).toBeTruthy();
    expect(screen.getByText('Delivery problem is No courier found')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Filter (2)' })).toBeTruthy();
    expect(screen.getByText('1 shipment matches')).toBeTruthy();

    fireEvent.click(
      screen.getByRole('button', { name: 'Remove filter Delivery method is Pickup' }),
    );
    await waitFor(() => expect(paramsOf(lastUrl())).not.toHaveProperty('deliveryMethod'));
    expect(paramsOf(lastUrl())['attention']).toBe('no-carrier');
  });

  it('offers no Any problem choice on the Courier problems tab, and keeps it elsewhere', async () => {
    serve(() => pageOf([row()]));
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    const problemOptions = async () => {
      fireEvent.click(screen.getByRole('button', { name: /^Filter/ }));
      const panel = await screen.findByRole('dialog', { name: 'Filter' });
      fireEvent.change(within(panel).getByLabelText('Field'), { target: { value: 'attention' } });
      const names = within(within(panel).getByLabelText('Value'))
        .getAllByRole('option')
        .map((option) => option.textContent);
      fireEvent.click(within(panel).getByRole('button', { name: 'Cancel' }));
      return names;
    };
    expect(await problemOptions()).toContain('Any problem');
    fireEvent.click(chip('Courier problems'));
    await waitFor(() => expect(paramsOf(lastUrl())['attention']).toBe('any'));
    expect(await problemOptions()).not.toContain('Any problem');
  });

  it('drops an Any problem chip when the Courier problems tab opens, since the tab says it', async () => {
    serve(() => pageOf([row()]));
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    await applyFilter('attention', 'any');
    await screen.findByText('Delivery problem is Any problem');
    fireEvent.click(chip('Courier problems'));
    await waitFor(() => expect(screen.queryByText('Delivery problem is Any problem')).toBeNull());
    expect(paramsOf(lastUrl())['attention']).toBe('any');
  });

  it('reads Paid and Shipped presets on the clock of the list zone, Brisbane', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['Date'] });
    vi.setSystemTime(NOW);
    serve(() => pageOf([row()]));
    mount({ zone: BRISBANE });
    await screen.findByText('Cedar Lane Halal Meats');
    await applyFilter('paid', 'today');
    await waitFor(() => expect(paramsOf(lastUrl())['paidFrom']).toBeDefined());
    expect(paramsOf(lastUrl())).toMatchObject({
      paidFrom: '2026-11-16T14:00:00.000Z',
      paidTo: '2026-11-17T14:00:00.000Z',
    });
    expect(screen.getByText('Paid is Today')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Filter/ }));
    const panel = await screen.findByRole('dialog', { name: 'Filter' });
    fireEvent.click(within(panel).getByRole('button', { name: 'Add condition' }));
    fireEvent.change(within(panel).getAllByLabelText('Field')[1]!, {
      target: { value: 'shipped' },
    });
    fireEvent.change(within(panel).getAllByLabelText('Value')[1]!, {
      target: { value: 'last-month' },
    });
    fireEvent.click(within(panel).getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(paramsOf(lastUrl())['shippedFrom']).toBeDefined());
    expect(paramsOf(lastUrl())).toMatchObject({
      shippedFrom: '2026-09-30T14:00:00.000Z',
      shippedTo: '2026-10-31T14:00:00.000Z',
    });
  });

  it('reads the same preset on another zone, Los Angeles, at the same instant', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['Date'] });
    vi.setSystemTime(NOW);
    serve(() => pageOf([row()]));
    mount({ zone: LOS_ANGELES });
    await screen.findByText('Cedar Lane Halal Meats');
    await applyFilter('paid', 'today');
    await waitFor(() => expect(paramsOf(lastUrl())['paidFrom']).toBeDefined());
    expect(paramsOf(lastUrl())).toMatchObject({
      paidFrom: '2026-11-16T08:00:00.000Z',
      paidTo: '2026-11-17T08:00:00.000Z',
    });
  });

  it('works on a Market that is not Australian: other locale, zone and currency', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['Date'] });
    vi.setSystemTime(NOW);
    serve(() => pageOf([row({ total: money('12550', 'EUR'), shipping: money('990', 'EUR') })]));
    mount({ locale: 'de-DE', zone: 'Europe/Berlin', marketId: 'DE' });
    await screen.findByText('Cedar Lane Halal Meats');
    // The zone is no longer written on the page: it is in the Help panel, the account menu and the row times.
    expect(
      screen.queryByText(/(Times|Dates)( and days)?( are shown)?( are)? in [A-Z]/u),
    ).toBeNull();
    expect(screen.getByText(/125,50\s€/)).toBeTruthy();
    expect(screen.queryByText(/\$/)).toBeNull();
    await applyFilter('paid', 'today');
    // 16 Nov 20:30 UTC is 16 Nov 21:30 in Berlin (UTC+1): today runs from 23:00 UTC on the 15th.
    await waitFor(() => expect(paramsOf(lastUrl())['paidFrom']).toBeDefined());
    expect(paramsOf(lastUrl())).toMatchObject({
      paidFrom: '2026-11-15T23:00:00.000Z',
      paidTo: '2026-11-16T23:00:00.000Z',
    });
  });

  it('reads the date presets at each load, so a tab left open past midnight moves on', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['Date'] });
    vi.setSystemTime(NOW);
    serve(() => pageOf([row()]));
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    await applyFilter('paid', 'today');
    await waitFor(() => expect(paramsOf(lastUrl())['paidFrom']).toBe('2026-11-16T14:00:00.000Z'));
    // A day later, Try again style reload (a new tab and back) asks for the new day.
    vi.setSystemTime(new Date(NOW.getTime() + 24 * 3_600_000));
    fireEvent.click(chip('Shipped'));
    await waitFor(() => expect(paramsOf(lastUrl())['stage']).toBe('shipped'));
    expect(paramsOf(lastUrl())['paidFrom']).toBe('2026-11-17T14:00:00.000Z');
  });

  it('shows a removable Seller chip when a link names one, with the store name or the short id', async () => {
    serve((url) =>
      url.includes('sellerId=') ? pageOf([row()]) : pageOf([row({ storeName: 'Other Store' })]),
    );
    mount({ sellerId: SELLER });
    await screen.findByText('Seller is Cedar Lane Halal Meats');
    expect(paramsOf(urls()[0]!)['sellerId']).toBe(SELLER);
    fireEvent.click(
      screen.getByRole('button', { name: 'Remove filter Seller is Cedar Lane Halal Meats' }),
    );
    await waitFor(() => expect(paramsOf(lastUrl())).not.toHaveProperty('sellerId'));
  });

  it('names the seller by its short id when no row knows the store', async () => {
    serve(() =>
      pageOf([row({ storeName: null, sellerId: '0190a000-0000-7000-8000-0000000000b1' })]),
    );
    mount({ sellerId: SELLER });
    expect(await screen.findByText('Seller is 000000B1')).toBeTruthy();
  });

  it('clears the search, filters and seller together with Clear all, keeping the tab', async () => {
    serve(() => pageOf([row()]));
    mount({ sellerId: SELLER });
    await screen.findByText('Seller is Cedar Lane Halal Meats');
    fireEvent.click(chip('Shipped'));
    await applyFilter('deliveryMethod', 'instant');
    await screen.findByText('Delivery method is Instant delivery');
    fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));
    await waitFor(() => expect(paramsOf(lastUrl())).not.toHaveProperty('deliveryMethod'));
    expect(paramsOf(lastUrl())).not.toHaveProperty('sellerId');
    expect(paramsOf(lastUrl())['stage']).toBe('shipped');
  });
});

describe('Shipments rows', () => {
  it('shows the default columns with money in the row currency (two currencies) and times in the zone', async () => {
    serve(() =>
      pageOf([
        row(),
        row({
          sellerOrderId: '0190a000-0000-7000-8000-0000000000d2',
          storeName: 'Zed Store',
          total: money('48000', 'ZZD'),
        }),
      ]),
    );
    mount();
    await screen.findByText('Zed Store');
    expect(screen.getAllByRole('columnheader').map((th) => th.textContent)).toEqual([
      '',
      'Order',
      'Stage',
      'Store',
      'Customer',
      'Paid',
      'Delivery',
      'Carrier and tracking',
      'Total (incl. tax)',
      'Actions',
    ]);
    const first = screen.getAllByRole('row')[1]!;
    expect(within(first).getByText('$125.50')).toBeTruthy();
    // 2026-11-10 01:30 UTC is 11:30 am in Brisbane.
    expect(within(first).getByText('10 Nov, 11:30 am')).toBeTruthy();
    expect(within(first).getByText('Same-day delivery')).toBeTruthy();
    expect(within(first).getByText('Swift Couriers')).toBeTruthy();
    expect(within(first).getByText('SC 4471 99')).toBeTruthy();
    expect(within(first).getByText('Ada Lovelace')).toBeTruthy();
    const second = screen.getAllByRole('row')[2]!;
    expect(within(second).getByText(/480\.00/)).toBeTruthy();
    expect(within(second).queryByText('$480.00')).toBeNull();
    // The reference links to the order, with the full id as its title.
    const link = within(first).getByRole('link', { name: 'Order MP-7K3D-9QXA-1' });
    expect(link.getAttribute('href')).toBe(`/orders/${ORDER}`);
    expect(link.getAttribute('title')).toBe(ORDER);
  });

  it('shows the same times on another zone (Los Angeles)', async () => {
    serve(() => pageOf([row()]));
    mount({ zone: LOS_ANGELES });
    await screen.findByText('Cedar Lane Halal Meats');
    // 2026-11-10 01:30 UTC is 9 Nov 5:30 pm in Los Angeles.
    expect(screen.getByText('9 Nov, 5:30 pm')).toBeTruthy();
    // The zone is no longer written on the page: it is in the Help panel, the account menu and the row times.
    expect(
      screen.queryByText(/(Times|Dates)( and days)?( are shown)?( are)? in [A-Z]/u),
    ).toBeNull();
  });

  it('shows the stage badge, and under it the delivery problem with its long text as the title', async () => {
    serve(() =>
      pageOf([
        row({ stage: 'to-prepare', fulfilment: 'to-ship', deliveryAttention: 'no-carrier' }),
        row({
          sellerOrderId: '0190a000-0000-7000-8000-0000000000d2',
          stage: 'delivered',
          deliveryAttention: 'carrier-unknown',
        }),
        row({
          sellerOrderId: '0190a000-0000-7000-8000-0000000000d3',
          stage: 'refunded',
          deliveryAttention: 'cancel-unknown',
        }),
      ]),
    );
    mount();
    await screen.findAllByText('Cedar Lane Halal Meats');
    const body = screen.getAllByRole('row').slice(1);
    expect(within(body[0]!).getByText('To prepare')).toBeTruthy();
    const problem = within(body[0]!).getByText('No courier found');
    expect(problem.closest('[title]')?.getAttribute('title')).toBe(
      messages.orders.detail.attention['no-carrier'],
    );
    expect(problem.querySelector('svg')).not.toBeNull();
    expect(within(body[1]!).getByText('Courier booking unclear')).toBeTruthy();
    expect(within(body[2]!).getByText('Cancellation not confirmed')).toBeTruthy();
  });

  it('marks a seller order over the cost cap with its own badge, apart from a courier problem', async () => {
    serve(() =>
      pageOf([
        row({ stage: 'to-prepare', fulfilment: 'to-ship', costOverCap: true }),
        row({
          sellerOrderId: '0190a000-0000-7000-8000-0000000000d2',
          stage: 'to-prepare',
          fulfilment: 'to-ship',
        }),
      ]),
    );
    mount();
    await screen.findAllByText('Cedar Lane Halal Meats');
    const body = screen.getAllByRole('row').slice(1);
    const badge = within(body[0]!).getByText('Cost over cap');
    expect(badge.closest('[title]')?.getAttribute('title')).toBe(
      messages.shipments['cost-over-cap-title'],
    );
    expect(within(body[0]!).queryByText('No courier found')).toBeNull();
    expect(within(body[1]!).queryByText('Cost over cap')).toBeNull();
  });

  it('shows the carrier column words: pickup, not shipped yet, not recorded', async () => {
    serve(() =>
      pageOf([
        row({
          deliveryMethod: 'pickup',
          carrier: null,
          trackingRef: null,
          actions: ['view-order'],
        }),
        row({
          sellerOrderId: '0190a000-0000-7000-8000-0000000000d2',
          stage: 'to-prepare',
          fulfilment: 'to-ship',
          carrier: null,
          trackingRef: null,
          shippedAt: null,
        }),
        row({
          sellerOrderId: '0190a000-0000-7000-8000-0000000000d3',
          carrier: null,
          trackingRef: null,
        }),
      ]),
    );
    mount();
    await screen.findAllByText('Cedar Lane Halal Meats');
    expect(screen.getByText('Pickup', { selector: 'span' })).toBeTruthy();
    expect(screen.getByText('Not shipped yet')).toBeTruthy();
    expect(screen.getByText('Not recorded')).toBeTruthy();
  });

  it('says "Not shipped yet" for a row refunded before shipping, whatever its fulfilment value', async () => {
    serve(() =>
      pageOf([
        row({
          stage: 'refunded',
          fulfilment: 'cancelled',
          shippedAt: null,
          readyAt: null,
          carrier: null,
          trackingRef: null,
        }),
      ]),
    );
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    expect(screen.getByText('Not shipped yet')).toBeTruthy();
    expect(screen.queryByText('Not recorded')).toBeNull();
  });

  it('shows the window of a scheduled delivery under the method', async () => {
    serve(() =>
      pageOf([
        row({
          deliveryMethod: 'scheduled',
          deliveryWindow: { start: '2026-11-12T04:00:00.000Z', end: '2026-11-12T06:00:00.000Z' },
        }),
      ]),
    );
    mount();
    await screen.findByText('Scheduled delivery');
    // 04:00 UTC is 2:00 pm in Brisbane; the end shares the day, so only its time follows.
    expect(screen.getByText('12 Nov, 2:00 pm to 4:00 pm')).toBeTruthy();
  });

  it('shows the optional columns with their empty words, and money including a zero amount', async () => {
    window.localStorage.setItem(
      'mp:admin:AU:acc-1:shipments-columns',
      JSON.stringify(['ready', 'shipped', 'delivered', 'fleet', 'fee', 'refunded', 'seller-order']),
    );
    serve(() =>
      pageOf([
        row({
          readyAt: null,
          shippedAt: null,
          deliveredAt: null,
          fleet: null,
          shipping: money('0'),
          refunded: money('0'),
        }),
        row({
          sellerOrderId: '0190a000-0000-7000-8000-0000000000d2',
          fleet: 'swift',
          shipping: money('990', 'ZZD'),
          refunded: money('2500', 'ZZD'),
        }),
      ]),
    );
    mount();
    await screen.findAllByText('Not yet');
    expect(screen.getAllByRole('columnheader').map((th) => th.textContent)).toEqual([
      '',
      'Order',
      'Stage',
      'Ready',
      'Shipped',
      'Delivered',
      'Fleet',
      'Delivery fee (incl. tax)',
      'Refunded (incl. tax)',
      'Seller order ID',
      'Actions',
    ]);
    const [first, second] = screen.getAllByRole('row').slice(1);
    expect(within(first!).getAllByText('Not yet')).toHaveLength(3);
    expect(within(first!).getByText('Not recorded')).toBeTruthy();
    expect(within(first!).getByText('$0.00')).toBeTruthy();
    expect(within(first!).getByText('None')).toBeTruthy();
    expect(within(second!).getByText('swift')).toBeTruthy();
    expect(within(second!).getByText(/9\.90/)).toBeTruthy();
    expect(within(second!).getByText(/25\.00/)).toBeTruthy();
    expect(within(first!).getByText('MP-7K3D-9QXA-1').title).toBe(
      '0190a000-0000-7000-8000-0000000000d1',
    );
  });

  it('shows the id of the seller and the account where a name is missing, never raw text as HTML', async () => {
    serve(() =>
      pageOf([row({ storeName: null, customer: null, carrier: '<b>Evil</b>', trackingRef: null })]),
    );
    const { container } = mount();
    await screen.findByText('<b>Evil</b>');
    expect(container.querySelector('b')).toBeNull();
    expect(screen.getByText('000000B1').title).toBe(SELLER);
    expect(screen.getByText('000000C1').title).toBe(ACCOUNT);
  });
});

describe('Shipments row actions', () => {
  const OPEN = (name: string) => screen.getByRole('button', { name });

  it('lists View order and Copy tracking reference, as the row names them', async () => {
    serve(() => pageOf([row()]));
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    fireEvent.click(OPEN('Actions for order MP-7K3D-9QXA-1'));
    const menu = await screen.findByRole('menu');
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['View order', 'Copy tracking reference']);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'View order' }));
    expect(push).toHaveBeenCalledWith(`/orders/${ORDER}`);
  });

  it('offers only what the row names, ignores an unknown id, and has no menu without an action', async () => {
    serve(() =>
      pageOf([
        row({ actions: ['view-order', 'download-order-document', 'copy-stripe-reference'] }),
        row({ sellerOrderId: '0190a000-0000-7000-8000-0000000000d2', actions: [] }),
        row({
          sellerOrderId: '0190a000-0000-7000-8000-0000000000d3',
          actions: ['mystery'],
        }),
      ]),
    );
    mount();
    await screen.findAllByText('Cedar Lane Halal Meats');
    expect(screen.getAllByRole('button', { name: /^Actions for order/ })).toHaveLength(1);
    fireEvent.click(OPEN('Actions for order MP-7K3D-9QXA-1'));
    const menu = await screen.findByRole('menu');
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['View order']);
  });

  it('copies the tracking reference and says Copied', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    serve(() => pageOf([row()]));
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    fireEvent.click(OPEN('Actions for order MP-7K3D-9QXA-1'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Copy tracking reference' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('SC 4471 99'));
    expect(await screen.findByText('Copied')).toBeTruthy();
  });

  it('says so when copying fails', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn().mockRejectedValue(new Error('no')) },
      configurable: true,
    });
    serve(() => pageOf([row()]));
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    fireEvent.click(OPEN('Actions for order MP-7K3D-9QXA-1'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Copy tracking reference' }));
    expect(await screen.findByText("Couldn't copy. Select the text and copy it.")).toBeTruthy();
  });

  it('leaves out the copy item when the row names it but holds no reference', async () => {
    serve(() => pageOf([row({ trackingRef: null })]));
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    fireEvent.click(OPEN('Actions for order MP-7K3D-9QXA-1'));
    const menu = await screen.findByRole('menu');
    expect(within(menu).queryByRole('menuitem', { name: 'Copy tracking reference' })).toBeNull();
  });
});

describe('Shipments selection and Bulk action', () => {
  it('offers "Select all N matching" after the page is ticked, and clears with the next list', async () => {
    serve(() => pageOf([row()], { total: 143 }));
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select all shipments on this page' }));
    fireEvent.click(screen.getByRole('button', { name: 'Select all 143 matching' }));
    expect(screen.getByText('All 143 matching shipments are selected')).toBeTruthy();
    fireEvent.click(chip('Shipped'));
    await waitFor(() => expect(screen.queryByText(/matching shipments are selected/)).toBeNull());
  });

  it('does not offer Select all matching when everything fits on the page', async () => {
    serve(() => pageOf([row()], { total: 1 }));
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select all shipments on this page' }));
    expect(screen.queryByRole('button', { name: /Select all .* matching/ })).toBeNull();
  });
});

describe('Shipments states', () => {
  it('shows skeleton rows with a loading status on the first load', async () => {
    call.mockReturnValue(new Promise(() => {}));
    mount();
    expect(await screen.findByText('Loading shipments...')).toBeTruthy();
    expect(screen.getByRole('searchbox', { name: 'Search' })).toBeTruthy();
  });

  it('shows the load error with Try again when the first load fails, then recovers', async () => {
    serve(() => 'fail');
    mount();
    expect(await screen.findByText("Shipments couldn't be loaded.")).toBeTruthy();
    serve(() => pageOf([row()]));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Cedar Lane Halal Meats')).toBeTruthy();
  });

  it('keeps the rows and shows a banner when a refresh fails, without actions on them', async () => {
    serve((url) => (url.includes('stage=shipped') ? 'fail' : pageOf([row()])));
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    fireEvent.click(chip('Shipped'));
    expect(await screen.findByText("Shipments couldn't be loaded.")).toBeTruthy();
    expect(screen.getByText('Cedar Lane Halal Meats')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Actions for order/ })).toBeNull();
  });

  it('goes to the sign-in page on a 401', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    serve(() => 'unauthenticated');
    mount();
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/session-ended'));
  });

  it('says there is no access on a 403, with a link home', async () => {
    serve(() => 'denied');
    mount();
    expect(await screen.findByText("You don't have access to shipments.")).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Back to home' }).getAttribute('href')).toBe('/');
  });

  it.each([
    ['all', 'No shipments yet', 'Paid orders show here, one row for each seller.'],
    ['attention', 'No courier problems', 'Deliveries with a courier problem show here.'],
    ['to-prepare', 'Nothing to prepare', null],
    ['ready', 'Nothing waiting for pickup by a courier', null],
    ['shipped', 'Nothing on the way', null],
    ['delivered', 'Nothing delivered yet', null],
    [
      'awaiting-acceptance',
      'No orders awaiting acceptance',
      "Paid orders the seller hasn't answered yet show here, soonest deadline first.",
    ],
    [
      'pickup-waiting',
      'No pickups waiting',
      "Ready pickups the buyer hasn't collected yet show here, oldest first.",
    ],
    [
      'cancelled',
      'No cancelled shipments',
      'Seller orders cancelled before shipping show here, with who cancelled them.',
    ],
    [
      'refunded',
      'No refunded shipments',
      'Seller orders refunded in full before shipping, without a cancellation, show here.',
    ],
  ] as const)('shows the %s tab empty state', async (tab, title, body) => {
    serve(() => pageOf([], { counts: { ...COUNTS } }));
    mount();
    await screen.findByText('No shipments yet');
    if (tab !== 'all') {
      const name = {
        attention: 'Courier problems',
        'to-prepare': 'To prepare',
        ready: 'Ready',
        shipped: 'Shipped',
        delivered: 'Delivered',
        'awaiting-acceptance': 'Awaiting acceptance',
        'pickup-waiting': 'Pickup waiting',
        cancelled: 'Cancelled',
        refunded: 'Refunded',
      }[tab];
      fireEvent.click(chip(name));
    }
    expect(await screen.findByRole('heading', { name: title })).toBeTruthy();
    if (body !== null) expect(screen.getByText(body)).toBeTruthy();
  });

  it('says nothing matches a filter, with Clear all to start again', async () => {
    serve((url) => (url.includes('deliveryMethod=') ? pageOf([]) : pageOf([row()])));
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
    const panel = await screen.findByRole('dialog', { name: 'Filter' });
    fireEvent.change(within(panel).getByLabelText('Field'), {
      target: { value: 'deliveryMethod' },
    });
    fireEvent.change(within(panel).getByLabelText('Value'), { target: { value: 'pickup' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Apply' }));
    expect(await screen.findByRole('heading', { name: 'No shipments match' })).toBeTruthy();
    expect(screen.getByText('Try other filters or clear them.')).toBeTruthy();
    const clear = screen
      .getAllByRole('button', { name: 'Clear all' })
      .find((button) => button.closest('td') !== null)!;
    fireEvent.click(clear);
    expect(await screen.findByText('Cedar Lane Halal Meats')).toBeTruthy();
  });
});

describe('Shipments column choice', () => {
  const KEY = 'mp:admin:AU:acc-1:shipments-columns';

  it('keeps the choice in this browser, per Market and account, in the chosen order', async () => {
    serve(() => pageOf([row()]));
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    fireEvent.click(screen.getByRole('button', { name: 'Columns' }));
    const panel = await screen.findByRole('dialog', { name: 'Columns' });
    // Order and Stage are fixed and listed as always shown.
    expect(within(panel).getByText('Order')).toBeTruthy();
    expect(within(panel).getAllByText('Always shown')).toHaveLength(2);
    fireEvent.click(within(panel).getByRole('checkbox', { name: 'Fleet' }));
    fireEvent.click(within(panel).getByRole('checkbox', { name: 'Customer' }));
    fireEvent.click(within(panel).getByRole('button', { name: 'Move Fleet up' }));
    fireEvent.click(within(panel).getByRole('button', { name: 'Save' }));
    expect(JSON.parse(window.localStorage.getItem(KEY)!)).toEqual([
      'store',
      'paid',
      'delivery',
      'carrier',
      'fleet',
      'total',
    ]);
    expect(screen.getAllByRole('columnheader').map((th) => th.textContent)).toEqual([
      '',
      'Order',
      'Stage',
      'Store',
      'Paid',
      'Delivery',
      'Carrier and tracking',
      'Fleet',
      'Total (incl. tax)',
      'Actions',
    ]);
  });

  it('reads the choice back, and keys it by Market (second fixture ZZ)', async () => {
    window.localStorage.setItem('mp:admin:ZZ:acc-1:shipments-columns', JSON.stringify(['fleet']));
    serve(() => pageOf([row()]));
    mount({ marketId: 'ZZ' });
    await screen.findByText('swift');
    expect(screen.getAllByRole('columnheader').map((th) => th.textContent)).toEqual([
      '',
      'Order',
      'Stage',
      'Fleet',
      'Actions',
    ]);
    cleanup();
    mount({ marketId: 'AU' });
    await screen.findByText('Cedar Lane Halal Meats');
    expect(screen.getAllByRole('columnheader')).toHaveLength(10);
  });

  it('ignores a stored column that no longer exists, and puts the defaults back with Reset', async () => {
    window.localStorage.setItem(KEY, JSON.stringify(['gone', 'fleet', 'fleet']));
    serve(() => pageOf([row()]));
    mount();
    await screen.findByText('swift');
    expect(screen.getAllByRole('columnheader').map((th) => th.textContent)).toEqual([
      '',
      'Order',
      'Stage',
      'Fleet',
      'Actions',
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Columns' }));
    const panel = await screen.findByRole('dialog', { name: 'Columns' });
    fireEvent.click(within(panel).getByRole('button', { name: 'Reset to default' }));
    fireEvent.click(within(panel).getByRole('button', { name: 'Save' }));
    expect(screen.getAllByRole('columnheader')).toHaveLength(10);
  });

  it('works when the browser storage refuses', async () => {
    const getItem = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    try {
      serve(() => pageOf([row()]));
      mount();
      await screen.findByText('Cedar Lane Halal Meats');
      fireEvent.click(screen.getByRole('button', { name: 'Columns' }));
      const panel = await screen.findByRole('dialog', { name: 'Columns' });
      fireEvent.click(within(panel).getByRole('checkbox', { name: 'Fleet' }));
      fireEvent.click(within(panel).getByRole('button', { name: 'Save' }));
      expect(screen.getByRole('columnheader', { name: 'Fleet' })).toBeTruthy();
    } finally {
      getItem.mockRestore();
      setItem.mockRestore();
    }
  });

  it('cleans a stored choice to known columns without repeats', () => {
    expect(cleanColumns(undefined)).toEqual([
      'store',
      'customer',
      'paid',
      'delivery',
      'carrier',
      'total',
    ]);
    expect(cleanColumns(['x', 'fleet', 'fleet', 3])).toEqual(['fleet']);
    expect(cleanColumns([])).toEqual([]);
  });
});

describe('Shipments nav', () => {
  it('sits in the Fulfilment group under Sales, with the package icon, and needs the order view key', () => {
    const ids = (keys: string[]) => visibleNavItems(adminNav, new Set(keys)).map((item) => item.id);
    expect(ids([])).not.toContain('shipments');
    expect(ids(['ordering.order.view'])).toContain('shipments');
    const sales = adminNav.items.filter((item) => item.group === 'sales').map((item) => item.id);
    // Refunds follows; a Transactions item will go between the two later.
    expect(sales.slice(0, 2)).toEqual(['orders', 'refunds']);
    // Shipments leads the Fulfilment group, which sits right under Sales.
    const groups = (adminNav.groups ?? []).map((group) => group.id);
    expect(groups.indexOf('fulfilment')).toBe(groups.indexOf('sales') + 1);
    expect(adminNav.items.find((item) => item.id === 'shipments')).toMatchObject({
      group: 'fulfilment',
      icon: 'package',
      href: '/shipments',
      labelKey: 'nav.shipments',
      anyOf: ['ordering.order.view'],
    });
    expect(messages.nav.shipments).toBe('Shipments');
  });
});

describe('Shipments Export', () => {
  const CSV = { 'content-type': 'text/csv; charset=utf-8' };
  const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const bulk = () => screen.getByRole('button', { name: 'Bulk action' });
  const openExport = async () => {
    fireEvent.click(bulk());
    fireEvent.click(
      within(await screen.findByRole('menu', { name: 'Bulk action' })).getByRole('menuitem', {
        name: /^Export/,
      }),
    );
    return screen.findByRole('dialog');
  };
  const confirm = (dialog: HTMLElement, format: 'CSV' | 'XLSX' = 'CSV') => {
    fireEvent.click(within(dialog).getByRole('radio', { name: new RegExp(`^${format}`) }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Export' }));
  };
  /** The export requests the page made, as path and query. */
  const fetched: string[] = [];
  const answerWith = (make: () => Response) => {
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        fetched.push(url);
        return Promise.resolve(make());
      }),
    );
  };
  const sent = () => {
    const url = new URL(fetched[fetched.length - 1]!, 'http://x');
    return { path: url.pathname, params: Object.fromEntries(url.searchParams) };
  };
  const names: string[] = [];
  let click: { mockRestore: () => void };

  beforeEach(() => {
    fetched.length = 0;
    names.length = 0;
    HTMLDialogElement.prototype.showModal = function showModal() {
      this.setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close = function close() {
      this.removeAttribute('open');
    };
    Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() });
    click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      names.push(this.download);
    });
  });
  afterEach(() => click.mockRestore());

  it('has Export as the only item, and the button is off until a row is selected', async () => {
    serve(() => pageOf([row(), row({ sellerOrderId: '0190a000-0000-7000-8000-0000000000d2' })]));
    mount();
    await screen.findAllByText('Cedar Lane Halal Meats');
    expect(bulk()).toHaveProperty('disabled', true);
    fireEvent.click(screen.getAllByRole('checkbox', { name: 'Select order MP-7K3D-9QXA-1' })[0]!);
    expect(bulk()).toHaveProperty('disabled', false);
    fireEvent.click(bulk());
    const menu = await screen.findByRole('menu', { name: 'Bulk action' });
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['ExportCSV or XLSX, with the columns shown']);
    expect(fetched).toEqual([]);
  });

  it('sends the ticked ids, the shown columns in order, the zone and the list filter, and no paging', async () => {
    window.localStorage.setItem(
      'mp:admin:AU:acc-1:shipments-columns',
      JSON.stringify(['total', 'fee', 'store']),
    );
    serve(() => pageOf([row(), row({ sellerOrderId: '0190a000-0000-7000-8000-0000000000d2' })]));
    mount({ zone: LOS_ANGELES });
    await screen.findAllByText('Cedar Lane Halal Meats');
    fireEvent.click(chip('Shipped'));
    await waitFor(() => expect(lastUrl()).toContain('stage=shipped'));
    await screen.findAllByText('Cedar Lane Halal Meats');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select all shipments on this page' }));
    answerWith(
      () => new Response('﻿Order ID\r\nrow 1\r\nrow 2\r\n', { status: 200, headers: CSV }),
    );
    confirm(await openExport());
    expect(await screen.findByText('Exported 2 rows.')).toBeTruthy();
    expect(fetched).toHaveLength(1);
    expect(sent()).toEqual({
      path: '/api/ordering/admin/shipments/export',
      params: {
        format: 'csv',
        stage: 'shipped',
        columns: 'total,shipping,store',
        zone: LOS_ANGELES,
        ids: '0190a000-0000-7000-8000-0000000000d1,0190a000-0000-7000-8000-0000000000d2',
      },
    });
    expect(names).toEqual([expect.stringMatching(/^shipments-\d{4}-\d{2}-\d{2}\.csv$/)]);
  });

  it('sends no ids after "Select all matching", takes the file name from the server and counts the total', async () => {
    serve(() => pageOf([row()], { total: 143 }));
    mount({ paging: 'pages' });
    await screen.findAllByText('Cedar Lane Halal Meats');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select all shipments on this page' }));
    fireEvent.click(screen.getByRole('button', { name: 'Select all 143 matching' }));
    answerWith(
      () =>
        new Response(new Uint8Array([0x50, 0x4b, 0x03, 0x04]), {
          status: 200,
          headers: {
            'content-type': XLSX,
            'content-disposition': 'attachment; filename="shipments-2026-11-17.xlsx"',
          },
        }),
    );
    confirm(await openExport(), 'XLSX');
    expect(await screen.findByText('Exported 143 rows.')).toBeTruthy();
    const { params } = sent();
    expect(params['format']).toBe('xlsx');
    expect(params).not.toHaveProperty('ids');
    expect(params).not.toHaveProperty('page');
    expect(params).not.toHaveProperty('pageSize');
    expect(params).not.toHaveProperty('sort');
    expect(params).not.toHaveProperty('direction');
    expect(names).toEqual(['shipments-2026-11-17.xlsx']);
  });

  it('leaves out page, cursor and limit with Previous and next, and counts the rows of a CSV with a line break inside a cell', async () => {
    serve(() => cursorPage([row()], cursor(1)));
    mount({ paging: 'prev-next' });
    await screen.findAllByText('Cedar Lane Halal Meats');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select all shipments on this page' }));
    fireEvent.click(screen.getByRole('button', { name: 'Select all matching' }));
    answerWith(
      () =>
        new Response('Order ID,Note\r\nr1,"two\r\nlines"\r\nr2,x\r\n', {
          status: 200,
          headers: CSV,
        }),
    );
    confirm(await openExport());
    expect(await screen.findByText('Exported 2 rows.')).toBeTruthy();
    const { params } = sent();
    for (const key of ['ids', 'page', 'pageSize', 'sort', 'direction', 'cursor', 'limit']) {
      expect(params).not.toHaveProperty(key);
    }
  });

  it('says so when there are too many rows', async () => {
    serve(() => pageOf([row(), row({ sellerOrderId: '0190a000-0000-7000-8000-0000000000d2' })]));
    mount();
    await screen.findAllByText('Cedar Lane Halal Meats');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select all shipments on this page' }));
    answerWith(
      () =>
        new Response(
          '{"statusCode":413,"code":"batch.too-large","details":{"max":10000,"total":12345}}',
          { status: 413 },
        ),
    );
    confirm(await openExport());
    expect(
      await screen.findByText(
        'Too many rows to export: 12,345 match, and one file holds up to 10,000. Narrow the filter or select fewer rows.',
      ),
    ).toBeTruthy();
    expect(names).toEqual([]);
  });

  it('asks to narrow a search that is too broad', async () => {
    serve(() => pageOf([row(), row({ sellerOrderId: '0190a000-0000-7000-8000-0000000000d2' })]));
    mount();
    await screen.findAllByText('Cedar Lane Halal Meats');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select all shipments on this page' }));
    answerWith(
      () =>
        new Response(
          '{"statusCode":400,"code":"validation.failed","details":{"fields":[{"path":"search","code":"too-broad"}]}}',
          { status: 400 },
        ),
    );
    confirm(await openExport());
    expect(
      await screen.findByText(
        'This search is too broad to export. Narrow the search and try again.',
      ),
    ).toBeTruthy();
    expect(names).toEqual([]);
  });

  it('says so when the export fails or the connection breaks', async () => {
    serve(() => pageOf([row(), row({ sellerOrderId: '0190a000-0000-7000-8000-0000000000d2' })]));
    mount();
    await screen.findAllByText('Cedar Lane Halal Meats');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select all shipments on this page' }));
    answerWith(() => new Response('{"code":"access.unavailable"}', { status: 503 }));
    confirm(await openExport());
    expect(await screen.findByText('Export failed. Try again.')).toBeTruthy();
    toast.dismiss();
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('network'))),
    );
    confirm(await openExport());
    expect(await screen.findByText('Export failed. Try again.')).toBeTruthy();
    expect(names).toEqual([]);
  });

  it('says so when the download is cut off mid-stream', async () => {
    serve(() => pageOf([row(), row({ sellerOrderId: '0190a000-0000-7000-8000-0000000000d2' })]));
    mount();
    await screen.findAllByText('Cedar Lane Halal Meats');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select all shipments on this page' }));
    answerWith(
      () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.error(new TypeError('network'));
            },
          }),
          { status: 200, headers: CSV },
        ),
    );
    confirm(await openExport());
    expect(await screen.findByText('Export failed. Try again.')).toBeTruthy();
    expect(names).toEqual([]);
  });

  it('closes the dialog without a request when it is cancelled', async () => {
    serve(() => pageOf([row(), row({ sellerOrderId: '0190a000-0000-7000-8000-0000000000d2' })]));
    mount();
    await screen.findAllByText('Cedar Lane Halal Meats');
    fireEvent.click(screen.getAllByRole('checkbox', { name: 'Select order MP-7K3D-9QXA-1' })[0]!);
    const dialog = await openExport();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fetched).toEqual([]);
  });
});

describe('Shipments export column ids', () => {
  it('maps every column of the picker to the id the export endpoint reads', () => {
    expect(OPTIONAL_COLUMNS).toHaveLength(17);
    expect(exportColumnIds(OPTIONAL_COLUMNS)).toEqual([
      'store',
      'customer',
      'paid',
      'delivery',
      'carrier',
      'carrierProgress',
      'total',
      'ready',
      'shipped',
      'delivered',
      'fleet',
      'shipping',
      'refunded',
      'sellerOrderId',
      'acceptBy',
      'collectBy',
      'cancellation',
    ]);
  });
});

describe('Shipments carrier progress column', () => {
  const KEY = 'mp:admin:AU:acc-1:shipments-columns';
  const progress = (over: Partial<NonNullable<ShipmentRow['carrierProgress']>> = {}) => ({
    progress: 'booked',
    carrierStatus: null,
    updatedAt: '2026-11-16T14:30:00.000Z',
    proofOfDelivery: false,
    fleet: 'swift',
    ...over,
  });
  const turnOn = () =>
    window.localStorage.setItem(KEY, JSON.stringify(['store', 'carrier-progress']));
  const cellOf = (rowIndex = 0) =>
    within(screen.getAllByRole('row').slice(1)[rowIndex]!).getByRole('cell', {
      name: (_name, el) => el.getAttribute('data-label') === 'Carrier progress',
    });
  const pageWith = (
    carrierProgress: ShipmentRow['carrierProgress'],
    over: Partial<ShipmentRow> = {},
  ) => pageOf([row({ carrierProgress, ...over })]);

  it('sits right after carrier in the picker, is off by default, and survives cleaning', () => {
    const at = OPTIONAL_COLUMNS.indexOf('carrier-progress');
    expect(at).toBe(OPTIONAL_COLUMNS.indexOf('carrier') + 1);
    expect(OPTIONAL_COLUMNS[at + 1]).toBe('total');
    expect(DEFAULT_COLUMNS).not.toContain('carrier-progress');
    expect(cleanColumns(['carrier-progress', 'x'])).toEqual(['carrier-progress']);
    expect(exportColumnIds(['carrier', 'carrier-progress'])).toEqual([
      'carrier',
      'carrierProgress',
    ]);
  });

  it('is in the picker after Carrier and tracking, and not in the default table', async () => {
    serve(() => pageWith(null));
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    expect(screen.queryByRole('columnheader', { name: 'Carrier progress' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Columns' }));
    const panel = await screen.findByRole('dialog', { name: 'Columns' });
    // The panel lists the shown columns first, then the hidden ones in the order of
    // OPTIONAL_COLUMNS: Carrier progress is the first of the hidden ones, before Ready.
    const boxes = within(panel).getAllByRole('checkbox');
    const named = (name: string) => within(panel).getByRole('checkbox', { name });
    const progress = boxes.indexOf(named('Carrier progress'));
    expect(progress).toBeGreaterThan(-1);
    expect(boxes.indexOf(named('Ready'))).toBe(progress + 1);
    expect(named('Carrier progress')).toHaveProperty('checked', false);
  });

  it('sends carrierProgress in an export only when the column is on', async () => {
    const fetched: string[] = [];
    HTMLDialogElement.prototype.showModal = function showModal() {
      this.setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close = function close() {
      this.removeAttribute('open');
    };
    Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() });
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        fetched.push(url);
        return Promise.resolve(
          new Response('x', {
            status: 200,
            headers: { 'content-type': 'text/csv; charset=utf-8' },
          }),
        );
      }),
    );
    try {
      for (const on of [false, true]) {
        fetched.length = 0;
        window.localStorage.setItem(
          KEY,
          JSON.stringify(on ? ['store', 'carrier-progress'] : ['store']),
        );
        serve(() => pageWith(null));
        const view = mount();
        await screen.findAllByText('Cedar Lane Halal Meats');
        fireEvent.click(
          screen.getByRole('checkbox', { name: 'Select all shipments on this page' }),
        );
        fireEvent.click(screen.getByRole('button', { name: /Bulk action|Actions for selected/ }));
        const item = await screen.findByRole('menuitem', { name: /Export/ });
        fireEvent.click(item);
        const dialog = await screen.findByRole('dialog');
        fireEvent.click(within(dialog).getByRole('button', { name: /^Export/ }));
        await waitFor(() => expect(fetched).toHaveLength(1));
        const columns = new URL(fetched[0]!, 'http://x').searchParams.get('columns');
        expect(columns).toBe(on ? 'store,carrierProgress' : 'store');
        view.unmount();
      }
    } finally {
      click.mockRestore();
    }
  });

  it.each([
    ['booked', 'Booked', 'neutral'],
    ['picked-up', 'Picked up', 'info'],
    ['delivered', 'Delivered', 'success'],
    ['exception', 'Exception', 'critical'],
    ['cancelled', 'Cancelled', 'neutral'],
    ['teleported', 'Unknown', 'neutral'],
  ])('shows %s as the label %s in the %s tone', async (value, label, tone) => {
    // The library Badge of that tone, rendered alone, gives the class list the cell must use.
    const reference = render(<Badge tone={tone as BadgeTone}>x</Badge>);
    const toneClass = reference.getByText('x').className;
    reference.unmount();
    turnOn();
    serve(() => pageWith(progress({ progress: value }), { stage: 'to-prepare' }));
    mount();
    await screen.findByRole('columnheader', { name: 'Carrier progress' });
    const cell = cellOf();
    expect(within(cell).getByText(label).className).toBe(toneClass);
    expect(cell.querySelector('svg') !== null).toBe(value === 'exception');
    expect(cell.querySelector('[title^="Reported by the carrier booking"]')).not.toBeNull();
  });

  it('tones the badge by progress', async () => {
    turnOn();
    const tones: string[] = [];
    for (const value of ['booked', 'picked-up', 'delivered', 'exception']) {
      serve(() => pageWith(progress({ progress: value })));
      const view = mount();
      await screen.findByRole('columnheader', { name: 'Carrier progress' });
      const badge = within(cellOf()).getByText(
        {
          booked: 'Booked',
          'picked-up': 'Picked up',
          delivered: 'Delivered',
          exception: 'Exception',
        }[value]!,
      );
      tones.push(badge.className);
      view.unmount();
    }
    expect(new Set(tones).size).toBe(4);
  });

  it.each([
    ['a row object', progress()],
    ['a null row', null],
  ])('says Not available for every row when the flag is false (%s)', async (_name, value) => {
    turnOn();
    serve(() => pageOf([row({ carrierProgress: value })], { carrierProgressAvailable: false }));
    mount();
    await screen.findByRole('columnheader', { name: 'Carrier progress' });
    const cell = cellOf();
    expect(within(cell).getByText('Not available').getAttribute('title')).toBe(
      'Carrier progress could not be loaded. Try again later.',
    );
    expect(within(cell).queryByText('Booked')).toBeNull();
    expect(within(cell).queryByText(/Updated/)).toBeNull();
  });

  it('says there is no carrier booking for a null row when the flag is true', async () => {
    turnOn();
    serve(() => pageWith(null));
    mount();
    await screen.findByRole('columnheader', { name: 'Carrier progress' });
    const cell = cellOf();
    expect(within(cell).getByText('\u2014').getAttribute('aria-hidden')).toBe('true');
    expect(within(cell).getByText('No carrier booking').className).toContain('sr-only');
    expect(within(cell).queryByText('Not available')).toBeNull();
  });

  it('shows the proof marker only when true, the status only when present, and status as text', async () => {
    turnOn();
    const hostile = '<img src=x onerror=alert(1)>';
    serve(() =>
      pageOf([
        row({ carrierProgress: progress({ proofOfDelivery: true, carrierStatus: hostile }) }),
        row({
          sellerOrderId: '0190a000-0000-7000-8000-0000000000d2',
          carrierProgress: progress({ proofOfDelivery: false, carrierStatus: null }),
        }),
      ]),
    );
    mount();
    await screen.findByRole('columnheader', { name: 'Carrier progress' });
    const first = cellOf(0);
    expect(within(first).getByText('Proof of delivery')).toBeTruthy();
    expect(within(first).getByText(hostile).getAttribute('title')).toBe(hostile);
    expect(first.querySelector('img')).toBeNull();
    const second = cellOf(1);
    expect(within(second).queryByText('Proof of delivery')).toBeNull();
    expect(second.querySelectorAll('span[title]')).toHaveLength(1);
  });

  it('names the fleet only when it differs from the row, or the row has none', async () => {
    turnOn();
    serve(() =>
      pageOf([
        row({ fleet: 'swift', carrierProgress: progress({ fleet: ' swift ' }) }),
        row({
          sellerOrderId: '0190a000-0000-7000-8000-0000000000d2',
          fleet: 'swift',
          carrierProgress: progress({ fleet: 'rapid' }),
        }),
        row({
          sellerOrderId: '0190a000-0000-7000-8000-0000000000d3',
          fleet: null,
          carrierProgress: progress({ fleet: 'rapid' }),
        }),
      ]),
    );
    mount();
    await screen.findByRole('columnheader', { name: 'Carrier progress' });
    expect(within(cellOf(0)).queryByText(/Booked on/)).toBeNull();
    expect(within(cellOf(1)).getByText('Booked on rapid')).toBeTruthy();
    expect(within(cellOf(2)).getByText('Booked on rapid')).toBeTruthy();
  });

  it('writes Updated in the page zone, across midnight', async () => {
    turnOn();
    const at = '2026-11-16T14:30:00.000Z';
    serve(() => pageWith(progress({ updatedAt: at })));
    const brisbane = mount({ zone: BRISBANE });
    await screen.findByRole('columnheader', { name: 'Carrier progress' });
    const b = within(cellOf()).getByText(/^Updated /).textContent;
    brisbane.unmount();
    mount({ zone: LOS_ANGELES });
    await screen.findByRole('columnheader', { name: 'Carrier progress' });
    const l = within(cellOf()).getByText(/^Updated /).textContent;
    expect(b).toContain('17 Nov');
    expect(l).toContain('16 Nov');
    expect(b).not.toBe(l);
  });

  it('shows Shipped and Delivered together when they disagree', async () => {
    turnOn();
    serve(() => pageWith(progress({ progress: 'delivered' }), { stage: 'shipped' }));
    mount();
    await screen.findByRole('columnheader', { name: 'Carrier progress' });
    const rowEl = screen.getAllByRole('row')[1]!;
    expect(within(rowEl).getAllByText('Shipped').length).toBeGreaterThan(0);
    expect(within(cellOf()).getByText('Delivered')).toBeTruthy();
  });

  it('has the labelled card line only when the column is on', async () => {
    serve(() => pageWith(progress()));
    const off = mount();
    await screen.findByText('Cedar Lane Halal Meats');
    expect(document.querySelector('[data-label="Carrier progress"]')).toBeNull();
    off.unmount();
    turnOn();
    mount();
    await screen.findByRole('columnheader', { name: 'Carrier progress' });
    expect(document.querySelector('[data-label="Carrier progress"]')).not.toBeNull();
  });
});

describe('Shipments groups', () => {
  const EMPTY_QUEUES = {
    ...COUNTS,
    awaitingAcceptance: 0,
    pickupWaiting: 0,
    attention: 0,
  };

  it('opens on the first Needs action stage that has rows, and never shows the All rows on the way', async () => {
    serve((url) =>
      url.includes('stage=awaiting-acceptance')
        ? pageOf([row({ storeName: 'Queue Store' })])
        : pageOf([row({ storeName: 'All Store' })]),
    );
    mount({ startup: true });
    expect(await screen.findByText('Queue Store')).toBeTruthy();
    expect(screen.queryByText('All Store')).toBeNull();
    expect(urls()).toHaveLength(2);
    expect(urls()[1]).toContain('stage=awaiting-acceptance');
    expect(screen.getByRole('tab', { name: /^Needs action/u }).getAttribute('aria-selected')).toBe(
      'true',
    );
    expect(
      screen.getByRole('radio', { name: /^Awaiting acceptance/u }).getAttribute('aria-checked'),
    ).toBe('true');
  });

  it('opens on All, with one request, when the three queues are empty', async () => {
    serve(() => pageOf([row({ storeName: 'All Store' })], { counts: EMPTY_QUEUES }));
    mount({ startup: true });
    expect(await screen.findByText('All Store')).toBeTruthy();
    expect(urls()).toHaveLength(1);
    expect(screen.getByRole('tab', { name: /^All/u }).getAttribute('aria-selected')).toBe('true');
    expect(screen.queryByRole('radiogroup')).toBeNull();
  });

  it('keeps a link: ?tab= opens that stage with its group on show', async () => {
    serve(() => pageOf([row()]));
    mount({ tab: 'shipped' });
    await screen.findByText('Cedar Lane Halal Meats');
    expect(urls()).toHaveLength(1);
    expect(screen.getByRole('tab', { name: /^In progress/u }).getAttribute('aria-selected')).toBe(
      'true',
    );
    expect(screen.getByRole('radio', { name: /^Shipped/u }).getAttribute('aria-checked')).toBe(
      'true',
    );
  });

  it('opens the stage last used in a group, else its first one that has rows', async () => {
    serve(() => pageOf([row()]));
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    // Closed: Delivered has rows, so it opens first.
    fireEvent.click(screen.getByRole('tab', { name: /^Closed/u }));
    await waitFor(() => expect(lastUrl()).toContain('stage=delivered'));
    fireEvent.click(screen.getByRole('radio', { name: /^Cancelled/u }));
    await waitFor(() => expect(lastUrl()).toContain('stage=cancelled'));
    fireEvent.click(screen.getByRole('tab', { name: /^In progress/u }));
    await waitFor(() => expect(lastUrl()).toContain('stage=to-prepare'));
    fireEvent.click(screen.getByRole('tab', { name: /^Closed/u }));
    await waitFor(() => expect(lastUrl()).toContain('stage=cancelled'));
    // The choice is this browser's, per Market and account.
    expect(window.localStorage.getItem('mp:admin:AU:acc-1:shipments-last-tabs')).toContain(
      '"closed":"cancelled"',
    );
  });

  it('works with storage that refuses', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    serve(() => pageOf([row()]));
    mount({ startup: true });
    expect(await screen.findByText('Cedar Lane Halal Meats')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: /^Closed/u }));
    await waitFor(() => expect(lastUrl()).toContain('stage=delivered'));
    vi.restoreAllMocks();
  });

  it('keeps the focus on the group the user clicked and says the new view politely', async () => {
    serve(() => pageOf([row()]));
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    const closed = screen.getByRole('tab', { name: /^Closed/u });
    closed.focus();
    fireEvent.click(closed);
    await waitFor(() => expect(lastUrl()).toContain('stage=delivered'));
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: /^Closed/u }));
    const live = document.querySelector('[aria-live="polite"]');
    expect(live?.textContent).toBe('Delivered, 2 shipments');
  });

  it('puts the saved filters in a menu, with the open one named on its button', async () => {
    serve(
      () => pageOf([row()]),
      (method, path) =>
        Promise.resolve(
          path.startsWith('lists/admin/saved-filters') && method === 'GET'
            ? ({
                ok: true,
                status: 200,
                body: {
                  items: [
                    {
                      id: 'f1',
                      name: 'Brisbane pickups',
                      visibility: 'private',
                      ownedByMe: true,
                      payload: { v: 1, tab: 'all', filters: { deliveryMethod: 'pickup' } },
                    },
                  ],
                  canShare: false,
                },
              } as never)
            : ({ ok: false, failure: { status: 404, code: 'not-found' } } as never),
        ),
    );
    mount({ tab: 'all' });
    await screen.findByText('Cedar Lane Halal Meats');
    expect(screen.queryByRole('tab', { name: /Brisbane pickups/u })).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'Saved filters' }));
    expect(screen.getByRole('menuitem', { name: 'Manage filters' })).toBeTruthy();
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Brisbane pickups' }));
    expect(
      await screen.findByRole('button', { name: 'Saved filters: Brisbane pickups' }),
    ).toBeTruthy();
    // A saved filter on show means no group is.
    for (const tab of screen.getAllByRole('tab')) {
      expect(tab.getAttribute('aria-selected')).toBe('false');
    }
  });

  it('opens a saved filter on a stage tab in Orders, on the chip that replaces the tab', async () => {
    const assign = vi.fn();
    const real = window.location;
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...real, assign },
    });
    try {
      serve(
        () => pageOf([row()]),
        (method, path) =>
          Promise.resolve(
            path.startsWith('lists/admin/saved-filters') && method === 'GET'
              ? ({
                  ok: true,
                  status: 200,
                  body: {
                    items: [
                      {
                        id: 'f2',
                        name: 'Late couriers',
                        visibility: 'private',
                        ownedByMe: true,
                        payload: { v: 1, tab: 'attention', filters: { deliveryMethod: 'pickup' } },
                      },
                    ],
                    canShare: false,
                  },
                } as never)
              : ({ ok: true, status: 200, body: {} } as never),
          ),
      );
      mount({ tab: 'all' });
      await screen.findByText('Cedar Lane Halal Meats');
      fireEvent.click(await screen.findByRole('button', { name: 'Saved filters' }));
      fireEvent.click(screen.getByRole('menuitemradio', { name: 'Late couriers' }));
      expect(assign).toHaveBeenCalledWith(
        '/orders?tab=courier-problems&deliveryMethod=pickup&movedFrom=Late+couriers',
      );
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: real });
    }
  });

  it('decides the start on the retry when the first load fails', async () => {
    let calls = 0;
    serve(() => {
      calls += 1;
      return calls === 1 ? 'fail' : pageOf([row({ storeName: 'Queue Store' })]);
    });
    mount({ startup: true });
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Queue Store')).toBeTruthy();
    expect(lastUrl()).toContain('stage=awaiting-acceptance');
  });

  it('opens the first stage of a group when none has rows', async () => {
    serve(() =>
      pageOf([row()], {
        counts: { ...COUNTS, delivered: 0, cancelled: 0, refunded: 0 },
      }),
    );
    mount();
    await screen.findByText('Cedar Lane Halal Meats');
    fireEvent.click(screen.getByRole('tab', { name: /^Closed/u }));
    await waitFor(() => expect(lastUrl()).toContain('stage=delivered'));
  });
});
