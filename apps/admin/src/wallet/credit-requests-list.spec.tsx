// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Toaster } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';
import { expectToast } from '../../test/toast-spy.ts';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { STEP_UP_CANCELLED } from '../step-up/step-up.tsx';
import { CreditRequestsList, type StoreCreditGates } from './credit-requests-list.tsx';
import type { CreditAsk } from './give-credit-dialog.tsx';
import { cleanColumns, exportColumns } from './list/credit-requests-columns.ts';
import { exportParams } from './list/credit-requests-export.tsx';
import {
  DEFAULT_QUERY,
  filtersOf,
  type CreditListPage,
  type CreditListRow,
} from './list/credit-requests-list-types.ts';
import { creditSearchRoute, queryString } from './list/credit-requests-query.ts';
import { queryOf } from './list/credit-requests-saved.ts';

// The Credit requests super list (list 24): views with counts, the search by customer or id, filters, sort,
// columns, both List paging modes, selection and Export, the row Actions menu (Details, Approve,
// Reject) and the two money dialogs.

const call = vi.mocked(callApi);
const BRISBANE = 'Australia/Brisbane';
// 2026-11-16 20:30 UTC: already the 17th in Brisbane.
const NOW = new Date('2026-11-16T20:30:00.000Z');
const ME = '0190a000-0000-7000-8000-0000000000a1';
const OTHER = '0190a000-0000-7000-8000-0000000000b2';
const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const customer = (n: number) => `0190a000-0000-7000-8000-00000000c${String(n).padStart(3, '0')}`;
const LIST = 'wallet/admin/credit-requests';
const NAME = 'request for customer 0000C001, $900.00';

const row = (n = 1, over: Partial<CreditListRow> = {}): CreditListRow => ({
  id: id(n),
  customerAccountId: customer(n),
  amount: '90000',
  currency: 'AUD',
  reasonCode: 'goodwill',
  note: null,
  status: 'pending',
  approvalReason: 'issue-cap',
  requestedBy: OTHER,
  requestedAt: '2026-11-10T01:00:00.000Z',
  expiresAt: '2026-11-12T01:00:00.000Z',
  decidedBy: null,
  decidedAt: null,
  decisionReason: null,
  journalId: null,
  left: null,
  takenBack: '0',
  actions: ['open', 'approve', 'reject'],
  ...over,
});
const COUNTS = { pending: 3, decided: 12, granted: 20, all: 35 };
const pageOf = (entries: CreditListRow[], over: Partial<CreditListPage> = {}): CreditListPage => ({
  entries,
  counts: COUNTS,
  total: entries.length,
  page: 1,
  pageSize: 25,
  nextCursor: null,
  ...over,
});
/** The answer of Previous and next: no total and no page. */
const openPage = (entries: CreditListRow[], nextCursor: string | null = null) =>
  pageOf(entries, { total: null, page: null, nextCursor });

type Answer = CreditListPage | 'fail' | 'denied' | 'unauthenticated' | 'refused';
const failure = (status: number, code: string) =>
  Promise.resolve({ ok: false, failure: { status, code, details: { fields: [] } } } as never);
const ok = (body: unknown) => Promise.resolve({ ok: true, status: 200, body } as never);

/** What a POST (approve or reject) answers; set by the test. */
let post: () => Promise<never> = () => failure(500, 'unexpected');

const SUMMARY = {
  currency: 'AUD',
  owed: '124000',
  expiresSoon: '8500',
  waiting: '5000',
  waitingCount: 1,
};
/** What the figures above the list answer; set by the test. */
let summary: () => Promise<never> = () => ok(SUMMARY);
/** What the Take back dialog reads. */
let standing: () => Promise<never> = () => failure(500, 'unexpected');

function serve(answer: (url: string) => Answer) {
  call.mockImplementation((method, path) => {
    if (method === 'POST') return post();
    if (path === 'wallet/admin/credit-summary') return summary();
    if (path.endsWith('/take-back')) return standing();
    if (method !== 'GET' || !path.startsWith(`${LIST}?`)) return failure(404, 'not-found');
    const result = answer(path);
    if (result === 'fail') return failure(503, 'wallet.unavailable');
    if (result === 'denied') return failure(403, 'access.denied');
    if (result === 'unauthenticated') return failure(401, 'session.invalid');
    if (result === 'refused') return failure(400, 'validation.failed');
    return ok(result);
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
const posts = () => call.mock.calls.filter((entry) => entry[0] === 'POST');

function mount(
  options: {
    paging?: 'pages' | 'prev-next';
    view?: 'pending' | 'decided' | 'all';
    ask?: CreditAsk;
    can?: Partial<StoreCreditGates>;
  } = {},
) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <CreditRequestsList
        paging={options.paging ?? 'pages'}
        accountId={ME}
        csrfToken="csrf"
        marketId="AU"
        zone={BRISBANE}
        initialView={options.view ?? 'pending'}
        initialAsk={options.ask ?? null}
        can={{ issue: true, customers: true, settings: true, ...options.can }}
      />
      <Toaster labels={{ region: messages.toast.region, close: messages.toast.close }} />
    </NextIntlClientProvider>,
  );
}
const customerLink = (n = 1) => screen.findByRole('link', { name: `0000C00${n}` });
const openMenu = async (name = NAME) => {
  fireEvent.click(await screen.findByRole('button', { name: `Actions for ${name}` }));
  return screen.findByRole('menu');
};

beforeEach(() => {
  vi.clearAllMocks();
  post = () => failure(500, 'unexpected');
  summary = () => ok(SUMMARY);
  standing = () => failure(500, 'unexpected');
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

describe('Credit requests list: page numbers', () => {
  it('asks for the pending view, page 1, newest first, and shows the views, the row and the range', async () => {
    serve(() => pageOf([row()], { total: 143 }));
    mount();
    const link = await customerLink();
    expect(link.getAttribute('href')).toBe(`/customers/${customer(1)}`);
    expect(lastParams()).toEqual({
      view: 'pending',
      sort: 'requested',
      direction: 'desc',
      page: '1',
      pageSize: '25',
    });
    expect(screen.getByRole('button', { name: 'Pending (3)' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    const table = screen.getByRole('table');
    expect(within(table).getByText('Pending', { selector: 'span' })).toBeTruthy();
    expect(within(table).getByText('$900.00')).toBeTruthy();
    expect(within(table).getByText('Goodwill')).toBeTruthy();
    expect(within(table).getByText('0000B2'.padStart(8, '0'))).toBeTruthy();
    expect(screen.getByText('1–1 of 143 requests')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Granted at once (20)' }));
    await waitFor(() => expect(lastParams()['view']).toBe('granted'));
    fireEvent.click(screen.getByRole('button', { name: 'All (35)' }));
    await waitFor(() => expect(lastParams()['view']).toBe('all'));
  });

  it('has no button in a row; its menu offers the actions the row names, in order', async () => {
    serve(() => pageOf([row(1, { actions: ['reject', 'open', 'refund', 'approve'] })]));
    mount();
    await customerLink();
    const buttons = within(screen.getByRole('table'))
      .getAllByRole('button')
      .map((button) => button.getAttribute('aria-label') ?? button.textContent);
    expect(buttons).toEqual([`Actions for ${NAME}`]);
    const menu = await openMenu();
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['Details…', 'Approve…', 'Reject…', 'Give credit…']);
  });

  it('offers no Approve… on a row that does not name it, and shows an own request as You', async () => {
    serve(() => pageOf([row(1, { requestedBy: ME, actions: ['open'] })]));
    mount();
    await customerLink();
    expect(within(screen.getByRole('table')).getByText('You')).toBeTruthy();
    const menu = await openMenu();
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['Details…', 'Give credit…']);
  });

  it('sends an id (lower-case, control characters as spaces) or a name as q; one letter asks nothing', async () => {
    serve(() => pageOf([row()]));
    mount();
    await customerLink();
    const box = screen.getByRole('searchbox', { name: 'Search' });
    fireEvent.change(box, { target: { value: `\t${ME.toUpperCase()}\n` } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(lastParams()['q']).toBe(ME));
    expect(screen.getByText(`Request or customer ID is ${ME}`)).toBeTruthy();
    const before = listUrls().length;
    fireEvent.change(box, { target: { value: 'A' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(await screen.findByText('Type at least 2 characters.')).toBeTruthy();
    expect(listUrls()).toHaveLength(before);
    expect(lastParams()['q']).toBe(ME);
    fireEvent.change(box, { target: { value: ' Ada\tLovelace ' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(lastParams()['q']).toBe('Ada Lovelace'));
    expect(await screen.findByText('Customer matches Ada Lovelace')).toBeTruthy();
    // A name is personal data: it stays out of the address of the page.
    expect(window.location.search).toBe('');
  });

  it('filters from the panel and shows each filter as a removable chip', async () => {
    serve(() => pageOf([row()], { total: 7 }));
    mount();
    await customerLink();
    fireEvent.click(screen.getByRole('button', { name: /^Filter/ }));
    const panel = await screen.findByRole('dialog', { name: 'Filter' });
    fireEvent.change(within(panel).getByLabelText('Field'), { target: { value: 'reason' } });
    fireEvent.change(within(panel).getByLabelText('Value'), { target: { value: 'promotion' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(lastParams()['reason']).toBe('promotion'));
    expect(screen.getByText('7 requests match')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Remove filter Reason is Promotion' }));
    await waitFor(() => expect(lastParams()['reason']).toBeUndefined());
  });

  it('filters by requested by Me and by a date preset on the list zone', async () => {
    serve(() => pageOf([row()]));
    mount();
    await customerLink();
    fireEvent.click(screen.getByRole('button', { name: /^Filter/ }));
    const panel = await screen.findByRole('dialog', { name: 'Filter' });
    fireEvent.change(within(panel).getByLabelText('Field'), { target: { value: 'requestedBy' } });
    fireEvent.change(within(panel).getByLabelText('Value'), { target: { value: 'me' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(lastParams()['requestedBy']).toBe('me'));
    expect(screen.getByText('Requested by is Me')).toBeTruthy();
  });

  it('sorts by the expiry, nearest first', async () => {
    serve(() => pageOf([row()]));
    mount();
    await customerLink();
    expect(screen.getByText('Sorted by Requested: Newest first')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Sort/ }));
    fireEvent.click(await screen.findByRole('radio', { name: 'Expires' }));
    await waitFor(() => expect(lastParams()['sort']).toBe('expires'));
    expect(lastParams()['direction']).toBe('asc');
  });

  it('keeps the ticked rows over paging and for the same id in another case, and drops them for another view', async () => {
    serve((url) =>
      url.includes('page=2')
        ? pageOf([row(2)], { total: 30, page: 2 })
        : pageOf([row()], { total: 30 }),
    );
    mount();
    await customerLink();
    fireEvent.click(screen.getByRole('checkbox', { name: `Select ${NAME}` }));
    const box = screen.getByRole('searchbox', { name: 'Search' });
    fireEvent.change(box, { target: { value: ME } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(lastParams()['q']).toBe(ME));
    // A new search is another list: the tick goes.
    await waitFor(() => expect(screen.queryByText('1 request selected')).toBeNull());
    fireEvent.click(screen.getByRole('checkbox', { name: `Select ${NAME}` }));
    const reads = listUrls().length;
    fireEvent.change(box, { target: { value: ME.toUpperCase() } });
    fireEvent.keyDown(box, { key: 'Enter' });
    // The same id in capitals is the same list: the tick stays.
    await waitFor(() => expect(listUrls().length).toBe(reads + 1));
    await customerLink();
    expect(screen.getByText('1 request selected')).toBeTruthy();
    // The page buttons wait for the answer; the rows before it stay on the screen meanwhile.
    const page2 = screen.getByRole<HTMLButtonElement>('button', { name: 'Page 2' });
    await waitFor(() => expect(page2.disabled).toBe(false));
    fireEvent.click(page2);
    expect(await customerLink(2)).toBeTruthy();
    expect(screen.getByText('1 request selected')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Decided (12)' }));
    await waitFor(() => expect(screen.queryByText('1 request selected')).toBeNull());
  });

  it('goes back to the last page with rows when a page is past the end', async () => {
    serve((url) => {
      if (url.includes('page=4')) return pageOf([], { total: 30, page: 4 });
      if (url.includes('page=2')) return pageOf([row(2)], { total: 30, page: 2 });
      return pageOf([row()], { total: 90 });
    });
    mount();
    await customerLink();
    fireEvent.click(screen.getByRole('button', { name: 'Page 4' }));
    expect(await customerLink(2)).toBeTruthy();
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
    expect(await screen.findByText('The credit requests could not be loaded.')).toBeTruthy();
    serve(() => pageOf([row()]));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await customerLink()).toBeTruthy();
  });

  it('says there is no access on a 403 and sends a signed-out admin away on a 401', async () => {
    serve(() => 'denied');
    mount();
    expect(await screen.findByText('You do not have access to this page.')).toBeTruthy();
    cleanup();
    const assign = vi.fn();
    vi.stubGlobal('location', { assign, href: 'http://admin.localhost/wallet/credit-requests' });
    serve(() => 'unauthenticated');
    mount();
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/session-ended'));
  });

  it('shows the empty state of a view, and a no-match state with Clear all', async () => {
    serve(() => pageOf([], { total: 0 }));
    mount({ view: 'decided' });
    expect(await screen.findByText('No decided requests yet.')).toBeTruthy();
    const box = screen.getByRole('searchbox', { name: 'Search' });
    fireEvent.change(box, { target: { value: ME } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(await screen.findByText('No credit requests match')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'Clear all' })[0]!);
    await waitFor(() => expect(lastParams()['q']).toBeUndefined());
  });

  it('shows a status it does not know as plain text', async () => {
    serve(() => pageOf([row(1, { status: 'weird' as never, reasonCode: 'queue.col' })]));
    mount();
    const table = await screen.findByRole('table');
    expect(await within(table).findByText('weird')).toBeTruthy();
    expect(within(table).getByText('queue.col')).toBeTruthy();
  });
});

describe('Credit requests list: Previous and next', () => {
  it('sends limit and the cursor only, with no sort, and steps Next, Next, Previous', async () => {
    serve((url) => {
      if (url.includes('cursor=c2')) return openPage([row(3)]);
      if (url.includes('cursor=c1')) return openPage([row(2)], 'c2');
      return openPage([row()], 'c1');
    });
    mount({ paging: 'prev-next' });
    await customerLink();
    expect(lastParams()).toEqual({ view: 'pending', limit: '25' });
    expect(screen.queryByRole('button', { name: /^Sort/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await customerLink(2);
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await customerLink(3);
    expect(lastParams()).toEqual({ view: 'pending', limit: '25', cursor: 'c2' });
    fireEvent.click(screen.getByRole('button', { name: 'Previous' }));
    expect(await customerLink(2)).toBeTruthy();
    expect(lastParams()).toEqual({ view: 'pending', limit: '25', cursor: 'c1' });
  });

  it('steps back once when a page comes back empty', async () => {
    serve((url) => {
      if (url.includes('cursor=c2')) return openPage([]);
      if (url.includes('cursor=c1')) return openPage([row(2)], 'c2');
      return openPage([row()], 'c1');
    });
    mount({ paging: 'prev-next' });
    await customerLink();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await customerLink(2);
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(listUrls()).toHaveLength(4));
    expect(lastParams()).toEqual({ view: 'pending', limit: '25', cursor: 'c1' });
  });
});

describe('Credit requests list: queries and export', () => {
  const context = { paging: 'pages' as const, zone: BRISBANE, now: NOW };

  it('builds the list query with every filter, and always names the view', () => {
    const query = {
      ...DEFAULT_QUERY,
      view: 'decided' as const,
      q: ME,
      filters: {
        status: 'rejected' as const,
        reason: 'correction' as const,
        approvalReason: 'daily-cap' as const,
        requestedBy: 'me' as const,
        requested: 'today' as const,
      },
      sort: 'amount' as const,
      direction: 'asc' as const,
      page: 3,
    };
    expect(Object.fromEntries(new URLSearchParams(queryString(query, context)))).toEqual({
      view: 'decided',
      q: ME,
      status: 'rejected',
      reason: 'correction',
      approvalReason: 'daily-cap',
      requestedBy: 'me',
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
    ).toBe('view=pending&limit=25&cursor=b');
  });

  it('routes the search box text, and keeps only known filters and columns', () => {
    expect(creditSearchRoute('  ')).toEqual({ kind: 'none' });
    expect(creditSearchRoute(' x ')).toEqual({ kind: 'short' });
    expect(creditSearchRoute('李雷')).toEqual({ kind: 'text', value: '李雷' });
    expect(creditSearchRoute('a@example.test')).toEqual({ kind: 'text', value: 'a@example.test' });
    // A v4 UUID is not an id the API knows.
    expect(creditSearchRoute('3f2c9a8e-1b4d-4c6e-9f00-112233445566').kind).toBe('text');
    expect(creditSearchRoute(ME.toUpperCase())).toEqual({ kind: 'id', value: ME });
    expect(creditSearchRoute(` ${ME}\t`)).toEqual({ kind: 'id', value: ME });
    expect(
      filtersOf({ status: 'rejected', reason: 'rent', requestedBy: 'you', approvalReason: 'x' }),
    ).toEqual({ status: 'rejected' });
    expect(cleanColumns(['journal', 'nope', 'note'])).toEqual(['journal', 'note']);
  });

  it('maps the columns on screen to the columns of the export', () => {
    expect(
      exportColumns(['reason', 'note', 'requested-by', 'until', 'decided-by', 'journal']),
    ).toEqual(['note', 'expires', 'decided', 'decided-by', 'journal']);
    expect(exportColumns(['reason', 'requested-by'])).toEqual([]);
  });

  it('exports ticked rows by id alone, and all matching by the selector and the sort', () => {
    const query = { ...DEFAULT_QUERY, q: ME, sort: 'amount' as const };
    const params = (input: Partial<Parameters<typeof exportParams>[0]>) =>
      Object.fromEntries(
        new URLSearchParams(
          exportParams({
            query,
            paging: 'pages',
            zone: BRISBANE,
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
        columns: ['reason', 'until', 'note'],
        selection: { ids: [id(1), id(2)], allMatching: false, total: 30 },
      }),
    ).toEqual({ ids: `${id(1)},${id(2)}`, format: 'csv', columns: 'expires,decided,note' });
    expect(
      params({
        paging: 'prev-next',
        format: 'xlsx',
        selection: { ids: [], allMatching: true, total: null },
      }),
    ).toEqual({
      view: 'pending',
      q: ME,
      sort: 'requested',
      direction: 'desc',
      format: 'xlsx',
    });
    expect(() => params({})).toThrow('export.no-rows-selected');
  });

  it('downloads the file of the ticked rows from the Bulk action menu', async () => {
    const fetched: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        fetched.push(url);
        return Promise.resolve(
          new Response('id\n1\n', { headers: { 'content-type': 'text/csv' } }),
        );
      }),
    );
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }),
    );
    serve(() => pageOf([row()]));
    mount();
    await customerLink();
    const bulk = screen.getByRole('button', { name: 'Bulk action' });
    expect(bulk.hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: `Select ${NAME}` }));
    fireEvent.click(bulk);
    const menu = await screen.findByRole('menu', { name: 'Bulk action' });
    // Export is the only bulk action: money is never decided in bulk.
    expect(within(menu).getAllByRole('menuitem')).toHaveLength(1);
    fireEvent.click(within(menu).getByRole('menuitem', { name: /^Export/ }));
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Export' }),
    );
    await waitFor(() => expect(fetched).toHaveLength(1));
    const url = new URL(fetched[0]!, 'http://x');
    expect(url.pathname).toBe('/api/wallet/admin/credit-requests/export');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      ids: id(1),
      format: 'csv',
      columns: 'expires,decided',
    });
  });
});

describe('Credit requests list: Details', () => {
  it('shows the note as plain text with the decision, from the menu', async () => {
    serve(() =>
      pageOf([
        row(1, {
          status: 'rejected',
          note: '<b>big</b>\nsecond line',
          decidedBy: ME,
          decidedAt: '2026-11-11T03:00:00.000Z',
          decisionReason: 'duplicate',
          journalId: id(77),
          actions: ['open'],
        }),
      ]),
    );
    mount({ view: 'decided' });
    await customerLink();
    fireEvent.click(within(await openMenu()).getByRole('menuitem', { name: 'Details…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Credit request 00000001' });
    expect(within(dialog).getByText(/<b>big<\/b>/).textContent).toBe('<b>big</b>\nsecond line');
    expect(dialog.querySelector('b')).toBeNull();
    expect(within(dialog).getByText('Duplicate')).toBeTruthy();
    expect(within(dialog).getByText('More than the limit for one credit')).toBeTruthy();
    expect(within(dialog).getByText('You')).toBeTruthy();
    expect(within(dialog).getByText('00000077')).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: /Approve|Reject/ })).toBeNull();
  });

  it('tells an admin why their own pending request cannot be decided by them', async () => {
    serve(() => pageOf([row(1, { requestedBy: ME, actions: ['open'] })]));
    mount();
    await customerLink();
    fireEvent.click(within(await openMenu()).getByRole('menuitem', { name: 'Details…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Credit request 00000001' });
    expect(
      within(dialog).getByText('You asked for this credit. A different admin has to decide it.'),
    ).toBeTruthy();
  });
});

describe('Credit requests list: Approve', () => {
  const openApprove = async () => {
    serve(() => pageOf([row(), row(2, { amount: '2500' })]));
    mount();
    await customerLink();
    fireEvent.click(within(await openMenu()).getByRole('menuitem', { name: 'Approve…' }));
    return screen.findByRole('dialog', { name: `Approve $900.00 for customer ${customer(1)}?` });
  };

  it('names the amount and customer, starts on Cancel, and needs the exact id typed', async () => {
    const dialog = await openApprove();
    expect(dialog.textContent).toContain(
      `$900.00 will be added to the wallet of customer ${customer(1)} now. You cannot undo this.`,
    );
    expect(dialog.textContent).toContain(
      "Approving adds the credit to the customer's wallet. Next, you will be asked for your two-step code.",
    );
    expect(document.activeElement?.textContent).toBe('Cancel');
    const confirm = within(dialog).getByRole<HTMLButtonElement>('button', {
      name: 'Approve credit',
    });
    expect(confirm.disabled).toBe(true);
    const field = within(dialog).getByLabelText('Type the request ID 00000001 to confirm');
    for (const wrong of ['0000000', '000000011', '00000002', 'approve']) {
      fireEvent.change(field, { target: { value: wrong } });
      expect(confirm.disabled).toBe(true);
    }
    fireEvent.click(confirm);
    expect(posts()).toHaveLength(0);
    fireEvent.change(field, { target: { value: '00000001' } });
    expect(confirm.disabled).toBe(false);
  });

  it('approves through the guarded call with no body, says so, reads the list again and focuses it', async () => {
    const dialog = await openApprove();
    fireEvent.change(within(dialog).getByLabelText('Type the request ID 00000001 to confirm'), {
      target: { value: '00000001' },
    });
    post = () => ok(row(1, { status: 'approved' }));
    const reads = listUrls().length;
    fireEvent.click(within(dialog).getByRole('button', { name: 'Approve credit' }));
    await expectToast('Credit approved. $900.00 was added.');
    expect(posts()).toEqual([['POST', `${LIST}/${id(1)}/approve`, undefined, 'csrf']]);
    // No optimistic edit: the rows come from the next read.
    await waitFor(() => expect(listUrls().length).toBe(reads + 1));
    await waitFor(() => {
      const active = document.activeElement as HTMLElement;
      expect(active.tabIndex).toBe(-1);
      expect(active.contains(screen.getByRole('table'))).toBe(true);
    });
  });

  it('leaves the dialog as it was when the code dialog is cancelled', async () => {
    const dialog = await openApprove();
    fireEvent.change(within(dialog).getByLabelText('Type the request ID 00000001 to confirm'), {
      target: { value: '00000001' },
    });
    post = () => failure(0, STEP_UP_CANCELLED);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Approve credit' }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(dialog.hasAttribute('open')).toBe(true);
    expect(
      within(dialog).getByLabelText<HTMLInputElement>('Type the request ID 00000001 to confirm')
        .value,
    ).toBe('00000001');
  });

  it.each([
    ['wallet.credit-request-decided', 409, 'Someone already decided this request.', true],
    [
      'wallet.credit-request-expired',
      409,
      'This request expired and can no longer be approved.',
      true,
    ],
    ['wallet.credit-request-not-found', 404, 'This request no longer exists.', true],
    [
      'wallet.approver-is-requester',
      403,
      'You asked for this credit. A different admin has to decide it.',
      false,
    ],
    ['wallet.paused', 409, 'The wallet is not active, so this cannot be approved now.', false],
    ['wallet.frozen', 409, 'The wallet is not active, so this cannot be approved now.', false],
    ['wallet.disabled', 404, 'The wallet is not active, so this cannot be approved now.', false],
    [
      'wallet.cap-exceeded',
      409,
      "The customer's wallet no longer has room for this amount.",
      false,
    ],
    ['wallet.account-not-active', 409, "This customer's wallet cannot receive credit.", false],
    ['access.denied', 403, 'You do not have permission to decide credit requests.', false],
    ['wallet.unavailable', 503, 'We could not complete this. Try again.', false],
    // No answer at all: the approval may have gone through, so the list is read again too.
    ['network.unreachable', 0, 'We could not complete this. Try again.', false],
  ])('answers %s with a banner and reads the list again', async (code, status, text) => {
    const dialog = await openApprove();
    fireEvent.change(within(dialog).getByLabelText('Type the request ID 00000001 to confirm'), {
      target: { value: '00000001' },
    });
    post = () => failure(status, code);
    const reads = listUrls().length;
    fireEvent.click(within(dialog).getByRole('button', { name: 'Approve credit' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(text);
    expect(dialog.hasAttribute('open')).toBe(false);
    // The focus goes to the message, after the closed dialog has given it back to its opener.
    await new Promise((done) => setTimeout(done, 20));
    expect(document.activeElement).toBe(alert.parentElement);
    await waitFor(() => expect(listUrls().length).toBe(reads + 1));
  });

  it('sends a signed-out admin away', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { assign, href: 'http://admin.localhost/wallet/credit-requests' });
    const dialog = await openApprove();
    fireEvent.change(within(dialog).getByLabelText('Type the request ID 00000001 to confirm'), {
      target: { value: '00000001' },
    });
    post = () => failure(401, 'session.invalid');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Approve credit' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/session-ended'));
  });

  it('encodes the request id in the path', async () => {
    serve(() => pageOf([row(1, { id: 'a b/c' })]));
    mount();
    await customerLink();
    fireEvent.click(within(await openMenu()).getByRole('menuitem', { name: 'Approve…' }));
    const dialog = await screen.findByRole('dialog', { name: /^Approve/ });
    fireEvent.change(within(dialog).getByLabelText(/^Type .* to confirm$/), {
      target: { value: 'A B/C' },
    });
    post = () => failure(409, 'wallet.credit-request-decided');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Approve credit' }));
    await screen.findByRole('alert');
    expect(posts()[0]![1]).toBe(`${LIST}/a%20b%2Fc/approve`);
  });
});

describe('Credit requests list: Reject', () => {
  const openReject = async () => {
    serve(() => pageOf([row()]));
    mount();
    await customerLink();
    fireEvent.click(within(await openMenu()).getByRole('menuitem', { name: 'Reject…' }));
    return screen.findByRole('dialog', { name: `Reject $900.00 for customer ${customer(1)}?` });
  };

  it('needs a reason, sends it, says no credit was added and reads the list again', async () => {
    const dialog = await openReject();
    expect(document.activeElement?.textContent).toBe('Cancel');
    const confirm = within(dialog).getByRole<HTMLButtonElement>('button', {
      name: 'Reject request',
    });
    expect(confirm.disabled).toBe(true);
    fireEvent.click(confirm);
    expect(posts()).toHaveLength(0);
    fireEvent.change(within(dialog).getByLabelText('Reason'), { target: { value: 'policy' } });
    expect(confirm.disabled).toBe(false);
    post = () => ok(row(1, { status: 'rejected', decisionReason: 'policy' }));
    const reads = listUrls().length;
    fireEvent.click(confirm);
    await expectToast('Request rejected. No credit was issued.');
    expect(posts()).toEqual([
      ['POST', `${LIST}/${id(1)}/reject`, { reasonCode: 'policy' }, 'csrf'],
    ]);
    await waitFor(() => expect(listUrls().length).toBe(reads + 1));
  });

  it('shows a refusal in a banner, and a request that expired as out of date', async () => {
    const dialog = await openReject();
    fireEvent.change(within(dialog).getByLabelText('Reason'), { target: { value: 'duplicate' } });
    post = () => failure(409, 'wallet.credit-request-expired');
    const reads = listUrls().length;
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reject request' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'This request expired and can no longer be approved.',
    );
    await waitFor(() => expect(listUrls().length).toBe(reads + 1));
  });

  it('starts empty again on the next opening', async () => {
    const dialog = await openReject();
    fireEvent.change(within(dialog).getByLabelText('Reason'), { target: { value: 'policy' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    fireEvent.click(within(await openMenu()).getByRole('menuitem', { name: 'Reject…' }));
    const again = await screen.findByRole('dialog', {
      name: `Reject $900.00 for customer ${customer(1)}?`,
    });
    expect(within(again).getByLabelText<HTMLSelectElement>('Reason').value).toBe('');
  });
});

describe('Credit requests list: review follow-ups', () => {
  const tick = async () => {
    fireEvent.click(await screen.findByRole('checkbox', { name: `Select ${NAME}` }));
    expect(screen.getByText('1 request selected')).toBeTruthy();
  };
  const cleared = () => waitFor(() => expect(screen.queryByText('1 request selected')).toBeNull());

  it('drops the ticked rows when the sort or a filter changes', async () => {
    serve(() => pageOf([row()]));
    mount();
    await customerLink();
    await tick();
    fireEvent.click(screen.getByRole('button', { name: /^Sort/ }));
    fireEvent.click(await screen.findByRole('radio', { name: 'Amount' }));
    await waitFor(() => expect(lastParams()['sort']).toBe('amount'));
    await cleared();
    await tick();
    fireEvent.click(screen.getByRole('button', { name: /^Filter/ }));
    const panel = await screen.findByRole('dialog', { name: 'Filter' });
    fireEvent.change(within(panel).getByLabelText('Field'), { target: { value: 'reason' } });
    fireEvent.change(within(panel).getByLabelText('Value'), { target: { value: 'promotion' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(lastParams()['reason']).toBe('promotion'));
    await cleared();
  });

  it('lists the nearest expiry first in the order of the expiry sort', async () => {
    serve(() => pageOf([row()]));
    mount();
    await customerLink();
    fireEvent.click(screen.getByRole('button', { name: /^Sort/ }));
    fireEvent.click(await screen.findByRole('radio', { name: 'Expires' }));
    await waitFor(() => expect(lastParams()['direction']).toBe('asc'));
    const nearest = screen.getByRole('radio', { name: 'Nearest expiry first' });
    expect((nearest as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: 'Latest expiry first' }));
    await waitFor(() => expect(lastParams()['direction']).toBe('desc'));
  });

  it('selects all matching requests, exports them by the selector, and drops them for another view', async () => {
    const fetched: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        fetched.push(url);
        return Promise.resolve(
          new Response('id\n1\n', { headers: { 'content-type': 'text/csv' } }),
        );
      }),
    );
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }),
    );
    serve(() => pageOf([row()], { total: 30 }));
    mount();
    await customerLink();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select all requests on this page' }));
    fireEvent.click(screen.getByRole('button', { name: 'Select all 30 matching' }));
    expect(screen.getByText('All 30 matching requests are selected')).toBeTruthy();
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
    expect(params).toMatchObject({
      view: 'pending',
      sort: 'requested',
      direction: 'desc',
      format: 'xlsx',
    });
    fireEvent.click(screen.getByRole('button', { name: 'Decided (12)' }));
    await waitFor(() =>
      expect(screen.queryByText('All 30 matching requests are selected')).toBeNull(),
    );
  });

  async function exportWith(response: Response) {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(response)),
    );
    serve(() => pageOf([row()]));
    mount();
    await customerLink();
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

  it('says when the export filters are refused', async () => {
    await exportWith(
      json(400, { code: 'validation.failed', details: { fields: [{ path: 'from' }] } }),
    );
    expect(await screen.findByText(/can't be exported with its current filters/)).toBeTruthy();
  });

  it('keeps the column choice for this viewer in storage, and drops an unknown stored id', async () => {
    window.localStorage.setItem(
      'mp:admin:AU:' + ME + ':credit-requests-columns',
      JSON.stringify(['note', 'nope']),
    );
    serve(() => pageOf([row(1, { note: 'Late delivery' })]));
    mount();
    await customerLink();
    expect(within(screen.getByRole('table')).getByText('Late delivery')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Columns' }));
    const panel = await screen.findByRole('dialog', { name: 'Columns' });
    fireEvent.click(within(panel).getByRole('checkbox', { name: 'Note' }));
    fireEvent.click(within(panel).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(within(screen.getByRole('table')).queryByText('Late delivery')).toBeNull(),
    );
    expect(
      JSON.parse(window.localStorage.getItem('mp:admin:AU:' + ME + ':credit-requests-columns')!),
    ).toEqual([]);
  });

  it('shows the amount in the currency of the request', async () => {
    serve(() => pageOf([row(1, { amount: '125050', currency: 'NZD' })]));
    mount();
    await customerLink();
    expect(within(screen.getByRole('table')).getByText(/NZD\s1,250\.50/)).toBeTruthy();
  });
});

describe('Credit requests list: saved filters', () => {
  const SAVED = 'lists/admin/saved-filters';
  const item = {
    id: '0190a000-0000-7000-8000-0000000000f1',
    listKey: 'admin.wallet.credit-requests',
    name: 'My tab',
    visibility: 'everyone',
    payload: {
      v: 1,
      view: 'decided',
      filters: { status: 'approved', requestedBy: 'me', requested: 'this-month' },
      sort: 'expires',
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
        view: 'decided',
        status: 'approved',
        requestedBy: 'me',
        sort: 'expires',
        direction: 'asc',
      }),
    );
    expect(screen.getByRole('button', { name: 'Manage filters' })).toBeTruthy();
    // The expiry sort starts with the nearest expiry, and the line says that direction.
    expect(screen.getByText(new RegExp(messages.wallet.list.sort.expires.first))).toBeTruthy();
    // The tab is saved already: Save filter is not offered on it.
    expect(screen.queryByRole('button', { name: 'Save filter…' })).toBeNull();
    // Back on a built-in tab nothing of the saved filter is left.
    fireEvent.click(screen.getByRole('button', { name: /^Pending/ }));
    await waitFor(() => expect(lastParams()).not.toHaveProperty('requestedBy'));
  });

  it('saves the view, filters and sort for every admin, with the date as a preset', async () => {
    serveSaved(true);
    mount({ paging: 'prev-next' });
    fireEvent.click(await screen.findByRole('button', { name: 'My tab' }));
    await waitFor(() => expect(lastParams()).toHaveProperty('requestedBy'));
    // Any change leaves the saved tab; what is on show can then be saved again.
    fireEvent.click(await screen.findByRole('button', { name: /^Remove filter Status/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Save filter…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Save this filter' });
    expect(dialog.textContent).toContain('Decided');
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Another' } });
    fireEvent.click(within(dialog).getByLabelText(/^Everyone/));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save filter' }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'POST',
        SAVED,
        {
          listKey: 'admin.wallet.credit-requests',
          name: 'Another',
          visibility: 'everyone',
          payload: {
            v: 1,
            view: 'decided',
            filters: { requestedBy: 'me', requested: 'this-month' },
          },
        },
        'csrf',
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

  it('says before saving that the search is not kept', async () => {
    serveSaved();
    mount();
    await screen.findByRole('table');
    fireEvent.click(screen.getByRole('button', { name: /^Filter/ }));
    const panel = await screen.findByRole('dialog', { name: 'Filter' });
    fireEvent.change(within(panel).getByLabelText('Field'), { target: { value: 'requestedBy' } });
    fireEvent.change(within(panel).getByLabelText('Value'), { target: { value: 'me' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Apply' }));
    fireEvent.change(screen.getByRole('searchbox'), {
      target: { value: '0190a000-0000-7000-8000-0000000000c1' },
    });
    fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Enter' });
    await waitFor(() => expect(lastParams()).toHaveProperty('q'));
    fireEvent.click(await screen.findByRole('button', { name: 'Save filter…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Save this filter' });
    expect(dialog.textContent).toContain('Not saved: the search text.');
  });
});

describe('Store credit: names, statuses of a view and Give credit', () => {
  const ada = (over: Partial<CreditListRow> = {}) =>
    row(1, {
      customerName: 'Ada Lovelace',
      customerEmail: 'ada@example.test',
      requestedByName: 'Grace Hopper',
      ...over,
    });
  const NAMED = 'request for customer Ada Lovelace, $900.00';
  const wallet = {
    customerAccountId: customer(1),
    customerName: 'Ada Lovelace',
    customerEmail: 'ada@example.test',
    currency: 'AUD',
    marketStatus: 'active',
    accountStatus: 'active',
    available: '0',
    held: '0',
    balanceCap: '50000',
    roomUnderCap: '50000',
    issueCap: '50000',
    dailyCap: '200000',
    usedToday: '0',
    settlementWaits: false,
  };
  function serveAll(page: () => CreditListPage) {
    serve(page);
    const listed = call.getMockImplementation()!;
    call.mockImplementation((method, path, body, token) =>
      path.startsWith('wallet/admin/customers/') ? ok(wallet) : listed(method, path, body, token),
    );
  }

  it('shows who the customer is and who asked, and names them in the money dialogs', async () => {
    serve(() => pageOf([ada()], { names: 'shown' }));
    mount();
    const link = await screen.findByRole('link', { name: 'Ada Lovelace' });
    expect(link.getAttribute('href')).toBe(`/customers/${customer(1)}`);
    const table = within(screen.getByRole('table'));
    expect(table.getByText('ada@example.test')).toBeTruthy();
    expect(table.getByText('Grace Hopper')).toBeTruthy();
    fireEvent.click(within(await openMenu(NAMED)).getByRole('menuitem', { name: 'Approve…' }));
    expect(
      await screen.findByRole('dialog', {
        name: 'Approve $900.00 for Ada Lovelace (ada@example.test)?',
      }),
    ).toBeTruthy();
  });

  it('links no name without the customer list permission', async () => {
    serve(() => pageOf([ada()]));
    mount({ can: { customers: false } });
    expect(await screen.findByText('Ada Lovelace')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Ada Lovelace' })).toBeNull();
  });

  it.each([
    [{ names: 'hidden' as const }, /You cannot see customer names/],
    [{ names: 'shown' as const, searchCapped: true }, /Many customers match/],
    [{ names: 'unavailable' as const }, /Customer names could not be loaded/],
  ])('says what a search by name could not do: %o', async (over, text) => {
    serve(() => pageOf([row()], over));
    mount();
    await customerLink();
    const box = screen.getByRole('searchbox', { name: 'Search' });
    fireEvent.change(box, { target: { value: 'Ada' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(await screen.findByText(text)).toBeTruthy();
  });

  it("offers a view's own statuses, and drops one the next view does not hold", async () => {
    serve(() => pageOf([row()]));
    mount({ view: 'decided' });
    await customerLink();
    const values = async (label: string) => {
      fireEvent.click(screen.getByRole('button', { name: /^Filter/ }));
      const panel = await screen.findByRole('dialog', { name: 'Filter' });
      return { panel, options: within(panel).getByLabelText<HTMLSelectElement>(label).options };
    };
    const { panel } = await values('Field');
    fireEvent.change(within(panel).getByLabelText('Field'), { target: { value: 'status' } });
    const status = within(panel).getByLabelText<HTMLSelectElement>('Value');
    expect([...status.options].map((option) => option.value).filter(Boolean)).toEqual([
      'approved',
      'rejected',
      'expired',
    ]);
    fireEvent.change(status, { target: { value: 'rejected' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(lastParams()['status']).toBe('rejected'));
    // All holds it too; Pending does not, and has only one status, so no Status field.
    fireEvent.click(screen.getByRole('button', { name: 'All (35)' }));
    await waitFor(() => expect(lastParams()).toMatchObject({ view: 'all', status: 'rejected' }));
    fireEvent.click(screen.getByRole('button', { name: 'Pending (3)' }));
    await waitFor(() => expect(lastParams()['view']).toBe('pending'));
    expect(lastParams()['status']).toBeUndefined();
    const { options } = await values('Field');
    expect([...options].map((option) => option.value)).not.toContain('status');
  });

  it('opens a saved filter without a status its view does not hold', () => {
    expect(queryOf({ v: 1, view: 'pending', filters: { status: 'rejected' } }).filters).toEqual({});
    expect(queryOf({ v: 1, view: 'decided', filters: { status: 'rejected' } }).filters).toEqual({
      status: 'rejected',
    });
  });

  it('gives credit from the button and from a row; without the permission a row shows the balance', async () => {
    serveAll(() => pageOf([ada()]));
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Give credit' }));
    const dialog = screen.getByRole('dialog', { name: 'Give credit' });
    expect(within(dialog).getByRole('combobox', { name: 'Customer' })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    fireEvent.click(within(await openMenu(NAMED)).getByRole('menuitem', { name: 'Give credit…' }));
    expect(await screen.findByRole('dialog', { name: 'Give credit to Ada Lovelace' })).toBeTruthy();
    cleanup();
    mount({ can: { issue: false } });
    await screen.findByRole('link', { name: 'Ada Lovelace' });
    expect(screen.queryByRole('button', { name: 'Give credit' })).toBeNull();
    const menu = await openMenu(NAMED);
    expect(within(menu).queryByRole('menuitem', { name: 'Give credit…' })).toBeNull();
    fireEvent.click(within(menu).getByRole('menuitem', { name: "Customer's balance…" }));
    expect(await screen.findByRole('dialog', { name: "Customer's balance" })).toBeTruthy();
  });

  it('closes a dialog a link opened: the address drops the customer, the focus goes to the button', async () => {
    window.history.replaceState(null, '', `/store-credit?view=all&customer=${customer(1)}`);
    serveAll(() => pageOf([ada()]));
    mount({
      view: 'all',
      ask: { kind: 'customer', customer: { accountId: customer(1), name: null } },
    });
    const dialog = await screen.findByRole('dialog', { name: 'Give credit to Ada Lovelace' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(window.location.pathname + window.location.search).toBe('/store-credit?view=all');
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Give credit'));
    window.history.replaceState(null, '', '/');
  });

  it('reads the list again after a credit, and Show pending opens Pending with nothing filtered', async () => {
    serveAll(() => pageOf([ada()]));
    mount({
      view: 'all',
      ask: { kind: 'customer', customer: { accountId: customer(1), name: null } },
    });
    fireEvent.change(await screen.findByLabelText(/^Amount \(/), { target: { value: '25' } });
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'goodwill' } });
    post = () => ok(row(9, { amount: '2500' }));
    const reads = listUrls().length;
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Give credit' }),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Show pending' }));
    expect(listUrls().length).toBeGreaterThan(reads);
    await waitFor(() => expect(lastParams()['view']).toBe('pending'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('Store credit: the figures above the list', () => {
  const tile = (label: string) => screen.getByText(label).closest<HTMLElement>('[data-kpi-card]')!;

  it('shows the three figures of the Market, each with what it means', async () => {
    serve(() => pageOf([row()]));
    mount();
    expect(await screen.findByText('$1,240.00')).toBeTruthy();
    expect(tile('Expires in 30 days').textContent).toContain('$85.00');
    const waiting = tile('Waiting for approval');
    expect(waiting.textContent).toContain('$50.00');
    expect(waiting.textContent).toContain('1 request');
    expect(within(waiting).getByRole('link').getAttribute('href')).toBe(
      '/store-credit?view=pending',
    );
    fireEvent.click(screen.getByRole('button', { name: 'What is We owe customers?' }));
    expect(screen.getByText(/^Every customer's balance, from any source/)).toBeTruthy();
  });

  it('says that they could not be read, never zero, and the list still works', async () => {
    summary = () => failure(503, 'wallet.unavailable');
    serve(() => pageOf([row()]));
    mount();
    expect(await screen.findAllByText("Couldn't load")).toHaveLength(3);
    expect(document.body.textContent).not.toContain('$0.00');
    expect(await customerLink()).toBeTruthy();
  });
});

describe('Store credit: taking back a wrong credit', () => {
  const GIVEN = {
    status: 'granted',
    approvalReason: null,
    amount: '5000',
    left: '3000',
    takenBack: '500',
    actions: ['open', 'take-back'],
  } as const;
  const STANDING = {
    creditRequestId: id(1),
    currency: 'AUD',
    amount: '5000',
    takenBack: '500',
    left: '3000',
    alone: '2000',
    requestWaits: false,
  };
  const TITLE = `Take back credit from customer ${customer(1)}?`;
  const open = async () => {
    serve(() => pageOf([row(1, GIVEN)]));
    mount({ view: 'all' });
    fireEvent.click(
      within(await openMenu('request for customer 0000C001, $50.00')).getByRole('menuitem', {
        name: 'Take back credit…',
      }),
    );
    return screen.findByRole('dialog', { name: TITLE });
  };
  const fill = (amount: string, reason = 'wrong-amount') => {
    fireEvent.change(screen.getByLabelText('Amount (AUD)'), { target: { value: amount } });
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: reason } });
  };
  const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  const bodyOf = (n: number) => posts()[n]![2] as Record<string, string>;
  beforeEach(() => {
    standing = () => ok(STANDING);
  });

  it('shows in the row and in the details what was taken back', async () => {
    serve(() => pageOf([row(1, GIVEN)]));
    mount({ view: 'all' });
    expect(await screen.findByText('$5.00 taken back')).toBeTruthy();
    fireEvent.click(
      within(await openMenu('request for customer 0000C001, $50.00')).getByRole('menuitem', {
        name: 'Details…',
      }),
    );
    const text = (await screen.findByRole('dialog')).textContent;
    for (const part of ['Amount$50.00', 'Taken back$5.00', 'Left$30.00']) {
      expect(text).toContain(part);
    }
  });

  it('starts on Cancel with what is left, takes a part, says so and reads all again', async () => {
    const dialog = await open();
    expect(document.activeElement?.textContent).toBe('Cancel');
    await screen.findByLabelText('Amount (AUD)');
    expect(dialog.textContent).toContain('The record of the credit stays');
    expect(dialog.textContent).toContain('Settle store credit');
    for (const part of ['Given$50.00', 'Taken back before$5.00', 'Left$30.00']) {
      expect(dialog.textContent).toContain(part);
    }
    expect(screen.getByRole('button', { name: 'Take back credit' })).toBeTruthy();
    fill('20');
    fireEvent.change(screen.getByLabelText('Support ticket (optional)'), {
      target: { value: 'SUP-1042' },
    });
    expect(screen.queryByText(/above the limit for one admin/)).toBeNull();
    post = () => ok({ status: 'settled' });
    const reads = listUrls().length;
    press('Take back $20.00');
    await expectToast('$20.00 taken back.');
    expect(posts()[0]).toEqual([
      'POST',
      `${LIST}/${id(1)}/take-back`,
      {
        amount: '2000',
        currency: 'AUD',
        reasonCode: 'wrong-amount',
        ticketRef: 'SUP-1042',
        idempotencyKey: expect.stringMatching(/^take-back-/) as string,
      },
      'csrf',
    ]);
    await waitFor(() => expect(listUrls().length).toBe(reads + 1));
    const figures = call.mock.calls.filter(([, path]) => path === 'wallet/admin/credit-summary');
    expect(figures).toHaveLength(2);
  });

  it.each([
    ['', 'Enter an amount.'],
    ['1.234', 'Enter an amount like 25.00.'],
    ['0', 'The amount must be more than zero.'],
    ['30.01', 'Only $30.00 is left.'],
  ])('sends nothing for the amount "%s"', async (amount, words) => {
    await open();
    await screen.findByLabelText('Amount (AUD)');
    fill(amount, '');
    press('Take back credit');
    expect(screen.getByText(words)).toBeTruthy();
    expect(screen.getByText('Choose a reason.')).toBeTruthy();
    expect(posts()).toHaveLength(0);
  });

  it('asks a second admin above what one may take alone, and says that nothing moved', async () => {
    await open();
    await screen.findByLabelText('Amount (AUD)');
    fill('20.01');
    expect(screen.getByText(/above the limit for one admin/)).toBeTruthy();
    post = () => ok({ status: 'pending', expiresAt: '2026-11-24T01:00:00Z' });
    press('Ask to take back $20.01');
    const title = await screen.findByText('Sent for approval');
    expect(
      screen.getByRole('dialog', { name: `Take-back from customer ${customer(1)}` }),
    ).toBeTruthy();
    expect(screen.getByText(/^Nothing is taken back yet/)).toBeTruthy();
    expect(screen.getByText(/^It expires 24 Nov/)).toBeTruthy();
    expect(document.activeElement?.contains(title)).toBe(true);
    const reads = listUrls().length;
    press('Close');
    await waitFor(() => expect(listUrls().length).toBe(reads + 1));
  });

  it('has the focus on the answer as soon as it shows', async () => {
    await open();
    await screen.findByLabelText('Amount (AUD)');
    fill('20.01');
    post = () => ok({ status: 'pending', expiresAt: '2026-11-24T01:00:00Z' });
    // The form goes away with the pressed button. Read right after the change of the page, before
    // anything React left for later: a wait would hide a moment without focus.
    const focused = new Promise<boolean>((resolve) => {
      const seen = new MutationObserver(() => {
        const title = screen.queryByText('Sent for approval');
        if (title === null) return;
        seen.disconnect();
        resolve(
          document.activeElement?.contains(title) === true &&
            document.activeElement !== document.body,
        );
      });
      seen.observe(document.body, { childList: true, characterData: true, subtree: true });
    });
    screen.getByRole('button', { name: 'Ask to take back $20.01' }).focus();
    press('Ask to take back $20.01');
    expect(await focused).toBe(true);
  });

  it('keeps the key after a lost answer, and shows the new amount when less is left', async () => {
    await open();
    await screen.findByLabelText('Amount (AUD)');
    fill('20');
    post = () => failure(0, 'network');
    press('Take back $20.00');
    await screen.findByText(/the same credit is never taken back twice/);
    post = () => failure(409, 'wallet.balance-changed');
    standing = () => ok({ ...STANDING, left: '1000' });
    press('Take back $20.00');
    await screen.findByText(/The credit left has changed/);
    expect(bodyOf(1)['idempotencyKey']).toBe(bodyOf(0)['idempotencyKey']);
    expect(await screen.findByText(/^Up to \$10\.00\./)).toBeTruthy();
    fill('10');
    post = () => ok({ status: 'settled' });
    press('Take back $10.00');
    await waitFor(() => expect(posts()).toHaveLength(3));
    expect(bodyOf(2)['idempotencyKey']).not.toBe(bodyOf(1)['idempotencyKey']);
  });

  it.each([
    [{ requestWaits: true }, /already waits for a second admin/],
    [{ left: '0', alone: '0' }, /^Nothing is left of this credit/],
  ])('offers no form when nothing can be taken now: %o', async (over, words) => {
    standing = () => ok({ ...STANDING, ...over });
    await open();
    expect(await screen.findByText(words)).toBeTruthy();
    expect(screen.queryByLabelText('Amount (AUD)')).toBeNull();
    expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy();
  });

  it.each([
    [404, 'wallet.disabled', /The wallet is switched off/],
    [403, 'access.denied', /You cannot take back credit/],
  ])('says why it cannot open after %i', async (status, code, words) => {
    standing = () => failure(status, code);
    await open();
    expect(await screen.findByText(words)).toBeTruthy();
  });
});
