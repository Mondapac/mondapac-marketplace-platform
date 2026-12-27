// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { STEP_UP_CANCELLED } from '../step-up/step-up.tsx';
import type { WaitingSettlement } from './types.ts';
import { WaitingSettlementsList } from './waiting-settlements.tsx';

const call = vi.mocked(callApi);
const ID = '0190a000-0000-7000-8000-00000000abcd';
const CUSTOMER = '0190a000-0000-7000-8000-0000000000c1';
const ok = (body: unknown) => ({ ok: true as const, status: 200, body });
const refused = (status: number, code: string) => ({
  ok: false as const,
  failure: { status, code },
});
const ROW: WaitingSettlement = {
  id: ID,
  customerAccountId: CUSTOMER,
  currency: 'AUD',
  promo: '500',
  refund: '61200',
  refundOutcome: 'paid-back',
  paymentReference: 're_3Nx9',
  ticketRef: 'SUP-1042',
  status: 'pending',
  approvalReason: 'issue-cap',
  requestedBy: '0190a000-0000-7000-8000-0000000000a1',
  requestedAt: '2026-12-27T01:00:00Z',
  expiresAt: '2027-01-03T01:00:00Z',
  decidedBy: null,
  decidedAt: null,
  decisionReason: null,
  customerName: 'Sara Ahmadi',
  customerEmail: 'sara@example.test',
  requestedByName: 'Ada',
  own: false,
  canDecide: true,
};

let entries: readonly WaitingSettlement[] = [];
let more = false;
let answers: unknown[] = [];
const posts = () => call.mock.calls.filter(([method]) => method === 'POST');
const reads = () => call.mock.calls.filter(([method]) => method === 'GET');

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
  };
  entries = [ROW];
  more = false;
  answers = [];
  call.mockImplementation((method) =>
    Promise.resolve(
      (method === 'GET'
        ? ok({ entries, more, names: 'shown' })
        : (answers.shift() ?? ok({}))) as never,
    ),
  );
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const show = (canOpenCustomers = true) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <WaitingSettlementsList
        csrfToken="csrf"
        zone="Australia/Brisbane"
        canOpenCustomers={canOpenCustomers}
      />
    </NextIntlClientProvider>,
  );
async function ask(kind: 'Approve…' | 'Reject…', amount = '$617.00') {
  fireEvent.click(
    await screen.findByRole('button', {
      name: `Actions for settlement of ${amount} for Sara Ahmadi`,
    }),
  );
  fireEvent.click(await screen.findByRole('menuitem', { name: kind }));
  return screen.findByRole('dialog');
}
const listTop = () => document.querySelector('[tabindex="-1"]');
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
const typeId = () => fireEvent.change(screen.getByRole('textbox'), { target: { value: shown() } });
/** The short id the dialog asks for. */
const shown = () => /settlement ID (\S+) to confirm/.exec(document.body.textContent ?? '')![1]!;

describe('the settlements that wait for a second admin', () => {
  it('shows what the second admin decides about', async () => {
    show();
    const row = (await screen.findByText('SUP-1042')).closest('tr')!;
    for (const text of ['$617.00', '$612.00 reported as paid back', 're_3Nx9', 'Ada']) {
      expect(within(row).getByText(text)).toBeTruthy();
    }
    expect(within(row).getByRole('link', { name: 'Sara Ahmadi' }).getAttribute('href')).toBe(
      `/customers/${CUSTOMER}`,
    );
  });

  it('shows amounts of a Market with another currency, and no link without the permission', async () => {
    entries = [{ ...ROW, currency: 'JPY', refund: '0', refundOutcome: null, promo: '1700' }];
    show(false);
    const row = (await screen.findByText('SUP-1042')).closest('tr')!;
    expect(row.textContent?.replaceAll('\u00a0', ' ')).toContain('JPY 1,700');
    expect(within(row).queryByRole('link')).toBeNull();
  });

  it('approves only after the typed id, and names every check to make', async () => {
    show();
    const dialog = await ask('Approve…');
    expect(dialog.textContent).toContain('sara@example.test');
    expect(dialog.textContent).toContain('find the payment and check that $612.00');
    expect(dialog.textContent).toContain('re_3Nx9');
    expect(button('Approve settlement').disabled).toBe(true);
    typeId();
    entries = [];
    fireEvent.click(button('Approve settlement'));
    await screen.findByText('No settlements are waiting.');
    expect(posts()).toEqual([
      ['POST', `wallet/admin/settlements/${ID}/approve`, undefined, 'csrf'],
    ]);
    expect(reads()).toHaveLength(2);
    // The row that had the focus is gone: it goes to the list, not to the page.
    await waitFor(() => expect(document.activeElement).toBe(listTop()));
  });

  it('asks another question when the customer gives the money up, or has none', async () => {
    entries = [{ ...ROW, refundOutcome: 'given-up', paymentReference: null }];
    show();
    expect((await ask('Approve…')).textContent).toContain('agreed to give up $612.00');
    cleanup();
    entries = [{ ...ROW, refund: '0', refundOutcome: null, paymentReference: null }];
    show();
    const text = (await ask('Approve…', '$5.00')).textContent ?? '';
    expect(text).toContain('check that the customer agreed.');
    expect(text).not.toContain('payment');
  });

  it('rejects with a reason, and warns about money that may be paid back already', async () => {
    show();
    const dialog = await ask('Reject…');
    expect(dialog.textContent).toContain('the customer now has it twice');
    expect(button('Reject settlement').disabled).toBe(true);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'payment-not-found' } });
    fireEvent.click(button('Reject settlement'));
    await waitFor(() => expect(reads()).toHaveLength(2));
    expect(posts()).toEqual([
      [
        'POST',
        `wallet/admin/settlements/${ID}/reject`,
        { reasonCode: 'payment-not-found' },
        'csrf',
      ],
    ]);
  });

  it('gives the admin who asked no decision', async () => {
    entries = [{ ...ROW, own: true, canDecide: false }];
    show();
    expect(await screen.findByText(/A different admin has to decide them/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Actions for/ })).toBeNull();
  });

  it('says why there is nothing to select for an admin who may only look', async () => {
    entries = [{ ...ROW, canDecide: false }];
    show();
    expect(
      await screen.findByText(/You can see these settlements but not decide them/),
    ).toBeTruthy();
  });

  it.each([
    ['wallet.balance-changed', 409, /Reject it with the reason/],
    ['wallet.settlement-decided', 409, /Someone already decided this settlement/],
    ['wallet.settlement-expired', 409, /The credit is still in the wallet/],
    ['wallet.approver-is-requester', 403, /You asked for this settlement/],
    ['wallet.customer-not-found', 404, /account is disabled or gone/],
    ['access.denied', 403, /You cannot decide settlements/],
    ['network', 0, /Check whether the settlement is still in the list/],
  ])('says why after %s, and reads the rows again', async (code, status, text) => {
    answers = [refused(status, code)];
    show();
    await ask('Approve…');
    typeId();
    fireEvent.click(button('Approve settlement'));
    expect(await screen.findByText(text)).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(reads()).toHaveLength(2));
    await waitFor(() => expect(document.activeElement).toBe(listTop()));
  });

  it('keeps the dialog when the two-step code is cancelled', async () => {
    answers = [refused(403, STEP_UP_CANCELLED)];
    show();
    await ask('Approve…');
    typeId();
    fireEvent.click(button('Approve settlement'));
    await waitFor(() => expect(button('Approve settlement').disabled).toBe(false));
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(reads()).toHaveLength(1);
  });

  it('offers no old rows when they cannot be read, but a way to try again', async () => {
    call.mockResolvedValueOnce(refused(503, 'wallet.unavailable'));
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('SUP-1042')).toBeTruthy();
  });

  it('says when more wait than it shows', async () => {
    more = true;
    show();
    expect(await screen.findByText(/^More settlements are waiting/)).toBeTruthy();
  });
});
