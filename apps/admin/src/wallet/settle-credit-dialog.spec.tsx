// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { STEP_UP_CANCELLED } from '../step-up/step-up.tsx';
import { SettleCreditDialog } from './settle-credit-dialog.tsx';
import type { CustomerWallet } from './types.ts';

const call = vi.mocked(callApi);
const ID = '0190a000-0000-7000-8000-0000000000c1';
const SETTLE = `wallet/admin/customers/${ID}/settlements`;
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
  available: '1700',
  availablePromo: '500',
  availableRefund: '1200',
  held: '0',
  balanceCap: '1000000',
  roomUnderCap: '998300',
  issueCap: '50000',
  dailyCap: '200000',
  usedToday: '0',
  settlementWaits: false,
};
const FIXTURES = [
  { name: 'AU / AUD', wallet: AUD, promo: '$5.00', refund: '$12.00', all: 'Settle $17.00' },
  {
    name: 'synthetic / JPY',
    wallet: { ...AUD, currency: 'JPY' },
    promo: 'JPY 500',
    refund: 'JPY 1,200',
    all: 'Settle JPY 1,700',
  },
] as const;

let wallet: CustomerWallet = AUD;
let answers: unknown[] = [];
const onClose = vi.fn();
const onSettled = vi.fn();
const posts = () => call.mock.calls.filter(([method]) => method === 'POST');
const bodyOf = (index: number) => posts()[index]![2] as Record<string, unknown>;

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
  };
  wallet = AUD;
  answers = [];
  call.mockImplementation((method) =>
    Promise.resolve(
      (method === 'GET'
        ? ok(wallet)
        : (answers.shift() ?? ok({ status: 'settled' }, 201))) as never,
    ),
  );
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

async function open() {
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <SettleCreditDialog
        customerId={ID}
        customerName="Sara Ahmadi"
        csrfToken="csrf"
        zone="Australia/Brisbane"
        onClose={onClose}
        onSettled={onSettled}
      />
    </NextIntlClientProvider>,
  );
  await screen.findByRole('dialog', { name: 'Settle the store credit of Sara Ahmadi' });
  await screen.findByText(/^Promotional credit/);
}
const outcome = (value: string) =>
  fireEvent.click(
    screen.getByRole('radio', {
      name: value === 'given-up' ? 'The customer gives it up' : /^I have paid it back/,
    }),
  );
const type = (label: RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const agree = () => fireEvent.click(screen.getByRole('checkbox', { name: /customer agreed/ }));
const settle = () => screen.getByRole<HTMLButtonElement>('button', { name: /^Settle / });
const complete = () => {
  outcome('given-up');
  type(/Support ticket/, 'SUP-1042');
  agree();
};

describe('settling the store credit of a customer', () => {
  it.each(FIXTURES)('shows both parts and the whole amount ($name)', async (fixture) => {
    wallet = fixture.wallet;
    await open();
    const text = (screen.getByRole('dialog').textContent ?? '').replaceAll('\u00a0', ' ');
    expect(text).toContain(fixture.promo);
    expect(text).toContain(fixture.refund);
    expect(settle().textContent?.replaceAll('\u00a0', ' ')).toBe(fixture.all);
  });

  it('needs the agreement of the customer, and sends what it showed', async () => {
    await open();
    outcome('paid-back');
    type(/Payment reference/, ' re_3Nx9 ');
    type(/Support ticket/, 'SUP-1042');
    expect(settle().disabled).toBe(true);
    agree();
    fireEvent.click(settle());
    await waitFor(() => expect(onSettled).toHaveBeenCalledTimes(1));
    expect(posts()).toHaveLength(1);
    expect(posts()[0]![1]).toBe(SETTLE);
    const { idempotencyKey, ...body } = bodyOf(0);
    expect(body).toEqual({
      promo: '500',
      refund: '1200',
      currency: 'AUD',
      refundOutcome: 'paid-back',
      paymentReference: 're_3Nx9',
      ticketRef: 'SUP-1042',
      customerAgreed: true,
    });
    expect(idempotencyKey).toMatch(/^settle-[0-9a-f-]{36}$/);
  });

  it('asks nothing about refunds when all of the credit is promotional', async () => {
    wallet = { ...AUD, available: '500', availableRefund: '0' };
    await open();
    expect(screen.queryByRole('radio')).toBeNull();
    type(/Support ticket/, 'SUP-1042');
    agree();
    fireEvent.click(settle());
    await waitFor(() => expect(onSettled).toHaveBeenCalled());
    expect(bodyOf(0)).not.toHaveProperty('refundOutcome');
    expect(bodyOf(0)).not.toHaveProperty('paymentReference');
  });

  it('sends no payment reference for credit that was given up', async () => {
    await open();
    outcome('paid-back');
    type(/Payment reference/, 're_3Nx9');
    complete();
    expect(screen.queryByLabelText(/Payment reference/)).toBeNull();
    fireEvent.click(settle());
    await waitFor(() => expect(onSettled).toHaveBeenCalled());
    expect(bodyOf(0)).toMatchObject({ refundOutcome: 'given-up' });
    expect(bodyOf(0)).not.toHaveProperty('paymentReference');
  });

  it.each(['4111 1111 1111 1111', '062-000-1234-5678', '123456', 'x'])(
    'refuses %s as a payment reference before sending anything',
    async (value) => {
      await open();
      outcome('paid-back');
      type(/Payment reference/, value);
      type(/Support ticket/, 'SUP-1042');
      agree();
      fireEvent.click(settle());
      expect(await screen.findByText(/Never a card or account number\.$/)).toBeTruthy();
      expect(posts()).toHaveLength(0);
    },
  );

  it('names every missing answer', async () => {
    await open();
    agree();
    fireEvent.click(settle());
    expect(await screen.findByText(/^Choose whether the money was paid back/)).toBeTruthy();
    expect(screen.getByText('Enter a ticket reference such as SUP-1042.')).toBeTruthy();
    expect(posts()).toHaveLength(0);
  });

  it.each([
    [{ held: '300' }, /Finish or cancel that order first/],
    [{ available: '0', availablePromo: '0', availableRefund: '0' }, /no store credit left/],
    [{ accountStatus: 'frozen' as const }, /wallet is not active/],
  ])('offers no settlement when it cannot be done: %o', async (over, text) => {
    wallet = { ...AUD, ...over };
    await open();
    expect(screen.getByText(text)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Settle / })).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('shows the new amounts after they changed, and asks for the agreement again', async () => {
    await open();
    complete();
    answers = [refused(409, 'wallet.balance-changed')];
    wallet = { ...AUD, available: '1900', availablePromo: '700' };
    fireEvent.click(settle());
    expect(await screen.findByText(/The balance changed, so nothing was settled/)).toBeTruthy();
    await waitFor(() => expect(settle().textContent).toContain('19.00'));
    expect(settle().disabled).toBe(true);
    expect(onSettled).not.toHaveBeenCalled();
    expect(screen.getAllByRole<HTMLInputElement>('radio').some((one) => one.checked)).toBe(false);
    outcome('given-up');
    agree();
    fireEvent.click(settle());
    await waitFor(() => expect(onSettled).toHaveBeenCalled());
    expect(bodyOf(1).promo).toBe('700');
    expect(bodyOf(1).idempotencyKey).not.toBe(bodyOf(0).idempotencyKey);
  });

  it('keeps the key after a lost answer, so that a retry cannot settle twice', async () => {
    await open();
    complete();
    answers = [refused(503, 'network')];
    fireEvent.click(settle());
    expect(await screen.findByText(/never settled twice/)).toBeTruthy();
    fireEvent.click(settle());
    await waitFor(() => expect(onSettled).toHaveBeenCalled());
    expect(bodyOf(1).idempotencyKey).toBe(bodyOf(0).idempotencyKey);
  });

  it('lets the admin type on after an error: focus goes to the banner once', async () => {
    await open();
    outcome('paid-back');
    agree();
    fireEvent.click(settle());
    const banner = await screen.findByText(/Check the highlighted fields/);
    expect(document.activeElement?.contains(banner)).toBe(true);
    const field = screen.getByLabelText(/Payment reference/);
    field.focus();
    fireEvent.change(field, { target: { value: 'r' } });
    fireEvent.change(field, { target: { value: 're' } });
    expect(document.activeElement).toBe(field);
    expect(screen.getByText(/Check the highlighted fields/)).toBeTruthy();
    type(/Support ticket/, 'SUP-1042');
    expect(screen.queryByText(/Check the highlighted fields/)).toBeNull();
  });

  it('asks for the agreement again when the answer about the refunds changes', async () => {
    await open();
    outcome('paid-back');
    agree();
    outcome('given-up');
    expect(settle().disabled).toBe(true);
    expect(
      screen.getByRole('checkbox', { name: /agreed in the ticket to give up \$12\.00/ }),
    ).toBeTruthy();
  });

  it('stays open and says nothing when the two-step code is cancelled', async () => {
    await open();
    complete();
    answers = [refused(403, STEP_UP_CANCELLED)];
    fireEvent.click(settle());
    await waitFor(() => expect(settle().disabled).toBe(false));
    expect(onSettled).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('marks the field the server refused', async () => {
    await open();
    complete();
    answers = [
      refused(400, 'validation.failed', { fields: [{ path: 'ticketRef', code: 'format' }] }),
    ];
    fireEvent.click(settle());
    expect(await screen.findByText('Enter a ticket reference such as SUP-1042.')).toBeTruthy();
  });

  describe('above the limit for one admin', () => {
    const PENDING = { status: 'pending', expiresAt: '2027-01-03T02:00:00Z' };

    it.each([
      { ...AUD, issueCap: '1199' },
      { ...AUD, dailyCap: '1699' },
    ])('says before sending that a second admin is needed: %o', async (over) => {
      wallet = over;
      await open();
      expect(screen.getByText(/A second admin must approve it/)).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Ask to settle $17.00' })).toBeTruthy();
    });

    it('says nothing about a second admin at the limit itself', async () => {
      wallet = { ...AUD, issueCap: '1200', dailyCap: '1700' };
      await open();
      expect(screen.queryByText(/second admin/)).toBeNull();
      expect(settle()).toBeTruthy();
    });

    // Also when the panel did not expect it: the settlements of the day count, and only the API
    // knows them.
    it('says that nothing is settled yet, and where it waits', async () => {
      await open();
      complete();
      answers = [ok(PENDING, 201)];
      fireEvent.click(settle());
      const title = await screen.findByText('Sent for approval');
      expect(onSettled).not.toHaveBeenCalled();
      expect(screen.getByText(/^Nothing is settled yet/)).toBeTruthy();
      expect(screen.getByText(/^It expires 3 Jan/)).toBeTruthy();
      expect(document.activeElement?.contains(title)).toBe(true);
      expect(screen.getByRole('link', { name: 'See settlements' }).getAttribute('href')).toBe(
        '/store-credit/settlements',
      );
      expect(screen.queryByRole('button', { name: /settle/i })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
      expect(onClose).toHaveBeenCalled();
    });

    it('offers no second one while the first waits', async () => {
      wallet = { ...AUD, settlementWaits: true };
      await open();
      expect(screen.getByText(/already waits for a second admin/)).toBeTruthy();
      expect(screen.getByRole('link', { name: 'See settlements' })).toBeTruthy();
      expect(screen.queryByRole('checkbox')).toBeNull();
    });

    it.each([
      ['rejected', /A second admin rejected this settlement/],
      ['expired', /expired before a second admin decided/],
    ])(
      'does not call it settled when a retry finds it %s, and the next try is a new request',
      async (status, text) => {
        await open();
        complete();
        answers = [refused(503, 'network'), ok({ ...PENDING, status }, 201)];
        fireEvent.click(settle());
        await screen.findByText(/never settled twice/);
        fireEvent.click(settle());
        expect(await screen.findByText(text)).toBeTruthy();
        expect(onSettled).not.toHaveBeenCalled();
        agree();
        fireEvent.click(settle());
        await waitFor(() => expect(onSettled).toHaveBeenCalled());
        expect(bodyOf(1).idempotencyKey).toBe(bodyOf(0).idempotencyKey);
        expect(bodyOf(2).idempotencyKey).not.toBe(bodyOf(1).idempotencyKey);
      },
    );

    it.each([
      ['wallet.settlement-pending', /already waits for a second admin/],
      ['wallet.payment-reference-used', /already used for another settlement/],
    ])('explains %s', async (code, text) => {
      await open();
      complete();
      answers = [refused(409, code)];
      fireEvent.click(settle());
      expect(await screen.findByText(text)).toBeTruthy();
    });
  });
});
