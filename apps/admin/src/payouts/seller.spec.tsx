// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import type { PayoutSettingCode } from '../commission-settings/payout-numbers.tsx';
import { StepUpProvider } from '../step-up/step-up.tsx';
import {
  isValueOutdated,
  sellerValueProblemOf,
  type SellerValuePreview,
} from '../commission-settings/seller-values.ts';
import type { PayoutTerms, SellerTerm } from './seller-types.ts';
import { PayoutTermsCard } from './terms-card.tsx';
import { GENERAL_TERMS } from '../../test/payout-terms-sample.ts';

const call = vi.mocked(callApi);
const SELLER = '0190a000-0000-7000-8000-0000000000c1';
const PATH = `commission-payouts/admin/sellers/${SELLER}/payout-terms`;
const NOW = '2026-12-27T02:00:00Z';
const START = '2027-01-26T14:00:00Z';
const ok = <T,>(body: T) => ({ ok: true as const, status: 200, body });
const refuse = (status: number, code: string, details?: object) => ({
  ok: false as const,
  failure: { status, code, ...(details === undefined ? {} : { details }) },
});
const terms = (
  over: Partial<Record<PayoutSettingCode, Partial<SellerTerm>>> = {},
  versions: PayoutTerms['versions'] = [],
): PayoutTerms => ({
  ...{ sellerId: SELLER, now: NOW, currency: 'AUD', timeZone: 'Australia/Brisbane', versions },
  settings: GENERAL_TERMS.map((term) => ({ ...term, ...over[term.setting] })),
});
const NEXT = { id: 'v2', number: 21, startsAt: START, cancellable: true, sellerTold: true };
const waiting = () =>
  terms({ 'payout-hold-carrier': { own: 14, versionId: 'v1', next: NEXT } }, [
    {
      ...{ id: 'v2', setting: 'payout-hold-carrier', number: 21, startsAt: START },
      ...{ state: 'scheduled', reason: 'Many late refunds', scheduledAt: NOW },
      ...{ scheduledBy: 'Sara Karimi', cancelled: null },
    },
  ]);
const preview = (over: Partial<SellerValuePreview> = {}): SellerValuePreview => ({
  ...{ setting: 'payout-hold-carrier', before: null, after: 21 },
  steps: [{ startsAt: START, before: 7, after: 21 }],
  ...{ direction: 'worse', noticeHours: 720, startsAt: START, earliestDay: '2027-01-27' },
  ...{ tooEarly: false, subject: 'subject-1' },
  ...over,
});

const mount = (initial = terms(), canEdit = true) =>
  render(
    <NextIntlClientProvider locale="en-AU" timeZone="UTC" messages={messages}>
      <StepUpProvider>
        <PayoutTermsCard initial={initial} canEdit={canEdit} csrfToken="tok" />
      </StepUpProvider>
    </NextIntlClientProvider>,
  );
const plain = (text: string | null | undefined) =>
  (text ?? '').replace(/[\u2066-\u2069\u200e]/g, '');
const rowOf = (name: string) => plain(screen.getByText(name).closest('tr')?.textContent);
const dialog = () => within(screen.getByRole('dialog'));
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string | RegExp, value: string) =>
  fireEvent.change(dialog().getByLabelText(label), { target: { value } });
const sent = (path: string) => call.mock.calls.filter((args) => args[1] === path);

beforeEach(() => {
  vi.resetAllMocks();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe("the card of a seller's payout terms", () => {
  it('shows the values in force, which are the seller’s own, and what comes next', () => {
    const marketNext = { number: 9, startsAt: START };
    mount(
      terms({
        'payout-days': { own: 0b10001 },
        'payout-hold-carrier': { marketNext },
        'payout-hold-seller-click': { own: 30, marketNext },
        'payout-minimum': { own: 9000, next: { ...NEXT, number: null } },
      }),
    );
    expect(rowOf('Payout days')).toContain('Mon, FriOwn value');
    expect(rowOf('Payout time')).toContain('10:00, seller’s timeNone');
    expect(rowOf('Smallest payout')).toContain(
      '$90.00Own valueThe general value ($50.00), from 27 Jan 2027, 00:00 Brisbane',
    );
    expect(rowOf('Hold after courier delivery')).toContain(
      '7 daysGeneral value: 9 days, from 27 Jan 2027, 00:00 Brisbane',
    );
    // A value of its own: the general one does not reach this seller.
    expect(rowOf('Hold when the seller marks it delivered')).toContain('30 daysOwn valueNone');
    expect(rowOf('Approval of payouts')).toContain('AutomaticNone');
  });

  it('offers no change to a role that may only read, but shows the next one and the history', () => {
    mount(waiting(), false);
    expect(screen.queryByRole('button', { name: /^Change/ })).toBeNull();
    press('View the next change: Hold after courier delivery');
    expect(dialog().getByText('Many late refunds')).toBeTruthy();
    expect(dialog().queryByRole('button', { name: /Cancel/ })).toBeNull();
    press('Close');
    press('History');
    expect(dialog().getByText('This seller’s payout history')).toBeTruthy();
    expect(plain(screen.getByRole('dialog').textContent)).toContain('21 days, from 27 Jan 2027');
  });
});

describe('a change for the seller', () => {
  const NAME = 'Change Hold after courier delivery';

  it('starts as soon as its wait allows, and is sent for exactly that day', async () => {
    mount();
    press(NAME);
    type('Days to hold', '61');
    press('Check change');
    expect(plain(dialog().getByText(/^Enter a value/).textContent)).toBe(
      'Enter a value from 7 days to 60 days.',
    );
    expect(call).not.toHaveBeenCalled();
    type('Days to hold', '21');
    call.mockResolvedValueOnce(ok(preview({ tooEarly: true })));
    call.mockResolvedValueOnce(ok(preview()));
    press('Check change');
    await screen.findByText(/needs 30 days of notice/);
    const change = { setting: 'payout-hold-carrier', number: 21, followsId: null };
    expect(sent(`${PATH}/preview`).map((args) => args[2])).toEqual([
      { ...change, startsOn: null },
      { ...change, startsOn: '2027-01-27' },
    ]);
    expect(dialog().getByText(/told by email and in their panel/)).toBeTruthy();
    press('Schedule');
    expect(sent(`${PATH}/versions`)).toHaveLength(0);
    type(/^Reason/, 'Many late refunds');
    call.mockResolvedValueOnce(ok({ id: 'v2', request: { id: 'r1', number: 8 } }));
    call.mockResolvedValueOnce(ok(waiting()));
    press('Schedule');
    await waitFor(() => expect(rowOf('Hold after courier delivery')).toContain('21 days, from'));
    expect(sent(`${PATH}/versions`)[0]![2]).toEqual({
      ...{ ...change, startsOn: '2027-01-27', reason: 'Many late refunds' },
    });
  });

  it('gives the general value back, and says what that does', async () => {
    mount(terms({ 'payout-hold-carrier': { own: 14, versionId: 'v1' } }));
    press(NAME);
    fireEvent.click(dialog().getByRole('switch', { name: /Own value for this seller/ }));
    expect(dialog().queryByLabelText('Days to hold')).toBeNull();
    const back = { before: 14, after: null, direction: 'better', noticeHours: 72 } as const;
    call.mockResolvedValueOnce(
      ok(
        preview({
          ...back,
          steps: [
            { startsAt: START, before: 14, after: 7 },
            { startsAt: '2027-02-28T14:00:00Z', before: 14, after: 9 },
          ],
        }),
      ),
    );
    press('Check change');
    await screen.findByText(/another admin can stop a mistake/);
    expect(sent(`${PATH}/preview`)[0]![2]).toMatchObject({ number: null, followsId: 'v1' });
    const text = plain(screen.getByRole('dialog').textContent);
    expect(text).toContain('The general value (7 days)');
    expect(text).toContain(
      'From 1 Mar 2027, 00:00 Brisbane: 9 days for this seller, 14 days without this change',
    );
  });

  it('starts at once when nothing has to wait', async () => {
    mount();
    press('Change Smallest payout');
    type(/^Smallest payout/, '25.50');
    call.mockResolvedValueOnce(
      ok(
        preview({
          ...{ setting: 'payout-minimum', after: 2550, direction: 'neutral', noticeHours: 0 },
          steps: [{ startsAt: NOW, before: 5000, after: 2550 }],
        }),
      ),
    );
    press('Check change');
    await screen.findByText('At once, within 2 minutes');
    expect(sent(`${PATH}/preview`)[0]![2]).toMatchObject({ number: 2550, startsOn: null });
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('says when a change of the general value stands in the way, and keeps the form', async () => {
    mount();
    press(NAME);
    type('Days to hold', '21');
    call.mockResolvedValueOnce(refuse(409, 'commission-payouts.market-change-pending'));
    press('Check change');
    await screen.findByText(/A change of the general value is waiting/);
    expect(dialog().getByLabelText<HTMLInputElement>('Days to hold').value).toBe('21');
  });

  it('is cancelled with a reason, and the seller who was told hears of it', async () => {
    mount(waiting());
    press('View the next change: Hold after courier delivery');
    press(/^Cancel change/);
    const text = plain(screen.getByRole('dialog').textContent);
    expect(text).toContain(
      '21 days is set to start on 27 Jan 2027, 00:00 Brisbane. If you cancel, it will not start. Then this stays in force: 14 days.',
    );
    expect(text).toContain('They get an email and a notice');
    press('Cancel change');
    expect(call).not.toHaveBeenCalled();
    type(/^Reason/, 'Agreed otherwise now');
    call.mockResolvedValueOnce(ok({ id: 'v2' }));
    call.mockResolvedValueOnce(ok(terms()));
    press('Cancel change');
    await waitFor(() => expect(rowOf('Hold after courier delivery')).toContain('7 daysNone'));
    expect(sent(`${PATH}/versions/v2/cancel`)[0]![2]).toEqual({ reason: 'Agreed otherwise now' });
  });
});

describe('a refused call', () => {
  it('has words for every code, and says when the card is out of date', () => {
    const words = messages.payouts.seller.terms.error;
    const codes = [
      ...['seller-not-found', 'version-conflict', 'seller-setting-pending'],
      ...['seller-setting-not-found', 'seller-setting-started', 'market-change-pending'],
      ...['terms-unavailable', 'rate-unavailable'],
    ].map((code) => `commission-payouts.${code}`);
    for (const code of [...codes, 'validation.failed', 'request.csrf', 'access.denied', 'x']) {
      expect(words).toHaveProperty(sellerValueProblemOf({ status: 409, code }));
    }
    expect(sellerValueProblemOf({ status: 503, code: 'x' })).toBe('unavailable');
    const fields = [{ path: 'startsOn', code: 'range' }];
    expect(
      sellerValueProblemOf({ status: 400, code: 'validation.failed', details: { fields } }),
    ).toBe('start-invalid');
    expect(isValueOutdated('pending')).toBe(true);
    expect(isValueOutdated('general-pending')).toBe(false);
  });
});
