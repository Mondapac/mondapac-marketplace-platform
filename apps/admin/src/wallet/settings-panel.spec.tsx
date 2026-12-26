// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const guarded = vi.hoisted(() => vi.fn());
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
vi.mock('../step-up/step-up.tsx', async (original) => ({
  ...(await original<object>()),
  useGuardedCall: () => guarded,
}));

import { callApi } from '../api/client.ts';
import type { Limit, LimitChange, LimitPending } from '../limits/types.ts';
import { STEP_UP_CANCELLED } from '../step-up/step-up.tsx';
import { expectToast } from '../../test/toast-spy.ts';
import { SettingsPanel } from './settings-panel.tsx';

const call = vi.mocked(callApi);
const ok = (body: unknown) => ({ ok: true as const, status: 200, body });
const refused = (status: number, code: string) => ({
  ok: false as const,
  failure: { status, code },
});
const REASON = 'Agreed with finance today';

const limit = (over: Partial<Limit>): Limit => ({
  setting: 'balance-cap',
  unit: 'money',
  amount: '50000',
  min: '1',
  max: '200000',
  waits: 'raise',
  secondAdmin: false,
  since: null,
  followsId: null,
  pending: null,
  ...over,
});
const pending = (over: Partial<LimitPending> = {}): LimitPending => ({
  id: 'c1',
  amount: '7500',
  reason: 'More goodwill credit in December',
  requestedAt: '2026-12-26T10:00:00Z',
  requestedBy: 'Sara K.',
  approvedBy: null,
  startsAt: null,
  cancellable: true,
  blockedBy: null,
  ...over,
});
const staffCap = (over: Partial<Limit> = {}) =>
  limit({ setting: 'admin-issue-cap', amount: '5000', max: '50000', secondAdmin: true, ...over });

let limits: readonly Limit[];
let history: readonly LimitChange[];
let currency: string;
let limitsFail: boolean;

async function mount(canManageLimits = true, canManage = true) {
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <SettingsPanel canManage={canManage} canManageLimits={canManageLimits} csrfToken="csrf" />
    </NextIntlClientProvider>,
  );
  await screen.findByRole('region', { name: 'Limits and times' });
}
const rowOf = async (name: string) => (await screen.findByText(name)).closest('tr')!;
const open = async (name: string, button: 'Change' | 'View the next change') => {
  fireEvent.click(await screen.findByRole('button', { name: `${button}: ${name}` }));
  return screen.getByRole('dialog');
};
const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = async (name: string) => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
    await Promise.resolve();
  });
};

const BALANCE = 'Most credit one customer can hold';
const STAFF = 'Most credit an admin gives alone, each time';

beforeEach(() => {
  vi.resetAllMocks();
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
  };
  limits = [limit({}), staffCap()];
  history = [];
  currency = 'AUD';
  limitsFail = false;
  call.mockImplementation((_method, path) => {
    if (path === 'wallet/admin/limits/history') return Promise.resolve(ok({ changes: history }));
    if (path === 'wallet/admin/limits') {
      return Promise.resolve(limitsFail ? refused(503, 'x') : ok({ currency, limits }));
    }
    return Promise.resolve(ok({ status: 'off', reason: null, updatedAt: null, version: 0 }));
  });
  guarded.mockResolvedValue(ok(undefined));
});
afterEach(cleanup);

describe('the limits of the customer wallet', () => {
  it('shows what is in force, since when and what comes next', async () => {
    limits = [
      limit({
        since: '2026-12-20T00:00:00Z',
        pending: pending({ amount: '60000', startsAt: '2026-12-29T10:00:00Z' }),
      }),
      staffCap({ pending: pending() }),
      limit({ setting: 'promo-expiry-months', unit: 'months', amount: '12' }),
    ];
    await mount();
    const balance = await rowOf(BALANCE);
    expect(balance.textContent).toContain('$500.00');
    expect(balance.textContent).toContain('20 Dec 2026');
    expect(balance.textContent).toContain('$600.00 from 29 Dec 2026, 10:00 am UTC');
    expect((await rowOf(STAFF)).textContent).toContain('$75.00Needs a second admin');
    const expiry = await rowOf('Promotional credit lasts');
    expect(expiry.textContent).toContain('12 months');
    expect(expiry.textContent).toContain('Starting value');
  });

  it('shows money of a currency without decimals as whole units', async () => {
    currency = 'JPY';
    await mount();
    expect((await rowOf(BALANCE)).textContent).toMatch(/50,000/);
  });

  it('never shows a number when the read fails, and reads again on request', async () => {
    limitsFail = true;
    await mount();
    expect(await screen.findByText('The limits and times could not be loaded.')).toBeTruthy();
    expect(screen.queryByText(BALANCE)).toBeNull();
    limitsFail = false;
    await press('Load again');
    expect(await screen.findByText(BALANCE)).toBeTruthy();
  });

  it('lets an admin without the right only look', async () => {
    limits = [limit({}), staffCap({ pending: pending() })];
    await mount(false);
    expect((await rowOf(BALANCE)).querySelector('button')).toBeNull();
    const dialog = await open(STAFF, 'View the next change');
    expect(dialog.textContent).toContain('More goodwill credit in December');
    expect(within(dialog).queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: 'Cancel this change' })).toBeNull();
  });

  it('says how a change takes effect, and sends it with a code for this very change', async () => {
    limits = [limit({ followsId: 'v1' })];
    await mount();
    const dialog = await open(BALANCE, 'Change');
    type(/^New amount \(AUD\)/, '400');
    expect(dialog.textContent).toContain('This change is in force at once.');
    type(/^New amount \(AUD\)/, '600');
    expect(dialog.textContent).toContain('starts 72 hours after you confirm it');
    type(/^Reason/, ` ${REASON} `);
    await press('Schedule change');
    expect(guarded).toHaveBeenCalledWith(
      'POST',
      'wallet/admin/limits',
      { setting: 'balance-cap', amount: '60000', followsId: 'v1', reason: REASON },
      'csrf',
      { actionKey: 'wallet.limit.change', subject: 'balance-cap:60000:v1' },
    );
    await expectToast(`Change scheduled: ${BALANCE}`);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('asks a second admin to approve a higher limit of an admin', async () => {
    await mount();
    const dialog = await open(STAFF, 'Change');
    type(/^New amount/, '75');
    expect(dialog.textContent).toContain('A second Platform Administrator has to approve');
    type(/^Reason/, REASON);
    await press('Ask for approval');
    expect(guarded.mock.calls[0]?.[4]).toEqual({
      actionKey: 'wallet.limit.change',
      subject: 'admin-issue-cap:7500:file',
    });
  });

  it('sends nothing while the amount or the reason is wrong', async () => {
    await mount();
    await open(BALANCE, 'Change');
    await press('Continue');
    expect(screen.getByText('This is the value in force. Enter another one.')).toBeTruthy();
    expect(screen.getByText('Write at least 10 characters.')).toBeTruthy();
    type(/^New amount/, '2000.01');
    expect(screen.getByText('Enter a value from $0.01 to $2,000.00.')).toBeTruthy();
    expect(guarded).not.toHaveBeenCalled();
  });

  it('keeps what was typed when the code dialog is closed or the change is refused', async () => {
    await mount();
    await open(BALANCE, 'Change');
    type(/^New amount/, '400');
    type(/^Reason/, REASON);
    guarded.mockResolvedValueOnce({
      ok: false,
      failure: { status: 0, code: STEP_UP_CANCELLED },
    });
    await press('Change now');
    expect(screen.queryByRole('alert')).toBeNull();
    guarded.mockResolvedValueOnce(refused(409, 'conflict.stale'));
    await press('Change now');
    expect(screen.getByRole('alert').textContent).toContain('Another admin changed this');
    await press('Load again');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByLabelText<HTMLInputElement>(/^New amount/).value).toBe('400');
    expect(screen.getByLabelText<HTMLTextAreaElement>(/^Reason/).value).toBe(REASON);
  });

  it('keeps the dialog and the last list when loading again fails', async () => {
    await mount();
    await open(BALANCE, 'Change');
    type(/^New amount/, '400');
    type(/^Reason/, REASON);
    guarded.mockResolvedValueOnce(refused(409, 'conflict.stale'));
    await press('Change now');
    limitsFail = true;
    await press('Load again');
    expect(screen.getByRole('alert').textContent).toContain('could not be loaded');
    expect(screen.getByLabelText<HTMLInputElement>(/^New amount/).value).toBe('400');
    limitsFail = false;
    await press('Load again');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: 'Change now' })).toBeTruthy();
  });

  it('says so when another change waits after loading again, and does not open that one', async () => {
    await mount();
    await open(BALANCE, 'Change');
    type(/^New amount/, '400');
    type(/^Reason/, REASON);
    guarded.mockResolvedValueOnce(refused(409, 'limit.pending'));
    await press('Change now');
    limits = [limit({ pending: pending() }), staffCap()];
    await press('Load again');
    expect(screen.getByRole('dialog', { name: 'This changed meanwhile' })).toBeTruthy();
    await press('Close');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('says so when the change to cancel has started', async () => {
    const startsAt = '2026-12-29T10:00:00Z';
    limits = [limit({ pending: pending({ startsAt }) })];
    await mount();
    await open(BALANCE, 'View the next change');
    await press('Cancel this change');
    type(/^Reason for cancelling/, REASON);
    guarded.mockResolvedValueOnce(refused(409, 'limit.started'));
    await press('Cancel this change');
    expect(screen.getByRole('alert').textContent).toContain('has started');
    limits = [limit({ amount: '7500', since: startsAt, followsId: 'c1' })];
    await press('Load again');
    expect(screen.getByRole('dialog', { name: 'This changed meanwhile' })).toBeTruthy();
    expect((await rowOf(BALANCE)).textContent).toContain('$75.00');
  });

  it('shows an error, not the old number, when the list cannot be read after a change', async () => {
    await mount();
    await open(BALANCE, 'Change');
    type(/^New amount/, '400');
    type(/^Reason/, REASON);
    limitsFail = true;
    await press('Change now');
    expect(await screen.findByText('The limits and times could not be loaded.')).toBeTruthy();
    expect(screen.queryByText(BALANCE)).toBeNull();
  });

  it('calls only the part view only that the role cannot change', async () => {
    const line = 'Your role can see these limits and times but not change them.';
    await mount(true, false);
    expect(await screen.findByRole('button', { name: `Change: ${BALANCE}` })).toBeTruthy();
    expect(screen.getByText('Partly view only')).toBeTruthy();
    expect(screen.queryByText(line)).toBeNull();
    cleanup();
    await mount(false, true);
    expect(await screen.findByText(line)).toBeTruthy();
    expect(screen.queryByText(/view only$/i)).toBeNull();
  });

  it('says when nobody could check who may approve', async () => {
    limits = [staffCap({ pending: pending({ blockedBy: 'access.unavailable' }) })];
    await mount();
    const dialog = await open(STAFF, 'View the next change');
    expect(dialog.textContent).toContain('Who may approve this could not be checked');
    expect(within(dialog).queryByRole('button', { name: 'Approve' })).toBeNull();
  });

  it('lets a second admin approve, and not the one who asked', async () => {
    limits = [staffCap({ pending: pending() })];
    await mount();
    await open(STAFF, 'View the next change');
    await press('Approve');
    expect(guarded).toHaveBeenCalledWith('POST', 'wallet/admin/limits/c1/approve', {}, 'csrf', {
      actionKey: 'wallet.limit.approve',
      subject: 'c1',
    });
    cleanup();
    limits = [staffCap({ pending: pending({ blockedBy: 'limit.second-admin-required' }) })];
    await mount();
    const dialog = await open(STAFF, 'View the next change');
    expect(dialog.textContent).toContain('You asked for this change');
    expect(within(dialog).queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(within(dialog).getByRole('button', { name: 'Cancel this change' })).toBeTruthy();
  });

  it('cancels a change before its start, with a reason and a code', async () => {
    limits = [limit({ pending: pending({ startsAt: '2026-12-29T10:00:00Z' }) })];
    await mount();
    await open(BALANCE, 'View the next change');
    await press('Cancel this change');
    expect(screen.getByRole('dialog').textContent).toContain('The value stays $500.00.');
    await press('Cancel this change');
    expect(guarded).not.toHaveBeenCalled();
    type(/^Reason for cancelling/, REASON);
    await press('Cancel this change');
    expect(guarded).toHaveBeenCalledWith(
      'POST',
      'wallet/admin/limits/c1/cancel',
      { reason: REASON },
      'csrf',
      { actionKey: 'wallet.limit.cancel', subject: 'c1' },
    );
  });

  it('offers no cancel in the last minute before the start', async () => {
    limits = [
      limit({ pending: pending({ startsAt: '2026-12-29T10:00:00Z', cancellable: false }) }),
    ];
    await mount();
    const dialog = await open(BALANCE, 'View the next change');
    expect(within(dialog).queryByRole('button', { name: 'Cancel this change' })).toBeNull();
  });

  it('keeps its dialogs outside the form of the page', async () => {
    await mount();
    expect((await open(BALANCE, 'Change')).closest('form')).toBeNull();
  });

  it('shows the history with the names, the values, the reasons and what became of it', async () => {
    history = [
      {
        id: 'c2',
        setting: 'admin-issue-cap',
        before: '5000',
        amount: '7500',
        reason: 'More goodwill credit in December',
        requestedAt: '2026-12-26T10:00:00Z',
        requestedBy: null,
        needsApproval: true,
        approvedAt: '2026-12-26T11:00:00Z',
        approvedBy: 'Omar H.',
        startsAt: '2026-12-29T11:00:00Z',
        cancelledAt: '2026-12-27T09:00:00Z',
        cancelledBy: 'Sara K.',
        cancelReason: 'Not needed after all',
      },
    ];
    await mount();
    fireEvent.click(await screen.findByRole('button', { name: 'View history' }));
    const drawer = await screen.findByRole('dialog', { name: 'History of limits and times' });
    await waitFor(() => expect(drawer.textContent).toContain('$75.00'));
    for (const text of [
      'Former team member',
      '$50.00',
      'More goodwill credit in December',
      'Approved by Omar H., 26 Dec 2026, 11:00 am UTC',
      'Cancelled by Sara K., 27 Dec 2026, 9:00 am UTC. Reason: Not needed after all',
    ]) {
      expect(drawer.textContent).toContain(text);
    }
    expect(drawer.textContent).not.toContain('Starts 29 Dec');
  });
});
