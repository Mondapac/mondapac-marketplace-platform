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
import { exportParams } from './list/market-ledger-export.tsx';
import {
  queryString,
  withSearchText,
  type MarketQueryContext,
} from './list/market-ledger-query.ts';
import {
  DEFAULT_QUERY,
  type MarketLedgerPage,
  type MarketLedgerRow,
} from './list/market-ledger-types.ts';
import { MarketLedgerList } from './market-ledger-list.tsx';

// The Ledger page (accounting plan 2.3): every seller's rows, read only. What needs a bound (page
// numbers, sorts, kind, amount, store name) is only asked with a date filter, one seller or one
// order; a kind this version does not know is shown and never breaks the list.

const call = vi.mocked(callApi);
const NOW = new Date('2026-11-16T20:30:00.000Z'); // the 17th in Brisbane
const uuid = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const SELLER = uuid(301);
const ORDER = uuid(501);
const STORE = 'Cedar Lane Halal Meats';
const REFERENCE = 'MP-7K3D-9QXA';
const LIST = 'commission-payouts/admin/ledger';
const LAST_30 = { from: '2026-10-18T14:00:00.000Z', to: '2026-11-17T14:00:00.000Z' };

const row = (over: Partial<MarketLedgerRow> = {}): MarketLedgerRow => ({
  entryId: uuid(1),
  sellerId: SELLER,
  storeName: STORE,
  orderId: ORDER,
  orderReference: REFERENCE,
  sellerOrderId: uuid(601),
  sellerOrderReference: `${REFERENCE}-1`,
  orderLineId: null,
  kind: 'sale',
  direction: 'credit',
  amount: '12500',
  currency: 'AUD',
  rateBps: null,
  baseAmount: null,
  rewardAmount: null,
  sourceId: null,
  occurredAt: '2026-11-10T01:00:00.000Z',
  recordedAt: '2026-11-10T01:00:00.000Z',
  ...over,
});
/** The API's answer for a query: a total only when page numbers were asked. */
const answerOf = (path: string, entries: readonly MarketLedgerRow[]): MarketLedgerPage => {
  const pages = new URL(`http://x/${path}`).searchParams.has('page');
  return {
    entries,
    nextCursor: null,
    total: pages ? entries.length : null,
    page: pages ? 1 : null,
    pageSize: 25,
  };
};
type Refusal = { status: number; code: string; fields?: { path: string; code: string }[] };
function serve(answer: (path: string) => readonly MarketLedgerRow[] | Refusal) {
  call.mockImplementation((method, path) => {
    if (method === 'GET' && path.startsWith(`${LIST}?`)) {
      const result = answer(path);
      return Promise.resolve(
        ('status' in result
          ? {
              ok: false,
              failure: { ...result, details: { fields: result.fields ?? [] } },
            }
          : { ok: true, status: 200, body: answerOf(path, result) }) as never,
      );
    }
    if (method === 'POST' && path === 'sellers/admin/list') {
      const items = [{ sellerId: uuid(302), storeName: 'Spice Lane' }];
      return Promise.resolve({ ok: true, status: 200, body: { items, next: null } } as never);
    }
    if (method === 'GET' && path.startsWith('lists/admin/saved-filters')) {
      const body = { items: [], canShare: false };
      return Promise.resolve({ ok: true, status: 200, body } as never);
    }
    return Promise.resolve({
      ok: false,
      failure: { status: 404, code: 'not-found', details: { fields: [] } },
    } as never);
  });
}
const urls = () =>
  call.mock.calls.filter((entry) => entry[1].startsWith(`${LIST}?`)).map((entry) => entry[1]);
const lastParams = () =>
  Object.fromEntries(new URL(`http://x/${urls()[urls().length - 1]!}`).searchParams);

function mount(options: Partial<Parameters<typeof MarketLedgerList>[0]> = {}) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <MarketLedgerList
        paging="pages"
        canSeeOrders
        canSeeSellers
        accountId="acc-1"
        marketId="AU"
        zone="Australia/Brisbane"
        csrfToken="csrf-1"
        currency="AUD"
        {...options}
      />
      <Toaster labels={{ region: messages.toast.region, close: messages.toast.close }} />
    </NextIntlClientProvider>,
  );
}
const loaded = () => screen.findByRole('table');
const removeChip = (label: string) =>
  fireEvent.click(screen.getByRole('button', { name: `Remove filter ${label}` }));
const DATE_CHIP = 'Recorded on is Last 30 days';
const search = (text: string) => {
  const box = screen.getByRole('searchbox', { name: 'Search' });
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: 'Enter' });
};

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  window.localStorage.clear();
  serve(() => [row()]);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('the Ledger page', () => {
  it('opens on the last 30 days with page numbers, and names the seller and the order', async () => {
    mount();
    const table = await loaded();
    await within(table).findByText('Sale');
    expect(lastParams()).toEqual({
      ...LAST_30,
      sort: 'recorded',
      direction: 'desc',
      page: '1',
      pageSize: '25',
    });
    expect(screen.getByText(DATE_CHIP)).toBeTruthy();
    expect(within(table).getByRole('link', { name: STORE }).getAttribute('href')).toBe(
      `/sellers/${SELLER}`,
    );
    expect(within(table).getByRole('link', { name: REFERENCE }).getAttribute('href')).toBe(
      `/orders/${ORDER}`,
    );
    expect(within(table).getByText('$125.00')).toBeTruthy();
    // Nothing was filtered by the admin yet, so there is nothing to save.
    expect(screen.queryByRole('button', { name: /Save filter/ })).toBeNull();
  });

  it('shows a debit with a minus, and an unknown kind by its name without a sign', async () => {
    serve(() => [
      row({ kind: 'commission', direction: 'debit', amount: '1875' }),
      row({ entryId: uuid(2), kind: 'platform-gift', direction: null, amount: '700' }),
    ]);
    mount();
    const table = await loaded();
    expect(await within(table).findByText(/−\$18\.75/)).toBeTruthy();
    expect(within(table).getByText('Unknown kind: platform-gift')).toBeTruthy();
    expect(within(table).getByText('$7.00')).toBeTruthy();
    expect(within(table).getByText('Credit or debit not known')).toBeTruthy();
  });

  it('shows yen without decimals, each row in its own currency', async () => {
    serve(() => [row({ currency: 'JPY', amount: '12500' })]);
    mount({ currency: 'JPY', marketId: 'ZZ' });
    expect(await within(await loaded()).findByText(/12,500/)).toBeTruthy();
  });

  it('lists all dates with Previous and next, says why, and has no sort there', async () => {
    mount();
    await within(await loaded()).findByText('Sale');
    expect(screen.getByRole('button', { name: /^Sort/ })).toBeTruthy();
    removeChip(DATE_CHIP);
    await waitFor(() => expect(lastParams()).toEqual({ limit: '25' }));
    expect(await screen.findByText(/^Showing all dates, newest first\./)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Sort/ })).toBeNull();
  });

  it('gives no note about page numbers in a Market that has none', async () => {
    mount({ paging: 'prev-next' });
    await within(await loaded()).findByText('Sale');
    expect(lastParams()).toEqual({ ...LAST_30, limit: '25' });
    removeChip(DATE_CHIP);
    await waitFor(() => expect(lastParams()).toEqual({ limit: '25' }));
    expect(screen.queryByText(/^Showing all dates/)).toBeNull();
  });

  it('asks for dates instead of sending a store search over every date', async () => {
    mount();
    await within(await loaded()).findByText('Sale');
    search('Cedar');
    await waitFor(() => expect(lastParams()).toMatchObject({ search: 'Cedar', ...LAST_30 }));
    const before = urls().length;
    removeChip(DATE_CHIP);
    expect(await screen.findByText('Choose dates, one seller or one order')).toBeTruthy();
    expect(urls()).toHaveLength(before);
    fireEvent.click(screen.getByRole('button', { name: 'Show the last 30 days' }));
    await waitFor(() => expect(urls()).toHaveLength(before + 1));
    expect(lastParams()).toMatchObject({ search: 'Cedar', ...LAST_30 });
  });

  it('looks for a full order reference on all dates', async () => {
    mount();
    await within(await loaded()).findByText('Sale');
    search('mp-7k3d-9qxa');
    await waitFor(() => expect(lastParams()).toMatchObject({ q: REFERENCE, page: '1' }));
    expect(lastParams()).not.toHaveProperty('from');
    expect(screen.queryByText(DATE_CHIP)).toBeNull();
    expect(screen.getByText(`Order reference is ${REFERENCE}`)).toBeTruthy();
  });

  it('shows only one seller from the row menu, on all dates', async () => {
    mount();
    await within(await loaded()).findByText('Sale');
    fireEvent.click(screen.getByRole('button', { name: /^Actions for ledger row/ }));
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      'Open order',
      'Open seller',
      'Show only this seller',
    ]);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Show only this seller' }));
    await waitFor(() => expect(lastParams()).toMatchObject({ sellerId: SELLER, page: '1' }));
    expect(lastParams()).not.toHaveProperty('from');
    expect(screen.getByText(`Seller is ${STORE}`)).toBeTruthy();
  });

  it('opens one seller from a link, and forgets the link when the chip goes', async () => {
    window.history.replaceState(null, '', `/ledger?sellerId=${SELLER}`);
    mount({ sellerId: SELLER });
    await within(await loaded()).findByText('Sale');
    expect(lastParams()).toMatchObject({ sellerId: SELLER, sort: 'recorded' });
    expect(lastParams()).not.toHaveProperty('from');
    removeChip(`Seller is ${STORE}`);
    await waitFor(() => expect(lastParams()).toEqual({ limit: '25' }));
    expect(window.location.search).toBe('');
  });

  it('filters by a seller found by its store name', async () => {
    mount();
    await within(await loaded()).findByText('Sale');
    fireEvent.click(screen.getByRole('button', { name: /^Filter/ }));
    const panel = await screen.findByRole('dialog');
    fireEvent.click(within(panel).getByRole('button', { name: 'Add condition' }));
    const fields = within(panel).getAllByRole('combobox', { name: 'Field' });
    fireEvent.change(fields[fields.length - 1]!, { target: { value: 'sellerId' } });
    const find = within(panel).getByRole('textbox');
    fireEvent.change(find, { target: { value: 'Spice' } });
    fireEvent.keyDown(find, { key: 'Enter' });
    const results = await within(panel).findByRole('combobox', { name: 'Matching stores' });
    fireEvent.change(results, { target: { value: uuid(302) } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(lastParams()).toMatchObject({ sellerId: uuid(302), ...LAST_30 }));
    expect(screen.getByText('Seller is Spice Lane')).toBeTruthy();
  });

  it('gives plain text and fewer actions without the keys to see orders and sellers', async () => {
    serve(() => [row({ orderReference: null })]);
    mount({ canSeeOrders: false, canSeeSellers: false });
    const table = await loaded();
    await within(table).findByText('Sale');
    expect(within(table).queryAllByRole('link')).toEqual([]);
    expect(within(table).getByText(STORE)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Actions for ledger row/ }));
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      'Show only this seller',
    ]);
    expect(screen.getByPlaceholderText('Store name or ID')).toBeTruthy();
  });

  it('says that only the chosen dates were searched, and offers all dates', async () => {
    serve(() => []);
    mount();
    expect(await screen.findByText('No ledger rows match')).toBeTruthy();
    expect(screen.getByText('Only rows from the chosen dates are searched.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show all dates' }));
    await waitFor(() => expect(lastParams()).toEqual({ limit: '25' }));
    expect(await screen.findByText('No ledger rows yet')).toBeTruthy();
    expect(screen.getByText('They appear when orders are paid.')).toBeTruthy();
    // The All tab brings the dates it opens with back.
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    await waitFor(() => expect(lastParams()).toMatchObject(LAST_30));
  });

  it.each([
    [
      { status: 400, code: 'validation.failed', fields: [{ path: 'search', code: 'too-broad' }] },
      'The search matched too many stores. Type more of the store name.',
      false,
    ],
    [
      { status: 503, code: 'commission-payouts.search-unavailable' },
      "The search can't be run right now. Try again, or clear the search.",
      true,
    ],
    [{ status: 500, code: 'internal' }, 'The ledger rows could not be loaded.', true],
  ])('says what went wrong (%#)', async (refusal, words, retry) => {
    serve(() => refusal);
    mount();
    expect(await screen.findByText(words)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' }) !== null).toBe(retry);
  });

  it('tells an admin without access so', async () => {
    serve(() => ({ status: 403, code: 'access.denied' }));
    mount();
    expect(await screen.findByText('You do not have access to the ledger.')).toBeTruthy();
  });
});

describe('saving a filter of the Ledger page', () => {
  beforeEach(() => {
    // jsdom has no modal dialogs.
    HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
      this.open = true;
    };
    HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
      this.open = false;
    };
  });
  const filterBy = async (field: string, value: string) => {
    fireEvent.click(screen.getByRole('button', { name: /^Filter/ }));
    const panel = await screen.findByRole('dialog');
    fireEvent.click(within(panel).getByRole('button', { name: 'Add condition' }));
    const fields = within(panel).getAllByRole('combobox', { name: 'Field' });
    fireEvent.change(fields[fields.length - 1]!, { target: { value: field } });
    const values = within(panel).getAllByRole('combobox');
    fireEvent.change(values[values.length - 1]!, { target: { value } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Apply' }));
  };
  const saveButton = () => screen.queryByRole('button', { name: /^Save filter/ });

  it('keeps no sort that the list hides on all dates', async () => {
    mount();
    await within(await loaded()).findByText('Sale');
    fireEvent.click(screen.getByRole('button', { name: /^Sort/ }));
    fireEvent.click(await screen.findByRole('radio', { name: 'Amount' }));
    await waitFor(() => expect(lastParams()).toMatchObject({ sort: 'amount' }));
    removeChip(DATE_CHIP);
    await filterBy('side', 'credit');
    await waitFor(() => expect(lastParams()).toEqual({ side: 'credit', limit: '25' }));
    fireEvent.click(saveButton()!);
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Credits' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save filter' }));
    const posted = () =>
      call.mock.calls.find((entry) => entry[0] === 'POST' && entry[1].startsWith('lists/'));
    await waitFor(() => expect(posted()).toBeTruthy());
    expect(JSON.stringify(posted())).toContain('"side":"credit"');
    expect(JSON.stringify(posted())).not.toContain('amount');
  });

  it('is not offered for a kind that only the seller or the dates bound', async () => {
    mount();
    await within(await loaded()).findByText('Sale');
    await filterBy('kind', 'sale');
    await waitFor(() => expect(lastParams()).toMatchObject({ kind: 'sale', ...LAST_30 }));
    expect(saveButton()).toBeTruthy();
    removeChip(DATE_CHIP);
    expect(await screen.findByText('Choose dates, one seller or one order')).toBeTruthy();
    expect(saveButton()).toBeNull();
    cleanup();
    mount({ sellerId: SELLER });
    await within(await loaded()).findByText('Sale');
    await filterBy('kind', 'sale');
    await waitFor(() => expect(lastParams()).toMatchObject({ kind: 'sale', sellerId: SELLER }));
    expect(saveButton()).toBeNull();
  });
});

describe('the queries of the Ledger page', () => {
  const context: MarketQueryContext = {
    paging: 'pages',
    zone: 'Australia/Brisbane',
    currency: 'AUD',
    now: NOW,
    canSeeOrders: true,
  };
  const all = { ...DEFAULT_QUERY, filters: {} };
  const params = (text: string) => Object.fromEntries(new URLSearchParams(text));

  it('sends amounts in minor units of the currency, and none before it is known', () => {
    const query = { ...DEFAULT_QUERY, filters: { recorded: 'today', minAmount: '100' } } as const;
    expect(params(queryString(query, context))['minAmount']).toBe('10000');
    expect(params(queryString(query, { ...context, currency: 'JPY' }))['minAmount']).toBe('100');
    expect(params(queryString(query, { ...context, currency: null }))).not.toHaveProperty(
      'minAmount',
    );
  });

  it('keeps dates the admin chose when a reference is searched', () => {
    const chosen = { ...DEFAULT_QUERY, filters: { recorded: 'today' } } as const;
    expect(withSearchText(chosen, REFERENCE, true).filters).toEqual({ recorded: 'today' });
    expect(withSearchText(DEFAULT_QUERY, REFERENCE, true).filters).toEqual({});
    // Without the key to see orders the same text is a store name.
    expect(withSearchText(DEFAULT_QUERY, REFERENCE, false).filters).toEqual(DEFAULT_QUERY.filters);
  });

  it('brings the last 30 days back when a store name follows an order', () => {
    const order = withSearchText(DEFAULT_QUERY, REFERENCE, true);
    expect(withSearchText(order, 'Cedar', true).filters).toEqual(DEFAULT_QUERY.filters);
    // Dates the admin removed, and one seller, stay as they are.
    expect(withSearchText(all, 'Cedar', true).filters).toEqual({});
    expect(withSearchText({ ...order, sellerId: SELLER }, 'Cedar', true).filters).toEqual({});
  });

  it('exports ticked rows by id, or the matching rows in the order on screen', () => {
    const base = { context, format: 'csv', columns: ['reward', 'entry'] as const };
    const ids = [uuid(1), uuid(2)];
    expect(
      params(
        exportParams({
          ...base,
          query: DEFAULT_QUERY,
          selection: { ids, allMatching: false, total: null },
        }),
      ),
    ).toEqual({ ids: ids.join(','), format: 'csv', columns: 'reward,entry-id' });
    const selection = { ids: [], allMatching: true, total: null };
    const sorted = { sort: 'amount', direction: 'asc' } as const;
    expect(
      params(exportParams({ ...base, query: { ...DEFAULT_QUERY, ...sorted }, selection })),
    ).toMatchObject({ ...LAST_30, ...sorted });
    // All dates have one order: the sort chosen before is not sent.
    expect(params(exportParams({ ...base, query: { ...all, ...sorted }, selection }))).toEqual({
      sort: 'recorded',
      direction: 'desc',
      format: 'csv',
      columns: 'reward,entry-id',
    });
  });
});
