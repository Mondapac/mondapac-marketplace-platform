// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Toaster } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { DisputesList } from './disputes-list.tsx';
import { cleanColumns } from './list/disputes-columns.ts';
import { exportParams } from './list/disputes-export.tsx';
import {
  DEFAULT_QUERY,
  dueBeforeOf,
  filtersOf,
  type DisputeListPage,
  type DisputeListRow,
} from './list/disputes-list-types.ts';
import { disputeSearchRoute, queryString } from './list/disputes-query.ts';

// The Disputes super list (list 23): views with counts, the one search box (dispute or order id,
// or a store name), filters, sort, columns, both List paging modes, selection and Export, and the
// row Actions menu (Open, Decide: both open the case's page).

const call = vi.mocked(callApi);
const BRISBANE = 'Australia/Brisbane';
// 2026-11-16 20:30 UTC: already the 17th in Brisbane.
const NOW = new Date('2026-11-16T20:30:00.000Z');
const DISPUTE = '0190a000-0000-7000-8000-000000000d01';
const disputeId = (n: number) => `0190a000-0000-7000-8000-000000000d0${n}`;
const ORDER = '0190a000-0000-7000-8000-0000000000a1';
const SELLER = '0190a000-0000-7000-8000-0000000000c1';
const STORE = 'Cedar Lane Halal Meats';
const LIST = 'commission-payouts/admin/disputes';
const REFERENCE = 'MP-7K3D-9QXA';
const NAME = `case ${REFERENCE} of ${STORE}`;

const row = (over: Partial<DisputeListRow> = {}): DisputeListRow => ({
  disputeId: DISPUTE,
  orderId: ORDER,
  orderReference: REFERENCE,
  sellers: [{ sellerId: SELLER, storeName: STORE }],
  reason: 'product_not_received',
  moneyState: 'withdrawn',
  status: 'needs_response',
  bucket: 'needs-response',
  evidenceDueBy: '2026-11-19T10:00:00.000Z',
  amount: { amountMinor: '12500', currency: 'AUD' },
  openedAt: '2026-11-10T01:00:00.000Z',
  updatedAt: '2026-11-11T01:00:00.000Z',
  owner: null,
  actions: ['open'],
  ...over,
});
const COUNTS = {
  all: 40,
  'needs-response': 2,
  'decision-needed': 1,
  'under-review': 5,
  won: 12,
  closed: 20,
};
const pageOf = (
  disputes: DisputeListRow[],
  over: Partial<DisputeListPage> = {},
): DisputeListPage => ({
  disputes,
  counts: COUNTS,
  total: disputes.length,
  page: 1,
  pageSize: 25,
  nextCursor: null,
  searchCapped: false,
  ...over,
});
/** The answer of Previous and next: no total and no page. */
const openPage = (disputes: DisputeListRow[], nextCursor: string | null = null) =>
  pageOf(disputes, { total: null, page: null, nextCursor });

type Answer = DisputeListPage | 'fail' | 'denied' | 'unauthenticated' | 'refused';
const failure = (status: number, code: string) =>
  Promise.resolve({ ok: false, failure: { status, code, details: { fields: [] } } } as never);

function serve(answer: (url: string) => Answer) {
  call.mockImplementation((method, path) => {
    if (method !== 'GET' || !path.startsWith(`${LIST}?`)) return failure(404, 'not-found');
    const result = answer(path);
    if (result === 'fail') return failure(503, 'commission-payouts.search-unavailable');
    if (result === 'denied') return failure(403, 'access.denied');
    if (result === 'unauthenticated') return failure(401, 'session.invalid');
    if (result === 'refused') return failure(400, 'validation.failed');
    return Promise.resolve({ ok: true, status: 200, body: result } as never);
  });
}
const listUrls = () =>
  call.mock.calls
    .filter((entry) => entry[0] === 'GET' && entry[1].startsWith(`${LIST}?`))
    .map((entry) => entry[1]);
const lastParams = () => {
  const urls = listUrls();
  return Object.fromEntries(new URL(`http://x/${urls[urls.length - 1]!}`).searchParams);
};

function mount(
  options: {
    paging?: 'pages' | 'prev-next';
    sellerId?: string | null;
    view?: 'all' | 'won' | 'needs-response';
    due?: 'next-24-hours' | null;
    canSeeOrders?: boolean;
  } = {},
) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <DisputesList
        paging={options.paging ?? 'pages'}
        canSeeOrders={options.canSeeOrders ?? true}
        accountId="acc-1"
        marketId="AU"
        zone={BRISBANE}
        csrfToken="csrf-1"
        initialView={options.view ?? 'all'}
        initialDue={options.due ?? null}
        sellerId={options.sellerId ?? null}
      />
      <Toaster labels={{ region: messages.toast.region, close: messages.toast.close }} />
    </NextIntlClientProvider>,
  );
}
/** The link of the case of order `...a{n}` (every row has the same reference here). */
const caseLink = (n = 1) =>
  waitFor(() => {
    const links = screen.getAllByRole('link', { name: REFERENCE });
    const link = links.find((entry) => entry.title.endsWith(`a${n}`));
    if (link === undefined) throw new Error(`no case ${n}`);
    return link;
  });

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
  };
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Disputes list: page numbers', () => {
  it('asks for page 1, newest opened first, and shows the views, the row and the range', async () => {
    serve(() => pageOf([row()], { total: 143 }));
    mount();
    const link = await caseLink();
    expect(link.getAttribute('href')).toBe(`/disputes/${DISPUTE}`);
    expect(lastParams()).toEqual({ sort: 'opened', direction: 'desc', page: '1', pageSize: '25' });
    expect(screen.getByRole('button', { name: 'All (40)' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    const table = screen.getByRole('table');
    expect(within(table).getByText('Needs response')).toBeTruthy();
    expect(within(table).getByText(STORE)).toBeTruthy();
    expect(within(table).getByText('$125.00')).toBeTruthy();
    expect(screen.getByText('1–1 of 143 cases')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Decision needed (1)' }));
    await waitFor(() => expect(lastParams()['view']).toBe('decision-needed'));
  });

  it('has no button in a row; its menu offers the actions the row names and opens the case', async () => {
    serve(() => pageOf([row({ actions: ['decide', 'open', 'refund'] })]));
    mount();
    await caseLink();
    const buttons = within(screen.getByRole('table'))
      .getAllByRole('button')
      .map((button) => button.getAttribute('aria-label') ?? button.textContent);
    expect(buttons).toEqual([`Actions for ${NAME}`]);
    fireEvent.click(screen.getByRole('button', { name: `Actions for ${NAME}` }));
    const menu = await screen.findByRole('menu');
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['Open case', 'Record a decision']);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Record a decision' }));
    expect(push).toHaveBeenCalledWith(`/disputes/${DISPUTE}`);
  });

  it('names a case by its reference, or by the short id without one', async () => {
    serve(() => pageOf([row(), row({ disputeId: disputeId(2), orderReference: null })]));
    mount();
    const link = await caseLink();
    expect(link.getAttribute('href')).toBe(`/disputes/${DISPUTE}`);
    expect(link.title).toBe(ORDER);
    expect(screen.getByRole('link', { name: 'Order 000000A1' })).toBeTruthy();
    expect(
      screen.getByRole('button', { name: `Actions for case 000000A1 of ${STORE}` }),
    ).toBeTruthy();
  });

  it('sends an order reference as q, with its own chip; a failed search is no empty list', async () => {
    serve((url) => (url.includes('q=') ? 'fail' : pageOf([row()])));
    mount();
    await caseLink();
    const box = screen.getByRole('searchbox', { name: 'Search' });
    fireEvent.change(box, { target: { value: ' mp 7k3d 9qxa-2 ' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(lastParams()['q']).toBe(`${REFERENCE}-2`));
    expect(lastParams()['search']).toBeUndefined();
    expect(screen.getByText(`Order reference is ${REFERENCE}-2`)).toBeTruthy();
    expect(await screen.findByText('The disputes could not be loaded.')).toBeTruthy();
    expect(screen.queryByText('No disputes match')).toBeNull();
  });

  it('searches the stores for a reference when the admin may not see orders', async () => {
    serve(() => pageOf([row({ orderReference: null })]));
    mount({ canSeeOrders: false });
    await screen.findByRole('link', { name: 'Order 000000A1' });
    const box = screen.getByRole('searchbox', { name: 'Search' });
    fireEvent.change(box, { target: { value: REFERENCE } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(lastParams()['search']).toBe(REFERENCE));
    expect(lastParams()['q']).toBeUndefined();
    // The box does not offer what this admin cannot do.
    expect(box.getAttribute('placeholder')).toBe('Store name or ID');
    expect(screen.queryByText(/order reference/)).toBeNull();
  });

  it('sends an id as q and a store name as search; one letter asks nothing', async () => {
    serve(() => pageOf([row()]));
    mount();
    await caseLink();
    const box = screen.getByRole('searchbox', { name: 'Search' });
    fireEvent.change(box, { target: { value: ORDER.toUpperCase() } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(lastParams()['q']).toBe(ORDER));
    expect(screen.getByText(`Dispute or order ID is ${ORDER}`)).toBeTruthy();
    fireEvent.change(box, { target: { value: 'cedar\tlane' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    // A pasted tab is a space: the API takes printable text.
    await waitFor(() => expect(lastParams()['search']).toBe('cedar lane'));
    expect(lastParams()['q']).toBeUndefined();
    const before = listUrls().length;
    fireEvent.change(box, { target: { value: 'c' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(await screen.findByText(/Type at least 2 characters/)).toBeTruthy();
    expect(listUrls()).toHaveLength(before);
  });

  it('starts on one seller from a link, as a chip that can be removed', async () => {
    serve(() => pageOf([row()]));
    mount({ sellerId: SELLER });
    await caseLink();
    expect(lastParams()['sellerId']).toBe(SELLER);
    fireEvent.click(screen.getByRole('button', { name: `Remove filter Seller is ${STORE}` }));
    await waitFor(() => expect(lastParams()['sellerId']).toBeUndefined());
  });

  it('opens on the deadline of a link, and removing its chip drops it from the address too', async () => {
    window.history.replaceState(null, '', '/disputes?view=needs-response&due=next-24-hours');
    serve(() => pageOf([row()], { total: 1 }));
    mount({ view: 'needs-response', due: 'next-24-hours' });
    await caseLink();
    const first = new URL(`http://x/${listUrls()[0]!}`).searchParams;
    expect(first.get('view')).toBe('needs-response');
    expect([...first.keys()].some((name) => /due|evidence/i.test(name))).toBe(true);
    expect(window.location.search).toContain('due=next-24-hours');
    fireEvent.click(
      screen.getByRole('button', { name: 'Remove filter Evidence due is Within 24 hours' }),
    );
    await waitFor(() =>
      expect(Object.keys(lastParams()).some((name) => /due|evidence/i.test(name))).toBe(false),
    );
    expect(lastParams()['view']).toBe('needs-response');
    expect(window.location.search).toBe('?view=needs-response');
    window.history.replaceState(null, '', '/');
  });

  it('filters from the panel and shows the filter as a removable chip', async () => {
    serve(() => pageOf([row()], { total: 7 }));
    mount();
    await caseLink();
    fireEvent.click(screen.getByRole('button', { name: /^Filter/ }));
    const panel = await screen.findByRole('dialog', { name: 'Filter' });
    fireEvent.change(within(panel).getByLabelText('Field'), { target: { value: 'money' } });
    fireEvent.change(within(panel).getByLabelText('Value'), { target: { value: 'reinstated' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(lastParams()['money']).toBe('reinstated'));
    expect(screen.getByText('7 cases match')).toBeTruthy();
    fireEvent.click(
      screen.getByRole('button', { name: 'Remove filter Money is Returned by bank' }),
    );
    await waitFor(() => expect(lastParams()['money']).toBeUndefined());
  });

  it('sorts by the evidence deadline, nearest first', async () => {
    serve(() => pageOf([row()]));
    mount();
    await caseLink();
    expect(screen.getByText('Sorted by Opened: Newest first')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Sort/ }));
    fireEvent.click(await screen.findByRole('radio', { name: 'Evidence due' }));
    await waitFor(() => expect(lastParams()['sort']).toBe('evidence-due'));
    expect(lastParams()['direction']).toBe('asc');
  });

  it('keeps the ticked rows over paging, and drops them for another view or search', async () => {
    serve((url) =>
      url.includes('page=2')
        ? pageOf([row({ disputeId: disputeId(2), orderId: `${ORDER.slice(0, -2)}a2` })], {
            total: 30,
            page: 2,
          })
        : pageOf([row()], { total: 30 }),
    );
    mount();
    await caseLink();
    fireEvent.click(screen.getByRole('checkbox', { name: `Select ${NAME}` }));
    fireEvent.click(screen.getByRole('button', { name: 'Page 2' }));
    expect(await caseLink(2)).toBeTruthy();
    expect(screen.getByText('1 case selected')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Won (12)' }));
    await waitFor(() => expect(screen.queryByText('1 case selected')).toBeNull());
  });

  it('goes back to the last page with rows when a page is past the end', async () => {
    serve((url) => {
      if (url.includes('page=4')) return pageOf([], { total: 30, page: 4 });
      if (url.includes('page=2'))
        return pageOf([row({ disputeId: disputeId(2), orderId: `${ORDER.slice(0, -2)}a2` })], {
          total: 30,
          page: 2,
        });
      return pageOf([row()], { total: 90 });
    });
    mount();
    await caseLink();
    fireEvent.click(screen.getByRole('button', { name: 'Page 4' }));
    expect(await caseLink(2)).toBeTruthy();
    expect(listUrls().map((url) => new URL(`http://x/${url}`).searchParams.get('page'))).toEqual([
      '1',
      '4',
      '2',
    ]);
  });

  it('says the API refused the query without a Try again, and offers one when it is down', async () => {
    serve(() => 'refused');
    mount();
    expect(await screen.findByText(/This search can't be run/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    cleanup();
    serve(() => 'fail');
    mount();
    expect(await screen.findByText('The disputes could not be loaded.')).toBeTruthy();
    serve(() => pageOf([row()]));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await caseLink()).toBeTruthy();
  });

  it('says there is no access on a 403 and sends a signed-out admin away on a 401', async () => {
    serve(() => 'denied');
    mount();
    expect(await screen.findByText('You do not have access to disputes.')).toBeTruthy();
    cleanup();
    const assign = vi.fn();
    vi.stubGlobal('location', { assign, href: 'http://admin.localhost/disputes' });
    serve(() => 'unauthenticated');
    mount();
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/session-ended'));
  });

  it('shows the empty state of a view, and a no-match state with Clear all', async () => {
    serve((url) => (url.includes('search=') ? pageOf([]) : pageOf([], { total: 0 })));
    mount({ view: 'won' });
    expect(await screen.findByText('No disputes won yet')).toBeTruthy();
    const box = screen.getByRole('searchbox', { name: 'Search' });
    fireEvent.change(box, { target: { value: 'nobody' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(await screen.findByText('No disputes match')).toBeTruthy();
  });

  it('renders store names as plain text', async () => {
    serve(() =>
      pageOf([row({ sellers: [{ sellerId: SELLER, storeName: '<img src=x onerror=alert(1)>' }] })]),
    );
    mount();
    expect(await screen.findByText('<img src=x onerror=alert(1)>')).toBeTruthy();
    expect(document.querySelector('img')).toBeNull();
  });
});

describe('Disputes list: Previous and next', () => {
  it('sends limit and the cursor only, newest first, and steps Next, Next, Previous', async () => {
    serve((url) => {
      if (url.includes('cursor=c2'))
        return openPage([row({ disputeId: disputeId(3), orderId: `${ORDER.slice(0, -2)}a3` })]);
      if (url.includes('cursor=c1'))
        return openPage(
          [row({ disputeId: disputeId(2), orderId: `${ORDER.slice(0, -2)}a2` })],
          'c2',
        );
      return openPage([row()], 'c1');
    });
    mount({ paging: 'prev-next' });
    await caseLink();
    expect(lastParams()).toEqual({ limit: '25' });
    expect(screen.queryByRole('button', { name: /^Sort/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await caseLink(2);
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await caseLink(3);
    expect(lastParams()).toEqual({ limit: '25', cursor: 'c2' });
    fireEvent.click(screen.getByRole('button', { name: 'Previous' }));
    expect(await caseLink(2)).toBeTruthy();
    expect(lastParams()).toEqual({ limit: '25', cursor: 'c1' });
  });

  it('steps back once when a page comes back empty', async () => {
    serve((url) => {
      if (url.includes('cursor=c2')) return openPage([]);
      if (url.includes('cursor=c1'))
        return openPage(
          [row({ disputeId: disputeId(2), orderId: `${ORDER.slice(0, -2)}a2` })],
          'c2',
        );
      return openPage([row()], 'c1');
    });
    mount({ paging: 'prev-next' });
    await caseLink();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await caseLink(2);
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(listUrls()).toHaveLength(4));
    expect(lastParams()).toEqual({ limit: '25', cursor: 'c1' });
  });
});

describe('Disputes list: queries and export', () => {
  const context = { paging: 'pages' as const, zone: BRISBANE, now: NOW, canSeeOrders: true };

  it('builds the list query with every filter', () => {
    const query = {
      ...DEFAULT_QUERY,
      view: 'closed' as const,
      q: 'cedar',
      sellerId: SELLER,
      filters: {
        status: 'lost' as const,
        money: 'withdrawn' as const,
        evidenceDue: 'next-3-days' as const,
        opened: 'today' as const,
      },
      sort: 'amount' as const,
      direction: 'asc' as const,
      page: 3,
    };
    expect(Object.fromEntries(new URLSearchParams(queryString(query, context)))).toEqual({
      view: 'closed',
      search: 'cedar',
      sellerId: SELLER,
      status: 'lost',
      money: 'withdrawn',
      dueBefore: '2026-11-19T20:30:00.000Z',
      // The 17th in Brisbane (UTC+10).
      from: '2026-11-16T14:00:00.000Z',
      to: '2026-11-17T14:00:00.000Z',
      sort: 'amount',
      direction: 'asc',
      page: '3',
      pageSize: '25',
    });
    expect(
      queryString({ ...DEFAULT_QUERY, cursors: ['a', 'b'] }, { ...context, paging: 'prev-next' }),
    ).toBe('limit=25&cursor=b');
    expect(dueBeforeOf('overdue', NOW)).toBe(NOW.toISOString());
  });

  it('routes the search box text, and keeps only known filters and columns', () => {
    expect(disputeSearchRoute('  ', true)).toEqual({ kind: 'none' });
    expect(disputeSearchRoute('x', true)).toEqual({ kind: 'too-short' });
    expect(disputeSearchRoute(DISPUTE.toUpperCase(), true)).toEqual({ kind: 'id', value: DISPUTE });
    expect(disputeSearchRoute(' Cedar\nLane ', true)).toEqual({
      kind: 'store',
      value: 'Cedar Lane',
    });
    for (const typed of ['mp 7k3d 9qxa', '7K3D-9QXA', 'MP-7K3D-9QXA-2', 'MP7K3D9QXA']) {
      expect(disputeSearchRoute(typed, true).kind).toBe('reference');
      expect(disputeSearchRoute(typed, false).kind).toBe('store');
    }
    // Eight letters are a store, not a reference.
    expect(disputeSearchRoute('Kitchens', true)).toEqual({ kind: 'store', value: 'Kitchens' });
    expect(filtersOf({ status: 'lost', money: 'gone', evidenceDue: 'overdue' })).toEqual({
      status: 'lost',
      evidenceDue: 'overdue',
    });
    expect(cleanColumns(['updated', 'nope', 'seller-ids'])).toEqual(['updated', 'seller-ids']);
  });

  it('exports ticked rows by id alone, and all matching by the selector and the sort', () => {
    const query = { ...DEFAULT_QUERY, q: 'cedar', sort: 'amount' as const };
    const params = (input: Partial<Parameters<typeof exportParams>[0]>) =>
      Object.fromEntries(
        new URLSearchParams(
          exportParams({
            query,
            paging: 'pages',
            zone: BRISBANE,
            canSeeOrders: true,
            format: 'csv',
            columns: [],
            selection: { ids: [], allMatching: false, total: 30 },
            now: NOW,
            ...input,
          }),
        ),
      );
    expect(
      params({
        columns: ['reason', 'seller-ids'],
        selection: { ids: [DISPUTE, disputeId(2)], allMatching: false, total: 30 },
      }),
    ).toEqual({ ids: `${DISPUTE},${disputeId(2)}`, format: 'csv', columns: 'reason,seller-ids' });
    expect(
      params({
        paging: 'prev-next',
        format: 'xlsx',
        selection: { ids: [], allMatching: true, total: null },
      }),
    ).toEqual({ search: 'cedar', sort: 'opened', direction: 'desc', format: 'xlsx' });
  });

  it('exports all matching of a reference search by the reference', () => {
    const query = { ...DEFAULT_QUERY, q: 'mp 7k3d 9qxa' };
    const selection = { ids: [], allMatching: true, total: 1 };
    const input = { paging: 'pages', zone: BRISBANE, format: 'csv', columns: [] } as const;
    const of = (canSeeOrders: boolean) =>
      new URLSearchParams(exportParams({ ...input, query, selection, canSeeOrders, now: NOW }));
    expect(of(true).get('q')).toBe(REFERENCE);
    expect(of(true).has('search')).toBe(false);
    expect(of(false).get('search')).toBe('mp 7k3d 9qxa');
  });

  it('downloads the file of the ticked rows from the Bulk action menu', async () => {
    const fetched: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        fetched.push(url);
        return Promise.resolve(
          new Response('case\n1\n', { headers: { 'content-type': 'text/csv' } }),
        );
      }),
    );
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }),
    );
    serve(() => pageOf([row()]));
    mount();
    await caseLink();
    const bulk = screen.getByRole('button', { name: 'Bulk action' });
    expect(bulk.hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: `Select ${NAME}` }));
    fireEvent.click(bulk);
    fireEvent.click(
      within(await screen.findByRole('menu', { name: 'Bulk action' })).getByRole('menuitem', {
        name: /^Export/,
      }),
    );
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Export' }),
    );
    await waitFor(() => expect(fetched).toHaveLength(1));
    const url = new URL(fetched[0]!, 'http://x');
    expect(url.pathname).toBe('/api/commission-payouts/admin/disputes/export');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      ids: DISPUTE,
      format: 'csv',
      columns: 'evidence-due,owner',
    });
  });
});

describe('Disputes list: review follow-ups', () => {
  const tick = async () => {
    fireEvent.click(await screen.findByRole('checkbox', { name: `Select ${NAME}` }));
    expect(screen.getByText('1 case selected')).toBeTruthy();
  };
  const cleared = () => waitFor(() => expect(screen.queryByText('1 case selected')).toBeNull());

  it('drops the ticked rows when the search, sort, filter or seller changes', async () => {
    serve(() => pageOf([row()]));
    mount({ sellerId: SELLER });
    await caseLink();
    await tick();
    const box = screen.getByRole('searchbox', { name: 'Search' });
    fireEvent.change(box, { target: { value: 'cedar' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await cleared();
    await tick();
    fireEvent.click(screen.getByRole('button', { name: /^Sort/ }));
    fireEvent.click(await screen.findByRole('radio', { name: 'Amount' }));
    await cleared();
    await tick();
    fireEvent.click(screen.getByRole('button', { name: /^Filter/ }));
    const panel = await screen.findByRole('dialog', { name: 'Filter' });
    fireEvent.change(within(panel).getByLabelText('Field'), { target: { value: 'status' } });
    fireEvent.change(within(panel).getByLabelText('Value'), { target: { value: 'lost' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(lastParams()['status']).toBe('lost'));
    await cleared();
    await tick();
    fireEvent.click(screen.getByRole('button', { name: `Remove filter Seller is ${STORE}` }));
    await waitFor(() => expect(lastParams()['sellerId']).toBeUndefined());
    await cleared();
  });

  it('keeps the ticked rows when the same id is typed again in other letter case', async () => {
    serve(() => pageOf([row()]));
    mount();
    await caseLink();
    const box = screen.getByRole('searchbox', { name: 'Search' });
    fireEvent.change(box, { target: { value: ORDER.toUpperCase() } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(lastParams()['q']).toBe(ORDER));
    await tick();
    fireEvent.change(box, { target: { value: ORDER } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(listUrls().length).toBeGreaterThanOrEqual(2));
    expect(screen.getByText('1 case selected')).toBeTruthy();
  });

  it('selects all matching cases, exports them by the selector, and drops them for another view', async () => {
    const fetched: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        fetched.push(url);
        return Promise.resolve(
          new Response('case\n1\n', { headers: { 'content-type': 'text/csv' } }),
        );
      }),
    );
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }),
    );
    serve(() => pageOf([row()], { total: 30 }));
    mount();
    await caseLink();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select all cases on this page' }));
    fireEvent.click(screen.getByRole('button', { name: 'Select all 30 matching' }));
    expect(screen.getByText('All 30 matching cases are selected')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Bulk action' }));
    fireEvent.click(
      within(await screen.findByRole('menu', { name: 'Bulk action' })).getByRole('menuitem', {
        name: /^Export/,
      }),
    );
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByLabelText(/XLSX/));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(fetched).toHaveLength(1));
    const params = Object.fromEntries(new URL(fetched[0]!, 'http://x').searchParams);
    expect(params['ids']).toBeUndefined();
    expect(params).toMatchObject({ sort: 'opened', direction: 'desc', format: 'xlsx' });
    fireEvent.click(screen.getByRole('button', { name: 'Won (12)' }));
    await waitFor(() =>
      expect(screen.queryByText('All 30 matching cases are selected')).toBeNull(),
    );
  });

  async function exportWith(response: Response) {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(response)),
    );
    serve(() => pageOf([row()]));
    mount();
    await caseLink();
    fireEvent.click(screen.getByRole('checkbox', { name: `Select ${NAME}` }));
    fireEvent.click(screen.getByRole('button', { name: 'Bulk action' }));
    fireEvent.click(
      within(await screen.findByRole('menu', { name: 'Bulk action' })).getByRole('menuitem', {
        name: /^Export/,
      }),
    );
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Export' }),
    );
  }
  const json = (status: number, body: object) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });

  it('says when the file would be too large', async () => {
    await exportWith(json(413, { code: 'batch.too-large', details: { max: 10000, total: 12000 } }));
    expect(await screen.findByText(/Too many rows to export/)).toBeTruthy();
  });

  it('says when the store search is too broad to export', async () => {
    await exportWith(
      json(400, {
        code: 'validation.failed',
        details: { fields: [{ path: 'search', code: 'too-broad' }] },
      }),
    );
    expect(await screen.findByText(/too broad to export/)).toBeTruthy();
  });

  it('shows the chosen columns and keeps the choice for this viewer in storage', async () => {
    serve(() => pageOf([row()]));
    mount();
    await caseLink();
    fireEvent.click(screen.getByRole('button', { name: 'Columns' }));
    const panel = await screen.findByRole('dialog', { name: 'Columns' });
    fireEvent.click(within(panel).getByRole('checkbox', { name: 'Money' }));
    fireEvent.click(within(panel).getByRole('button', { name: 'Save' }));
    const headers = screen.getAllByRole('columnheader').map((th) => th.textContent);
    expect(headers).toEqual([
      '',
      'Order',
      'Stage',
      'Sellers',
      'Amount',
      'Opened',
      'Evidence due',
      'Owner',
      'Money',
      'Actions',
    ]);
    expect(within(screen.getByRole('table')).getByText('Taken by bank')).toBeTruthy();
    expect(JSON.parse(window.localStorage.getItem('mp:admin:AU:acc-1:disputes-columns')!)).toEqual([
      'evidence-due',
      'owner',
      'money',
    ]);
    // A case whose money did not move shows a dash, as the phone card does.
    cleanup();
    serve(() => pageOf([row({ moneyState: 'none' })]));
    mount();
    await caseLink();
    const cells = screen.getAllByRole('row')[1]!;
    expect(within(cells).getAllByText('-').length).toBeGreaterThan(0);
  });

  it('shows the owner of each case and filters on it', async () => {
    serve(() =>
      pageOf([
        row({ owner: { accountId: SELLER, name: 'Dana Ali' } }),
        row({ disputeId: disputeId(2) }),
      ]),
    );
    mount();
    await screen.findByText('Dana Ali');
    expect(within(screen.getByRole('table')).getByText('No owner')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Filter/ }));
    const panel = await screen.findByRole('dialog', { name: 'Filter' });
    fireEvent.change(within(panel).getByLabelText('Field'), { target: { value: 'owner' } });
    fireEvent.change(within(panel).getByLabelText('Value'), { target: { value: 'me' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(lastParams()['owner']).toBe('me'));
    expect(screen.getByText('Owner is Assigned to me')).toBeTruthy();
  });

  it('lists the nearest deadline first in the order of the evidence sort', async () => {
    serve(() => pageOf([row()]));
    mount();
    await caseLink();
    fireEvent.click(screen.getByRole('button', { name: /^Sort/ }));
    fireEvent.click(await screen.findByRole('radio', { name: 'Evidence due' }));
    await waitFor(() => expect(lastParams()['direction']).toBe('asc'));
    const nearest = screen.getByRole('radio', { name: 'Nearest deadline first' });
    expect((nearest as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: 'Latest deadline first' }));
    await waitFor(() => expect(lastParams()['direction']).toBe('desc'));
  });
});

describe('Disputes list: saved filters', () => {
  const SAVED = 'lists/admin/saved-filters';
  const item = {
    id: '0190a000-0000-7000-8000-0000000000f1',
    listKey: 'admin.commission-payouts.disputes',
    name: 'My tab',
    visibility: 'everyone',
    payload: {
      v: 1,
      view: 'needs-response',
      filters: { money: 'withdrawn', evidenceDue: 'next-3-days', opened: 'last-30-days' },
      sort: 'evidence-due',
    },
    ownedByMe: true,
    canManage: true,
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
  };
  const answer = (body: unknown) => Promise.resolve({ ok: true, status: 200, body } as never);
  /** The list as `serve` answers it, with the saved-filter routes beside it. */
  function serveSaved(canShare = false) {
    serve(() => pageOf([row()]));
    const listed = call.getMockImplementation()!;
    let items: unknown[] = [item];
    call.mockImplementation((method, path, body, token) => {
      if (!path.startsWith(SAVED)) return listed(method, path, body, token);
      if (method === 'GET') return answer({ items, canShare });
      const made = { ...item, ...(body as object), id: '0190a000-0000-7000-8000-0000000000f2' };
      items = [...items, made];
      return answer(made);
    });
  }

  it('opens a saved filter as a tab, with its view, filters and sort', async () => {
    serveSaved();
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'My tab' }));
    await waitFor(() =>
      expect(lastParams()).toMatchObject({
        view: 'needs-response',
        money: 'withdrawn',
        sort: 'evidence-due',
        direction: 'asc',
      }),
    );
    expect(screen.getByRole('button', { name: 'Manage filters' })).toBeTruthy();
    // The tab is saved already: Save filter is not offered on it.
    expect(screen.queryByRole('button', { name: 'Save filter…' })).toBeNull();
    // Back on a built-in tab nothing of the saved filter is left.
    fireEvent.click(screen.getByRole('button', { name: /^Won/ }));
    await waitFor(() => expect(lastParams()).not.toHaveProperty('money'));
  });

  it('saves the view, filters and sort for every admin, with the date as a preset', async () => {
    serveSaved(true);
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'My tab' }));
    await waitFor(() => expect(lastParams()).toHaveProperty('money'));
    // Any change leaves the saved tab; what is on show can then be saved again.
    fireEvent.click(await screen.findByRole('button', { name: /^Remove filter Opened/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Save filter…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Save this filter' });
    expect(dialog.textContent).toContain('Nearest deadline first');
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Another' } });
    fireEvent.click(within(dialog).getByLabelText(/^Everyone/));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save filter' }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'POST',
        SAVED,
        {
          listKey: 'admin.commission-payouts.disputes',
          name: 'Another',
          visibility: 'everyone',
          payload: {
            v: 1,
            view: 'needs-response',
            filters: { money: 'withdrawn', evidenceDue: 'next-3-days' },
            sort: 'evidence-due',
            direction: 'asc',
          },
        },
        'csrf-1',
      ),
    );
    // The new filter is the tab on show.
    const tab = await screen.findByRole('button', { name: 'Another' });
    await waitFor(() => expect(tab.getAttribute('aria-pressed')).toBe('true'));
  });

  it('shows no saved-filter control while the route cannot answer', async () => {
    serve(() => pageOf([row()]));
    mount();
    await screen.findByRole('table');
    await waitFor(() =>
      expect(call.mock.calls.some((entry) => entry[1].startsWith(SAVED))).toBe(true),
    );
    expect(screen.queryByRole('button', { name: 'Manage filters' })).toBeNull();
  });

  it('opens on every seller, also when the list came from a link to one', async () => {
    serveSaved();
    mount({ sellerId: SELLER });
    fireEvent.click(await screen.findByRole('button', { name: 'My tab' }));
    // A saved filter opens on every seller: the seller of the link is not part of it.
    await waitFor(() => expect(lastParams()).toHaveProperty('money'));
    expect(lastParams()).not.toHaveProperty('sellerId');
  });

  it('says before saving that the search and the seller of a link are not kept', async () => {
    serveSaved();
    mount({ sellerId: SELLER });
    await screen.findByRole('table');
    fireEvent.click(screen.getByRole('button', { name: /^Filter/ }));
    const panel = await screen.findByRole('dialog', { name: 'Filter' });
    fireEvent.change(within(panel).getByLabelText('Field'), { target: { value: 'money' } });
    fireEvent.change(within(panel).getByLabelText('Value'), { target: { value: 'withdrawn' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Apply' }));
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Cedar' } });
    fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Enter' });
    await waitFor(() => expect(lastParams()).toHaveProperty('search'));
    fireEvent.click(await screen.findByRole('button', { name: 'Save filter…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Save this filter' });
    expect(dialog.textContent).toContain('Not saved: the search text and the seller.');
  });
});
