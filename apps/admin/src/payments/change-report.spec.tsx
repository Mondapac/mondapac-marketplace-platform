// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { AccountDetail } from './account-detail.tsx';
import { accountsAccess, type ConnectedAccountDetail, type PayoutChangeReport } from './types.ts';

// "This wasn't me" about a seller's payout account, on the account's page (condition HP-2).

const call = vi.mocked(callApi);
const SELLER = '0190a000-0000-7000-8000-000000000001';
const CHANGE = '0190b000-0000-7000-8000-000000000001';
const BASE = `payments/admin/connected-accounts/${SELLER}/changes/${CHANGE}`;
const KEY = 'payments.payout-account-report.manage';

const report = (over: Partial<PayoutChangeReport> = {}): PayoutChangeReport => ({
  ...{ state: 'open', channel: 'seller-panel', reportedAt: '2026-10-13T02:00:00.000Z' },
  ...{ withdrawnAt: null, pauseEndedAt: null, resolution: null, resolvedAt: null },
  ...over,
});
const WITHDRAWN = report({ state: 'withdrawn', withdrawnAt: '2026-10-14T02:00:00.000Z' });
const detail = (
  told: PayoutChangeReport | null = null,
  status = 'enabled',
): ConnectedAccountDetail => ({
  ...{ sellerId: SELLER, sellerName: 'Cedar Lane Halal Meats', status, ready: true },
  ...{ requirementsDue: 0, requirementsPastDue: false, coolingOffUntil: null },
  ...{ payoutsPaused: true, lastReadAt: null, createdAt: '2026-10-01T00:00:00.000Z' },
  ...{ accountNumber: 1, closedAt: null, closable: true },
  changes: [{ id: CHANGE, detectedAt: '2026-10-13T01:00:00.000Z', kind: 'updated', report: told }],
});

function mount(account: ConnectedAccountDetail, keys: readonly string[] = [KEY]) {
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <AccountDetail account={account} csrfToken="c" access={accountsAccess(keys)} />
    </NextIntlClientProvider>,
  );
}
const steps = () =>
  screen.queryAllByRole('button', { name: /^(Report|Settle)/ }).map((b) => b.textContent);
const take = (button: RegExp, confirm: string) => {
  fireEvent.click(screen.getByRole('button', { name: button }));
  const dialog = screen.getByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: confirm }));
  return dialog;
};

beforeEach(() => {
  call.mockReset();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('closing the account at Stripe', () => {
  const CLOSE = 'payments.connected-account.close';
  const closed = (told: PayoutChangeReport | null = null): ConnectedAccountDetail => ({
    ...detail(told, 'rejected'),
    ...{ closedAt: '2026-10-15T02:00:00.000Z', closable: false },
  });
  const card = () => screen.queryByText('Close this account at Stripe');

  it('explains first, closes it and says what the seller can do now', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: closed() });
    mount(detail(), [CLOSE]);
    fireEvent.click(screen.getByRole('button', { name: 'Close account' }));
    const dialog = screen.getByRole('dialog', { name: 'Close this payout account for good?' });
    expect(dialog.textContent).toContain('Cedar Lane Halal Meats');
    expect(call).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close account' }));
    expect(await screen.findByText(/^Closed at Stripe on/)).toBeTruthy();
    expect(call).toHaveBeenCalledWith(
      'POST',
      `payments/admin/connected-accounts/${SELLER}/close`,
      {},
      'c',
    );
    expect(screen.getByText(/can now connect a new payout account/)).toBeTruthy();
    expect(card()).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps the dialog open with the reason of a refusal', async () => {
    call.mockResolvedValue({
      ok: false,
      failure: { status: 409, code: 'payments.connected-account.balance-remaining' },
    } as never);
    mount(detail(), [CLOSE]);
    fireEvent.click(screen.getByRole('button', { name: 'Close account' }));
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Close account' }),
    );
    expect(await screen.findByText(/still money in this account/)).toBeTruthy();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('is offered only with the key and for an account that is open at Stripe', () => {
    mount(detail(), [KEY]);
    expect(card()).toBeNull();
    cleanup();
    mount(closed(report()), [CLOSE, KEY, 'payments.connected-account.follow-up']);
    expect(card()).toBeNull();
    expect(screen.queryByRole('button', { name: 'Check now' })).toBeNull();
    expect(screen.getByText(/^Reported and closed at Stripe on /)).toBeTruthy();
    expect(screen.queryByText('Reported: "This wasn\'t me"')).toBeNull();
    cleanup();
    mount(closed(report({ state: 'settled', resolution: 'account-closed' })), [KEY]);
    expect(screen.getByText(/release the hold in Payouts when you are sure/)).toBeTruthy();
    // A late report about it: nothing is left to pause at Stripe.
    fireEvent.click(screen.getByRole('button', { name: /^Report for the seller/ }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/this change was made on is already closed/)).toBeTruthy();
    expect(within(dialog).queryByText(/paused for up to 14 days/)).toBeNull();
  });
});

describe('a reported payout account change', () => {
  it('reports for the seller and shows the hold', async () => {
    call.mockResolvedValue({
      ok: true,
      status: 200,
      body: detail(report({ channel: 'support' })),
    });
    mount(detail());
    take(/^Report for the seller/, 'Report and hold payouts');
    expect(await screen.findByText('Reported: "This wasn\'t me"')).toBeTruthy();
    expect(call).toHaveBeenCalledWith('POST', `${BASE}/report`, {}, 'c');
    expect(screen.getByText(/An admin reported this change/)).toBeTruthy();
    // Nothing more to do from here until Stripe has closed the account.
    expect(steps()).toEqual([]);
    expect(
      screen.getByText('You can settle it when the payout account is closed at Stripe.'),
    ).toBeTruthy();
  });

  it.each([
    ['open', report(), 'enabled', ['Report for the seller']],
    ['reported by support', report({ channel: 'support' }), 'enabled', []],
    [
      'open, account closed',
      report(),
      'rejected',
      ['Report for the seller', 'Settle: the account is closed'],
    ],
    [
      'taken back',
      WITHDRAWN,
      'enabled',
      ['Report for the seller', "Settle: the change was the owner's"],
    ],
    [
      'taken back, account closed',
      WITHDRAWN,
      'rejected',
      [
        'Report for the seller',
        "Settle: the change was the owner's",
        'Settle: the account is closed',
      ],
    ],
    [
      'settled',
      report({
        state: 'settled',
        resolution: 'owner-confirmed',
        resolvedAt: '2026-10-15T00:00:00Z',
      }),
      'rejected',
      ['Report for the seller'],
    ],
  ])('offers only the steps the server takes: %s', (_name, told, status, expected) => {
    mount(detail(told, status));
    expect(steps()).toEqual(expected);
  });

  it('settles a report about an earlier account that was closed and replaced', () => {
    const now = detail(report());
    mount({ ...now, accountNumber: 2, createdAt: now.changes[0]!.detectedAt });
    expect(steps()).toContain('Settle: the account is closed');
    cleanup();
    mount({ ...now, accountNumber: 2, createdAt: '2020-01-01T00:00:00Z' });
    expect(steps()).not.toContain('Settle: the account is closed');
  });

  it('settles, and says that the hold in Payouts stays', async () => {
    call.mockResolvedValue({
      ok: true,
      status: 200,
      body: detail(
        report({
          state: 'settled',
          resolution: 'owner-confirmed',
          resolvedAt: '2026-10-15T00:00:00Z',
        }),
      ),
    });
    mount(detail(WITHDRAWN));
    const dialog = take(/^Settle: the change was the owner's/, 'Settle');
    expect(dialog.textContent).toContain('Release it in Payouts when you are sure');
    expect(await screen.findByText(/the change was the owner's\.$/)).toBeTruthy();
    expect(call).toHaveBeenCalledWith(
      'POST',
      `${BASE}/resolve`,
      { resolution: 'owner-confirmed' },
      'c',
    );
    expect(screen.queryByText('Reported: "This wasn\'t me"')).toBeNull();
  });

  it('keeps the dialog open with the reason of a refusal', async () => {
    call.mockResolvedValue({
      ok: false,
      failure: { status: 409, code: 'payments.payout-account.report-settled' },
    });
    mount(detail(WITHDRAWN));
    take(/^Settle: the change was the owner's/, 'Settle');
    await waitFor(() =>
      expect(
        within(screen.getByRole('dialog')).getByText(/Another admin has settled/),
      ).toBeTruthy(),
    );
  });

  it('shows the state but no step without the permission', () => {
    mount(detail(WITHDRAWN), []);
    expect(steps()).toEqual([]);
    expect(screen.getByText(/took the report back on/)).toBeTruthy();
  });
});
