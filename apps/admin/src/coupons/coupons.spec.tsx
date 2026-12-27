// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/coupons',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import type { AdminOrderPage, AdminOrderRow } from '../orders/types.ts';
import { BulkCancelDialog } from './cancel-coupon.tsx';
import { CouponsView, type CouponGates } from './coupons-view.tsx';
import { CustomerCouponsCard } from './customer-coupons-card.tsx';
import {
  APOLOGY_APPROVE,
  APOLOGY_GIVE,
  approvesOf,
  GIFT_APPROVE,
  givesOf,
  type Coupon,
  type CouponRow,
  type PendingApology,
  type PendingGift,
} from './types.ts';

/** The orders list as the API names it: its rows are `orders`, not `items`. */
type OrdersAnswer = Record<keyof Pick<AdminOrderPage, 'orders'>, readonly Partial<AdminOrderRow>[]>;

const call = vi.mocked(callApi);
const id = (n: string) => `0190a000-0000-7000-8000-0000000000${n}`;
const CUSTOMER = id('c1');
const ORDER = id('d1');
const ENDS = '2030-01-24T00:00:00Z';

const row = (n: string, patch: Partial<CouponRow> = {}): CouponRow => ({
  id: id(n),
  kind: 'CODE',
  promotionId: id('90'),
  name: 'Spring 15% off',
  code: 'SPRING15',
  status: 'ACTIVE',
  testMode: false,
  reward: { kind: 'PERCENT', bps: 1500, amountMinor: null },
  currency: 'AUD',
  uses: 312,
  maxUses: 1000,
  codes: null,
  groupId: null,
  personal: null,
  endsAt: ENDS,
  createdAt: '2026-10-28T00:00:00Z',
  costMinor: '168000',
  ...patch,
});
const personal = (n: string, name: string, state: 'ready' | 'used' = 'ready') =>
  row(n, {
    kind: 'PERSONAL',
    name,
    code: null,
    testMode: true,
    status: state === 'used' ? 'USED_UP' : 'ACTIVE',
    reward: { kind: 'FIXED', bps: null, amountMinor: '1500' },
    uses: state === 'used' ? 1 : 0,
    maxUses: 1,
    costMinor: '0',
    personal: {
      customerAccountId: CUSTOMER,
      source: 'APOLOGY',
      state,
      apologyReason: 'LATE_DELIVERY',
    },
  });
const ROWS = [
  row('a1'),
  row('a2', {
    kind: 'CODES',
    name: 'Family card',
    code: null,
    uses: 186,
    codes: { codes: 200, minUsesPerCode: 5, maxUsesPerCode: 5 },
  }),
  row('a3', {
    kind: 'GROUP',
    name: 'Staff',
    code: 'STAFF10',
    uses: 41,
    maxUses: null,
    groupId: id('b1'),
    endsAt: null,
  }),
  personal('a4', 'Late delivery'),
  personal('a5', 'Old sorry', 'used'),
];
const PENDING: PendingApology = {
  id: id('e1'),
  overLimit: 'ORDER',
  customerAccountId: CUSTOMER,
  orderId: ORDER,
  amountMinor: '2500',
  currency: 'AUD',
  reason: 'WRONG_ITEM',
  note: 'Lamb instead of beef',
  requestedAt: '2026-12-24T00:00:00Z',
  promotionName: 'Sorry',
  requestedByName: 'Maryam',
  isOwnRequest: false,
};
const PENDING_GIFT: PendingGift = {
  id: id('e5'),
  overLimit: 'CUSTOMER',
  customerAccountId: CUSTOMER,
  valueMinor: '6000',
  maxUses: 3,
  endsAt: '2027-01-24T00:00:00Z',
  currency: 'AUD',
  note: 'Prize of the spring draw',
  requestedAt: '2026-12-24T00:00:00Z',
  promotionName: 'Welcome back',
  requestedByName: 'Maryam',
  isOwnRequest: false,
};
const OPTIONS = {
  currency: 'AUD',
  timeZone: 'Australia/Brisbane',
  testModeOnly: false,
  promotions: [
    {
      id: id('91'),
      name: 'Sorry',
      reward: { kind: 'FIXED', bps: null, amountMinor: '3000' },
      perUseMinor: '3000',
      currency: 'AUD',
      endsAt: ENDS,
      testMode: false,
    },
  ],
};
/** Roomy, for the tests that are not about the limits of a gift. */
const GIFTS = {
  ...OPTIONS,
  perCustomerMonthlyMinor: '100000',
  monthlyMinor: '200000',
  usedInMonthMinor: '0',
};
const LIMITS = {
  ...OPTIONS,
  perOrderMinor: '2000',
  monthlyMinor: '20000',
  usedInMonthMinor: '19000',
};

const ok = (body: unknown) => ({ ok: true as const, status: 200, body });
const no = (status: number, code: string, details?: object) => ({
  ok: false as const,
  failure: { status, code, ...(details === undefined ? {} : { details }) },
});
type Answer = ReturnType<typeof ok> | ReturnType<typeof no>;
const reply = {
  rows: ROWS as readonly CouponRow[],
  coupons: [] as readonly Coupon[],
  pending: [] as readonly PendingApology[],
  pendingGifts: [] as readonly PendingGift[],
  testModeOnly: false,
  options: GIFTS as object,
  limits: LIMITS as object,
  command: (() => ok({})) as (path: string, body: unknown) => Answer,
};
const commands = () =>
  call.mock.calls.filter(([method, path]) => method !== 'GET' && !path.startsWith('customers/'));
const reads = (part: string) =>
  call.mock.calls.filter(([, path]) => path.includes(part)).map(([, path]) => path);

const wrap = (node: React.ReactNode) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="UTC">
      {node}
    </NextIntlClientProvider>,
  );
const GATES: CouponGates = {
  manager: true,
  gives: ['gift', 'apology'],
  approves: ['gift', 'apology'],
  customers: true,
  orders: true,
};
const page = (gates: Partial<CouponGates> = {}, customer: string | null = null) =>
  wrap(
    <CouponsView
      title="Coupons"
      gates={{ ...GATES, ...gates }}
      customer={customer}
      csrfToken="csrf-1"
      paging="pages"
      accountId="acc-1"
      marketId="AU"
      zone="Australia/Brisbane"
    />,
  );
const card = (gives: readonly ('gift' | 'apology')[] = ['gift', 'apology'], manager = true) =>
  wrap(
    <CustomerCouponsCard
      accountId={CUSTOMER}
      name="Amina"
      gives={gives}
      manager={manager}
      csrfToken="csrf-1"
      zone="Australia/Brisbane"
      onChanged={() => undefined}
    />,
  );
const pick = async (field: RegExp, option: RegExp) => {
  fireEvent.click(await screen.findByRole('combobox', { name: field }));
  fireEvent.click(await screen.findByRole('option', { name: option }));
};
const type = (label: RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
/** Sends the form: its button is on once the options are read. */
const submit = async (name: string) => {
  await waitFor(() =>
    expect(screen.getByRole<HTMLButtonElement>('button', { name }).disabled).toBe(false),
  );
  fireEvent.click(screen.getByRole('button', { name }));
};
const lineOf = (name: string) => screen.getByRole('link', { name }).closest('tr')!;

beforeEach(() => {
  call.mockReset();
  router.push.mockReset();
  window.localStorage.clear();
  Object.assign(reply, {
    rows: ROWS,
    coupons: [],
    pending: [],
    pendingGifts: [],
    testModeOnly: false,
    options: GIFTS,
    limits: LIMITS,
    command: () => ok({}),
  });
  call.mockImplementation((method, path, body) => {
    const answer = ((): Answer => {
      if (path === 'customers/admin/groups') {
        return ok({ items: [{ groupId: id('b1'), name: 'Staff group' }] });
      }
      if (path === 'customers/admin/list') {
        return ok({
          items: [{ accountId: CUSTOMER, email: 'a@example.test', displayName: 'Amina' }],
        });
      }
      if (method !== 'GET') return reply.command(path, body);
      if (path.startsWith('lists/')) return ok({ items: [] });
      if (path.endsWith('coupon-options')) return ok(reply.options);
      if (path.endsWith('apology-coupons/options')) return ok(reply.limits);
      if (path.endsWith('/pending')) {
        const items = path.includes('gift') ? reply.pendingGifts : reply.pending;
        return ok({ items, total: items.length });
      }
      if (path.startsWith('ordering/')) {
        return ok({
          orders: [
            {
              orderId: ORDER,
              reference: 'MP-7K3D-9QXA',
              createdAt: '2026-12-20T00:00:00Z',
              total: { amount: '8000', currency: 'AUD' },
            },
          ],
        } satisfies OrdersAnswer);
      }
      if (path.includes('/customers/')) return ok({ items: reply.coupons, next: null });
      if (path.includes('/counts')) {
        return ok({ counts: { all: 5, active: 4 }, testModeOnly: reply.testModeOnly });
      }
      return ok({
        items: reply.rows,
        total: reply.rows.length,
        page: 1,
        pageSize: 25,
        paging: 'pages',
        hasNext: false,
      });
    })();
    return Promise.resolve(answer as never);
  });
  // jsdom has no media queries: a wide screen.
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  // jsdom has no modal dialogs.
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.open = false;
  };
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the Coupons list', () => {
  it('says of each row what it is, who can use it, how often and what it cost', async () => {
    page();
    await screen.findByRole('link', { name: 'Family card' });
    await waitFor(() => expect(lineOf('Staff').textContent).toContain('Group: Staff group'));
    const words = (name: string) => lineOf(name).textContent;
    expect(words('Spring 15% off')).toContain('SPRING15 · 15% off');
    for (const text of ['Public code', 'Anyone', '312 of 1,000', '$1,680.00']) {
      expect(words('Spring 15% off')).toContain(text);
    }
    expect(words('Family card')).toContain('200 codes, 5 uses each');
    expect(words('Family card')).toContain('Code holders');
    expect(words('Staff')).toContain('41, no limit');
    expect(words('Staff')).toContain('No end');
    expect(words('Late delivery')).toContain('$15.00 off');
    expect(words('Late delivery')).toContain('Personal: Apology');
    expect(words('Late delivery')).toContain('Test');
    expect(
      within(lineOf('Late delivery'))
        .getByRole('link', { name: '1 customer' })
        .getAttribute('href'),
    ).toBe(`/customers/${CUSTOMER}`);
  });

  it('shows a viewer no cost, no command, no button and never asks for the coupons that wait', async () => {
    page({ manager: false, gives: [], approves: [], customers: false, orders: false });
    expect(await screen.findByText('Family card')).toBeTruthy();
    const heads = screen.getAllByRole('columnheader').map((cell) => cell.textContent);
    expect(heads).not.toContain('Cost so far');
    expect(heads).not.toContain('Actions');
    expect(screen.queryByRole('button', { name: 'New coupons' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Give to a customer' })).toBeNull();
    expect(screen.queryByRole('link', { name: '1 customer' })).toBeNull();
    expect(reads('pending')).toEqual([]);
    expect(reads('customers/admin/groups')).toEqual([]);
  });

  it('keeps the list, its counts and its tabs to one customer when the address names one', async () => {
    page({}, CUSTOMER);
    await screen.findByText('These are the coupons of one customer.');
    fireEvent.click((await screen.findAllByRole('button', { name: /^Active/ }))[0]!);
    await waitFor(() => expect(reads('coupons/list?').at(-1)).toContain('view=active'));
    for (const path of [...reads('coupons/list?'), ...reads('/counts')]) {
      expect(path).toContain(`customer=${CUSTOMER}`);
    }
  });

  it('says that coupons work in test orders only while the tax ruling is open', async () => {
    reply.testModeOnly = true;
    page();
    expect(await screen.findByText(/^We are waiting for a tax ruling/)).toBeTruthy();
  });

  it('cancels one coupon after a dialog that names it, and only an open one', async () => {
    page();
    fireEvent.click(await screen.findByRole('button', { name: 'Actions for Old sorry' }));
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      'Open promotion',
      'Open customer',
    ]);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    fireEvent.click(await screen.findByRole('button', { name: 'Actions for Late delivery' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Cancel coupon…' }));
    const dialog = await screen.findByRole('dialog', {
      name: 'Cancel this coupon of “Late delivery”?',
    });
    expect(dialog.textContent).toContain('$15.00 off · Apology, given');
    expect(commands()).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel coupon' }));
    await waitFor(() =>
      expect(commands()).toEqual([
        ['POST', `promotions/admin/coupons/${id('a4')}/cancel`, {}, 'csrf-1'],
      ]),
    );
  });

  it('cancels the ticked open coupons one by one, leaves out the rest and names a failure', async () => {
    reply.rows = [...ROWS, personal('a6', 'Gift')];
    reply.command = (path) =>
      path.includes(id('a6')) ? no(503, 'promotions.unavailable') : ok({});
    page();
    for (const name of ['Late delivery', 'Gift', 'Family card']) {
      fireEvent.click(await screen.findByRole('checkbox', { name: `Select ${name}` }));
    }
    fireEvent.click(screen.getByRole('button', { name: 'Bulk action' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Cancel coupons…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Cancel 2 coupons?' });
    expect(dialog.textContent).toContain('1 ticked row is left out');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel coupons' }));
    expect((await within(dialog).findByText(/1 coupon was cancelled\./)).textContent).toContain(
      '1 could not be cancelled',
    );
    expect(within(dialog).getByRole('listitem').textContent).toMatch(/^Gift · .+, given /);
    expect(commands()).toHaveLength(2);
  });
});

describe('cancelling ticked coupons', () => {
  it('says that ticks on other pages are left alone, also when nothing here can be cancelled', () => {
    const none = { coupons: [], leftOut: 1, elsewhere: 2, csrfToken: 'csrf-1' };
    render(
      <NextIntlClientProvider locale="en-AU" timeZone="UTC" messages={messages}>
        <BulkCancelDialog {...none} onClose={vi.fn()} onFinished={vi.fn()} />
      </NextIntlClientProvider>,
    );
    const text = screen.getByRole('dialog', { name: 'Nothing to cancel' }).textContent;
    expect(text).toContain('None of the rows ticked on this page');
    expect(text).toContain('2 rows ticked on other pages are not cancelled here');
  });
});

describe('giving a coupon', () => {
  it('gives a gift to a customer found by name, and keeps the key when the answer was lost', async () => {
    reply.command = () => no(0, 'network');
    page({ gives: ['gift'] });
    fireEvent.click(await screen.findByRole('button', { name: 'Give to a customer' }));
    await submit('Give coupon');
    expect(await screen.findByText('Choose a customer.')).toBeTruthy();
    expect(screen.getByText('Choose a promotion.')).toBeTruthy();
    expect(commands()).toHaveLength(0);

    // Said once: whoever goes on typing is not taken back to the message.
    const uses = screen.getByLabelText(/^Number of orders/);
    uses.focus();
    type(/^Number of orders/, '3');
    expect(document.activeElement).toBe(uses);

    await pick(/^Customer/, /Amina/);
    await pick(/^Promotion/, /Sorry/);
    type(/^A smaller amount/, '31');
    await submit('Give coupon');
    expect(await screen.findByText('At most $30.00, the amount of the promotion.')).toBeTruthy();
    type(/^A smaller amount/, '12.50');
    type(/^Number of orders/, '2');
    type(/^Ends/, '2029-12-31T18:00');
    await submit('Give coupon');
    expect(await screen.findByText(/^The connection failed/)).toBeTruthy();
    reply.command = () => ok({ id: id('f1') });
    await submit('Give coupon');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    const [first, second] = commands();
    expect(first).toEqual([
      'POST',
      `promotions/admin/promotions/${id('91')}/coupons`,
      {
        customerAccountId: CUSTOMER,
        maxUses: 2,
        amountMinor: '1250',
        endsAt: '2029-12-31T08:00:00.000Z',
        issueKey: expect.stringMatching(/^adm-/) as string,
      },
      'csrf-1',
    ]);
    expect(second?.[2]).toEqual(first?.[2]);
  });

  it('finds an order by a part of its number, and asks the API only for a whole one', async () => {
    card();
    fireEvent.click(await screen.findByRole('button', { name: 'Give an apology coupon' }));
    fireEvent.click(await screen.findByRole('combobox', { name: /^Order/ }));
    await screen.findByRole('option', { name: /MP-7K3D-9QXA/ });
    const search = async (text: string) => {
      const before = reads('ordering/').length;
      fireEvent.change(screen.getByRole('combobox', { name: 'Search' }), {
        target: { value: text },
      });
      await waitFor(() => expect(reads('ordering/').length).toBe(before + 1));
      return reads('ordering/').at(-1);
    };
    expect(await search('7k3d')).not.toContain('q=');
    expect(await screen.findByRole('option', { name: /MP-7K3D-9QXA/ })).toBeTruthy();
    expect(await search('mp-7k3d-9')).not.toContain('q=');
    expect(await screen.findByRole('option', { name: /MP-7K3D-9QXA/ })).toBeTruthy();
    expect(await search('MP7K3D9Q')).not.toContain('q=');
    expect(await screen.findByRole('option', { name: /MP-7K3D-9QXA/ })).toBeTruthy();
    expect(await search('ZZZZ')).not.toContain('q=');
    await waitFor(() => expect(screen.queryByRole('option', { name: /MP-/ })).toBeNull());
    expect(await search('7k3d 9qxa')).toContain('q=7k3d+9qxa');
    expect(await screen.findByRole('option', { name: /MP-7K3D-9QXA/ })).toBeTruthy();
  });

  it('gives an apology for a paid order and says beforehand that it needs a second admin', async () => {
    reply.command = () => ok({ status: 'PENDING', coupon: null });
    card();
    fireEvent.click(await screen.findByRole('button', { name: 'Give an apology coupon' }));
    await pick(/^Order/, /MP-7K3D-9QXA/);
    expect(reads('ordering/')[0]).toContain(`accountId=${CUSTOMER}&paymentState=captured`);
    await pick(/^Promotion/, /Sorry/);
    const amount = /^Amount \(AUD\)/;
    type(amount, '10');
    expect(await screen.findByText(/^Within your limits/)).toBeTruthy();
    type(amount, '10.01');
    expect(await screen.findByText(/^Above your limit for this month/)).toBeTruthy();
    type(amount, '20.01');
    expect(await screen.findByText(/^Above the limit for one order/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/^What went wrong/), { target: { value: 'OTHER' } });
    await submit('Send for approval');
    expect(await screen.findByText('Say what went wrong.')).toBeTruthy();
    type(/^Note/, ' Box was open ');
    await submit('Send for approval');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(commands()).toEqual([
      [
        'POST',
        'promotions/admin/apology-coupons',
        {
          customerAccountId: CUSTOMER,
          orderId: ORDER,
          promotionId: id('91'),
          amountMinor: '2001',
          reason: 'OTHER',
          note: 'Box was open',
          issueKey: expect.stringMatching(/^adm-/) as string,
        },
        'csrf-1',
      ],
    ]);
  });

  it('says beforehand that a gift above a limit needs a second admin, and asks what it is for', async () => {
    reply.options = {
      ...GIFTS,
      perCustomerMonthlyMinor: '4000',
      monthlyMinor: '20000',
      usedInMonthMinor: '18000',
    };
    reply.command = () => ok({ status: 'PENDING', coupon: null });
    card(['gift']);
    fireEvent.click(await screen.findByRole('button', { name: 'Give a coupon' }));
    await pick(/^Promotion/, /Sorry/);
    // The whole amount of the promotion, for one order.
    expect(await screen.findByText(/^Above your limit for this month/)).toBeTruthy();
    expect(screen.getByText(/^This coupon can cost up to \$30\.00\./)).toBeTruthy();
    type(/^A smaller amount/, '20');
    expect(await screen.findByText(/^The customer gets the coupon at once/)).toBeTruthy();
    // Every order counts.
    type(/^Number of orders/, '3');
    expect(await screen.findByText(/^Above the monthly limit for one customer/)).toBeTruthy();
    expect(screen.getByText(/^This coupon can cost up to \$60\.00\./)).toBeTruthy();
    await submit('Send for approval');
    expect(await screen.findByText(/^Say what it is for\./)).toBeTruthy();
    expect(commands()).toHaveLength(0);
    type(/^Note/, ' Prize ');
    await submit('Send for approval');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(commands()[0]?.[2]).toMatchObject({ amountMinor: '2000', maxUses: 3, note: 'Prize' });
  });

  it('asks for the note when only the API knows that the gift is above a limit', async () => {
    reply.command = () =>
      no(400, 'validation.failed', { fields: [{ path: 'note', code: 'required' }] });
    card(['gift']);
    fireEvent.click(await screen.findByRole('button', { name: 'Give a coupon' }));
    await pick(/^Promotion/, /Sorry/);
    await submit('Give coupon');
    expect(await screen.findByText(/^Say what it is for\./)).toBeTruthy();
    expect(screen.getByText(/^Above a limit, counting what was given earlier/)).toBeTruthy();
    // The note does not take it back; another amount is another question.
    type(/^Note/, 'Prize');
    expect(screen.getByRole('button', { name: 'Send for approval' })).toBeTruthy();
    type(/^A smaller amount/, '5');
    expect(await screen.findByText(/^The customer gets the coupon at once/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Give coupon' })).toBeTruthy();
  });

  it.each([
    [
      'promotions.tax-ruling-pending',
      /^Coupons for real orders cannot be given until the GST ruling/,
    ],
    ['promotions.own-account', /^This is your own customer account/],
  ])('says in plain words why %s refuses it', async (code, words) => {
    reply.command = () => no(409, code);
    card(['gift']);
    fireEvent.click(await screen.findByRole('button', { name: 'Give a coupon' }));
    await pick(/^Promotion/, /Sorry/);
    await submit('Give coupon');
    expect(await screen.findByText(words)).toBeTruthy();
    // A named refusal gave nothing, so the next try is a new request.
    await submit('Give coupon');
    await waitFor(() => expect(commands()).toHaveLength(2));
    const [first, second] = commands().map(([, , body]) => (body as { issueKey: string }).issueKey);
    expect(second).not.toBe(first);
  });

  it('puts a refusal of the API on its field', async () => {
    reply.command = () =>
      no(400, 'validation.failed', { fields: [{ path: 'endsAt', code: 'after-promotion' }] });
    card(['gift']);
    fireEvent.click(await screen.findByRole('button', { name: 'Give a coupon' }));
    await pick(/^Promotion/, /Sorry/);
    await submit('Give coupon');
    expect(await screen.findByText(/^The promotion ends before this/)).toBeTruthy();
  });

  it('says what is missing when no promotion can give a coupon', async () => {
    reply.options = { ...GIFTS, testModeOnly: true, promotions: [] };
    card(['gift']);
    fireEvent.click(await screen.findByRole('button', { name: 'Give a coupon' }));
    expect(await screen.findByText(/under New coupons, in test mode/)).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Give coupon' }).disabled).toBe(
      true,
    );
  });

  it('offers a gift to a manager, and an apology only with the orders', () => {
    expect(givesOf(new Set(['promotions.promotion.manage']))).toEqual(['gift']);
    expect(givesOf(new Set([APOLOGY_GIVE]))).toEqual([]);
    expect(givesOf(new Set([APOLOGY_GIVE, 'ordering.order.view']))).toEqual(['apology']);
    expect(approvesOf(new Set([GIFT_APPROVE]))).toEqual(['gift']);
    expect(approvesOf(new Set([APOLOGY_APPROVE]))).toEqual(['apology']);
  });
});

describe('apologies that wait for a second admin', () => {
  it('approves one after a question, and leaves the admin’s own to somebody else', async () => {
    reply.pending = [
      PENDING,
      { ...PENDING, id: id('e2'), amountMinor: '4000', isOwnRequest: true },
    ];
    page();
    expect(
      await screen.findByRole('heading', { name: '2 apology coupons wait for a second admin' }),
    ).toBeTruthy();
    expect(screen.getAllByText('Lamb instead of beef')).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: /^Approve/ })).toHaveLength(1);
    expect(screen.getByText('Another admin decides')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Approve \$25\.00/ }));
    const dialog = await screen.findByRole('dialog', {
      name: 'Approve an apology coupon of $25.00?',
    });
    expect(dialog.textContent).toMatch(/For order .+, asked by .+Note: Lamb instead of beef/);
    expect(commands()).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Approve' }));
    await waitFor(() =>
      expect(commands()).toEqual([
        ['POST', `promotions/admin/apology-coupons/${id('e1')}/approve`, {}, 'csrf-1'],
      ]),
    );
  });

  it.each([
    ['promotions.approver-not-settled', /^Only a Platform Administrator who has had this role/],
    ['promotions.requester-not-settled', /^The admin who asked for this has had their role/],
  ])('says why nobody can approve it yet: %s', async (refused, words) => {
    reply.pending = [PENDING];
    reply.command = () => no(409, refused);
    page();
    fireEvent.click(await screen.findByRole('button', { name: /^Approve \$25\.00/ }));
    const dialog = await screen.findByRole('dialog', { name: /^Approve/ });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Approve' }));
    expect(await within(dialog).findByText(words)).toBeTruthy();
  });

  it('asks why before it declines, and says when another admin was first', async () => {
    reply.pending = [PENDING];
    reply.command = () => no(409, 'promotions.apology-decided');
    page();
    fireEvent.click(await screen.findByRole('button', { name: /^Decline \$25\.00/ }));
    const dialog = await screen.findByRole('dialog', { name: /^Decline/ });
    const decline = within(dialog).getByRole('button', { name: 'Decline' });
    fireEvent.click(decline);
    expect(await within(dialog).findByText('Choose a reason.')).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText('Why are you declining?'), {
      target: { value: 'DUPLICATE' },
    });
    fireEvent.click(decline);
    expect(
      await within(dialog).findByText(/^Another admin has already decided on this/),
    ).toBeTruthy();
    expect(commands()[0]?.[2]).toEqual({ reason: 'DUPLICATE' });
    const before = reads('pending').length;
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(reads('pending').length).toBeGreaterThan(before));
  });
});

describe('gifts that wait for a second admin', () => {
  it('shows what each is worth, for whom and why, and declines one with a reason', async () => {
    reply.pendingGifts = [
      PENDING_GIFT,
      { ...PENDING_GIFT, id: id('e6'), customerAccountId: null, isOwnRequest: true },
    ];
    page({ approves: ['gift'] });
    expect(
      await screen.findByRole('heading', { name: '2 gift coupons wait for a second admin' }),
    ).toBeTruthy();
    expect(reads('pending')).toEqual(['promotions/admin/gift-coupons/pending']);
    expect(screen.getAllByText('Prize of the spring draw')).toHaveLength(2);
    expect(screen.getAllByText('in all, for 3 orders')).toHaveLength(2);
    expect(screen.getAllByText('Monthly limit for one customer')).toHaveLength(2);
    expect(
      screen.getByRole('link', { name: /^Customer of \$60\.00 from/ }).getAttribute('href'),
    ).toBe(`/customers/${CUSTOMER}`);
    expect(screen.getByText('One customer')).toBeTruthy();
    fireEvent.click(
      screen.getByRole('button', { name: 'Decline $60.00 from Welcome back, asked by Maryam' }),
    );
    const dialog = await screen.findByRole('dialog', {
      name: 'Decline a gift coupon of up to $60.00 in all?',
    });
    expect(dialog.textContent).toContain('From the promotion Welcome back, for 3 orders');
    expect(dialog.textContent).toContain('Limit passed: Monthly limit for one customer');
    expect(dialog.textContent).toMatch(/The coupon ends .*24/);
    fireEvent.change(within(dialog).getByLabelText('Why are you declining?'), {
      target: { value: 'WRONG_CUSTOMER' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Decline' }));
    await waitFor(() =>
      expect(commands()).toEqual([
        [
          'POST',
          `promotions/admin/gift-coupons/${id('e5')}/decline`,
          { reason: 'WRONG_CUSTOMER' },
          'csrf-1',
        ],
      ]),
    );
  });

  it('offers no approval to an admin who may not see whose gift it is', async () => {
    reply.pendingGifts = [{ ...PENDING_GIFT, customerAccountId: null }];
    page({ approves: ['gift'], customers: false });
    expect(await screen.findByText(/^To approve a gift you need permission/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Approve/ })).toBeNull();
    expect(screen.getByRole('button', { name: /^Decline/ })).toBeTruthy();
  });
});

describe('the Coupons card of a customer', () => {
  const coupon: Coupon = {
    id: id('f1'),
    customerAccountId: CUSTOMER,
    promotionId: id('91'),
    promotionName: 'Sorry',
    source: 'APOLOGY',
    state: 'ready',
    reward: { kind: 'FIXED', bps: null, amountMinor: '1500' },
    currency: 'AUD',
    maxUses: 1,
    uses: 0,
    endsAt: null,
    testMode: true,
    grantedAt: '2026-12-24T00:00:00Z',
  };

  it('says of a free delivery made from points what it gives', async () => {
    reply.coupons = [
      {
        ...coupon,
        promotionName: 'Points rewards',
        source: 'POINTS',
        reward: { kind: 'FREE_DELIVERY', bps: null, amountMinor: null },
      },
    ];
    card([], true);
    expect(await screen.findByText('Free delivery')).toBeTruthy();
  });

  it('shows the newest coupons, and links to all of them when there are more', async () => {
    const used = ['f2', 'f3', 'f4', 'f5', 'f6'].map((n) => ({
      ...coupon,
      id: id(n),
      promotionName: `Old ${n}`,
      state: 'used' as const,
    }));
    reply.coupons = [coupon, ...used];
    card([], true);
    expect(await screen.findByText('Sorry')).toBeTruthy();
    expect(screen.queryByText('Old f6')).toBeNull();
    expect(screen.getAllByRole('button', { name: /^Cancel the coupon/ })).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'View all coupons' }).getAttribute('href')).toBe(
      `/coupons?customer=${CUSTOMER}`,
    );
  });

  it('is not there for an admin the API refuses', async () => {
    call.mockImplementation(() => Promise.resolve(no(403, 'access.denied') as never));
    const { container } = card();
    await waitFor(() => expect(container.textContent).toBe(''));
  });
});
