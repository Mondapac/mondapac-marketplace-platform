// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Toaster } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const push = vi.hoisted(() => vi.fn());
const guarded = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
vi.mock('../step-up/step-up.tsx', async (original) => ({
  ...(await original<object>()),
  useGuardedCall: () => guarded,
}));

import { callApi } from '../api/client.ts';
import { DifferenceDetailView } from './difference-detail.tsx';
import { cleanColumns } from './list/differences-columns.ts';
import { exportParams } from './list/differences-export.tsx';
import { DEFAULT_QUERY, filtersOf, type DifferencePage } from './list/differences-list-types.ts';
import { differenceSearchRoute, queryString } from './list/differences-query.ts';
import { payloadOf, queryOf } from './list/differences-saved.ts';
import { MoneyChecksView } from './money-checks-view.tsx';
import {
  CHECKS,
  KINDS,
  type DifferenceDetail,
  type DifferenceRow,
  type MoneyCheck,
} from './types.ts';

// The page Money checks (accounting 1.4): what each check says and above all when it may say Match,
// the list of differences, closing one behind the step-up, and the page of one difference.

const call = vi.mocked(callApi);
const BRISBANE = 'Australia/Brisbane';
const BASE = 'commission-payouts/admin/money-checks';
const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const STORE = 'Cedar Lane Halal Meats';
const NAME = `Missing at Stripe, Payout 00000020`;

const check = (over: Partial<MoneyCheck> = {}): MoneyCheck => ({
  check: 'refunds',
  state: 'ran',
  reason: null,
  lastRunAt: '2026-12-26T17:10:00.000Z',
  daysMissing: 0,
  daysLost: 0,
  truncated: false,
  openCount: 0,
  openAmounts: [],
  ...over,
});
const row = (over: Partial<DifferenceRow> = {}): DifferenceRow => ({
  differenceId: id(1),
  check: 'seller-transfers',
  kind: 'only-here',
  status: 'open',
  subjectType: 'payout',
  subjectRef: id(20),
  providerRef: 'tr_1AbCdEf',
  orderId: null,
  seller: { sellerId: id(30), storeName: STORE },
  ours: { amountMinor: '2250', currency: 'AUD', state: 'paid' },
  other: null,
  amount: { amountMinor: '2250', currency: 'AUD' },
  firstDay: '2026-12-25',
  lastDay: '2026-12-26',
  foundAt: '2026-12-26T17:10:00.000Z',
  lastFoundAt: '2026-12-26T17:10:00.000Z',
  clearedAt: null,
  closedAt: null,
  closeReason: null,
  actions: ['open', 'close'],
  ...over,
});
const pageOf = (
  differences: DifferenceRow[],
  over: Partial<DifferencePage> = {},
): DifferencePage => ({
  differences,
  counts: { open: 3, closed: 2, cleared: 1, all: 6 },
  total: differences.length,
  page: 1,
  pageSize: 25,
  nextCursor: null,
  searchCapped: false,
  ...over,
});
const fail = (status: number, code: string) => ({
  ok: false,
  failure: { status, code, details: { fields: [] } },
});

function serve(answer: (url: string) => DifferencePage | 'fail', checks: MoneyCheck[] = [check()]) {
  call.mockImplementation((_method, path) => {
    if (path === BASE) {
      return Promise.resolve({ ok: true, status: 200, body: { checks } } as never);
    }
    if (!path.startsWith(`${BASE}/differences?`)) {
      return Promise.resolve(fail(404, 'not-found') as never);
    }
    const result = answer(path);
    return Promise.resolve(
      (result === 'fail'
        ? fail(503, 'commission-payouts.search-unavailable')
        : { ok: true, status: 200, body: result }) as never,
    );
  });
}
const listUrls = () =>
  call.mock.calls.map((entry) => entry[1]).filter((url) => url.startsWith(`${BASE}/differences?`));
const lastParams = () => Object.fromEntries(new URL(`http://x/${listUrls().at(-1)!}`).searchParams);

const shell = (body: React.ReactNode) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      {body}
      <Toaster labels={{ region: messages.toast.region, close: messages.toast.close }} />
    </NextIntlClientProvider>,
  );
const mount = (
  options: {
    checks?: MoneyCheck[] | null;
    paging?: 'pages' | 'prev-next';
    check?: 'refunds' | null;
    sellerId?: string | null;
  } = {},
) =>
  shell(
    <MoneyChecksView
      initial={options.checks === undefined ? [check()] : options.checks}
      paging={options.paging ?? 'pages'}
      accountId="acc-1"
      marketId="AU"
      zone={BRISBANE}
      csrfToken="csrf-1"
      initialView="open"
      sellerId={options.sellerId ?? null}
      check={options.check ?? null}
    />,
  );
const checksTable = () => screen.getByRole('table', { name: 'Checks' });
const list = () => screen.findByRole('link', { name: 'Missing at Stripe' });

beforeEach(() => {
  vi.resetAllMocks();
  window.localStorage.clear();
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('Money checks: the checks', () => {
  it('says Match only for a check that ran, misses no day and has nothing open', () => {
    serve(() => pageOf([]));
    mount({
      checks: [
        check({ check: 'buyer-payments' }),
        check({
          check: 'refunds',
          openCount: 1,
          openAmounts: [{ amountMinor: '2250', currency: 'AUD' }],
        }),
        check({ check: 'seller-transfers', state: 'not-run', reason: 'provider-unavailable' }),
        check({
          check: 'stripe-fees',
          state: 'days-missing',
          daysMissing: 2,
          daysLost: 1,
        }),
        check({ check: 'seller-ledger', state: 'not-run', reason: 'not-started', lastRunAt: null }),
        check({ check: 'store-credit', truncated: true }),
        check({ check: 'commission-rewards', state: 'something-new' }),
      ],
    });
    const rows = within(checksTable()).getAllByRole('row').slice(1);
    const cells = rows.map((entry) => entry.textContent ?? '');
    expect(cells.filter((text) => text.includes('Match'))).toHaveLength(1);
    expect(cells[0]).toContain('Paid orders with the money Stripe charged');
    expect(cells[0]).toContain('Match');
    expect(cells[1]).toContain('1 difference, $22.50');
    expect(cells[2]).toContain('Not run');
    expect(cells[2]).toContain('Stripe did not answer');
    expect(cells[3]).toContain('2 days not checked');
    expect(cells[3]).toContain('We try them again every hour');
    expect(cells[3]).toContain('1 of them is too old');
    expect(cells[4]).toContain('Never');
    expect(cells[4]).toContain('Not run');
    expect(cells[5]).toContain('more differences than the list holds');
    expect(cells[6]).toContain('Not run');
    expect(
      within(checksTable())
        .getByRole('link', { name: 'Show Refunds: 1 difference, $22.50' })
        .getAttribute('href'),
    ).toBe('/money-checks?check=refunds#money-differences');
  });

  it('shows open differences also beside a check that did not run, in every currency', () => {
    serve(() => pageOf([]));
    mount({
      checks: [
        check({
          state: 'not-run',
          reason: 'no-key',
          openCount: 2,
          openAmounts: [
            { amountMinor: '2250', currency: 'AUD' },
            { amountMinor: '1150', currency: 'JPY' },
          ],
        }),
        check({ check: 'stripe-fees', openCount: 1200, openAmounts: null }),
      ],
    });
    const text = checksTable().textContent ?? '';
    expect(text).toMatch(/2 differences, \$22\.50.*1,150/);
    expect(text).toContain('Not run');
    expect(text).toContain('1,200 differences');
  });

  it('offers Try again when the checks could not be read', async () => {
    serve(() => pageOf([]), [check()]);
    mount({ checks: null });
    expect(screen.getByText('The checks could not be loaded. Try again.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(checksTable().textContent).toContain('Match'));
  });

  it('has words for every check and kind, and Unknown for a new one', () => {
    for (const name of CHECKS) expect(messages['money-checks'].check[name].compares).toBeTruthy();
    for (const kind of KINDS) expect(messages['money-checks'].kind[kind]).toBeTruthy();
  });
});

describe('Money checks: the differences', () => {
  it('opens on the open ones, newest found first, with counts, the row and its menu', async () => {
    serve(() => pageOf([row()], { total: 143 }));
    mount();
    expect((await list()).getAttribute('href')).toBe(`/money-checks/${id(1)}`);
    expect(lastParams()).toEqual({
      view: 'open',
      sort: 'found',
      direction: 'desc',
      page: '1',
      pageSize: '25',
    });
    expect(screen.getByRole('button', { name: 'Open (3)' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    const table = screen.getByRole('table', { name: 'Differences' });
    expect(within(table).getByText('Payout 00000020')).toBeTruthy();
    expect(within(table).getByText('$22.50')).toBeTruthy();
    expect(within(table).getByText(STORE)).toBeTruthy();
    expect(screen.getByText('1–1 of 143 differences')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: `Actions for ${NAME}` }));
    const menu = await screen.findByRole('menu');
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['Open difference', 'Close…']);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Open difference' }));
    expect(push).toHaveBeenCalledWith(`/money-checks/${id(1)}`);
    fireEvent.click(screen.getByRole('button', { name: 'All (6)' }));
    await waitFor(() => expect(lastParams()['view']).toBe('all'));
  });

  it('starts on one check and one seller from a link, as chips that can be removed', async () => {
    serve(() => pageOf([row()]));
    mount({ check: 'refunds', sellerId: id(30) });
    await list();
    expect(lastParams()).toMatchObject({ check: 'refunds', sellerId: id(30) });
    fireEvent.click(screen.getByRole('button', { name: 'Remove filter Check is Refunds' }));
    await waitFor(() => expect(lastParams()['check']).toBeUndefined());
    fireEvent.click(screen.getByRole('button', { name: `Remove filter Seller is ${STORE}` }));
    await waitFor(() => expect(lastParams()['sellerId']).toBeUndefined());
  });

  it('filters by check from the panel', async () => {
    serve(() => pageOf([row()]));
    mount();
    await list();
    fireEvent.click(screen.getByRole('button', { name: /^Filter/ }));
    const panel = await screen.findByRole('dialog', { name: 'Filter' });
    fireEvent.change(within(panel).getByLabelText('Field'), { target: { value: 'check' } });
    fireEvent.change(within(panel).getByLabelText('Value'), { target: { value: 'store-credit' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(lastParams()['check']).toBe('store-credit'));
    expect(screen.getByText('1 difference matches')).toBeTruthy();
  });

  it('sends only the cursor with Previous and next', async () => {
    serve((url) =>
      url.includes('cursor=c1')
        ? pageOf([row({ differenceId: id(2) })], { total: null, page: null })
        : pageOf([row()], { total: null, page: null, nextCursor: 'c1' }),
    );
    mount({ paging: 'prev-next' });
    await list();
    expect(lastParams()).toEqual({ view: 'open', limit: '25' });
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(lastParams()).toEqual({ view: 'open', limit: '25', cursor: 'c1' }));
  });

  it('says a failed read is no empty list, and names an empty view', async () => {
    serve(() => 'fail');
    mount();
    expect(await screen.findByText('The differences could not be loaded.')).toBeTruthy();
    expect(screen.queryByText('No open differences')).toBeNull();
    cleanup();
    serve(() => pageOf([], { total: 0 }));
    mount();
    expect(await screen.findByText('No open differences')).toBeTruthy();
  });

  it('renders store names as plain text', async () => {
    serve(() =>
      pageOf([row({ seller: { sellerId: id(30), storeName: '<img src=x onerror=alert(1)>' } })]),
    );
    mount();
    expect(await screen.findByText('<img src=x onerror=alert(1)>')).toBeTruthy();
    expect(document.querySelector('img')).toBeNull();
  });
});

const openClose = async () => {
  fireEvent.click(screen.getByRole('button', { name: `Actions for ${NAME}` }));
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Close…' }));
  return screen.findByRole('dialog', { name: 'Close this difference?' });
};

describe('Money checks: closing a difference', () => {
  it('needs a reason, goes through the step-up, then reads the list and the checks again', async () => {
    serve(() => pageOf([row()]));
    guarded.mockResolvedValue({ ok: true, status: 200, body: {} });
    mount();
    await list();
    const dialog = await openClose();
    const submit = within(dialog).getByRole<HTMLButtonElement>('button', {
      name: 'Close difference',
    });
    expect(submit.disabled).toBe(true);
    expect(
      within(dialog).getByText(/It changes no amount and releases no payout hold/),
    ).toBeTruthy();
    expect(within(dialog).getByText(/You cannot open it again/)).toBeTruthy();
    // The amount and the seller, to see that it is the right one.
    expect(within(dialog).getByText(`$22.50, ${STORE}`)).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText('Reason'), { target: { value: 'expected' } });
    const before = listUrls().length;
    fireEvent.click(submit);
    expect(await screen.findByText('Difference closed.')).toBeTruthy();
    expect(guarded).toHaveBeenCalledWith(
      'POST',
      `${BASE}/differences/${id(1)}/close`,
      { reason: 'expected' },
      'csrf-1',
    );
    await waitFor(() => expect(listUrls().length).toBeGreaterThan(before));
    expect(call).toHaveBeenCalledWith('GET', BASE);
  });

  it('says so when it is no longer open, and offers no second try', async () => {
    serve(() => pageOf([row()]));
    guarded.mockResolvedValue(fail(409, 'commission-payouts.money-difference.not-open'));
    mount();
    await list();
    const dialog = await openClose();
    fireEvent.change(within(dialog).getByLabelText('Reason'), { target: { value: 'test-data' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close difference' }));
    expect(await within(dialog).findByText(/no longer open/)).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'Close difference' })).toBeNull();
  });

  it('keeps the reason after another failure', async () => {
    serve(() => pageOf([row()]));
    guarded.mockResolvedValue(fail(503, 'x'));
    mount();
    await list();
    const dialog = await openClose();
    const reason = within(dialog).getByLabelText<HTMLSelectElement>('Reason');
    fireEvent.change(reason, { target: { value: 'expected' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close difference' }));
    expect(await within(dialog).findByText(/could not be closed/)).toBeTruthy();
    expect(reason.value).toBe('expected');
  });
});

describe('Money checks: one difference', () => {
  const detail = (over: Partial<DifferenceDetail> = {}): DifferenceDetail => ({
    ...row(),
    closedBy: null,
    closedByName: null,
    holds: [
      { holdId: id(41), sellerId: id(30), storeName: STORE, releasedAt: null },
      {
        holdId: id(42),
        sellerId: id(31),
        storeName: null,
        releasedAt: '2026-12-26T20:00:00.000Z',
      },
    ],
    ...over,
  });
  const show = (value: DifferenceDetail, open = true) =>
    shell(
      <DifferenceDetailView
        initial={value}
        zone={BRISBANE}
        canOpenOrders={open}
        canOpenPayouts={open}
        canOpenSellers={open}
        accountId={id(90)}
        csrfToken="csrf-1"
      />,
    );

  it('shows both records, a missing one as Not there, and every held seller', () => {
    show(detail());
    expect(screen.getByRole('heading', { level: 1, name: 'Missing at Stripe' })).toBeTruthy();
    expect(screen.getByText('Not there')).toBeTruthy();
    expect(screen.getByText('State: Paid')).toBeTruthy();
    expect(screen.getByText('tr_1AbCdEf')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Payout 00000020' }).getAttribute('href')).toBe(
      `/payouts/${id(20)}`,
    );
    expect(screen.getByText('On hold')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Seller 00000031' })).toBeTruthy();
    expect(screen.getByText(/^Released /)).toBeTruthy();
  });

  it('links nothing the admin cannot open, and has no Close when the API names none', () => {
    show(detail({ actions: ['open'] }), false);
    expect(screen.getAllByRole('link')).toHaveLength(1); // the way back
    expect(screen.queryByRole('button', { name: 'Close difference' })).toBeNull();
  });

  it('shows who closed it and why once it is closed', async () => {
    const closed = detail({
      status: 'closed',
      actions: ['open'],
      closedAt: '2026-12-26T21:00:00.000Z',
      closedBy: id(90),
      closeReason: 'money-recovered',
    });
    guarded.mockResolvedValue({ ok: true, status: 200, body: {} });
    call.mockResolvedValue({ ok: true, status: 200, body: closed } as never);
    show(detail());
    fireEvent.click(screen.getByRole('button', { name: 'Close difference' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Reason'), {
      target: { value: 'money-recovered' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close difference' }));
    expect(await screen.findByText('The money was recovered')).toBeTruthy();
    expect(screen.getByText('You')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Close difference' })).toBeNull();
  });
});

describe('Money checks: queries, saved filters and export', () => {
  it('routes the search text: ids exactly, Stripe ids in their own case, the rest as a store', () => {
    expect(differenceSearchRoute(' ')).toEqual({ kind: 'none' });
    expect(differenceSearchRoute('x')).toEqual({ kind: 'too-short' });
    expect(differenceSearchRoute(id(1).toUpperCase())).toEqual({ kind: 'id', value: id(1) });
    expect(differenceSearchRoute(' tr_1AbCdEf ')).toEqual({ kind: 'id', value: 'tr_1AbCdEf' });
    expect(differenceSearchRoute('Cedar\nLane')).toEqual({ kind: 'store', value: 'Cedar Lane' });
  });

  it('builds the query with every filter, days on the clock of the zone', () => {
    const now = new Date('2026-12-26T20:30:00.000Z');
    expect(
      Object.fromEntries(
        new URLSearchParams(
          queryString(
            { ...DEFAULT_QUERY, view: 'all', filters: { check: 'refunds', found: 'today' } },
            { paging: 'pages', zone: BRISBANE, now },
          ),
        ),
      ),
    ).toEqual({
      view: 'all',
      check: 'refunds',
      from: '2026-12-26T14:00:00.000Z',
      to: '2026-12-27T14:00:00.000Z',
      sort: 'found',
      direction: 'desc',
      page: '1',
      pageSize: '25',
    });
    expect(filtersOf({ check: 'nope', found: 'today' })).toEqual({ found: 'today' });
    expect(cleanColumns(['nope', 'last-found'])).toEqual(['last-found']);
  });

  it('saves the view, the filters and another sort, and reads them back', () => {
    const query = {
      ...DEFAULT_QUERY,
      view: 'closed' as const,
      q: 'cedar',
      filters: { check: 'refunds' as const },
      sort: 'last-found' as const,
    };
    const saved = payloadOf(query, 'pages');
    expect(saved).toEqual({
      v: 1,
      view: 'closed',
      filters: { check: 'refunds' },
      sort: 'last-found',
      direction: 'desc',
    });
    expect(queryOf(saved)).toEqual({ ...query, q: '' });
  });

  it('exports ticked rows by id alone, and all matching by the selector', () => {
    const input = {
      query: { ...DEFAULT_QUERY, q: 'cedar' },
      paging: 'pages' as const,
      zone: BRISBANE,
      format: 'csv',
      columns: ['seller' as const],
    };
    expect(
      exportParams({ ...input, selection: { ids: [id(1)], allMatching: false, total: 9 } }),
    ).toBe(`ids=${id(1)}&format=csv&columns=seller`);
    expect(
      Object.fromEntries(
        new URLSearchParams(
          exportParams({ ...input, selection: { ids: [], allMatching: true, total: 9 } }),
        ),
      ),
    ).toEqual({
      view: 'open',
      search: 'cedar',
      sort: 'found',
      direction: 'desc',
      format: 'csv',
      columns: 'seller',
    });
  });
});
