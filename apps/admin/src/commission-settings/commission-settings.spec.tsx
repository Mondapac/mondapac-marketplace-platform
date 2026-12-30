// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { StepUpProvider } from '../step-up/step-up.tsx';
import { CommissionPanel } from './commission-panel.tsx';
import { commissionProblemOf, isOutdated } from './errors.ts';
import type { CommissionPage, CommissionPreview, CommissionSetting } from './types.ts';
import { PAYOUT_SETTINGS, typedPayout } from './payout-numbers.tsx';
import { typedValue } from './values.ts';
import { GENERAL_TERMS } from '../../test/payout-terms-sample.ts';

const call = vi.mocked(callApi);
const ok = <T,>(body: T) => ({ ok: true as const, status: 200, body });
const fail = (status: number, code: string, details?: object) => ({
  ok: false as const,
  failure: { status, code, ...(details === undefined ? {} : { details }) },
});

const GENERAL: CommissionSetting = {
  setting: 'general-rate',
  fields: [{ name: 'rateBps', min: 0, max: 3000, higherIsWorse: true }],
  value: { rateBps: 1500 },
  since: null,
  versionId: null,
  next: null,
};
const EXCLUSIVE: CommissionSetting = {
  setting: 'exclusive-customer',
  fields: [
    { name: 'reductionBps', min: 1, max: 10_000, higherIsWorse: false },
    { name: 'floorBps', min: 0, max: 3000, higherIsWorse: true },
    { name: 'months', min: 1, max: 60, higherIsWorse: false },
  ],
  value: { reductionBps: 5000, floorBps: 300, months: 12 },
  since: '2026-11-30T14:00:00Z',
  versionId: 'e1',
  next: null,
};
const DEADLINE: CommissionSetting = {
  setting: 'dispute-lead-days',
  fields: [{ name: 'leadDays', min: 1, max: 14, higherIsWorse: null }],
  value: { leadDays: 3 },
  since: null,
  versionId: null,
  next: null,
};
const PAYOUTS: readonly CommissionSetting[] = GENERAL_TERMS.map(
  ({ setting, min, max, market }) => ({
    setting,
    fields: [{ name: 'number', min, max, higherIsWorse: null }],
    value: { number: market },
    ...{ since: null, versionId: null, next: null },
  }),
);
const NEXT = {
  id: 'v2',
  value: { rateBps: 1600 },
  startsAt: '2027-02-28T14:00:00Z',
  cancellable: true,
  sellersTold: true,
};
const PAGE: CommissionPage = {
  now: '2026-12-27T02:00:00Z',
  currency: 'AUD',
  timeZone: 'Australia/Brisbane',
  settings: [GENERAL, EXCLUSIVE, ...PAYOUTS, DEADLINE],
  versions: [],
  sellersWithOwnRate: 14,
  categoriesWithDifference: 2,
  rewardsAllowed: false,
  safety: {
    largestTransfer: { amount: '500000', currency: 'AUD' },
    dailyAlert: { amount: '2000000', currency: 'AUD' },
    bankChangeWaitHours: 24,
    firstPayoutByAdmin: true,
  },
};
const PENDING: CommissionPage = {
  ...PAGE,
  settings: [{ ...GENERAL, versionId: 'v2', next: NEXT }, EXCLUSIVE, DEADLINE],
  versions: [
    {
      id: 'v2',
      setting: 'general-rate',
      value: { rateBps: 1600 },
      startsAt: NEXT.startsAt,
      state: 'scheduled',
      reason: 'Yearly price review',
      scheduledAt: '2026-12-27T01:00:00Z',
      scheduledBy: 'Sara Karimi',
      cancelled: null,
    },
  ],
};
const PREVIEW: CommissionPreview = {
  setting: 'general-rate',
  before: { rateBps: 1500 },
  after: { rateBps: 1600 },
  worseForSellers: true,
  noticeHours: 720,
  startsAt: '2027-02-28T14:00:00Z',
  earliestDay: '2027-01-27',
  tooEarly: false,
  subject: 'subject-1',
  currency: 'AUD',
  timeZone: 'Australia/Brisbane',
  sellers: { touched: 186, all: 200 },
  sales: {
    days: 30,
    standard: { lines: 900, base: '8200000', now: '1230000', after: '1312000' },
    exclusive: { lines: 10, base: '100000', now: '7500', after: '8000' },
    rewarded: { lines: 0, base: '0' },
  },
};

const mount = (initial = PAGE, canManage = true) =>
  render(
    <NextIntlClientProvider locale="en-AU" timeZone="UTC" messages={messages}>
      <StepUpProvider>
        <CommissionPanel initial={initial} canManage={canManage} csrfToken="tok" />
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
const VERSIONS = 'commission-payouts/admin/market-commission/versions';
const PREVIEWS = 'commission-payouts/admin/market-commission/preview';

/** Fills the first step of the general rate and checks it. */
async function check(preview = PREVIEW, day = '2027-03-01') {
  call.mockResolvedValueOnce(ok(preview));
  press('Change General rate');
  type(/^New rate/, '16');
  type(/^Start day/, day);
  press('Check change');
  await screen.findByText('With the sales of the last 30 days', { selector: 'h3' });
}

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

describe('the page', () => {
  it('shows what is in force, the other sources and the safety limits', () => {
    mount();
    expect(rowOf('General rate')).toMatch(/15%Starting valueNone/);
    expect(rowOf("Seller's exclusive customers")).toContain(
      '50% off the rate, not below 3%, 12 months1 Dec 2026, 00:00 Brisbane',
    );
    const disputes = within(screen.getByRole('table', { name: 'Disputes' }));
    expect(disputes.getAllByRole('row')).toHaveLength(2);
    expect(rowOf("Seller's deadline")).toMatch(/3 days before the bank's dateStarting valueNone/);
    expect(rowOf('Sellers with their own rate')).toContain('14 sellers');
    expect(rowOf('Rates by plan')).toContain('Not in use');
    expect(rowOf('Referral rewards')).toContain('Waits for the tax adviser');
    expect(screen.getByRole('link', { name: 'Seller referral' }).getAttribute('href')).toBe(
      '/seller-referral',
    );
    expect(screen.getByText('$5,000.00')).toBeTruthy();
    expect(screen.getByText('24 hours')).toBeTruthy();
    expect(screen.getByText('Approved by an admin')).toBeTruthy();
  });

  it('offers no change to an admin who can only view, but shows the next one', () => {
    mount(PENDING, false);
    expect(screen.queryByRole('button', { name: /^Change/ })).toBeNull();
    press('View the next change: General rate');
    expect(dialog().getByText('Yearly price review')).toBeTruthy();
    expect(dialog().queryByRole('button', { name: /Cancel/ })).toBeNull();
  });

  it('words another currency and a missing limit', () => {
    mount({
      ...PAGE,
      currency: 'JPY',
      safety: {
        largestTransfer: { amount: '90000', currency: 'JPY' },
        dailyAlert: null,
        bankChangeWaitHours: null,
        firstPayoutByAdmin: false,
      },
    });
    expect(screen.getByText(/90,000/)).toBeTruthy();
    expect(screen.getAllByText('Not set')).toHaveLength(2);
  });

  it('shows the history with who decided, why, and why it was cancelled', () => {
    const version = PENDING.versions[0]!;
    mount({
      ...PAGE,
      versions: [
        {
          ...version,
          state: 'cancelled',
          cancelled: { at: '2026-12-27T01:30:00Z', by: null, reason: 'Wrong month chosen' },
        },
      ],
    });
    press('History');
    const text = plain(screen.getByRole('dialog').textContent);
    expect(text).toContain('Cancelled');
    expect(text).toContain('16%, from 1 Mar 2027, 00:00 Brisbane. Reason: “Yearly price review”');
    expect(text).toContain('Cancelled by Unknown admin');
    expect(text).toContain('Reason: “Wrong month chosen”');
  });
});

describe('a change', () => {
  it('asks for a value, a day and a real difference before anything is sent', () => {
    mount();
    press('Change General rate');
    press('Check change');
    expect(dialog().getByText('These are already the values. Change at least one.')).toBeTruthy();
    expect(dialog().getByText('Choose the start day.')).toBeTruthy();
    type(/^New rate/, '31');
    expect(plain(dialog().getByText(/^Enter a value/).textContent)).toBe(
      'Enter a value from 0% to 30%.',
    );
    expect(call).not.toHaveBeenCalled();
  });

  it('shows what it does to the last sales, then schedules exactly that with a reason', async () => {
    mount();
    await check();
    expect(sent(PREVIEWS)[0]?.[2]).toEqual({
      setting: 'general-rate',
      value: { rateBps: 1600 },
      startsOn: '2027-03-01',
      followsId: null,
    });
    const text = plain(screen.getByRole('dialog').textContent);
    expect(text).toContain('186 of 200 sellers pay this rate.');
    expect(text).toContain('$12,300.00$13,120.00');
    expect(text).toContain('told by email and in their panel when you schedule it');
    press('Schedule');
    expect(dialog().getByText('Write at least 10 characters.')).toBeTruthy();
    expect(sent(VERSIONS)).toHaveLength(0);
    type(/^Reason/, 'Yearly price review');
    call.mockResolvedValueOnce(ok({ id: 'v2' })).mockResolvedValueOnce(ok(PENDING));
    press('Schedule');
    await waitFor(() => expect(rowOf('General rate')).toContain('16%, from 1 Mar 2027'));
    expect(sent(VERSIONS)[0]?.[2]).toMatchObject({
      startsOn: '2027-03-01',
      followsId: null,
      reason: 'Yearly price review',
    });
  });

  it('offers the first possible day when the start is too near, and checks it again', async () => {
    mount();
    await check({ ...PREVIEW, tooEarly: true }, '2027-01-05');
    expect(dialog().getByText(/needs 30 days of notice.*27 January 2027/)).toBeTruthy();
    expect(dialog().queryByRole('button', { name: 'Schedule' })).toBeNull();
    call.mockResolvedValueOnce(ok(PREVIEW));
    press('Start on 27 January 2027');
    await screen.findByRole('button', { name: 'Schedule' });
    expect(sent(PREVIEWS)[1]?.[2]).toMatchObject({ startsOn: '2027-01-27' });
  });

  it('says that new terms for exclusive customers are for those who join later', () => {
    mount();
    press("Change Seller's exclusive customers");
    expect(dialog().getByText(/customers who join from the start/)).toBeTruthy();
    expect(dialog().getByLabelText<HTMLInputElement>(/^Off the rate/).value).toBe('50');
  });

  describe("of the seller's deadline", () => {
    const shown: CommissionPreview = {
      ...PREVIEW,
      setting: 'dispute-lead-days',
      before: { leadDays: 3 },
      after: { leadDays: 5 },
      worseForSellers: false,
      noticeHours: 0,
      startsAt: '2026-12-27T14:00:00Z',
      earliestDay: '2026-12-28',
      sellers: { touched: 200, all: 200 },
      sales: null,
    };
    const open = async (preview: CommissionPreview, days = '5') => {
      press("Change Seller's deadline");
      type(/^Days before the bank/, days);
      type(/^Start day/, '2026-12-28');
      call.mockResolvedValueOnce(ok(preview));
      press('Check change');
      await waitFor(() => expect(call).toHaveBeenCalled());
    };

    it('takes whole days from 1 to 14 and may start the next day', () => {
      mount();
      press("Change Seller's deadline");
      expect(dialog().getByText(/It can start tomorrow at the earliest/)).toBeTruthy();
      for (const days of ['15', '0', '2.5']) {
        type(/^Days before the bank/, days);
        press('Check change');
        expect(plain(dialog().getByText(/^Enter a value/).textContent)).toBe(
          'Enter a value from 1 day to 14 days.',
        );
      }
      expect(call).not.toHaveBeenCalled();
    });

    it('says who it is for and shows no sales, because it touches none', async () => {
      mount();
      await open(shown);
      await screen.findByRole('button', { name: 'Schedule' });
      expect(sent(PREVIEWS)[0]?.[2]).toMatchObject({
        setting: 'dispute-lead-days',
        value: { leadDays: 5 },
      });
      const text = plain(screen.getByRole('dialog').textContent);
      expect(text).toContain("5 days before the bank's date");
      expect(text).toContain('Applies to all 200 sellers.');
      expect(text).toContain('Open disputes keep the deadline they have.');
      expect(text).toContain('Sellers get less time to contact us about a new dispute.');
      expect(text).toContain('on the day it starts, but not the number of days.');
      expect(dialog().queryByRole('table')).toBeNull();
    });

    it('says that fewer days give sellers more time, also when they cannot be counted', async () => {
      mount();
      await open({ ...shown, after: { leadDays: 1 }, sellers: null }, '1');
      await screen.findByRole('button', { name: 'Schedule' });
      expect(dialog().getByText(/could not be counted now\. Sellers get more time/)).toBeTruthy();
    });

    it('offers the next day without a word about a notice when midnight is too near', async () => {
      mount();
      await open({ ...shown, tooEarly: true, earliestDay: '2026-12-29' });
      await screen.findByRole('button', { name: 'Start on 29 December 2026' });
      expect(dialog().getByText(/^This day is too near now\./)).toBeTruthy();
      expect(dialog().queryByText(/of notice/)).toBeNull();
    });
  });

  it('keeps nothing of an outdated page: it offers to read it again', async () => {
    mount();
    press('Change General rate');
    type(/^New rate/, '16');
    type(/^Start day/, '2027-03-01');
    call.mockResolvedValueOnce(fail(409, 'commission-payouts.version-conflict'));
    press('Check change');
    await screen.findByText(/^Somebody else changed this/);
    call.mockResolvedValueOnce(ok(PENDING));
    press('Show latest values');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(rowOf('General rate')).toContain('16%, from');
  });
});

describe('cancelling', () => {
  it('asks first with a reason, says who was told, and sends the change it shows', async () => {
    mount(PENDING);
    press('View the next change: General rate');
    press('Cancel change…');
    expect(dialog().getByText(/They get an email and a notice/)).toBeTruthy();
    type(/^Reason/, 'Decided against it');
    call.mockResolvedValueOnce(ok({ id: 'v2' })).mockResolvedValueOnce(ok(PAGE));
    press('Cancel change');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent(`${VERSIONS}/v2/cancel`)[0]?.[2]).toEqual({ reason: 'Decided against it' });
    expect(rowOf('General rate')).toContain('None');
  });

  it('is not offered when the start is too near', () => {
    mount({
      ...PENDING,
      settings: [
        { ...PENDING.settings[0]!, next: { ...NEXT, cancellable: false } },
        EXCLUSIVE,
        DEADLINE,
      ],
    });
    press('View the next change: General rate');
    expect(dialog().queryByRole('button', { name: /Cancel/ })).toBeNull();
  });
});

describe('the words of a typed number and of a failure', () => {
  const rate = GENERAL.fields[0]!;
  const months = EXCLUSIVE.fields[2]!;
  it.each([
    [rate, '16', 1600],
    [rate, ' 7,25 ', 725],
    [rate, '30', 3000],
    [rate, '30.01', null],
    [rate, '1.234', null],
    [rate, '', null],
    [EXCLUSIVE.fields[0]!, '100', 10_000],
    [EXCLUSIVE.fields[0]!, '0', null],
    [months, '60', 60],
    [months, '1.5', null],
    [months, '0', null],
    [DEADLINE.fields[0]!, '14', 14],
    [DEADLINE.fields[0]!, '15', null],
  ])('reads %o %s as %s', (field, text, value) => {
    expect(typedValue(field, text)).toBe(value);
  });

  it.each([
    ['commission-payouts.version-conflict', 409, 'changed', true],
    ['commission-payouts.market-commission-pending', 409, 'pending', true],
    ['commission-payouts.market-commission-started', 409, 'started', true],
    ['commission-payouts.rate-unavailable', 503, 'rate-unavailable', false],
    ['else', 403, 'denied', false],
    ['else', 0, 'unavailable', false],
    ['else', 500, 'unknown', false],
  ])('names %s (%i) %s', (code, status, problem, outdated) => {
    expect(commissionProblemOf({ code, status })).toBe(problem);
    expect(isOutdated(problem)).toBe(outdated);
    expect(messages['commission-settings'].error).toHaveProperty(problem);
  });
});

describe('the payout terms of all sellers', () => {
  it('shows them in words in a table of their own', () => {
    mount();
    const table = within(screen.getByRole('table', { name: 'Payouts to sellers' }));
    expect(table.getAllByRole('row')).toHaveLength(1 + PAYOUT_SETTINGS.length);
    expect(rowOf('Payout days')).toContain('TuesdayStarting value');
    expect(rowOf('Payout time')).toContain('10:00, seller’s time');
    expect(rowOf('Smallest payout')).toContain('$50.00');
    expect(rowOf('Hold after courier delivery')).toContain('7 days');
    expect(rowOf('Approval of payouts')).toContain('Automatic');
  });

  it('changes the days, as soon as that may: checked again for the first day it can start on', async () => {
    mount();
    press('Change Payout days');
    fireEvent.click(dialog().getByRole('checkbox', { name: 'Tuesday' }));
    press('Check change');
    expect(dialog().getByText('Choose at least one day.')).toBeTruthy();
    fireEvent.click(dialog().getByRole('checkbox', { name: 'Friday' }));
    const shown: CommissionPreview = {
      ...PREVIEW,
      ...{ setting: 'payout-days', before: { number: 2 }, after: { number: 16 }, sales: null },
    };
    call.mockResolvedValueOnce(ok({ ...shown, tooEarly: true }));
    call.mockResolvedValueOnce(ok(shown));
    press('Check change');
    await screen.findByText(/needs 30 days of notice/);
    const change = { setting: 'payout-days', value: { number: 16 }, followsId: null };
    expect(sent(PREVIEWS).map((args) => args[2])).toEqual([
      { ...change, startsOn: null },
      { ...change, startsOn: '2027-01-27' },
    ]);
    expect(plain(screen.getByRole('dialog').textContent)).toContain(
      'This applies to 186 of 200 sellers. The others have their own value.',
    );
    type(/^Reason/, 'One payout day for all');
    call.mockResolvedValueOnce(ok({ id: 'v3' }));
    call.mockResolvedValueOnce(ok(PAGE));
    press('Schedule');
    await waitFor(() => expect(sent(VERSIONS)).toHaveLength(1));
    expect(sent(VERSIONS)[0]![2]).toMatchObject({ ...change, startsOn: '2027-01-27' });
  });

  it('starts at once, or on a chosen day, when it has to wait for nothing', async () => {
    mount();
    press('Change Payout time');
    type(/^Payout time/, '09:30');
    const shown: CommissionPreview = {
      ...PREVIEW,
      ...{ setting: 'payout-time', before: { number: 600 }, after: { number: 570 } },
      ...{ worseForSellers: false, noticeHours: 0, sales: null },
    };
    call.mockResolvedValueOnce(ok(shown));
    press('Check change');
    await screen.findByText('At once, within 2 minutes');
    press('Back');
    expect(document.activeElement).toBe(dialog().getByLabelText(/^Payout time/));
    fireEvent.change(dialog().getByLabelText(/^Start$/), { target: { value: 'day' } });
    press('Check change');
    expect(dialog().getByText('Choose the start day.')).toBeTruthy();
    expect(sent(PREVIEWS)).toHaveLength(1);
  });

  it('switches the approval, and names the sellers whose own change stands in the way', async () => {
    mount();
    press('Change Approval of payouts');
    fireEvent.click(dialog().getByRole('switch', { name: 'An admin approves each payout' }));
    const sellers = [
      { id: 's1', name: 'Corner Shop' },
      { id: 's2', name: null },
    ];
    call.mockResolvedValueOnce(
      fail(409, 'commission-payouts.seller-changes-pending', { sellers, total: 3 }),
    );
    press('Check change');
    await screen.findByText(/3 sellers have a planned change that would get too little notice/);
    expect(sent(PREVIEWS)[0]![2]).toMatchObject({ value: { number: 1 } });
    const links = dialog().getAllByRole('link');
    expect(links.map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
      ['Corner Shop', '/sellers/s1'],
      ['Seller 2', '/sellers/s2'],
    ]);
    // Seen from the bottom of the dialog: the focus is on the message.
    expect(document.activeElement?.textContent).toContain('3 sellers have a planned change');
  });

  it('reads what is typed in the units of the setting and of the currency', () => {
    const range = { min: 1, max: 100_000 };
    expect(typedPayout('payout-minimum', range, '50,25', 'AUD')).toBe(5025);
    expect(typedPayout('payout-minimum', range, '5000', 'JPY')).toBe(5000);
    expect(typedPayout('payout-minimum', range, '1000.01', 'AUD')).toBeNull();
    expect(typedPayout('payout-time', { min: 0, max: 1439 }, '24:00', 'AUD')).toBeNull();
    expect(typedPayout('payout-hold-carrier', { min: 7, max: 60 }, '7.5', 'AUD')).toBeNull();
  });
});
