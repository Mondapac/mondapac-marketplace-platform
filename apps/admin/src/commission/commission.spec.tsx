// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import type { SellerValuePreview } from '../commission-settings/seller-values.ts';
import { StepUpProvider } from '../step-up/step-up.tsx';
import { sampleRate } from '../../test/commission-rate-sample.ts';
import { CommissionRateCard } from './rate-card.tsx';
import { percentOf, type CommissionRate } from './types.ts';

// The dialogs are those of the payout terms (../payouts/seller.spec.tsx); here is what a rate adds.

const call = vi.mocked(callApi);
const START = '2027-01-26T14:00:00Z';
const ok = <T,>(body: T) => ({ ok: true as const, status: 200, body });
const refuse = (status: number, code: string) => ({
  ok: false as const,
  failure: { status, code },
});
const PATH = `commission-payouts/admin/sellers/${sampleRate().sellerId}/commission-rate`;
const NEXT = { id: 'v2', number: 1000, startsAt: START, cancellable: true, sellerTold: false };
const waiting = () =>
  sampleRate(
    { own: 1250, versionId: 'v1', next: NEXT },
    {
      versions: [
        {
          ...{ id: 'v2', number: 1000, startsAt: START, state: 'scheduled' },
          ...{ reason: 'A large new range', scheduledAt: sampleRate().now },
          ...{ scheduledBy: 'Sara Karimi', cancelled: null },
        },
      ],
    },
  );
const preview = (over: Partial<SellerValuePreview> = {}): SellerValuePreview => ({
  ...{ setting: 'commission-rate', before: null, after: 1200 },
  steps: [{ startsAt: START, before: 1500, after: 1200 }],
  ...{ direction: 'better', noticeHours: 72, startsAt: START, earliestDay: '2026-12-31' },
  ...{ tooEarly: false, subject: 'subject-1' },
  ...over,
});

const mount = (initial: CommissionRate = sampleRate(), canEdit = true) =>
  render(
    <NextIntlClientProvider locale="en-AU" timeZone="UTC" messages={messages}>
      <StepUpProvider>
        <CommissionRateCard initial={initial} canEdit={canEdit} csrfToken="tok" />
      </StepUpProvider>
    </NextIntlClientProvider>,
  );
const plain = (text: string | null | undefined) =>
  (text ?? '').replace(/[\u2066-\u2069\u200e]/g, '');
const lineOf = (label: string) => plain(screen.getByText(label).nextElementSibling?.textContent);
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

describe("the card of a seller's commission rate", () => {
  it('shows the general rate of a seller without its own, and the planned one', () => {
    mount(sampleRate({ marketNext: { number: 1600, startsAt: START } }));
    expect(lineOf('This seller pays now')).toBe('15%General rate');
    expect(lineOf('For a new exclusive customer')).toBe(
      '7.5%50% off the rate, not below 3%, 12 months',
    );
    expect(lineOf('Next change')).toBe('General rate: 16%, from 27 Jan 2027, 00:00 Brisbane');
    expect(screen.queryByText('Without its own rate')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Back to the general rate' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Set an own rate' })).toBeTruthy();
  });

  it('shows the whole chain of an own rate, zero too, and that the general one does not reach it', () => {
    mount(
      sampleRate({ own: 0, marketNext: { number: 1600, startsAt: START } }, { exclusive: null }),
    );
    expect(lineOf('This seller pays now')).toBe('0%Own rate');
    expect(lineOf('Without its own rate')).toBe(
      '15%, the general rateGeneral rate: 16%, from 27 Jan 2027, 00:00 Brisbane',
    );
    expect(lineOf('For a new exclusive customer')).toBe('The same rate');
    expect(lineOf('Next change')).toBe('None');
    expect(screen.getByText(/Changes of the general rate do not reach this seller/)).toBeTruthy();
  });

  it('offers no change to a role that may only read, but shows the next one and the history', () => {
    mount(waiting(), false);
    expect(lineOf('Next change')).toBe('10%, from 27 Jan 2027, 00:00 Brisbane');
    expect(screen.queryByRole('button', { name: /^(Change|Back|Give)/ })).toBeNull();
    press('View the next change: Commission rate');
    expect(dialog().getByText('A large new range')).toBeTruthy();
    expect(dialog().queryByRole('button', { name: /Cancel/ })).toBeNull();
    press('Close');
    press('History');
    expect(dialog().getByText('This seller’s commission history')).toBeTruthy();
    expect(plain(screen.getByRole('dialog').textContent)).toContain('10%, from 27 Jan 2027');
  });
});

describe("a change of a seller's commission rate", () => {
  it('is checked, then scheduled for exactly the day and the rate that were shown', async () => {
    mount();
    press('Set an own rate');
    for (const bad of ['', 'abc', '-1', '12.345', '30.01']) {
      type(/^New rate/, bad);
      press('Check change');
      expect(plain(dialog().getByText(/^Enter a value/).textContent)).toBe(
        'Enter a value from 0% to 30%.',
      );
    }
    expect(call).not.toHaveBeenCalled();
    type(/^New rate/, '12,5');
    call.mockResolvedValueOnce(ok(preview({ after: 1250, tooEarly: true })));
    call.mockResolvedValueOnce(ok(preview({ after: 1250 })));
    press('Check change');
    await screen.findByText(/waits 3 days: another admin can stop a mistake/);
    // The route names the setting: a body never does.
    const change = { number: 1250, followsId: null };
    expect(sent(`${PATH}/preview`).map((args) => args[2])).toEqual([
      { ...change, startsOn: null },
      { ...change, startsOn: '2026-12-31' },
    ]);
    type(/^Reason/, 'A large new range');
    call.mockResolvedValueOnce(ok({ id: 'v2', request: { id: 'r1', number: 8 } }));
    call.mockResolvedValueOnce(ok(waiting()));
    press('Schedule');
    await waitFor(() => expect(lineOf('Next change')).toContain('10%, from'));
    expect(sent(`${PATH}/versions`)[0]![2]).toEqual({
      ...{ ...change, startsOn: '2026-12-31', reason: 'A large new range' },
    });
  });

  it('goes back to the general rate, and shows what a planned general rate makes of it', async () => {
    mount(sampleRate({ own: 1250, versionId: 'v1' }));
    press('Back to the general rate');
    expect(dialog().queryByLabelText(/^New rate/)).toBeNull();
    const back = { before: 1250, after: null, direction: 'worse', noticeHours: 720 } as const;
    const steps = [
      { startsAt: START, before: 1250, after: 1500 },
      { startsAt: '2027-02-28T14:00:00Z', before: 1250, after: 1600 },
    ];
    call.mockResolvedValueOnce(ok(preview({ ...back, steps })));
    press('Check change');
    await screen.findByText(/needs 30 days of notice/);
    expect(sent(`${PATH}/preview`)[0]![2]).toEqual({
      ...{ number: null, startsOn: null, followsId: 'v1' },
    });
    const text = plain(screen.getByRole('dialog').textContent);
    expect(text).toContain('The general rate (15%)');
    expect(text).toContain(
      'From 1 Mar 2027, 00:00 Brisbane: 16% for this seller, 12.5% without this change',
    );
  });

  it('is cancelled with its own reason', async () => {
    mount(waiting());
    press('View the next change: Commission rate');
    press(/^Cancel change/);
    expect(plain(screen.getByRole('dialog').textContent)).toContain(
      'Then this stays in force: 12.5%.',
    );
    type(/^Reason/, 'Agreed otherwise now');
    call.mockResolvedValueOnce(ok({ id: 'v2' }));
    call.mockResolvedValueOnce(ok(sampleRate({ own: 1250, versionId: 'v1' })));
    press('Cancel change');
    await waitFor(() => expect(lineOf('Next change')).toBe('None'));
    // The button that opened the dialog is gone: the focus is on what took its place.
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Change the rate' })),
    );
    expect(sent(`${PATH}/versions/v2/cancel`)[0]![2]).toEqual({ reason: 'Agreed otherwise now' });
  });

  it.each([
    [403, 'access.denied', 'You cannot change commission rates.'],
    [503, 'commission-payouts.rate-unavailable', 'The commission rates in force cannot be read'],
    [503, 'commission-payouts.unavailable', 'Commission is not available right now.'],
    [409, 'commission-payouts.market-change-pending', 'A change of the general rate is waiting'],
  ])('says in words why the server refused: %s %s', async (status, code, words) => {
    mount();
    press('Set an own rate');
    type(/^New rate/, '12');
    call.mockResolvedValueOnce(refuse(status, code));
    press('Check change');
    expect(await screen.findByText((text) => text.startsWith(words))).toBeTruthy();
    expect(dialog().getByLabelText<HTMLInputElement>(/^New rate/).value).toBe('12');
  });
});

it('writes a rate of the ledger as a percent', () => {
  expect(percentOf(1500, 'en-AU')).toBe('15');
  expect(percentOf(1275, 'en-AU')).toBe('12.75');
});
