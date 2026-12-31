// @vitest-environment jsdom
import { Toaster } from '@mondapac/ui';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { GuardedCallContext } from '../step-up/step-up.tsx';
import { exportParams } from './held-money-export.tsx';
import { HeldMoneyList } from './held-money-list.tsx';
import { queryString, tooShort } from './held-money-query.ts';
import { payloadOf, queryOf } from './held-money-saved.ts';
import {
  DEFAULT_QUERY,
  defaultDirection,
  filtersOf,
  type HeldPage,
  type HeldRow,
} from './held-money-types.ts';

// The Held money super list (accounting PR 2.2): what each reason asks of the admin, the total and
// the counts, both List paging modes, the row actions (Release, Remind) and what a link opens.

const call = vi.mocked(callApi);
const guarded = vi.fn();
const LIST = 'commission-payouts/admin/held-money';
const SELLER = '0190a000-0000-7000-8000-000000000001';
const HOLD = '0190a000-0000-7000-8000-0000000000a1';
const DISPUTE = '0190a000-0000-7000-8000-0000000000d1';
const ORDER = '0190a000-0000-7000-8000-0000000000e1';
const STORE = 'Cedar Lane';
const aud = (amountMinor: string) => ({ amountMinor, currency: 'AUD' });

const row = (over: Partial<HeldRow> = {}): HeldRow => ({
  key: `seller:${SELLER}`,
  kind: 'blocked',
  sellerId: SELLER,
  storeName: STORE,
  sellerOrderId: null,
  order: null,
  reason: 'account-not-ready',
  amount: aud('123450'),
  since: '2026-12-01T01:00:00.000Z',
  alsoStopped: false,
  holdId: null,
  origin: null,
  disputeId: null,
  minimum: null,
  account: { state: 'remindable', coolingOffUntil: null },
  actions: [],
  ...over,
});
const held = (over: Partial<HeldRow> = {}) =>
  row({
    key: `hold:${HOLD}`,
    kind: 'held',
    holdId: HOLD,
    origin: 'admin',
    reason: 'admin-review',
    account: null,
    actions: ['release'],
    ...over,
  });
const pageOf = (items: HeldRow[], over: Partial<HeldPage> = {}): HeldPage => ({
  items,
  counts: { all: 7, held: 4, blocked: 3, 'over-14-days': 2 },
  totalAmount: aud('987600'),
  total: items.length,
  page: 1,
  pageSize: 25,
  paging: 'pages',
  hasNext: false,
  searchCapped: false,
  capped: false,
  ...over,
});
const refuse = (status: number, code: string, details: object = {}) =>
  Promise.resolve({ ok: false, failure: { status, code, details } } as never);

let answer: () => HeldPage | null;
let posted: (path: string) => Promise<never>;

function mount(
  props: Partial<Parameters<typeof HeldMoneyList>[0]> = {},
  access = { sellers: true, accounts: true, disputes: true },
) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <GuardedCallContext.Provider value={guarded}>
        <Toaster labels={{ region: 'Messages', close: 'Close' }} />
        <HeldMoneyList
          paging="pages"
          accountId="acc-1"
          marketId="AU"
          zone="Australia/Brisbane"
          csrfToken="csrf-1"
          canRemind
          access={access}
          {...props}
        />
      </GuardedCallContext.Provider>
    </NextIntlClientProvider>,
  );
}
const listUrls = () =>
  call.mock.calls.filter(([, path]) => path.startsWith(`${LIST}?`)).map(([, path]) => path);
const lastParams = () => Object.fromEntries(new URL(`http://x/${listUrls().at(-1)!}`).searchParams);
const openMenu = async () => {
  fireEvent.click(await screen.findByRole('button', { name: /^Actions for/ }));
  return (await screen.findAllByRole('menuitem')).map((item) => item.textContent);
};

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  answer = () => pageOf([row()]);
  posted = () => refuse(404, 'not-found');
  call.mockImplementation((method, path) => {
    if (method === 'POST') return posted(path);
    if (!path.startsWith(`${LIST}?`)) return refuse(404, 'not-found');
    const body = answer();
    return body === null
      ? refuse(503, 'commission-payouts.terms-unavailable')
      : Promise.resolve({ ok: true, status: 200, body } as never);
  });
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('the Held money list', () => {
  it('opens on the oldest money, with the counts and the total of every matching row', async () => {
    mount();
    expect(await screen.findByRole('link', { name: STORE })).toBeTruthy();
    expect(lastParams()).toEqual({
      sort: 'since',
      direction: 'asc',
      paging: 'pages',
      page: '1',
      pageSize: '25',
    });
    expect(screen.getByText('$9,876.00').closest('p')?.textContent).toBe('Money held: $9,876.00');
    expect(screen.getByText('Sorted by Since: Oldest first')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Over 14 days (2)' }));
    await waitFor(() => expect(lastParams()['view']).toBe('over-14-days'));
  });

  it('opens the view and the seller of a link, and forgets the seller when its chip goes', async () => {
    mount({ initialView: 'held', sellerId: SELLER });
    await screen.findByRole('link', { name: STORE });
    expect(lastParams()).toMatchObject({ view: 'held', sellerId: SELLER });
    fireEvent.click(screen.getByRole('button', { name: /Seller is Cedar Lane/ }));
    await waitFor(() => expect(lastParams()['sellerId']).toBeUndefined());
  });

  it.each<[string, HeldRow, string, string | null]>([
    ['a reminder helps', row(), 'Remind the seller', null],
    [
      'reminded',
      row({ account: { state: 'reminded-today', coolingOffUntil: null } }),
      'Reminded today',
      null,
    ],
    [
      'Stripe checks',
      row({ account: { state: 'in-review', coolingOffUntil: null } }),
      'Stripe is checking. Nothing to do now.',
      null,
    ],
    [
      'rejected',
      row({ account: { state: 'rejected', coolingOffUntil: null } }),
      'Open seller account',
      `/payout-accounts/${SELLER}`,
    ],
    [
      'ready since the last run',
      row({ account: { state: 'ready', coolingOffUntil: null } }),
      'Ready now. Waits for the next payout run.',
      null,
    ],
    [
      'the account cannot be read',
      row({ account: null }),
      'Open seller account',
      `/payout-accounts/${SELLER}`,
    ],
    [
      'below the minimum',
      row({ reason: 'below-minimum', amount: aud('4000'), minimum: aud('5000'), account: null }),
      'Nothing to do. Paid when it reaches $50.00.',
      null,
    ],
    [
      'above the minimum by now',
      row({ reason: 'below-minimum', amount: aud('5000'), minimum: aud('5000'), account: null }),
      'Ready now. Waits for the next payout run.',
      null,
    ],
    [
      'the owner has no second step',
      row({ reason: 'second-factor-required', account: null }),
      'The store owner must turn on two-step sign-in.',
      null,
    ],
    [
      'a change of the payout account was reported',
      row({ reason: 'account-under-review', account: null }),
      'A change was reported as not theirs.',
      null,
    ],
    [
      'the register has not confirmed the business number',
      row({ reason: 'business-id-recheck', account: null }),
      'Waits for the business register.',
      null,
    ],
    [
      'no time zone',
      row({ reason: 'zone-missing', account: null }),
      'Open seller',
      `/sellers/${SELLER}`,
    ],
    [
      'a dispute',
      held({ reason: 'dispute', origin: 'system', disputeId: DISPUTE, actions: [] }),
      'Open dispute',
      `/disputes/${DISPUTE}`,
    ],
    [
      'a refund',
      held({
        reason: 'refund-pending',
        origin: 'system',
        sellerOrderId: ORDER,
        order: { orderId: ORDER, reference: 'MP-7K3D-9QXA-2' },
        actions: [],
      }),
      'Open order',
      `/orders/${ORDER}`,
    ],
    ['an admin review', held(), 'Review or release', null],
    [
      'a bank change the system holds',
      held({ reason: 'bank-change', origin: 'system', actions: [] }),
      'Nothing to do. Ends by itself.',
      null,
    ],
    [
      'a reason this panel does not know',
      held({ reason: 'new-one', actions: [] }),
      'Open seller',
      `/sellers/${SELLER}`,
    ],
  ])('says what to do: %s', async (_name, one, words, href) => {
    answer = () => pageOf([one]);
    mount();
    const cell = (await screen.findAllByText(words, { exact: false }))[0]!;
    if (href !== null) expect(cell.closest('a')?.getAttribute('href')).toBe(href);
  });

  it('names the end of a waiting period, and money another hold stops too', async () => {
    answer = () =>
      pageOf([
        row({
          reason: 'cooling-off',
          alsoStopped: true,
          account: { state: 'cooling-off', coolingOffUntil: '2026-12-28T02:00:00.000Z' },
        }),
      ]);
    mount();
    expect((await screen.findByText(/Nothing to do. Ends/)).textContent).toMatch(/28 Dec/);
    expect(screen.getByText('Also stopped by another hold')).toBeTruthy();
  });

  it('says that another row has the money of a hold with none', async () => {
    answer = () =>
      pageOf([held({ alsoStopped: true, amount: { amountMinor: '0', currency: 'AUD' } })]);
    mount();
    expect(await screen.findByText('Counted in another row')).toBeTruthy();
    expect(screen.queryByText('Also stopped by another hold')).toBeNull();
  });

  it('names no action this admin does not have', async () => {
    answer = () => pageOf([row(), held({ actions: [] })]);
    mount({ canRemind: false });
    expect(await screen.findByText('The seller must finish the account.')).toBeTruthy();
    expect(screen.getByText('Waits for an admin to release it.')).toBeTruthy();
  });

  it('shows no link to a page this admin cannot open', async () => {
    answer = () => pageOf([held({ reason: 'dispute', disputeId: DISPUTE, actions: [] })]);
    mount({}, { sellers: false, accounts: false, disputes: false });
    expect(await screen.findByText('Open dispute')).toBeTruthy();
    expect(within(screen.getByRole('table')).queryAllByRole('link')).toEqual([]);
  });

  it('keeps the rows when a later read fails, without their actions and the total', async () => {
    mount();
    await screen.findByRole('link', { name: STORE });
    answer = () => null;
    fireEvent.click(screen.getByRole('button', { name: 'Blocked (3)' }));
    expect(await screen.findByText('Held money could not be loaded.')).toBeTruthy();
    expect(screen.getByRole('link', { name: STORE })).toBeTruthy();
    expect(screen.queryByText(/Money held/)).toBeNull();
    expect(screen.queryByRole('button', { name: /^Actions for/ })).toBeNull();
  });

  it('says that nothing is held, and works without totals of pages', async () => {
    answer = () => pageOf([], { total: null, paging: 'prev-next' });
    mount({ paging: 'prev-next' });
    expect(await screen.findByText('No money is held.')).toBeTruthy();
    expect(screen.getByText('Every seller can be paid.')).toBeTruthy();
    expect(lastParams()['paging']).toBe('prev-next');
  });

  it('says when the list is not complete', async () => {
    answer = () => pageOf([row()], { capped: true });
    mount();
    expect(await screen.findByText(/are not complete/)).toBeTruthy();
  });
});

describe('the row actions', () => {
  it('reminds a seller once and reads the rows again', async () => {
    posted = () =>
      Promise.resolve({ ok: true, status: 200, body: { state: 'reminded-today' } } as never);
    mount();
    expect(await openMenu()).toEqual(['Remind seller', 'Open seller']);
    const before = listUrls().length;
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remind seller' }));
    expect(
      await screen.findByText(/^Reminder for .+ requested\. The store owner will get an email\.$/),
    ).toBeTruthy();
    expect(call).toHaveBeenCalledWith(
      'POST',
      `payments/admin/connected-accounts/${SELLER}/remind`,
      undefined,
      'csrf-1',
    );
    await waitFor(() => expect(listUrls().length).toBe(before + 1));
  });

  it('says why no reminder goes out', async () => {
    posted = () => refuse(409, 'payments.reminder.not-needed', { reason: 'in-review' });
    mount();
    await openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remind seller' }));
    expect(
      await screen.findByText('Stripe is checking this account. The seller has nothing to do now.'),
    ).toBeTruthy();
  });

  it('offers no reminder without the key, nor when there is nothing to remind of', async () => {
    mount({ canRemind: false });
    expect(await openMenu()).toEqual(['Open seller']);
    cleanup();
    answer = () => pageOf([row({ account: { state: 'in-review', coolingOffUntil: null } })]);
    mount();
    expect(await openMenu()).toEqual(['Open seller']);
  });

  it('releases a hold with a reason and the typed id, through the guarded call', async () => {
    answer = () => pageOf([held()]);
    guarded.mockResolvedValue({ ok: true, status: 200, body: {} });
    mount();
    expect(await openMenu()).toEqual(['Release hold…', 'Open seller']);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Release hold…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Release this payout hold?' });
    // Whose money and how much, in the words of the row, and what the release does.
    expect(
      within(dialog).getByText(/^Release the .+ hold on .+\? It holds \$/).textContent,
    ).toContain(STORE);
    expect(within(dialog).getByText('The money can be paid out once it is due.')).toBeTruthy();
    fireEvent.change(within(dialog).getByRole('combobox', { hidden: true }), {
      target: { value: 'review-complete' },
    });
    const box = within(dialog).getByRole('textbox');
    const label = within(dialog).getByText(/^Type the hold ID/).textContent;
    fireEvent.change(box, { target: { value: /ID (\S+) to/.exec(label)![1]! } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Release hold' }));
    expect(await screen.findByText('Hold released.')).toBeTruthy();
    expect(guarded).toHaveBeenCalledWith(
      'POST',
      `commission-payouts/admin/payout-holds/${HOLD}/release`,
      { reason: 'review-complete' },
      'csrf-1',
    );
  });

  it('says that the money stays held when another hold stops it too', async () => {
    answer = () =>
      pageOf([held({ alsoStopped: true, amount: { amountMinor: '0', currency: 'AUD' } })]);
    mount();
    await openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Release hold…' }));
    expect(
      await screen.findByText('Another hold also stops this money, so it stays held.'),
    ).toBeTruthy();
    expect(screen.getByText(/^Release the .+ hold on .+\?$/).textContent).toContain(STORE);
  });
});

describe('the query of the list', () => {
  const context = {
    paging: 'pages' as const,
    zone: 'Australia/Brisbane',
    now: new Date('2026-12-16T20:30:00.000Z'),
    currency: 'AUD',
  };
  it('sends amounts in minor units of the list currency, a yen having none', () => {
    const query = {
      ...DEFAULT_QUERY,
      q: ' Cedar\tLane ',
      filters: filtersOf({
        reason: 'dispute',
        scope: 'order',
        since: 'last-7-days',
        minAmount: '50',
        maxAmount: '7',
        x: '1',
      }),
    };
    const params = (currency: string | null) =>
      Object.fromEntries(new URLSearchParams(queryString(query, { ...context, currency })));
    expect(params('AUD')).toMatchObject({
      q: 'Cedar Lane',
      reason: 'dispute',
      scope: 'order',
      minAmount: '5000',
    });
    expect(params('AUD')['maxAmount']).toBeUndefined();
    expect(params('JPY')['minAmount']).toBe('50');
    expect(params(null)['minAmount']).toBeUndefined();
    expect(tooShort('a')).toBe(true);
    expect(tooShort('')).toBe(false);
  });

  it('exports the ticked rows by key alone, or everything that matches', () => {
    const base = {
      ...context,
      query: { ...DEFAULT_QUERY, view: 'held' as const, sellerId: SELLER },
      format: 'csv',
      columns: ['order' as const],
    };
    const ids = [`hold:${HOLD}`];
    const some = exportParams({ ...base, selection: { ids, allMatching: false, total: 4 } });
    expect(Object.fromEntries(new URLSearchParams(some))).toEqual({
      ids: ids[0],
      format: 'csv',
      columns: 'order',
    });
    const all = exportParams({ ...base, selection: { ids: [], allMatching: true, total: 4 } });
    expect(Object.fromEntries(new URLSearchParams(all))).toMatchObject({
      view: 'held',
      sellerId: SELLER,
      sort: 'since',
      direction: 'asc',
    });
  });

  it('saves the view, filters and sort, never the seller of a link', () => {
    const query = {
      ...DEFAULT_QUERY,
      view: 'blocked' as const,
      sellerId: SELLER,
      sort: 'amount' as const,
      direction: defaultDirection('amount'),
    };
    expect(payloadOf(query)).toEqual({ v: 1, view: 'blocked', sort: 'amount', direction: 'desc' });
    expect(queryOf(payloadOf(query))).toEqual({ ...query, sellerId: null });
    expect(payloadOf(DEFAULT_QUERY)).toEqual({ v: 1, view: 'all' });
  });
});
