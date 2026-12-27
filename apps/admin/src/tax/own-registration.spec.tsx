// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
vi.mock('../step-up/step-up.tsx', async (load) => ({
  ...(await load<object>()),
  // The code dialog has its own tests: here every call goes straight on.
  useGuardedCall:
    () => (method: string, path: string, body: object, csrf: string, proof?: object) =>
      callApi(method as 'POST', path, body, csrf, proof as never),
}));

import { callApi } from '../api/client.ts';
import type { OwnPeriod, OwnRead, OwnRegistrations } from './own-registration-types.ts';
import { TaxSettingsPanel } from './settings-panel.tsx';
import { READINESS_CHECKS, type Readiness, type TaxSettings } from './settings-types.ts';

// Mondapac's own GST registration on the Tax settings page (tax section PR 1.8, ADR-0073 decision 6).

const call = vi.mocked(callApi);
const PATH = 'tax/admin/own-registrations';
const REASON = 'The letter of the tax office came today.';
const step = { at: '2027-01-13T01:00:00Z', by: 'Sara', reason: REASON };
const periodOf = (id: string, patch: Partial<OwnPeriod> = {}): OwnPeriod => ({
  id,
  version: 2,
  status: 'recorded',
  registered: true,
  startsOn: '2027-01-15',
  replacesId: null,
  ordersAffected: 0,
  subject: `${id}:2`,
  blockedBy: null,
  prepared: { ...step, reason: null },
  recorded: step,
  ended: null,
  ...patch,
});
const draftOf = (id: string, patch: Partial<OwnPeriod> = {}) =>
  periodOf(id, { version: 1, status: 'draft', subject: `${id}:1`, recorded: null, ...patch });
const ownOf = (patch: Partial<OwnRegistrations> = {}): OwnRegistrations => ({
  today: '2027-01-20',
  timeZone: 'Australia/Brisbane',
  status: 'unknown',
  inForceId: null,
  draft: null,
  periods: [],
  history: [],
  ...patch,
});
const NO = periodOf('p1', { registered: false, startsOn: '2026-12-01' });
const YES = periodOf('p2');
const BOTH = ownOf({ status: 'registered', inForceId: 'p2', periods: [YES, NO] });
const setting = (code: string, value: string) => ({
  code,
  value,
  version: 1,
  updatedAt: null,
  review: { reviewed: false },
});
const SETTINGS: TaxSettings = {
  settings: [
    setting('tax-seller-threshold', 'AUD:7500000'),
    setting('tax-seller-warning-percent', '80'),
    setting('tax-report-period', 'quarter'),
    setting('tax-difference-days', '14'),
    setting('tax-second-admin', 'off'),
  ],
  currency: 'AUD',
  yearStartMonth: 7,
  invoiceLimits: null,
  proposals: [],
  secondAdmins: 2,
};
const check = READINESS_CHECKS.find(({ id }) => id === 'registration')!;
const ok = <T,>(body: T) => ({ ok: true as const, status: 200, body });
const fail = (status: number, code: string, details?: object) => ({
  ok: false as const,
  failure: { status, code, ...(details === undefined ? {} : { details }) },
});
const mount = (own: OwnRead, canManageOwn = true) => {
  const done = { open: 0, total: 1 };
  const readiness: Readiness = {
    registration: own === null || own === 'no-access' ? own : check.countOf(own),
    categories: done,
    products: done,
    sellers: done,
    buying: done,
    answers: done,
  };
  render(
    <NextIntlClientProvider locale="en-AU" timeZone="UTC" messages={messages}>
      <TaxSettingsPanel
        initial={SETTINGS}
        initialReadiness={readiness}
        initialOwn={own}
        canManage
        canManageOwn={canManageOwn}
        csrfToken="csrf"
      />
    </NextIntlClientProvider>,
  );
};
const section = () => within(screen.getByRole('group', { name: "Mondapac's GST registration" }));
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const writes = () => call.mock.calls.filter(([method]) => method !== 'GET');

vi.setConfig({ testTimeout: 30_000 });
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

describe("Mondapac's own GST registration", () => {
  it('is unknown without a recorded status, and never "not registered"', () => {
    mount(ownOf());
    const status = within(screen.getByTestId('tax-own-status'));
    expect(status.getByText('Unknown')).toBeTruthy();
    expect(section().queryByText('Not registered')).toBeNull();
    const row = within(screen.getByTestId('tax-check-registration'));
    expect(row.getByText('Needs you')).toBeTruthy();
    expect(row.getByRole('link', { name: 'Open registration' }).getAttribute('href')).toBe(
      '#own-registration',
    );
    expect(screen.getByText('Not ready for real sales. 1 check below is open.')).toBeTruthy();
  });

  it('shows the status in force and its days, and offers to withdraw the last one only', () => {
    mount(BOTH);
    expect(screen.getByText('Since 15 Jan 2027.')).toBeTruthy();
    expect(within(screen.getByTestId('tax-check-registration')).getByText('Done')).toBeTruthy();
    expect(section().getAllByRole('button', { name: /^Correct:/ })).toHaveLength(2);
    expect(
      section()
        .getAllByRole('button', { name: /^Withdraw:/ })
        .map((b) => b.ariaLabel),
    ).toEqual(['Withdraw: Registered from 15 Jan 2027']);
  });

  it('only shows without the manage key, and says so without the view key', () => {
    mount(ownOf({ draft: draftOf('d1') }), false);
    expect(section().queryAllByRole('button')).toHaveLength(0);
    cleanup();
    mount('no-access');
    expect(section().getByText(/Your role cannot see/)).toBeTruthy();
  });

  it('prepares a status, then records it with a reason and a code for that row', async () => {
    const draft = draftOf('d1', { ordersAffected: 14 });
    mount(ownOf());
    press('Enter the status');
    press('Continue');
    expect(screen.getByText('Choose the status.')).toBeTruthy();
    expect(screen.getByText('Enter the first day.')).toBeTruthy();
    expect(writes()).toEqual([]);

    call.mockResolvedValueOnce(ok({ id: 'd1', version: 1 }));
    call.mockResolvedValueOnce(ok(ownOf({ draft })));
    fireEvent.click(screen.getByRole('radio', { name: /^Registered/ }));
    fireEvent.change(screen.getByLabelText(/^First day/), { target: { value: '2027-01-15' } });
    press('Continue');
    expect(await screen.findByText('Record this status?')).toBeTruthy();
    expect(call).toHaveBeenCalledWith(
      'POST',
      PATH,
      { registered: true, startsOn: '2027-01-15', replacesId: null },
      'csrf',
      undefined,
    );
    expect(screen.getByText(/^14 paid orders fall in the time/)).toBeTruthy();
    press('Record status');
    expect(screen.getByText('Write at least 10 characters.')).toBeTruthy();

    call.mockResolvedValueOnce(ok({ id: 'd1', version: 2 }));
    call.mockResolvedValueOnce(
      ok(ownOf({ status: 'registered', inForceId: 'd1', periods: [periodOf('d1')] })),
    );
    fireEvent.change(screen.getByLabelText(/^Reason/), { target: { value: ` ${REASON} ` } });
    press('Record status');
    expect(await screen.findByText('Since 15 Jan 2027.')).toBeTruthy();
    expect(call).toHaveBeenCalledWith(
      'POST',
      `${PATH}/d1/record`,
      { version: 1, reason: REASON },
      'csrf',
      { actionKey: 'tax.own-registration.record', subject: 'd1:1' },
    );
    // The check of the readiness list follows, and the focus stays in the section.
    expect(within(screen.getByTestId('tax-check-registration')).getByText('Done')).toBeTruthy();
    await waitFor(() => expect(document.activeElement?.id).toBe('own-registration'));
  });

  it('says what is wrong with a correction beside the other days', async () => {
    mount(BOTH);
    press('Correct: Registered from 15 Jan 2027');
    press('Continue');
    expect(screen.getByText('Change the status or the day first.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/^First day/), { target: { value: '2026-11-01' } });
    call.mockResolvedValueOnce(
      fail(400, 'validation.failed', {
        fields: [{ path: 'startsOn', code: 'not-after-previous' }],
      }),
    );
    press('Continue');
    expect(
      await screen.findByText('Choose a day after the first day of the status before it.'),
    ).toBeTruthy();
    expect(writes()[0]![2]).toEqual({ registered: true, startsOn: '2026-11-01', replacesId: 'p2' });
  });

  it('withdraws the last status back to the one before it', async () => {
    mount(BOTH);
    press(/^Withdraw:/);
    expect(screen.getByTestId('tax-own-effect').textContent).toContain(
      '"Not registered from 1 Dec 2026" holds again.',
    );
    fireEvent.change(screen.getByLabelText(/^Reason/), { target: { value: REASON } });
    call.mockResolvedValueOnce(ok({ id: 'p2', version: 3 }));
    call.mockResolvedValueOnce(
      ok(ownOf({ status: 'not-registered', inForceId: 'p1', periods: [NO] })),
    );
    press('Withdraw status');
    expect(await screen.findByText('Since 1 Dec 2026.')).toBeTruthy();
    expect(writes()).toEqual([
      [
        'POST',
        `${PATH}/p2/withdraw`,
        { version: 2, reason: REASON },
        'csrf',
        { actionKey: 'tax.own-registration.withdraw', subject: 'p2:2' },
      ],
    ]);
  });

  it('says what a day ahead and a withdrawal do to the status and to payouts', () => {
    const ahead = { startsOn: '2027-02-01' };
    mount(ownOf({ draft: draftOf('d1', ahead) }));
    press('Record');
    expect(screen.getByText('Real payouts wait until 1 Feb 2027.')).toBeTruthy();
    expect(screen.getByText(/^Orders placed from 1 Feb 2027 get this status/)).toBeTruthy();
    cleanup();

    mount(ownOf({ periods: [periodOf('p3', ahead)] }));
    expect(
      screen.getByText(/^No status holds yet. The first one starts on 1 Feb 2027/),
    ).toBeTruthy();
    press(/^Withdraw:/);
    expect(screen.getByText(/will not start. The status stays unknown/)).toBeTruthy();
    cleanup();

    mount(ownOf({ status: 'registered', inForceId: 'p2', periods: [YES] }));
    press(/^Withdraw:/);
    expect(
      screen.getByText('Real payouts to sellers stop until a status is recorded.'),
    ).toBeTruthy();
    cleanup();

    // A correction between two days names the day that ends it.
    const draft = draftOf('d1', { registered: false, startsOn: '2026-11-01', replacesId: 'p1' });
    mount({ ...BOTH, draft });
    press('Record');
    expect(screen.getByText(/^New orders are not affected/)).toBeTruthy();
    expect(screen.queryByText('Payouts')).toBeNull();
  });

  it('says that the orders could not be counted', () => {
    mount(ownOf({ draft: draftOf('d1', { ordersAffected: null }) }));
    press('Record');
    expect(screen.getByText(/could not be counted, so this cannot be confirmed/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Record status' })).toBeNull();
  });

  it('names the first day a status holds, when a later one is added', () => {
    const periods = [periodOf('p3', { startsOn: '2027-02-01' })];
    mount(ownOf({ periods, draft: draftOf('d1', { registered: false, startsOn: '2027-03-01' }) }));
    press('Record');
    expect(screen.getByText('Real payouts wait until 1 Feb 2027.')).toBeTruthy();
  });

  it('keeps the focus in the section when the dialog opened by the drawer is closed', async () => {
    mount(ownOf());
    press('Enter the status');
    fireEvent.click(screen.getByRole('radio', { name: /^Registered/ }));
    fireEvent.change(screen.getByLabelText(/^First day/), { target: { value: '2027-01-15' } });
    call.mockResolvedValueOnce(ok({ id: 'd1', version: 1 }));
    call.mockResolvedValueOnce(ok(ownOf({ draft: draftOf('d1') })));
    press('Continue');
    await screen.findByText('Record this status?');
    press('Back');
    await waitFor(() => expect(document.activeElement?.id).toBe('own-registration'));
  });

  it('asks before it discards a prepared status', async () => {
    mount(ownOf({ draft: draftOf('d1') }));
    press('Discard');
    expect(writes()).toEqual([]);
    const dialog = within(screen.getByRole('dialog'));
    call.mockResolvedValueOnce(ok({ id: 'd1', version: 1 }));
    call.mockResolvedValueOnce(ok(ownOf()));
    fireEvent.click(dialog.getByRole('button', { name: 'Discard' }));
    await waitFor(() => expect(screen.queryByTestId('tax-own-draft')).toBeNull());
    expect(writes()).toEqual([['POST', `${PATH}/d1/discard`, { version: 1 }, 'csrf', undefined]]);
  });

  it('says why a second admin has to record or cannot withdraw', () => {
    mount(ownOf({ draft: draftOf('d1', { blockedBy: 'tax.second-admin-required' }) }));
    expect(section().getByText(/another admin has to approve it/)).toBeTruthy();
    expect(section().queryByRole('button', { name: 'Record' })).toBeNull();
    cleanup();
    const blockedBy = 'tax.second-admin-no-step';
    mount(ownOf({ status: 'registered', inForceId: 'p2', periods: [{ ...YES, blockedBy }] }));
    expect(section().getByText(/cannot be withdrawn while a second admin/)).toBeTruthy();
    expect(section().queryByRole('button', { name: /^Withdraw:/ })).toBeNull();
  });

  it('reads the section again when it could not be read', async () => {
    mount(null);
    call.mockResolvedValueOnce(ok(BOTH));
    fireEvent.click(section().getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Since 15 Jan 2027.')).toBeTruthy();
    expect(within(screen.getByTestId('tax-check-registration')).getByText('Done')).toBeTruthy();
  });
});
