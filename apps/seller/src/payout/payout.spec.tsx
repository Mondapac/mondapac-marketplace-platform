// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const refresh = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { payoutProblemOf } from './errors.ts';
import { PayoutAccountView } from './payout-account.tsx';
import type { PayoutAccount, StripeReturn } from './types.ts';
import { expectToast } from '../../test/toast-spy.ts';

const call = vi.mocked(callApi);
const account = (over: Partial<PayoutAccount> = {}): PayoutAccount => ({
  status: 'not-connected',
  ready: false,
  requirementsDue: 0,
  requirementsPastDue: false,
  secondFactorActive: true,
  coolingOffUntil: null,
  payoutsPaused: false,
  replacement: null,
  changes: [],
  ...over,
});

const assign = vi.fn();

beforeEach(() => {
  call.mockReset();
  assign.mockReset();
  vi.stubGlobal('location', { ...window.location, assign });
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function mount(initial: PayoutAccount, back: StripeReturn = null, canManage = true) {
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <PayoutAccountView initial={initial} csrfToken="csrf-1" canManage={canManage} back={back} />
    </NextIntlClientProvider>,
  );
}

const open = (name: string) => {
  fireEvent.click(screen.getByRole('button', { name }));
  // The shared code dialog of the panel, the same one every guarded action opens.
  return screen.getByRole('dialog', { name: 'Confirm it is you' });
};
const boxes = (dialog: HTMLElement) =>
  within(dialog).getAllByRole('textbox', { name: /Digit \d of 6/ });
/** Pastes an app code into the boxes: the last digit sends it, as in the admin panel. */
const enter = (dialog: HTMLElement, code: string) => {
  fireEvent.paste(boxes(dialog)[0] as HTMLElement, { clipboardData: { getData: () => code } });
};
/** Switches to a backup code and sends it with Verify. */
const enterBackup = (dialog: HTMLElement, code: string) => {
  fireEvent.click(within(dialog).getByRole('button', { name: 'Use a backup code instead' }));
  fireEvent.change(within(dialog).getByLabelText('Backup code'), { target: { value: code } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Verify' }));
};

describe('a closed payout account', () => {
  const closed = (replacement: string, over: Partial<PayoutAccount> = {}) =>
    account({ status: 'rejected', requirementsDue: 2, replacement, ...over });

  it('is replaced with a code: the new account opens at Stripe', async () => {
    call.mockResolvedValue({
      ok: true,
      status: 200,
      body: { ...account({ status: 'not-started' }), url: 'https://connect.stripe.com/setup/x' },
    });
    mount(closed('available'));
    expect(screen.getByText('Closed')).toBeTruthy();
    expect(screen.queryByText('Details still needed')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Review details on Stripe' })).toBeNull();
    enter(open('Connect a new payout account'), '123456');
    await waitFor(() => expect(assign).toHaveBeenCalled());
    expect(call).toHaveBeenCalledWith(
      'POST',
      'payments/seller/payout-account',
      { code: '123456' },
      'csrf-1',
    );
  });

  it('waits while our team looks into a report', () => {
    mount(closed('under-review'));
    expect(screen.getByText(/after our team has looked into the report below/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Connect a new payout account' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Check status' })).toBeTruthy();
  });

  it('waits for nothing: no waiting period and no pause of an account that is gone', () => {
    const later = new Date(Date.now() + 86_400_000).toISOString();
    mount(closed('available', { coolingOffUntil: later, payoutsPaused: true }));
    expect(screen.queryByText(/Waiting period after a bank account change/)).toBeNull();
    expect(screen.queryByText(/Payouts are paused until then/)).toBeNull();
  });

  it('names a report that came in meanwhile', async () => {
    call.mockResolvedValue({
      ok: false,
      failure: { status: 409, code: 'payments.payout-account.under-review' },
    } as never);
    mount(closed('available'));
    enter(open('Connect a new payout account'), '123456');
    expect(await screen.findByText(/still looking into a report/)).toBeTruthy();
  });
});

describe('payout account page frame', () => {
  it('uses the settings template: a header, two sections, and no save bar', () => {
    mount(account({ status: 'enabled', ready: true }));
    expect(screen.getByRole('heading', { level: 1, name: 'Payout account' })).toBeTruthy();
    expect(screen.queryByText(/Mondapac never sees your bank details/)).toBeNull();
    const sections = screen.getAllByRole('heading', { level: 2 }).map((node) => node.textContent);
    expect(sections).toEqual(['Status', 'Recent changes']);
    // Nothing on this page is saved with a bar: its one action asks for a code of its own.
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Review details on Stripe' })).toBeTruthy();
  });
});

describe('payout account status', () => {
  it('says not connected and offers to connect', () => {
    mount(account());
    expect(screen.getAllByText('Not connected').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Connect payout account' })).toBeTruthy();
    expect(screen.getByText('No changes yet.')).toBeTruthy();
  });

  it.each([
    ['not-started', 'Not started', 'Continue on Stripe'],
    ['pending', 'Pending', 'Continue on Stripe'],
    ['restricted', 'Restricted', 'Continue on Stripe'],
    ['enabled', 'Enabled', 'Review details on Stripe'],
    ['rejected', 'Rejected', 'Review details on Stripe'],
  ])('shows %s with the matching action', (status, label, action) => {
    mount(account({ status }));
    expect(screen.getByText(label, { selector: 'span' })).toBeTruthy();
    expect(screen.getByRole('button', { name: action })).toBeTruthy();
  });

  it('shows readiness, requirements due and past due', () => {
    mount(account({ status: 'restricted', requirementsDue: 3, requirementsPastDue: true }));
    expect(screen.getByText('Not ready for payouts')).toBeTruthy();
    expect(screen.getByText('3 items')).toBeTruthy();
    expect(screen.getByText(/past due/i, { selector: '[role="alert"]' })).toBeTruthy();
  });

  it('shows a ready account', () => {
    mount(account({ status: 'enabled', ready: true }));
    expect(screen.getByText('Ready for payouts')).toBeTruthy();
    expect(screen.getByText('None')).toBeTruthy();
  });

  it('shows the waiting period and paused payouts while it runs', () => {
    vi.useFakeTimers({ now: new Date('2026-10-14T00:00:00.000Z'), toFake: ['Date'] });
    mount(
      account({
        status: 'enabled',
        coolingOffUntil: '2026-10-16T03:30:00.000Z',
        payoutsPaused: true,
      }),
    );
    expect(screen.getByText('Waiting period after a bank account change')).toBeTruthy();
    expect(screen.getByText(/16 Oct 2026/)).toBeTruthy();
    expect(screen.getByText(/Payouts are paused until then/)).toBeTruthy();
    expect(
      screen.getByText('Account approved. Payouts start after the waiting period.'),
    ).toBeTruthy();
    expect(screen.queryByText('Not ready for payouts')).toBeNull();
  });

  it('leaves the waiting-period notice out once the date has passed', () => {
    vi.useFakeTimers({ now: new Date('2026-10-20T00:00:00.000Z'), toFake: ['Date'] });
    mount(account({ status: 'enabled', coolingOffUntil: '2026-10-16T03:30:00.000Z' }));
    expect(screen.queryByText('Waiting period after a bank account change')).toBeNull();
  });

  it('lists the recent changes, newest first', () => {
    mount(
      account({
        status: 'enabled',
        changes: [
          {
            id: '0190b000-0000-7000-8000-000000000001',
            report: null,
            detectedAt: '2026-10-13T01:00:00.000Z',
            kind: 'updated',
          },
          {
            id: '0190b000-0000-7000-8000-000000000002',
            report: null,
            detectedAt: '2026-10-01T01:00:00.000Z',
            kind: 'initial',
          },
        ],
      }),
    );
    const items = screen.getAllByRole('listitem').map((li) => li.textContent);
    expect(items[0]).toContain('Bank account updated');
    expect(items[1]).toContain('First bank account added');
  });

  it('tells the seller they are back from Stripe, or that the link expired', () => {
    mount(account({ status: 'pending' }), 'return');
    expect(screen.getByText('Back from Stripe')).toBeTruthy();
    cleanup();
    mount(account({ status: 'pending' }), 'refresh');
    expect(screen.getByText('The Stripe link expired')).toBeTruthy();
  });

  it('refreshes the status on request', async () => {
    mount(account({ status: 'pending' }), 'return');
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: account({ status: 'enabled', ready: true }),
    });
    fireEvent.click(screen.getByRole('button', { name: 'Check status' }));
    expect(await screen.findByText('Ready for payouts')).toBeTruthy();
    await expectToast('Checked just now');
    expect(call).toHaveBeenCalledWith('GET', 'payments/seller/payout-account');
  });
});

describe('two-step sign-in off', () => {
  it('explains and links to Security instead of the button', () => {
    mount(account({ secondFactorActive: false }));
    expect(screen.queryByRole('button', { name: 'Connect payout account' })).toBeNull();
    const link = screen.getByRole('link', { name: 'Go to Security' });
    expect(link.getAttribute('href')).toBe('/account/security');
  });

  it('shows no action to someone without the manage key', () => {
    mount(account(), null, false);
    expect(screen.queryByRole('button', { name: 'Connect payout account' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Go to Security' })).toBeNull();
  });
});

describe('code dialog', () => {
  it('is the shared code dialog: boxes, the wait note and a backup code link', () => {
    mount(account());
    const dialog = open('Connect payout account');
    expect(dialog.textContent).toContain(
      'Enter the 6-digit code from your authenticator app to open Stripe and manage your payout account.',
    );
    expect(dialog.textContent).toContain('Just signed in?');
    expect(boxes(dialog)).toHaveLength(6);
    expect(within(dialog).getByRole('button', { name: 'Use a backup code instead' })).toBeTruthy();
  });

  it('connects as soon as the sixth digit is in, and goes to Stripe without keeping the address', async () => {
    mount(account());
    const dialog = open('Connect payout account');
    call.mockResolvedValueOnce({
      ok: true,
      status: 201,
      body: {
        ...account({ status: 'not-started' }),
        url: 'https://connect.stripe.com/setup/e/abc',
      },
    });
    enter(dialog, '123 456');
    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith('https://connect.stripe.com/setup/e/abc'),
    );
    expect(call).toHaveBeenCalledWith(
      'POST',
      'payments/seller/payout-account',
      { code: '123456' },
      'csrf-1',
    );
  });

  it('uses the link route once the account exists, with a backup code', async () => {
    mount(account({ status: 'pending' }));
    const dialog = open('Continue on Stripe');
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: { ...account({ status: 'pending' }), url: 'https://connect.stripe.com/x' },
    });
    enterBackup(dialog, 'ABCD-EFGH');
    await waitFor(() => expect(assign).toHaveBeenCalled());
    expect(call).toHaveBeenCalledWith(
      'POST',
      'payments/seller/payout-account/link',
      { code: 'ABCDEFGH' },
      'csrf-1',
    );
  });

  it('asks for the whole code before calling', () => {
    mount(account());
    const dialog = open('Connect payout account');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Verify' }));
    expect(within(dialog).getByText('Enter your code.')).toBeTruthy();
    fireEvent.change(boxes(dialog)[0] as HTMLElement, { target: { value: '1' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Verify' }));
    expect(within(dialog).getByText('Enter all 6 digits.')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
  });

  it('clears the boxes on a wrong code', async () => {
    mount(account());
    const dialog = open('Connect payout account');
    call.mockResolvedValueOnce({
      ok: false,
      failure: { status: 400, code: 'second-factor.invalid' },
    });
    enter(dialog, '000000');
    expect(await within(dialog).findByText(/That code is not right/)).toBeTruthy();
    expect(boxes(dialog).every((box) => (box as HTMLInputElement).value === '')).toBe(true);
    expect(assign).not.toHaveBeenCalled();
  });

  it.each([
    [
      { status: 403, code: 'payments.payout-account.second-factor-required' },
      /Turn on two-step sign-in/,
    ],
    [{ status: 503, code: 'payments.unavailable' }, /Payments are not available/],
  ])('shows the refusal %o', async (failure, text) => {
    mount(account());
    const dialog = open('Connect payout account');
    call.mockResolvedValueOnce({ ok: false, failure });
    enter(dialog, '000000');
    expect(await within(dialog).findByText(text)).toBeTruthy();
    expect(assign).not.toHaveBeenCalled();
  });

  it('counts down a lock-out with Verify off', async () => {
    mount(account());
    const dialog = open('Connect payout account');
    call.mockResolvedValueOnce({
      ok: false,
      failure: { status: 429, code: 'second-factor.locked', details: { retryAfterSeconds: 120 } },
    });
    enter(dialog, '000000');
    await within(dialog).findByText(/Try again in 2 minutes/);
    expect(within(dialog).getByText(/\(2:00 left\)|\(1:5\d left\)/)).toBeTruthy();
    expect(within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Verify' }).disabled).toBe(
      true,
    );
  });

  it('closes with Cancel and forgets the code', () => {
    mount(account());
    const dialog = open('Connect payout account');
    fireEvent.change(boxes(dialog)[0] as HTMLElement, { target: { value: '1' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Confirm it is you' })).toBeNull();
    const again = open('Connect payout account');
    expect(boxes(again).every((box) => (box as HTMLInputElement).value === '')).toBe(true);
  });
});

describe('payoutProblemOf', () => {
  it('reads the code field, not the status', () => {
    expect(payoutProblemOf({ status: 401, code: 'second-factor.invalid' }).key).toBe('invalid');
    expect(payoutProblemOf({ status: 0, code: 'network' }).key).toBe('unavailable');
    expect(payoutProblemOf({ status: 500, code: 'x' }).key).toBe('unknown');
  });
});

describe('"This wasn\'t me"', () => {
  const ID = '0190b000-0000-7000-8000-000000000009';
  const report = {
    ...{ state: 'open', channel: 'seller-panel', reportedAt: '2026-10-13T02:00:00.000Z' },
    ...{ withdrawnAt: null, pauseEndedAt: null, resolution: null, resolvedAt: null },
  };
  const changed = (over: Partial<typeof report> | null = null, more: Partial<PayoutAccount> = {}) =>
    account({
      status: 'enabled',
      ready: true,
      changes: [
        {
          ...{ id: ID, detectedAt: '2026-10-13T01:00:00.000Z', kind: 'updated' },
          report: over === null ? null : { ...report, ...over },
        },
      ],
      ...more,
    });
  const step = (name: RegExp, confirm: string) => {
    fireEvent.click(screen.getByRole('button', { name }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: confirm }));
    return screen.getByRole('dialog', { name: 'Confirm it is you' });
  };

  it('explains, asks for a code, reports the change and shows the hold', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: changed({}, { payoutsPaused: true }) });
    mount(changed());
    expect(screen.queryByText('Your payouts are on hold')).toBeNull();
    const dialog = step(/^This wasn't me: Bank account updated/, 'Report and hold payouts');
    expect(call).not.toHaveBeenCalled();
    enter(dialog, '123456');
    expect(await screen.findByText('Your payouts are on hold')).toBeTruthy();
    expect(call).toHaveBeenCalledWith(
      'POST',
      `payments/seller/payout-account/changes/${ID}/report`,
      { code: '123456' },
      'csrf-1',
    );
    expect(screen.getByText(/You reported on .* that this wasn't you/)).toBeTruthy();
    expect(screen.getByText('Not ready for payouts')).toBeTruthy();
    expect(screen.queryByText(/paused until then/)).toBeNull();
    expect(screen.queryByRole('button', { name: /^This wasn't me/ })).toBeNull();
  });

  it('takes an own report back, and keeps the hold until the team has confirmed it', async () => {
    const withdrawn = { state: 'withdrawn', withdrawnAt: '2026-10-14T02:00:00.000Z' };
    call.mockResolvedValue({ ok: true, status: 200, body: changed(withdrawn as never) });
    mount(changed({}));
    enter(step(/^It was me/, 'Yes, it was me'), '123456');
    expect(await screen.findByText(/stay on hold until our team has confirmed it/)).toBeTruthy();
    expect(call.mock.calls[0]?.[1]).toBe(`payments/seller/payout-account/changes/${ID}/withdraw`);
    expect(screen.getByText('Your payouts are on hold')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^It was me/ })).toBeNull();
  });

  it.each([
    [{ channel: 'support' }, /Mondapac support reported this change for you/, true],
    [
      { state: 'settled', resolution: 'owner-confirmed', resolvedAt: '2026-10-15T01:00:00.000Z' },
      /Our team confirmed on .* that this change was yours/,
      false,
    ],
    [
      { state: 'settled', resolution: 'account-closed', resolvedAt: '2026-10-15T01:00:00.000Z' },
      /the payout account was closed/,
      false,
    ],
  ])('offers no step for %j', (over, text, held) => {
    mount(changed(over as never));
    expect(screen.getByText(text)).toBeTruthy();
    expect(screen.queryAllByRole('button', { name: /wasn't me|It was me/ })).toEqual([]);
    expect(screen.queryByText('Your payouts are on hold') !== null).toBe(held);
  });

  it('says that the pause at Stripe ended, and what to do without two-step sign-in', () => {
    mount(
      changed({ pauseEndedAt: '2026-10-27T01:00:00.000Z' } as never, { secondFactorActive: false }),
    );
    expect(screen.getByText(/The pause at Stripe ended on/)).toBeTruthy();
    cleanup();
    mount(changed(null, { secondFactorActive: false }));
    expect(screen.queryByRole('button', { name: /^This wasn't me/ })).toBeNull();
    expect(screen.getByText(/or contact Mondapac support/)).toBeTruthy();
  });

  it('sends an owner who reports the same change again to support', async () => {
    call.mockResolvedValue({
      ok: false,
      failure: { status: 409, code: 'payments.payout-account.already-reported' },
    });
    mount(changed({}));
    enter(step(/^It was me/, 'Yes, it was me'), '123456');
    expect(await screen.findByText(/contact Mondapac support/)).toBeTruthy();
  });

  it('names a refusal in the code dialog and changes nothing', async () => {
    call.mockResolvedValue({
      ok: false,
      failure: { status: 409, code: 'payments.payout-account.report-not-withdrawable' },
    });
    mount(changed({}));
    enter(step(/^It was me/, 'Yes, it was me'), '123456');
    expect(await screen.findByText(/can only be ended by our team/)).toBeTruthy();
  });
});
