// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { toast, Toaster } from '@mondapac/ui';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { StepUpProvider } from '../step-up/step-up.tsx';
import { cleanColumns } from './list/payouts-columns.ts';
import { exportParams } from './list/payouts-export.tsx';
import {
  DEFAULT_QUERY,
  filtersForView as filtersForViewOf,
  filtersOf,
  type PayoutListPage,
  type PayoutListRow,
} from './list/payouts-list-types.ts';
import { payoutSearchRoute, queryString } from './list/payouts-query.ts';
import { PayoutsList } from './payouts-list.tsx';
import type { PayoutDetail } from './types.ts';

// The Payouts super list (list 21): views with counts, the one search box (payout id or store
// name), filters, sort, columns, both List paging modes, selection and Export, and the row
// Actions menu with its level 3 money actions (typed reference, then the step-up code).

const call = vi.mocked(callApi);
const BRISBANE = 'Australia/Brisbane';
// 2026-11-16 20:30 UTC: already the 17th in Brisbane.
const NOW = new Date('2026-11-16T20:30:00.000Z');
const PAYOUT = '0190a000-0000-7000-8000-0000000000a1';
const payoutId = (n: number) => `0190a000-0000-7000-8000-0000000000a${n}`;
const SELLER = '0190a000-0000-7000-8000-0000000000c1';
const HOLD = '0190a000-0000-7000-8000-0000000000e1';
const STORE = 'Cedar Lane Halal Meats';
const LIST = 'commission-payouts/admin/payouts';
const aud = (amountMinor: string) => ({ amountMinor, currency: 'AUD' });

const row = (over: Partial<PayoutListRow> = {}): PayoutListRow => ({
  payoutId: PAYOUT,
  sellerId: SELLER,
  storeName: STORE,
  state: 'awaiting-approval',
  gross: aud('33000'),
  netted: aud('2000'),
  transfer: aud('31000'),
  approvalMode: 'MANUAL',
  approvalReason: 'first-payout',
  slotAt: '2026-11-17T00:00:00.000Z',
  outcomeCode: null,
  createdAt: '2026-11-15T23:00:00.000Z',
  stateChangedAt: '2026-11-15T23:00:00.000Z',
  split: null,
  activeHoldId: null,
  actions: ['open', 'approve', 'place-hold'],
  ...over,
});
const COUNTS = {
  all: 40,
  'awaiting-approval': 3,
  sending: 2,
  paid: 30,
  failed: 4,
  'not-sent': 1,
};
const pageOf = (payouts: PayoutListRow[], over: Partial<PayoutListPage> = {}): PayoutListPage => ({
  payouts,
  counts: COUNTS,
  total: payouts.length,
  page: 1,
  pageSize: 25,
  nextCursor: null,
  searchCapped: false,
  ...over,
});
/** The answer of Previous and next: no total and no page. */
const openPage = (payouts: PayoutListRow[], nextCursor: string | null = null) =>
  pageOf(payouts, { total: null, page: null, nextCursor });

type Answer = PayoutListPage | 'fail' | 'denied' | 'unauthenticated' | 'refused';
const failure = (status: number, code: string) =>
  Promise.resolve({ ok: false, failure: { status, code, details: { fields: [] } } } as never);

/** The list answers by URL; other calls (one payout, a decision) go to `other`. */
function serve(
  answer: (url: string) => Answer,
  other: (method: string, path: string, body?: unknown) => Promise<never> = () =>
    failure(404, 'not-found'),
) {
  call.mockImplementation((method, path, body) => {
    // Until a test says otherwise the saved-filter route is not there.
    if (path.startsWith('lists/admin/saved-filters')) return failure(404, 'not-found');
    if (method !== 'GET' || !path.startsWith(`${LIST}?`)) return other(method, path, body);
    const result = answer(path);
    if (result === 'fail') return failure(503, 'access.unavailable');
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
    currency?: string | null;
    paging?: 'pages' | 'prev-next';
    sellerId?: string | null;
    initialView?: 'all' | 'awaiting-approval' | 'failed' | 'sending' | 'paid';
  } = {},
) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <StepUpProvider>
        <PayoutsList
          paging={options.paging ?? 'pages'}
          accountId="acc-1"
          marketId="AU"
          zone={BRISBANE}
          csrfToken="csrf-1"
          initialView={options.initialView ?? 'all'}
          sellerId={options.sellerId ?? null}
          currency={options.currency ?? null}
        />
      </StepUpProvider>
      <Toaster labels={{ region: messages.toast.region, close: messages.toast.close }} />
    </NextIntlClientProvider>,
  );
}
const rowMenu = async (name = `payout 000000A1 of ${STORE}`) => {
  fireEvent.click(screen.getByRole('button', { name: `Actions for ${name}` }));
  return screen.findByRole('menu');
};
const menuLabels = (menu: HTMLElement) =>
  within(menu)
    .getAllByRole('menuitem')
    .map((item) => item.textContent);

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
  toast.dismiss();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Payouts list: page numbers', () => {
  it('asks for page 1 of its view, newest first, and shows the views, the row and the range', async () => {
    serve(() => pageOf([row()], { total: 143 }));
    mount({ initialView: 'awaiting-approval' });
    expect(await screen.findByRole('link', { name: 'Payout 000000A1' })).toBeTruthy();
    expect(lastParams()).toEqual({
      view: 'awaiting-approval',
      sort: 'created',
      direction: 'desc',
      page: '1',
      pageSize: '25',
    });
    expect(
      screen.getByRole('button', { name: 'Awaiting approval (3)' }).getAttribute('aria-pressed'),
    ).toBe('true');
    expect(screen.getByRole('button', { name: 'All (40)' })).toBeTruthy();
    expect(screen.getByText('$310.00')).toBeTruthy();
    expect(screen.getByRole('link', { name: STORE }).getAttribute('href')).toBe(
      `/sellers/${SELLER}`,
    );
    expect(screen.getByText('1–1 of 143 payouts')).toBeTruthy();
    // The All view sends no view key.
    fireEvent.click(screen.getByRole('button', { name: 'All (40)' }));
    await waitFor(() => expect(lastParams()['view']).toBeUndefined());
  });

  it('shows no button inside a row: every row action is in the Actions menu', async () => {
    serve(() => pageOf([row()]));
    mount();
    await screen.findByRole('link', { name: 'Payout 000000A1' });
    const table = screen.getByRole('table', { name: 'Payouts' });
    const buttons = within(table)
      .getAllByRole('button')
      .map((button) => button.getAttribute('aria-label') ?? button.textContent);
    expect(buttons).toEqual([`Actions for payout 000000A1 of ${STORE}`]);
  });

  it('says which part of a payout a row is, and nothing for a payout of one transfer', async () => {
    serve(() =>
      pageOf([
        row({ split: { partNo: 1, partCount: 3, total: aud('1400000') } }),
        row({ payoutId: payoutId(2) }),
      ]),
    );
    mount();
    await screen.findByRole('link', { name: 'Payout 000000A1' });
    expect(screen.getAllByText(/^Part \d of \d$/).map((note) => note.textContent)).toEqual([
      'Part 1 of 3',
    ]);
  });

  it('lists exactly the actions the row names, in order, and ignores one it does not know', async () => {
    serve(() =>
      pageOf([
        row({ actions: ['place-hold', 'approve', 'open', 'refund'] }),
        row({
          payoutId: payoutId(2),
          state: 'approved',
          activeHoldId: HOLD,
          actions: ['open', 'release-hold'],
        }),
      ]),
    );
    mount();
    await screen.findByRole('link', { name: 'Payout 000000A1' });
    expect(menuLabels(await rowMenu())).toEqual(['Open', 'Approve…', 'Hold payouts…']);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(menuLabels(await rowMenu(`payout 000000A2 of ${STORE}`))).toEqual([
      'Open',
      'Release hold…',
    ]);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Open' }));
    expect(push).toHaveBeenCalledWith(`/payouts/${payoutId(2)}`);
  });

  it('routes the search: a full payout id is exact, other text is the store, one letter asks nothing', async () => {
    serve(() => pageOf([row()]));
    mount();
    await screen.findByRole('link', { name: 'Payout 000000A1' });
    const box = screen.getByRole('searchbox', { name: 'Search' });
    fireEvent.change(box, { target: { value: PAYOUT.toUpperCase() } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(lastParams()['q']).toBe(PAYOUT));
    expect(screen.getByText(`Payout ID is ${PAYOUT}`)).toBeTruthy();
    fireEvent.change(box, { target: { value: 'cedar' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(lastParams()['search']).toBe('cedar'));
    expect(lastParams()['q']).toBeUndefined();
    expect(screen.getByText('Store contains "cedar"')).toBeTruthy();
    const before = listUrls().length;
    fireEvent.change(box, { target: { value: 'c' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(await screen.findByText(/Type at least 2 characters/)).toBeTruthy();
    expect(listUrls()).toHaveLength(before);
  });

  it('says when the store search matched too many stores', async () => {
    serve(() => pageOf([row()], { searchCapped: true }));
    mount();
    expect(await screen.findByText(/matched too many stores/)).toBeTruthy();
  });

  it('starts on one seller from a link, as a chip that can be removed', async () => {
    serve(() => pageOf([row()]));
    mount({ sellerId: SELLER });
    await screen.findByRole('link', { name: 'Payout 000000A1' });
    expect(lastParams()['sellerId']).toBe(SELLER);
    fireEvent.click(screen.getByRole('button', { name: `Remove filter Seller is ${STORE}` }));
    await waitFor(() => expect(lastParams()['sellerId']).toBeUndefined());
  });

  it('sorts by the transfer, largest first, from the sort panel', async () => {
    serve(() => pageOf([row()]));
    mount();
    await screen.findByRole('link', { name: 'Payout 000000A1' });
    expect(screen.getByText('Sorted by Created: Newest first')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Sort/ }));
    fireEvent.click(await screen.findByRole('radio', { name: 'Transfer' }));
    await waitFor(() => expect(lastParams()['sort']).toBe('amount'));
    expect(lastParams()['direction']).toBe('desc');
  });

  it('goes to page 2 and keeps the ticked rows of page 1', async () => {
    serve((url) =>
      url.includes('page=2')
        ? pageOf([row({ payoutId: payoutId(2) })], { total: 30, page: 2 })
        : pageOf([row()], { total: 30 }),
    );
    mount();
    await screen.findByRole('link', { name: 'Payout 000000A1' });
    fireEvent.click(screen.getByRole('checkbox', { name: `Select payout 000000A1 of ${STORE}` }));
    fireEvent.click(screen.getByRole('button', { name: 'Page 2' }));
    expect(await screen.findByRole('link', { name: 'Payout 000000A2' })).toBeTruthy();
    expect(screen.getByText('1 payout selected')).toBeTruthy();
  });

  it('shows the empty state of the view, and a no-match state with Clear all', async () => {
    serve((url) => (url.includes('search=') ? pageOf([]) : pageOf([], { total: 0 })));
    mount({ initialView: 'failed' });
    expect(await screen.findByText('No payouts have failed')).toBeTruthy();
    const box = screen.getByRole('searchbox', { name: 'Search' });
    fireEvent.change(box, { target: { value: 'nobody' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(await screen.findByText('No payouts match')).toBeTruthy();
  });

  it('says the API refused the query without a Try again, and offers one when it is down', async () => {
    serve(() => 'refused');
    mount();
    expect(await screen.findByText(/This search can't be run/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    cleanup();
    serve(() => 'fail');
    mount();
    expect(await screen.findByText('The payouts could not be loaded.')).toBeTruthy();
    serve(() => pageOf([row()]));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('link', { name: 'Payout 000000A1' })).toBeTruthy();
  });

  it('says there is no access on a 403 and sends a signed-out admin away on a 401', async () => {
    serve(() => 'denied');
    mount();
    expect(await screen.findByText('You do not have access to payouts.')).toBeTruthy();
    cleanup();
    const assign = vi.fn();
    vi.stubGlobal('location', { assign, href: 'http://admin.localhost/payouts' });
    serve(() => 'unauthenticated');
    mount();
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/session-ended'));
  });

  it('renders store names as plain text', async () => {
    serve(() => pageOf([row({ storeName: '<img src=x onerror=alert(1)>' })]));
    mount();
    expect(await screen.findByText('<img src=x onerror=alert(1)>')).toBeTruthy();
    expect(document.querySelector('img')).toBeNull();
  });
});

describe('Payouts list: Previous and next', () => {
  it('sends limit and the cursor only, newest first, with no sort panel', async () => {
    serve((url) =>
      url.includes('cursor=')
        ? openPage([row({ payoutId: payoutId(2) })])
        : openPage([row()], `1700000000000.${PAYOUT}`),
    );
    mount({ paging: 'prev-next' });
    await screen.findByRole('link', { name: 'Payout 000000A1' });
    expect(lastParams()).toEqual({ limit: '25' });
    expect(screen.queryByRole('button', { name: /^Sort/ })).toBeNull();
    expect(screen.getByText('Sorted by Created: Newest first')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByRole('link', { name: 'Payout 000000A2' })).toBeTruthy();
    expect(lastParams()).toEqual({ limit: '25', cursor: `1700000000000.${PAYOUT}` });
    fireEvent.click(screen.getByRole('button', { name: 'Previous' }));
    await waitFor(() => expect(lastParams()).toEqual({ limit: '25' }));
  });
});

describe('Payouts list: money actions', () => {
  const detail = (over: Partial<PayoutDetail> = {}): PayoutDetail => ({
    ...row(),
    approval: null,
    items: [],
    accountReadiness: 'ready',
    lastBankChangeAt: null,
    bankChangeKnown: true,
    parts: [],
    history: [],
    lateTransfer: null,
    limits: null,
    ...over,
  });
  const typeRef = (dialog: HTMLElement, label: string, text = '000000A1') =>
    fireEvent.change(within(dialog).getByLabelText(label), { target: { value: text } });

  it('approves one payout after the reference is typed, then reads the list again', async () => {
    let approved = false;
    serve(
      () => pageOf([approved ? row({ state: 'approved', actions: ['open'] }) : row()]),
      (method, path) => {
        if (method === 'GET') return Promise.resolve({ ok: true, body: detail() } as never);
        approved = true;
        expect(path).toBe(`${LIST}/${PAYOUT}/approve`);
        return Promise.resolve({
          ok: true,
          body: {
            payoutId: PAYOUT,
            state: 'approved',
            transfer: aud('31000'),
            approvedBy: 'me',
            approvedAt: '2026-11-16T20:31:00.000Z',
          },
        } as never);
      },
    );
    mount();
    await screen.findByRole('link', { name: 'Payout 000000A1' });
    fireEvent.click(within(await rowMenu()).getByRole('menuitem', { name: 'Approve…' }));
    const dialog = await screen.findByRole('dialog', { name: /^Approve payout/ });
    await within(dialog).findByText('Transfer');
    // The title names the payout and the store once the payout is read.
    expect(screen.getByRole('dialog', { name: `Approve payout 000000A1 for ${STORE}?` })).toBe(
      dialog,
    );
    const button = within(dialog).getByRole('button', { name: 'Approve $310.00' });
    expect(button.hasAttribute('disabled')).toBe(true);
    // The reference must match exactly, as in every level 3 confirmation.
    typeRef(dialog, 'Type 000000A1 to confirm', '000000a1');
    expect(button.hasAttribute('disabled')).toBe(true);
    typeRef(dialog, 'Type 000000A1 to confirm');
    fireEvent.click(button);
    expect(await screen.findByText(/Approved \$310\.00 for Cedar Lane Halal Meats/)).toBeTruthy();
    expect(call).toHaveBeenCalledWith(
      'POST',
      `${LIST}/${PAYOUT}/approve`,
      { amountMinor: '31000' },
      'csrf-1',
    );
    await waitFor(() => expect(screen.getByText('Approved')).toBeTruthy());
  });

  it('places a hold on the whole seller: a reason, the typed reference, then the call', async () => {
    const posts: [string, unknown][] = [];
    serve(
      () => pageOf([row()]),
      (_method, path, body) => {
        posts.push([path, body]);
        return Promise.resolve({ ok: true, body: {} } as never);
      },
    );
    mount();
    await screen.findByRole('link', { name: 'Payout 000000A1' });
    fireEvent.click(within(await rowMenu()).getByRole('menuitem', { name: 'Hold payouts…' }));
    const dialog = await screen.findByRole('dialog', { name: `Hold all payouts of ${STORE}?` });
    expect(within(dialog).getByText(/All payouts of Cedar Lane Halal Meats stop/)).toBeTruthy();
    expect(document.activeElement?.textContent).toBe('Cancel');
    const place = within(dialog).getByRole('button', { name: 'Place hold' });
    expect(within(dialog).getByText(/A hold changes when the seller is paid/)).toBeTruthy();
    typeRef(dialog, 'Type 000000A1 to confirm');
    // No reason yet: Confirm stays off.
    expect(place.hasAttribute('disabled')).toBe(true);
    fireEvent.change(within(dialog).getByLabelText('Reason'), {
      target: { value: 'admin-review' },
    });
    expect(place.hasAttribute('disabled')).toBe(false);
    fireEvent.click(place);
    expect(await screen.findByText(/Hold placed/)).toBeTruthy();
    expect(posts).toEqual([
      [`commission-payouts/admin/sellers/${SELLER}/payout-holds`, { reason: 'admin-review' }],
    ]);
  });

  it('releases the seller hold named by the row; a refusal as out of date reads the list again', async () => {
    serve(
      () => pageOf([row({ activeHoldId: HOLD, actions: ['open', 'release-hold'] })]),
      () => failure(409, 'commission-payouts.hold-already-released'),
    );
    mount();
    await screen.findByRole('link', { name: 'Payout 000000A1' });
    fireEvent.click(within(await rowMenu()).getByRole('menuitem', { name: 'Release hold…' }));
    const dialog = await screen.findByRole('dialog', {
      name: `Release the hold on ${STORE}?`,
    });
    fireEvent.change(within(dialog).getByLabelText('Reason for releasing'), {
      target: { value: 'review-complete' },
    });
    typeRef(dialog, 'Type 000000A1 to confirm', '000000A9');
    const release = within(dialog).getByRole('button', { name: 'Release hold' });
    expect(release.hasAttribute('disabled')).toBe(true);
    typeRef(dialog, 'Type 000000A1 to confirm');
    const reads = listUrls().length;
    fireEvent.click(release);
    expect(await within(dialog).findByText(/already released/)).toBeTruthy();
    // The row no longer tells the truth: the list behind the dialog is read again.
    await waitFor(() => expect(listUrls().length).toBe(reads + 1));
    expect(call).toHaveBeenCalledWith(
      'POST',
      `commission-payouts/admin/payout-holds/${HOLD}/release`,
      { reason: 'review-complete' },
      'csrf-1',
    );
  });
});

describe('Payouts list: queries and export', () => {
  const context = { paging: 'pages' as const, zone: BRISBANE, now: NOW };

  it('builds the list query of page numbers and of Previous and next', () => {
    const query = {
      ...DEFAULT_QUERY,
      view: 'failed' as const,
      q: 'cedar',
      filters: { approvalMode: 'MANUAL' as const, created: 'today' as const },
      sort: 'amount' as const,
      direction: 'asc' as const,
      page: 3,
    };
    expect(Object.fromEntries(new URLSearchParams(queryString(query, context)))).toEqual({
      view: 'failed',
      search: 'cedar',
      approvalMode: 'MANUAL',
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
  });

  it('routes the search box text', () => {
    expect(payoutSearchRoute('  ')).toEqual({ kind: 'none' });
    expect(payoutSearchRoute('x')).toEqual({ kind: 'too-short' });
    expect(payoutSearchRoute(PAYOUT.toUpperCase())).toEqual({ kind: 'id', value: PAYOUT });
    expect(payoutSearchRoute(' Cedar ')).toEqual({ kind: 'store', value: 'Cedar' });
  });

  it('keeps only known filters and known columns', () => {
    expect(filtersOf({ approvalMode: 'NEVER', created: 'last-7-days' })).toEqual({
      created: 'last-7-days',
    });
    expect(cleanColumns(['outcome', 'nope', 'gross'])).toEqual(['outcome', 'gross']);
  });

  it('exports ticked rows by id alone, and all matching by the selector and the sort', () => {
    const query = { ...DEFAULT_QUERY, q: 'cedar', sort: 'slot' as const };
    expect(
      Object.fromEntries(
        new URLSearchParams(
          exportParams({
            query,
            paging: 'pages',
            zone: BRISBANE,
            format: 'csv',
            columns: ['gross', 'seller-id'],
            selection: { ids: [PAYOUT, payoutId(2)], allMatching: false, total: 30 },
          }),
        ),
      ),
    ).toEqual({ ids: `${PAYOUT},${payoutId(2)}`, format: 'csv', columns: 'gross,seller-id' });
    expect(
      Object.fromEntries(
        new URLSearchParams(
          exportParams({
            query,
            paging: 'prev-next',
            zone: BRISBANE,
            format: 'xlsx',
            columns: [],
            selection: { ids: [], allMatching: true, total: null },
          }),
        ),
      ),
    ).toEqual({ search: 'cedar', sort: 'created', direction: 'desc', format: 'xlsx' });
  });

  it('downloads the file of the ticked rows from the Bulk action menu', async () => {
    const fetched: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        fetched.push(url);
        return Promise.resolve(
          new Response('payout id\n1\n', { headers: { 'content-type': 'text/csv' } }),
        );
      }),
    );
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }),
    );
    serve(() => pageOf([row()]));
    mount();
    await screen.findByRole('link', { name: 'Payout 000000A1' });
    const bulk = screen.getByRole('button', { name: 'Bulk action' });
    expect(bulk.hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: `Select payout 000000A1 of ${STORE}` }));
    fireEvent.click(bulk);
    fireEvent.click(
      within(await screen.findByRole('menu', { name: 'Bulk action' })).getByRole('menuitem', {
        name: /^Export/,
      }),
    );
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(fetched).toHaveLength(1));
    const url = new URL(fetched[0]!, 'http://x');
    expect(url.pathname).toBe('/api/commission-payouts/admin/payouts/export');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      ids: PAYOUT,
      format: 'csv',
      columns: 'approval-reason,slot',
    });
  });
});

describe('Payouts list: paging edges', () => {
  it('goes back to the last page with rows when a page is past the end, and to page 1 when none is left', async () => {
    serve((url) => {
      if (url.includes('page=4')) return pageOf([], { total: 30, page: 4 });
      if (url.includes('page=2'))
        return pageOf([row({ payoutId: payoutId(2) })], { total: 30, page: 2 });
      return pageOf([row()], { total: 90 });
    });
    mount();
    await screen.findByRole('link', { name: 'Payout 000000A1' });
    fireEvent.click(screen.getByRole('button', { name: 'Page 4' }));
    // 30 rows are two pages of 25: page 4 is past the end, so the list asks for page 2.
    expect(await screen.findByRole('link', { name: 'Payout 000000A2' })).toBeTruthy();
    expect(listUrls().map((url) => new URL(`http://x/${url}`).searchParams.get('page'))).toEqual([
      '1',
      '4',
      '2',
    ]);
    cleanup();
    call.mockReset();
    serve((url) =>
      url.includes('page=2') ? pageOf([], { total: 0, page: 2 }) : pageOf([row()], { total: 30 }),
    );
    mount();
    await screen.findByRole('link', { name: 'Payout 000000A1' });
    fireEvent.click(screen.getByRole('button', { name: 'Page 2' }));
    await waitFor(() => expect(listUrls()).toHaveLength(3));
    expect(lastParams()['page']).toBe('1');
  });

  it('steps Next, Next, Previous through the cursor stack', async () => {
    serve((url) => {
      if (url.includes('cursor=c2')) return openPage([row({ payoutId: payoutId(3) })]);
      if (url.includes('cursor=c1')) return openPage([row({ payoutId: payoutId(2) })], 'c2');
      return openPage([row()], 'c1');
    });
    mount({ paging: 'prev-next' });
    await screen.findByRole('link', { name: 'Payout 000000A1' });
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByRole('link', { name: 'Payout 000000A2' });
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByRole('link', { name: 'Payout 000000A3' });
    expect(lastParams()).toEqual({ limit: '25', cursor: 'c2' });
    fireEvent.click(screen.getByRole('button', { name: 'Previous' }));
    expect(await screen.findByRole('link', { name: 'Payout 000000A2' })).toBeTruthy();
    expect(lastParams()).toEqual({ limit: '25', cursor: 'c1' });
  });

  it('steps back one cursor when a Previous and next page comes back empty', async () => {
    serve((url) => {
      if (url.includes('cursor=c2')) return openPage([]);
      if (url.includes('cursor=c1')) return openPage([row({ payoutId: payoutId(2) })], 'c2');
      return openPage([row()], 'c1');
    });
    mount({ paging: 'prev-next' });
    await screen.findByRole('link', { name: 'Payout 000000A1' });
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByRole('link', { name: 'Payout 000000A2' });
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(listUrls()).toHaveLength(4));
    expect(lastParams()).toEqual({ limit: '25', cursor: 'c1' });
  });
});

describe('Payouts list: selection follows the list', () => {
  const tick = async () => {
    fireEvent.click(
      await screen.findByRole('checkbox', { name: `Select payout 000000A1 of ${STORE}` }),
    );
    expect(screen.getByText('1 payout selected')).toBeTruthy();
  };
  const cleared = () => waitFor(() => expect(screen.queryByText('1 payout selected')).toBeNull());

  it('drops the ticked rows when the view, search, filter, seller or sort changes', async () => {
    serve(() => pageOf([row()]));
    mount({ sellerId: SELLER });
    await screen.findByRole('link', { name: 'Payout 000000A1' });

    await tick();
    fireEvent.click(screen.getByRole('button', { name: 'Awaiting approval (3)' }));
    await cleared();

    await tick();
    const box = screen.getByRole('searchbox', { name: 'Search' });
    fireEvent.change(box, { target: { value: 'cedar' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await cleared();

    await tick();
    fireEvent.click(screen.getByRole('button', { name: /^Sort/ }));
    fireEvent.click(await screen.findByRole('radio', { name: 'Transfer' }));
    await cleared();

    await tick();
    fireEvent.click(screen.getByRole('button', { name: /^Filter/ }));
    const panel = await screen.findByRole('dialog', { name: 'Filter' });
    fireEvent.change(within(panel).getByLabelText('Field'), {
      target: { value: 'approvalMode' },
    });
    fireEvent.change(within(panel).getByLabelText('Value'), { target: { value: 'MANUAL' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(lastParams()['approvalMode']).toBe('MANUAL'));
    await cleared();

    await tick();
    fireEvent.click(screen.getByRole('button', { name: `Remove filter Seller is ${STORE}` }));
    await cleared();
  });

  it('keeps the ticked rows when the same payout id is typed again in other letter case', async () => {
    serve(() => pageOf([row()]));
    mount();
    await screen.findByRole('link', { name: 'Payout 000000A1' });
    const box = screen.getByRole('searchbox', { name: 'Search' });
    fireEvent.change(box, { target: { value: PAYOUT.toUpperCase() } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(lastParams()['q']).toBe(PAYOUT));
    await tick();
    fireEvent.change(box, { target: { value: PAYOUT } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(screen.getByText('1 payout selected')).toBeTruthy();
  });
});

describe('Payouts list: failures', () => {
  it('offers Try again when the store search is unavailable', async () => {
    call.mockImplementation((method, path) => {
      if (path.includes('search=')) return failure(503, 'commission-payouts.search-unavailable');
      return Promise.resolve({ ok: true, body: pageOf([row()]) } as never);
    });
    mount();
    await screen.findByRole('link', { name: 'Payout 000000A1' });
    const box = screen.getByRole('searchbox', { name: 'Search' });
    fireEvent.change(box, { target: { value: 'cedar' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(await screen.findByText('The payouts could not be loaded.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('sends a signed-out admin away when the quiet read after a hold answers 401', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { assign, href: 'http://admin.localhost/payouts' });
    let held = false;
    serve(
      () => (held ? 'unauthenticated' : pageOf([row()])),
      () => {
        held = true;
        return Promise.resolve({ ok: true, body: {} } as never);
      },
    );
    mount();
    await screen.findByRole('link', { name: 'Payout 000000A1' });
    fireEvent.click(within(await rowMenu()).getByRole('menuitem', { name: 'Hold payouts…' }));
    const dialog = await screen.findByRole('dialog', { name: `Hold all payouts of ${STORE}?` });
    fireEvent.change(within(dialog).getByLabelText('Reason'), {
      target: { value: 'admin-review' },
    });
    fireEvent.change(within(dialog).getByLabelText('Type 000000A1 to confirm'), {
      target: { value: '000000A1' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Place hold' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/session-ended'));
  });

  it('keeps the hold dialog as it was when the step-up code is cancelled', async () => {
    serve(
      () => pageOf([row()]),
      () =>
        Promise.resolve({
          ok: false,
          failure: {
            status: 403,
            code: 'second-factor.required',
            details: { actionKey: 'commission-payouts.payout-hold.place' },
          },
        } as never),
    );
    mount();
    await screen.findByRole('link', { name: 'Payout 000000A1' });
    fireEvent.click(within(await rowMenu()).getByRole('menuitem', { name: 'Hold payouts…' }));
    const dialog = await screen.findByRole('dialog', { name: `Hold all payouts of ${STORE}?` });
    fireEvent.change(within(dialog).getByLabelText('Reason'), {
      target: { value: 'admin-review' },
    });
    fireEvent.change(within(dialog).getByLabelText('Type 000000A1 to confirm'), {
      target: { value: '000000A1' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Place hold' }));
    expect(await screen.findByText(/place a payout hold/)).toBeTruthy();
    const stepUp = screen.getAllByRole('dialog').find((d) => d !== dialog)!;
    fireEvent.click(within(stepUp).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByText(/place a payout hold/)).toBeNull());
    expect(dialog.hasAttribute('open')).toBe(true);
    expect(within(dialog).queryByRole('alert')).toBeNull();
    expect(within(dialog).getByLabelText<HTMLSelectElement>('Reason').value).toBe('admin-review');
  });
});

describe('Payouts list: export edges', () => {
  it('exports all matching in page numbers by the selector, the sort and the date window read with the rows', () => {
    const query = {
      ...DEFAULT_QUERY,
      view: 'paid' as const,
      filters: { created: 'today' as const },
      sort: 'amount' as const,
      direction: 'asc' as const,
      page: 3,
    };
    expect(
      Object.fromEntries(
        new URLSearchParams(
          exportParams({
            query,
            paging: 'pages',
            zone: BRISBANE,
            format: 'csv',
            columns: ['outcome'],
            selection: { ids: [PAYOUT], allMatching: true, total: 30 },
            now: NOW,
          }),
        ),
      ),
    ).toEqual({
      view: 'paid',
      from: '2026-11-16T14:00:00.000Z',
      to: '2026-11-17T14:00:00.000Z',
      sort: 'amount',
      direction: 'asc',
      format: 'csv',
      columns: 'outcome',
    });
  });

  async function exportWith(response: Response) {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(response)),
    );
    serve(() => pageOf([row()]));
    mount();
    await screen.findByRole('link', { name: 'Payout 000000A1' });
    fireEvent.click(screen.getByRole('checkbox', { name: `Select payout 000000A1 of ${STORE}` }));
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
    await exportWith(json(413, { code: 'batch.too-large', details: { max: 5000, total: 9000 } }));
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
});

describe('Payouts list: Status and Amount filters', () => {
  const jpy = (amountMinor: string) => ({ amountMinor, currency: 'JPY' });
  // The panel opens on the conditions already set: a new one is added after them.
  const addFilter = async (field: string, value: string) => {
    fireEvent.click(screen.getByRole('button', { name: /^Filter/ }));
    const panel = await screen.findByRole('dialog', { name: 'Filter' });
    const before = within(panel).queryAllByLabelText('Field');
    if (before.length > 0 && (before[before.length - 1] as HTMLSelectElement).value !== '') {
      fireEvent.click(within(panel).getByRole('button', { name: 'Add condition' }));
    }
    const fields = within(panel).getAllByLabelText('Field');
    fireEvent.change(fields[fields.length - 1]!, { target: { value: field } });
    const values = within(panel).getAllByLabelText('Value');
    fireEvent.change(values[values.length - 1]!, { target: { value } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Apply' }));
  };

  it('sends the status, shows a chip and drops it again', async () => {
    serve(() => pageOf([row()]));
    mount();
    await screen.findByRole('link', { name: 'Payout 000000A1' });
    await addFilter('status', 'instructed');
    await waitFor(() => expect(lastParams()['status']).toBe('instructed'));
    const chip = screen.getByRole('button', { name: 'Remove filter State is Sent' });
    fireEvent.click(chip);
    await waitFor(() => expect(lastParams()['status']).toBeUndefined());
  });

  it('offers only the states of the view, and drops a status the next view does not hold', async () => {
    serve(() => pageOf([row()]));
    mount({ initialView: 'sending' });
    await screen.findByRole('link', { name: 'Payout 000000A1' });
    fireEvent.click(screen.getByRole('button', { name: /^Filter/ }));
    const panel = await screen.findByRole('dialog', { name: 'Filter' });
    fireEvent.change(within(panel).getByLabelText('Field'), { target: { value: 'status' } });
    expect(within(panel).queryByRole('option', { name: 'Paid' })).toBeNull();
    expect(within(panel).getByRole('option', { name: 'Sent' })).toBeTruthy();
    fireEvent.click(within(panel).getByRole('button', { name: 'Cancel' }));
    cleanup();
    // A view with one state has nothing to choose: the State field is not offered.
    mount({ initialView: 'paid' });
    await screen.findByRole('link', { name: 'Payout 000000A1' });
    fireEvent.click(screen.getByRole('button', { name: /^Filter/ }));
    const single = await screen.findByRole('dialog', { name: 'Filter' });
    fireEvent.change(within(single).getByLabelText('Field'), { target: { value: 'approvalMode' } });
    expect(within(single).queryByRole('option', { name: 'State' })).toBeNull();
    expect(filtersForViewOf({ status: 'failed' }, 'paid')).toEqual({});
    expect(filtersForViewOf({ status: 'approved' }, 'sending')).toEqual({ status: 'approved' });
  });

  it('sends the amount bounds in AUD minor units, with money chips', async () => {
    serve(() => pageOf([row()]));
    mount();
    await screen.findByRole('link', { name: 'Payout 000000A1' });
    await addFilter('minAmount', '100');
    await waitFor(() => expect(lastParams()['minAmount']).toBe('10000'));
    await addFilter('maxAmount', '5000');
    await waitFor(() => expect(lastParams()['maxAmount']).toBe('500000'));
    expect(
      screen.getByRole('button', { name: 'Remove filter Transfer at least is $100.00' }),
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole('button', { name: 'Remove filter Transfer at most is $5,000.00' }),
    );
    await waitFor(() => expect(lastParams()['maxAmount']).toBeUndefined());
    expect(lastParams()['minAmount']).toBe('10000');
  });

  it('sends whole yen for a currency with no decimals', async () => {
    serve(() => pageOf([row({ transfer: jpy('31000') })]));
    mount();
    await screen.findByRole('link', { name: 'Payout 000000A1' });
    await addFilter('minAmount', '500');
    await waitFor(() => expect(lastParams()['minAmount']).toBe('500'));
    expect(
      screen.getByRole('button', { name: /^Remove filter Transfer at least is .*500$/ }),
    ).toBeTruthy();
  });

  it('builds the amounts from the page currency when no row is there yet', () => {
    const query = {
      ...DEFAULT_QUERY,
      filters: { minAmount: '10' as const, maxAmount: '50' as const },
    };
    const context = { paging: 'pages' as const, zone: BRISBANE, now: NOW };
    const sent = (currency: string | null) =>
      Object.fromEntries(new URLSearchParams(queryString(query, { ...context, currency })));
    expect(sent('JPY')).toMatchObject({ minAmount: '10', maxAmount: '50' });
    expect(sent('AUD')).toMatchObject({ minAmount: '1000', maxAmount: '5000' });
    expect(sent(null)['minAmount']).toBeUndefined();
  });

  it('carries status and amounts into an all-matching export', () => {
    const query = {
      ...DEFAULT_QUERY,
      filters: { status: 'paid' as const, minAmount: '100' as const, maxAmount: '1000' as const },
    };
    const base = {
      query,
      paging: 'pages' as const,
      zone: BRISBANE,
      format: 'csv',
      columns: [] as never[],
      selection: { ids: [PAYOUT], allMatching: true, total: 30 },
      now: NOW,
    };
    expect(
      Object.fromEntries(new URLSearchParams(exportParams({ ...base, currency: 'AUD' }))),
    ).toMatchObject({ status: 'paid', minAmount: '10000', maxAmount: '100000' });
    expect(
      Object.fromEntries(new URLSearchParams(exportParams({ ...base, currency: 'JPY' }))),
    ).toMatchObject({ status: 'paid', minAmount: '100', maxAmount: '1000' });
  });

  it('shows the cannot-be-run state when the API refuses a minimum above the maximum', async () => {
    serve((url) =>
      url.includes('minAmount=500000') && url.includes('maxAmount=1000')
        ? 'refused'
        : pageOf([row()]),
    );
    mount();
    await screen.findByRole('link', { name: 'Payout 000000A1' });
    await addFilter('minAmount', '5000');
    await waitFor(() => expect(lastParams()['minAmount']).toBe('500000'));
    await addFilter('maxAmount', '10');
    expect(await screen.findByText(/can.t be run/i)).toBeTruthy();
  });

  it('keeps the amount filters when a filter leaves no rows, and prefers the page currency', async () => {
    serve((url) => (url.includes('status=paid') ? pageOf([]) : pageOf([row()])));
    mount();
    await screen.findByRole('link', { name: 'Payout 000000A1' });
    await addFilter('status', 'paid');
    await waitFor(() => expect(lastParams()['status']).toBe('paid'));
    await screen.findByText(/No payouts match|no payouts/i);
    fireEvent.click(screen.getByRole('button', { name: /^Filter/ }));
    const panel = await screen.findByRole('dialog', { name: 'Filter' });
    fireEvent.click(within(panel).getByRole('button', { name: 'Add condition' }));
    const fields = within(panel).getAllByLabelText('Field');
    expect(
      within(fields[fields.length - 1]!)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toContain('Transfer at least');
    cleanup();
    // The page currency wins over the rows' own.
    serve(() => pageOf([row()]));
    mount({ currency: 'JPY' });
    await screen.findByRole('link', { name: 'Payout 000000A1' });
    await addFilter('minAmount', '100');
    await waitFor(() => expect(lastParams()['minAmount']).toBe('100'));
  });

  it('drops the ticked rows when the state or an amount changes', async () => {
    serve(() => pageOf([row()]));
    mount();
    await screen.findByRole('link', { name: 'Payout 000000A1' });
    const tick = async () => {
      fireEvent.click(screen.getByRole('checkbox', { name: `Select payout 000000A1 of ${STORE}` }));
      expect(await screen.findByText('1 payout selected')).toBeTruthy();
    };
    const cleared = () => waitFor(() => expect(screen.queryByText('1 payout selected')).toBeNull());
    await tick();
    await addFilter('status', 'paid');
    await cleared();
    await tick();
    await addFilter('minAmount', '50');
    await cleared();
    await tick();
    fireEvent.click(
      screen.getByRole('button', { name: 'Remove filter Transfer at least is $50.00' }),
    );
    await cleared();
  });

  it('ignores an unknown status or amount', () => {
    expect(filtersOf({ status: 'bogus', minAmount: '7', maxAmount: '1e9' })).toEqual({});
    expect(filtersOf({ status: 'voided', minAmount: '50' })).toEqual({
      status: 'voided',
      minAmount: '50',
    });
  });
});

describe('Payouts list: saved filters', () => {
  const SAVED = 'lists/admin/saved-filters';
  const item = {
    id: '0190a000-0000-7000-8000-0000000000f1',
    listKey: 'admin.commission-payouts.payouts',
    name: 'My tab',
    visibility: 'everyone',
    payload: {
      v: 1,
      view: 'paid',
      filters: { approvalMode: 'MANUAL', created: 'last-7-days', minAmount: '5000' },
      sort: 'amount',
      direction: 'asc',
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
    mount({ currency: 'AUD' });
    fireEvent.click(await screen.findByRole('button', { name: 'My tab' }));
    await waitFor(() =>
      expect(lastParams()).toMatchObject({
        view: 'paid',
        approvalMode: 'MANUAL',
        minAmount: '500000',
        sort: 'amount',
        direction: 'asc',
      }),
    );
    expect(screen.getByRole('button', { name: 'Manage filters' })).toBeTruthy();
    // The tab is saved already: Save filter is not offered on it.
    expect(screen.queryByRole('button', { name: 'Save filter…' })).toBeNull();
    // Back on a built-in tab nothing of the saved filter is left.
    fireEvent.click(screen.getByRole('button', { name: /^Failed/ }));
    await waitFor(() => expect(lastParams()).not.toHaveProperty('approvalMode'));
  });

  it('saves the view, filters and sort for every admin, with the date as a preset', async () => {
    serveSaved(true);
    mount({ currency: 'AUD' });
    fireEvent.click(await screen.findByRole('button', { name: 'My tab' }));
    await waitFor(() => expect(lastParams()).toHaveProperty('approvalMode'));
    // Any change leaves the saved tab; what is on show can then be saved again.
    fireEvent.click(
      await screen.findByRole('button', { name: /^Remove filter Transfer at least/ }),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Save filter…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Save this filter' });
    expect(dialog.textContent).toContain('Paid');
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Another' } });
    fireEvent.click(within(dialog).getByLabelText(/^Everyone/));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save filter' }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'POST',
        SAVED,
        {
          listKey: 'admin.commission-payouts.payouts',
          name: 'Another',
          visibility: 'everyone',
          payload: {
            v: 1,
            view: 'paid',
            filters: { approvalMode: 'MANUAL', created: 'last-7-days' },
            sort: 'amount',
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
    mount({ currency: 'AUD' });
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
    await waitFor(() => expect(lastParams()).toHaveProperty('approvalMode'));
    expect(lastParams()).not.toHaveProperty('sellerId');
  });

  it('says before saving that the search and the seller of a link are not kept', async () => {
    serveSaved();
    mount({ sellerId: SELLER });
    await screen.findByRole('table');
    fireEvent.click(screen.getByRole('button', { name: /^Filter/ }));
    const panel = await screen.findByRole('dialog', { name: 'Filter' });
    fireEvent.change(within(panel).getByLabelText('Field'), { target: { value: 'approvalMode' } });
    fireEvent.change(within(panel).getByLabelText('Value'), { target: { value: 'MANUAL' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Apply' }));
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Cedar' } });
    fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Enter' });
    await waitFor(() => expect(lastParams()).toHaveProperty('search'));
    fireEvent.click(await screen.findByRole('button', { name: 'Save filter…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Save this filter' });
    expect(dialog.textContent).toContain('Not saved: the search text and the seller.');
  });

  it('sends the amount of a saved tab once the rows have said the currency', async () => {
    serveSaved();
    const answered = call.getMockImplementation()!;
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    // The first read is slow: the saved tab opens before any row was read.
    call.mockImplementation(async (method, path, body, token) => {
      if (path.startsWith(LIST)) await held;
      return answered(method, path, body, token);
    });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'My tab' }));
    release();
    await waitFor(() => expect(lastParams()).toMatchObject({ view: 'paid', minAmount: '500000' }));
  });
});
