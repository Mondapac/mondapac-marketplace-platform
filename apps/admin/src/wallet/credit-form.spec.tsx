// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { STEP_UP_CANCELLED } from '../step-up/step-up.tsx';
import type { IssueKeys } from './credit-form.tsx';
import { GiveCreditDialog, type CreditAsk } from './give-credit-dialog.tsx';
import type { AdminCredit, CustomerWallet } from './types.ts';

const call = vi.mocked(callApi);
const ID = '0190a000-0000-7000-8000-0000000000c1';
const ok = (body: unknown, status = 200) => ({ ok: true as const, status, body });
const refused = (status: number, code: string, details?: object) => ({
  ok: false as const,
  failure: { status, code, ...(details ? { details } : {}) },
});

// Two Market fixtures: AU with dollars (2 decimals) and a synthetic one with yen (0 decimals).
const AUD: CustomerWallet = {
  customerAccountId: ID,
  currency: 'AUD',
  marketStatus: 'active',
  accountStatus: 'active',
  available: '12050',
  availablePromo: '12050',
  availableRefund: '0',
  held: '0',
  balanceCap: '1000000',
  roomUnderCap: '987950',
  issueCap: '50000',
  dailyCap: '200000',
  usedToday: '0',
  settlementWaits: false,
};
const JPY: CustomerWallet = {
  ...AUD,
  currency: 'JPY',
  available: '1500',
  availablePromo: '1500',
  roomUnderCap: '98500',
  balanceCap: '100000',
  issueCap: '50000',
  dailyCap: '200000',
};
const FIXTURES = [
  { name: 'AU / AUD', wallet: AUD, typed: '25', minor: '2500', big: '5000.00', example: '25.00' },
  {
    name: 'synthetic / JPY',
    wallet: JPY,
    typed: '2500',
    minor: '2500',
    big: '50001',
    example: '25',
  },
] as const;

const credit = (over: Partial<AdminCredit> = {}): AdminCredit => ({
  id: '0190a000-0000-7000-8000-0000000000e1',
  customerAccountId: ID,
  amount: '2500',
  currency: 'AUD',
  reasonCode: 'goodwill',
  note: null,
  status: 'granted',
  approvalReason: null,
  requestedBy: 'a1',
  requestedAt: '2026-10-27T01:00:00.000Z',
  expiresAt: null,
  decidedBy: null,
  decidedAt: null,
  decisionReason: null,
  journalId: null,
  ...over,
});

const closed = vi.fn();
const issued = vi.fn();
const showPending = vi.fn();
interface Options {
  readonly canIssue?: boolean;
  readonly settings?: boolean;
  readonly search?: boolean;
  readonly ask?: CreditAsk;
  readonly issueKeys?: { current: IssueKeys };
}
function mount(over: Options = {}) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <GiveCreditDialog
        ask={over.ask ?? { kind: 'customer', customer: { accountId: ID, name: null } }}
        canIssue={over.canIssue ?? true}
        canViewSettings={over.settings ?? true}
        canSearchCustomers={over.search ?? true}
        csrfToken="csrf"
        issueKeys={over.issueKeys ?? { current: new Map() }}
        onClose={closed}
        onIssued={issued}
        onShowPending={showPending}
      />
    </NextIntlClientProvider>,
  );
}
const giveButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Give credit' });
const loaded = async (wallet: CustomerWallet, over: Options = {}) => {
  call.mockResolvedValueOnce(ok(wallet));
  // Later reads (the summary refresh after a write) see the same wallet unless a test says more.
  call.mockResolvedValue(ok(wallet));
  mount(over);
  await screen.findByLabelText(/^Amount \(/);
  await waitFor(() => expect(giveButton().disabled).toBe(!usable(wallet)));
};
const usable = (wallet: CustomerWallet) =>
  wallet.marketStatus === 'active' && ['none', 'active'].includes(wallet.accountStatus);
const amountField = () => screen.getByLabelText<HTMLInputElement>(/^Amount \(/);
const fill = (amount: string, reason = 'goodwill', note = '') => {
  fireEvent.change(amountField(), { target: { value: amount } });
  if (reason !== '')
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: reason } });
  if (note !== '')
    fireEvent.change(screen.getByLabelText('Note (admins only)'), { target: { value: note } });
};
const submit = () => fireEvent.click(giveButton());
const lastPost = () => {
  const posts = call.mock.calls.filter((entry) => entry[0] === 'POST');
  return posts[posts.length - 1] as unknown as [string, string, Record<string, unknown>, string];
};

beforeEach(() => {
  vi.resetAllMocks();
  window.matchMedia = (() => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as never;
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('CreditForm summary', () => {
  it('shows the wallet and the caps of the calling admin in the Market currency', async () => {
    await loaded(AUD);
    expect(call).toHaveBeenCalledWith('GET', `wallet/admin/customers/${ID}`);
    // Without a name the whole id is shown, so nobody is taken for another.
    expect(screen.getByText(ID)).toBeTruthy();
    expect(screen.getByText('Wallet active')).toBeTruthy();
    expect(screen.getByText('$120.50')).toBeTruthy();
    expect(screen.getByText('$0.00 of $2,000.00')).toBeTruthy();
    expect(screen.getByText('Over $500.00 needs a second admin')).toBeTruthy();
    expect(screen.getByLabelText('Amount (AUD)')).toBeTruthy();
  });

  it('formats a yen wallet without cents', async () => {
    await loaded(JPY);
    expect(screen.getByLabelText('Amount (JPY)')).toBeTruthy();
    expect(screen.getByText(/Up to .*98,500 can still be added/)).toBeTruthy();
    expect(screen.queryByText(/\.00/)).toBeNull();
  });

  it('says there is no wallet yet for a customer who never had credit', async () => {
    await loaded({ ...AUD, accountStatus: 'none', available: '0', roomUnderCap: '1000000' });
    expect(screen.getByText('No wallet yet')).toBeTruthy();
    await waitFor(() => expect(giveButton().disabled).toBe(false));
  });

  it('shows a loading state and a load error with retry', async () => {
    call.mockResolvedValueOnce(refused(503, 'wallet.unavailable'));
    mount();
    expect(screen.getByText('Loading')).toBeTruthy();
    expect(await screen.findByRole('alert')).toBeTruthy();
    call.mockResolvedValueOnce(ok(AUD));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: 'Give credit' })).toBeTruthy();
  });

  it('says the wallet is switched off when the summary route answers wallet.disabled', async () => {
    call.mockResolvedValueOnce(refused(404, 'wallet.disabled'));
    mount();
    expect(await screen.findByText('The wallet is switched off for this Market.')).toBeTruthy();
    expect(screen.queryByLabelText('Reason')).toBeNull();
    expect(giveButton().disabled).toBe(true);
  });

  it.each([
    ['paused', 'The wallet is paused, so credit cannot be issued.'],
    ['frozen', 'The wallet is frozen, so credit cannot be issued.'],
    ['off', 'The wallet is switched off for this Market.'],
  ] as const)('blocks the form when the Market wallet is %s', async (state, text) => {
    call.mockResolvedValueOnce(ok({ ...AUD, marketStatus: state }));
    mount();
    expect(await screen.findByText(new RegExp(text))).toBeTruthy();
    expect(giveButton().disabled).toBe(true);
    expect(screen.getByRole('link', { name: 'Open the wallet switch' }).getAttribute('href')).toBe(
      '/settings/wallet',
    );
  });

  it('leaves the switch link out without wallet.settings.view', async () => {
    call.mockResolvedValueOnce(ok({ ...AUD, marketStatus: 'paused' }));
    mount({ settings: false });
    await screen.findByText(/The wallet is paused/);
    expect(screen.queryByRole('link', { name: 'Open the wallet switch' })).toBeNull();
  });

  it.each(['frozen', 'closed'] as const)('blocks a %s customer wallet', async (accountStatus) => {
    call.mockResolvedValueOnce(ok({ ...AUD, accountStatus }));
    mount();
    expect(await screen.findByText("This customer's wallet cannot receive credit.")).toBeTruthy();
    expect(giveButton().disabled).toBe(true);
  });

  it('shows the summary without a form to an admin who cannot issue', async () => {
    call.mockResolvedValueOnce(ok(AUD));
    mount({ canIssue: false });
    await screen.findByText('Wallet active');
    expect(screen.queryByLabelText('Reason')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Give credit' })).toBeNull();
  });
});

describe.each(FIXTURES)('CreditForm amounts: $name', ({ wallet, typed, minor, big, example }) => {
  it('sends the amount in minor units of the currency', async () => {
    await loaded(wallet);
    call.mockResolvedValueOnce(ok(credit({ amount: minor, currency: wallet.currency }), 201));
    fill(typed, 'goodwill', '  A note\nsecond line  ');
    submit();
    await screen.findByText('Credit given');
    expect(lastPost()[1]).toBe('wallet/admin/credits');
    expect(lastPost()[2]).toMatchObject({
      customerAccountId: ID,
      amount: minor,
      currency: wallet.currency,
      reasonCode: 'goodwill',
      note: 'A note\nsecond line',
    });
    expect(lastPost()[3]).toBe('csrf');
  });

  it('asks for an amount like the currency writes it', async () => {
    await loaded(wallet);
    fill('');
    submit();
    expect(screen.getByText('Enter an amount.')).toBeTruthy();
    fill('abc');
    submit();
    expect(screen.getByText(`Enter an amount like ${example}.`)).toBeTruthy();
    fill('0');
    submit();
    expect(screen.getByText('The amount must be more than zero.')).toBeTruthy();
    expect(call.mock.calls.filter((entry) => entry[0] === 'POST')).toHaveLength(0);
  });

  it('refuses more than the wallet can hold, before sending', async () => {
    await loaded(wallet);
    fill(wallet.currency === 'JPY' ? '98501' : '9879.51');
    submit();
    expect(
      screen.getByText(/This is more than the wallet can hold\. At most .* can be added\./),
    ).toBeTruthy();
    expect(call.mock.calls.filter((entry) => entry[0] === 'POST')).toHaveLength(0);
  });

  it('hints at once or approval, advisory only', async () => {
    await loaded(wallet);
    fill(typed);
    expect(screen.getByText('Granted immediately.')).toBeTruthy();
    fill(big);
    expect(screen.getByText('Needs a second admin to approve.')).toBeTruthy();
  });
});

describe('CreditForm hint: daily cap', () => {
  it('counts what was already issued today', async () => {
    await loaded({ ...AUD, usedToday: '190000' });
    fill('150');
    expect(screen.getByText('Needs a second admin to approve.')).toBeTruthy();
    fill('50');
    expect(screen.getByText('Granted immediately.')).toBeTruthy();
  });
});

describe('CreditForm form rules', () => {
  it('requires a reason and refuses forbidden note characters', async () => {
    await loaded(AUD);
    fill('25', '');
    submit();
    expect(screen.getByText('Choose a reason.')).toBeTruthy();
    fill('25', 'goodwill', 'bad\u0007note');
    submit();
    expect(screen.getByText('The note has characters that are not allowed.')).toBeTruthy();
    expect(screen.getByText(/\d+\/500/)).toBeTruthy();
    expect(call.mock.calls.filter((entry) => entry[0] === 'POST')).toHaveLength(0);
  });

  it('summarises problems in an alert that takes focus', async () => {
    await loaded(AUD);
    submit();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Check the highlighted fields');
    await waitFor(() => expect(alert.parentElement).toBe(document.activeElement));
  });

  it('maps field errors from the API to their fields', async () => {
    await loaded(AUD);
    fill('25');
    call.mockResolvedValueOnce(
      refused(400, 'validation.failed', { fields: [{ path: 'note', code: 'format' }] }),
    );
    submit();
    expect(await screen.findByText('The note has characters that are not allowed.')).toBeTruthy();
  });
});

describe('CreditForm outcomes', () => {
  it('shows a granted credit in place of the form, and an empty form on a new balance for Give again', async () => {
    await loaded(AUD);
    fill('25', 'goodwill', 'hello');
    call.mockResolvedValueOnce(ok(credit(), 201));
    call.mockResolvedValueOnce(ok({ ...AUD, usedToday: '2500' }));
    submit();
    const banner = await screen.findByText('Credit given');
    expect(banner.closest('[role="status"]')?.textContent).toContain(
      "$25.00 was added to the customer's wallet now.",
    );
    expect(screen.getByText('Reference ID')).toBeTruthy();
    expect(screen.getByText('000000E1')).toBeTruthy();
    // The result takes the form's place and the focus; the list behind reads its rows again.
    expect(screen.queryByLabelText('Reason')).toBeNull();
    expect(document.activeElement?.contains(banner)).toBe(true);
    expect(issued).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Give credit' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Give again' }));
    // The button is gone: the form that replaces it holds the focus.
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
    expect((document.activeElement as HTMLElement).tabIndex).toBe(-1);
    await waitFor(() => expect(screen.getByText('$25.00 of $2,000.00')).toBeTruthy());
    expect(amountField().value).toBe('');
    expect(screen.getByLabelText<HTMLSelectElement>('Reason').value).toBe('');
  });

  it('shows a pending credit differently, with the cap, expiry and the way to Pending', async () => {
    await loaded(AUD);
    fill('900');
    call.mockResolvedValueOnce(
      ok(
        credit({
          amount: '90000',
          status: 'pending',
          approvalReason: 'issue-cap',
          expiresAt: '2026-10-29T01:00:00.000Z',
        }),
        201,
      ),
    );
    call.mockResolvedValueOnce(ok(AUD));
    submit();
    expect(await screen.findByText('Sent for approval')).toBeTruthy();
    expect(screen.queryByText('Credit given')).toBeNull();
    const banner = screen.getByText('Sent for approval').closest('[role="status"]');
    expect(banner?.textContent).toContain('$900.00 is above your limit');
    expect(banner?.textContent).toContain('Reason: more than $500.00 in one credit.');
    expect(banner?.textContent).toContain('It expires 29 Oct 2026, 1:00 am UTC if nobody decides.');
    fireEvent.click(screen.getByRole('button', { name: 'Show pending' }));
    expect(showPending).toHaveBeenCalledTimes(1);
  });

  it('names the daily cap as the reason', async () => {
    call.mockResolvedValueOnce(ok(AUD));
    mount();
    await screen.findByRole('button', { name: 'Give credit' });
    fill('100');
    call.mockResolvedValueOnce(ok(credit({ status: 'pending', approvalReason: 'daily-cap' }), 201));
    call.mockResolvedValueOnce(ok(AUD));
    submit();
    expect(await screen.findByText(/this would take you over \$2,000\.00 today/)).toBeTruthy();
  });

  it.each(['rejected', 'expired'] as const)(
    'never says money was added when a retry finds the first request %s',
    async (status) => {
      await loaded(AUD);
      fill('900');
      call.mockResolvedValueOnce(ok(credit({ amount: '90000', status }), 201));
      submit();
      expect(await screen.findByText('Credit not given')).toBeTruthy();
      expect(screen.queryByText(/was added to the customer's wallet now/)).toBeNull();
    },
  );

  it('shows a yen credit in yen', async () => {
    await loaded(JPY);
    fill('2500');
    call.mockResolvedValueOnce(ok(credit({ currency: 'JPY', amount: '2500' }), 201));
    call.mockResolvedValueOnce(ok(JPY));
    submit();
    const banner = (await screen.findByText('Credit given')).closest('[role="status"]');
    expect(banner?.textContent).toMatch(/2,500 was added/);
    expect(banner?.textContent).not.toMatch(/25\.00/);
  });
});

describe('CreditForm refusals', () => {
  it.each([
    ['wallet.disabled', 404, 'The wallet is switched off for this Market.'],
    ['wallet.paused', 409, 'The wallet is paused, so credit cannot be issued.'],
    ['wallet.frozen', 409, 'The wallet is frozen, so credit cannot be issued.'],
    ['wallet.cap-exceeded', 409, 'This is more than the wallet can hold. Lower the amount.'],
    ['wallet.account-not-active', 409, "This customer's wallet cannot receive credit."],
    ['wallet.customer-not-found', 404, 'We could not find that customer.'],
    ['idempotency.key-reused', 409, 'Reload the page to start again.'],
    ['access.denied', 403, 'You cannot give credit.'],
    ['wallet.unavailable', 503, 'the same request will not be issued twice'],
    ['unknown.thing', 500, 'Something went wrong.'],
  ])('says what %s means', async (code, status, text) => {
    await loaded(AUD);
    fill('25');
    call.mockResolvedValueOnce(refused(status, code));
    call.mockResolvedValue(ok(AUD));
    submit();
    const alert = await screen.findByText(new RegExp(text));
    expect(alert).toBeTruthy();
  });

  it('says nothing when the code dialog is cancelled', async () => {
    await loaded(AUD);
    fill('25');
    call.mockResolvedValueOnce({ ok: false, failure: { status: 0, code: STEP_UP_CANCELLED } });
    submit();
    await waitFor(() => expect(call).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(amountField().value).toBe('25');
  });
});

describe('CreditForm idempotency', () => {
  it('reuses the key on a retry after a lost answer and makes a new one after success', async () => {
    await loaded(AUD);
    fill('25');
    call.mockResolvedValueOnce(refused(0, 'network'));
    submit();
    await screen.findByText(/the same request will not be issued twice/);
    call.mockResolvedValueOnce(ok(credit(), 201));
    call.mockResolvedValueOnce(ok(AUD));
    submit();
    await screen.findByText('Credit given');
    const posts = call.mock.calls.filter((entry) => entry[0] === 'POST');
    const first = (posts[0]?.[2] as { idempotencyKey: string }).idempotencyKey;
    const second = (posts[1]?.[2] as { idempotencyKey: string }).idempotencyKey;
    expect(first).toMatch(/^adm-[0-9a-f-]{36}$/);
    expect(second).toBe(first);
    fireEvent.click(screen.getByRole('button', { name: 'Give again' }));
    await screen.findByLabelText(/^Amount \(/);
    await waitFor(() => expect(giveButton().disabled).toBe(false));
    fill('25');
    call.mockResolvedValueOnce(ok(credit(), 201));
    call.mockResolvedValueOnce(ok(AUD));
    submit();
    await waitFor(() =>
      expect(call.mock.calls.filter((entry) => entry[0] === 'POST')).toHaveLength(3),
    );
    const third = (lastPost()[2] as { idempotencyKey: string }).idempotencyKey;
    expect(third).not.toBe(first);
  });

  it('uses a new key for a changed request and after a final refusal', async () => {
    await loaded(AUD);
    fill('25');
    call.mockResolvedValueOnce(refused(0, 'network'));
    submit();
    await screen.findByText(/the same request will not be issued twice/);
    fill('30');
    call.mockResolvedValueOnce(refused(409, 'wallet.cap-exceeded'));
    call.mockResolvedValue(ok(AUD));
    submit();
    await screen.findByText(/Lower the amount/);
    const posts = call.mock.calls.filter((entry) => entry[0] === 'POST');
    const keys = posts.map((entry) => (entry[2] as { idempotencyKey: string }).idempotencyKey);
    expect(keys[1]).not.toBe(keys[0]);
    call.mockResolvedValueOnce(refused(409, 'wallet.cap-exceeded'));
    submit();
    await waitFor(() =>
      expect(call.mock.calls.filter((entry) => entry[0] === 'POST')).toHaveLength(3),
    );
    const again = (lastPost()[2] as { idempotencyKey: string }).idempotencyKey;
    expect(again).not.toBe(keys[1]);
  });

  it('sends one request for a double click', async () => {
    await loaded(AUD);
    fill('25');
    let release: (value: ReturnType<typeof ok>) => void = () => {};
    call.mockReturnValueOnce(new Promise((resolve) => (release = resolve)));
    call.mockResolvedValue(ok(AUD));
    submit();
    submit();
    release(ok(credit(), 201));
    await screen.findByText('Credit given');
    expect(call.mock.calls.filter((entry) => entry[0] === 'POST')).toHaveLength(1);
  });
});

describe('CreditForm: keeping the key when the answer is unclear', () => {
  it.each([
    [500, 'unknown'],
    [502, 'unknown'],
    [504, 'unknown'],
    [500, 'something.else'],
  ])('reuses the key after a %s (%s) and resubmits', async (status, code) => {
    await loaded(AUD);
    fill('25');
    call.mockResolvedValueOnce(refused(status, code));
    submit();
    await screen.findByText(/Something went wrong/);
    call.mockResolvedValueOnce(ok(credit(), 201));
    submit();
    await screen.findByText('Credit given');
    const posts = call.mock.calls.filter((entry) => entry[0] === 'POST');
    const keys = posts.map((entry) => (entry[2] as { idempotencyKey: string }).idempotencyKey);
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
  });

  it('drops the key only on a definite refusal', async () => {
    await loaded(AUD);
    fill('25');
    call.mockResolvedValueOnce(refused(409, 'wallet.paused'));
    submit();
    await screen.findByText(/The wallet is paused/);
    call.mockResolvedValueOnce(refused(403, 'access.denied'));
    submit();
    await waitFor(() =>
      expect(call.mock.calls.filter((entry) => entry[0] === 'POST')).toHaveLength(2),
    );
    const keys = call.mock.calls
      .filter((entry) => entry[0] === 'POST')
      .map((entry) => (entry[2] as { idempotencyKey: string }).idempotencyKey);
    expect(keys[1]).not.toBe(keys[0]);
  });
});

describe('CreditForm: unusual data from the server', () => {
  it('says the customer was not found, and offers the search in the dialog', async () => {
    call.mockResolvedValueOnce(refused(404, 'wallet.customer-not-found'));
    mount();
    expect(await screen.findByText('We could not find that customer.')).toBeTruthy();
    expect(screen.getByRole('combobox', { name: 'Customer' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(giveButton().disabled).toBe(true);
  });

  it('links to the wallet switch from the switched-off message', async () => {
    call.mockResolvedValueOnce(refused(404, 'wallet.disabled'));
    mount();
    expect(
      (await screen.findByRole('link', { name: 'Open the wallet switch' })).getAttribute('href'),
    ).toBe('/settings/wallet');
  });

  it('does not offer the form for a currency it does not know', async () => {
    call.mockResolvedValueOnce(ok({ ...AUD, currency: 'ZZZ' }));
    mount();
    expect(await screen.findByText(/currency is not supported/)).toBeTruthy();
    expect(screen.queryByLabelText('Reason')).toBeNull();
    expect(giveButton().disabled).toBe(true);
  });

  it('treats a wallet state it does not know as a load error', async () => {
    call.mockResolvedValueOnce(ok({ ...AUD, marketStatus: 'short' }));
    mount();
    expect(await screen.findByRole('alert')).toBeTruthy();
  });

  it('shows an odd reason code as plain text, not as a message path', async () => {
    await loaded(AUD);
    fill('25');
    call.mockResolvedValueOnce(ok(credit({ reasonCode: 'x.y' }), 201));
    submit();
    await screen.findByText('Credit given');
    expect(screen.getByText('x.y')).toBeTruthy();
  });
});

describe('Give credit dialog: who it is for', () => {
  const OTHER_ID = '0190a000-0000-7000-8000-0000000000c2';
  const ADA = { ...AUD, customerName: 'Ada Lovelace', customerEmail: 'ada@example.test' };
  /** The customer list of the API beside the wallet of each customer. */
  function serveCustomers() {
    call.mockImplementation((method, path) =>
      Promise.resolve(
        path === 'customers/admin/list'
          ? ok({
              items: [
                { accountId: ID, email: 'ada@example.test', displayName: 'Ada Lovelace' },
                { accountId: OTHER_ID, email: 'bo@example.test', displayName: null },
              ],
            })
          : path === `wallet/admin/customers/${ID}`
            ? ok(ADA)
            : path === `wallet/admin/customers/${OTHER_ID}`
              ? ok({ ...AUD, customerAccountId: OTHER_ID, customerEmail: 'bo@example.test' })
              : refused(500, method),
      ),
    );
  }
  const choose = async (name: RegExp) => {
    fireEvent.click(screen.getByRole('combobox', { name: 'Customer' }));
    fireEvent.click(await screen.findByRole('option', { name }));
  };

  it('starts with the search alone, then shows the name and email of the customer chosen', async () => {
    serveCustomers();
    mount({ ask: { kind: 'choose' } });
    expect(screen.getByRole('dialog', { name: 'Give credit' })).toBeTruthy();
    expect(screen.queryByLabelText('Reason')).toBeNull();
    expect(giveButton().disabled).toBe(true);
    await choose(/Ada Lovelace/);
    expect(await screen.findByRole('dialog', { name: 'Give credit to Ada Lovelace' })).toBeTruthy();
    await screen.findByLabelText(/^Amount \(/);
    expect(screen.getByText('ada@example.test')).toBeTruthy();
    // Another customer is another form: nothing typed for the first one stays.
    fill('25', 'goodwill', 'for Ada');
    await choose(/bo@example\.test/);
    expect(
      await screen.findByRole('dialog', { name: 'Give credit to bo@example.test' }),
    ).toBeTruthy();
    await waitFor(() => expect(amountField().value).toBe(''));
    expect(screen.getByLabelText<HTMLSelectElement>('Reason').value).toBe('');
  });

  it('takes a full ID from an admin who may not see customers, and refuses anything else', async () => {
    serveCustomers();
    mount({ ask: { kind: 'choose' }, search: false });
    expect(screen.queryByRole('combobox', { name: 'Customer' })).toBeNull();
    const field = screen.getByLabelText('Customer account ID');
    fireEvent.change(field, { target: { value: 'ada' } });
    fireEvent.click(screen.getByRole('button', { name: 'Show balance' }));
    expect(screen.getByText('Type a full customer account ID.')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: ` ${ID.toUpperCase()} ` } });
    fireEvent.click(screen.getByRole('button', { name: 'Show balance' }));
    await screen.findByLabelText(/^Amount \(/);
    expect(call).not.toHaveBeenCalledWith(
      'POST',
      'customers/admin/list',
      expect.anything(),
      'csrf',
    );
  });

  it('never puts the name of an earlier choice on the customer chosen now', async () => {
    serveCustomers();
    const served = call.getMockImplementation()!;
    let late: (value: ReturnType<typeof ok>) => void = () => {};
    call.mockImplementation((method, path, body, token) =>
      path === `wallet/admin/customers/${ID}`
        ? new Promise((resolve) => (late = resolve))
        : served(method, path, body, token),
    );
    mount({ ask: { kind: 'choose' } });
    await choose(/Ada Lovelace/);
    await choose(/bo@example\.test/);
    await screen.findByLabelText(/^Amount \(/);
    late(ok(ADA));
    await new Promise((done) => setTimeout(done, 20));
    expect(screen.getByRole('dialog', { name: 'Give credit to bo@example.test' })).toBeTruthy();
  });

  it('says a link was not valid and asks for the customer', () => {
    serveCustomers();
    mount({ ask: { kind: 'invalid-link' } });
    expect(screen.getByText(/That customer link is not valid/)).toBeTruthy();
    expect(screen.getByRole('combobox', { name: 'Customer' })).toBeTruthy();
  });

  it('shows only the balance and Close without the permission to issue', async () => {
    serveCustomers();
    mount({ canIssue: false });
    await screen.findByText('Wallet active');
    expect(screen.getByRole('dialog', { name: "Customer's balance" })).toBeTruthy();
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual(['Close']);
  });

  it('stays open while the credit is being sent', async () => {
    await loaded(AUD);
    fill('25');
    let release: (value: ReturnType<typeof ok>) => void = () => {};
    call.mockReturnValueOnce(new Promise((resolve) => (release = resolve)));
    submit();
    const cancel = screen.getByRole<HTMLButtonElement>('button', { name: 'Cancel' });
    await waitFor(() => expect(cancel.disabled).toBe(true));
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
    expect(closed).not.toHaveBeenCalled();
    release(ok(credit(), 201));
    fireEvent.click(await screen.findByRole('button', { name: 'Close' }));
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it('sends the same request again after a lost answer, also from a dialog opened again', async () => {
    const issueKeys = { current: new Map() };
    await loaded(AUD, { issueKeys });
    fill('25');
    call.mockResolvedValueOnce(refused(0, 'network'));
    submit();
    await screen.findByText(/the same request will not be issued twice/);
    cleanup();
    await loaded(AUD, { issueKeys });
    fill('25');
    call.mockResolvedValueOnce(ok(credit(), 201));
    submit();
    await screen.findByText('Credit given');
    const keys = call.mock.calls
      .filter((entry) => entry[0] === 'POST')
      .map((entry) => (entry[2] as { idempotencyKey: string }).idempotencyKey);
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
  });

  it('keeps the key of a lost credit through another credit and through a refused retry', async () => {
    await loaded(AUD);
    const send = async (amount: string, answer: ReturnType<typeof ok | typeof refused>) => {
      fill(amount);
      const before = call.mock.calls.filter((entry) => entry[0] === 'POST').length;
      call.mockResolvedValueOnce(answer);
      submit();
      await waitFor(() =>
        expect(call.mock.calls.filter((entry) => entry[0] === 'POST')).toHaveLength(before + 1),
      );
      await waitFor(() =>
        expect(screen.queryByText(/could not complete|Lower the amount|went wrong/)).toBeTruthy(),
      );
      return (lastPost()[2] as { idempotencyKey: string }).idempotencyKey;
    };
    const first = await send('25', refused(0, 'network'));
    const other = await send('30', refused(409, 'wallet.cap-exceeded'));
    expect(other).not.toBe(first);
    expect(await send('25', refused(429, 'request.throttled'))).toBe(first);
    expect(await send('25', refused(0, 'network'))).toBe(first);
  });
});
