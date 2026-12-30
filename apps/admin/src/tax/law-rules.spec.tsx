// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { StepUpProvider } from '../step-up/step-up.tsx';
import { inputText, typedValue } from './law-rules.ts';
import { LawRulesPanel } from './law-rules-panel.tsx';
import type {
  LawRulePreview,
  LawRuleProposal,
  LawRules,
  LawRuleVersion,
} from './law-rules-types.ts';

const call = vi.mocked(callApi);
const NOW = '2026-12-27T00:00:00Z';
const REASON = 'The law changed on 1 July.';
const version = (patch: Partial<LawRuleVersion> = {}): LawRuleVersion => ({
  ...{ id: 'v1', rule: 'tax-year', values: { startMonth: 4 }, state: 'scheduled' },
  ...{ startsAt: '2027-06-30T14:00:00Z', reason: REASON, cancellable: true },
  cancelNeedsSecond: false,
  ...{ scheduledAt: NOW, scheduledBy: 'Sara', cancelled: null },
  ...patch,
});
const starting = { unreadable: false, versionId: null, since: null };
const markets = {
  AU: {
    ...{ currency: 'AUD', timeZone: 'Australia/Brisbane' },
    limits: { requiredMinor: 8250, buyerDetailsMinor: 100000 },
  },
  // The synthetic Market: another currency without decimals, and no rule for GST evidence.
  ZZ: {
    ...{ currency: 'JPY', timeZone: 'Asia/Tokyo' },
    limits: { requiredMinor: 9000, buyerDetailsMinor: 50000 },
  },
};
const WARNING_VALUES = {
  ...{ thresholdMinor: 7500000, warnFromPercent: 80 },
  ...{ refunds: 'not-subtracted', projectionDays: 90 },
};
const pageOf = (patch: Partial<LawRules> = {}, market: keyof typeof markets = 'AU'): LawRules => ({
  now: NOW,
  currency: markets[market].currency,
  timeZone: markets[market].timeZone,
  rules: [
    {
      rule: 'invoice-limits',
      fields: [
        { name: 'requiredMinor', min: 0, max: 100_000_000 },
        { name: 'buyerDetailsMinor', min: 0, max: 100_000_000 },
      ],
      inForce: { ...starting, values: markets[market].limits },
      ...{ lastId: null, hold: null },
    },
    {
      rule: 'tax-year',
      fields: [{ name: 'startMonth', min: 1, max: 12 }],
      inForce: { ...starting, values: { startMonth: 7 } },
      ...{ lastId: null, hold: null },
    },
    {
      rule: 'tax-status-evidence',
      fields: [{ name: 'retentionDays', min: 1827, max: 7305 }],
      inForce: { ...starting, values: market === 'AU' ? { retentionDays: 2557 } : null },
      ...{ lastId: null, hold: { held: false, until: null, seq: 0 } },
    },
    {
      rule: 'behaviour',
      fields: [
        { name: 'accountMonths', min: 1, max: 24 },
        { name: 'guestDays', min: 1, max: 90 },
      ],
      inForce: { ...starting, values: { accountMonths: 12, guestDays: 30 } },
      ...{ lastId: null, hold: { held: false, until: null, seq: 0 } },
    },
    {
      rule: 'platform-discount-tax',
      fields: [{ name: 'taxableAmount', options: ['does-not-reduce', 'reduces'] }],
      inForce: { ...starting, values: { taxableAmount: 'does-not-reduce' } },
      ...{ lastId: null, hold: null },
    },
    {
      rule: 'buying-gate',
      fields: [
        { name: 'gate', options: ['off', 'on'] },
        { name: 'difference', options: ['warn', 'close'] },
      ],
      inForce: { ...starting, values: { gate: 'off', difference: 'warn' } },
      ...{ lastId: null, hold: null },
    },
    {
      rule: 'was-price',
      fields: [
        { name: 'windowDays', min: 30, max: 365 },
        { name: 'minDaysAtPrice', min: 1, max: 365 },
      ],
      inForce: { ...starting, values: { windowDays: 90, minDaysAtPrice: 28 } },
      lastId: null,
      hold: null,
    },
    {
      rule: 'marketing-mail',
      fields: [
        { name: 'maxMessages', min: 1, max: 2 },
        { name: 'perDays', min: 1, max: 30 },
        { name: 'quietFrom', min: 0, max: 1439 },
        { name: 'quietUntil', min: 0, max: 1439 },
      ],
      inForce: {
        ...starting,
        values: { maxMessages: 2, perDays: 7, quietFrom: 1200, quietUntil: 540 },
      },
      lastId: null,
      hold: null,
    },
    {
      rule: 'commission-tax',
      fields: [{ name: 'commissionTax', options: ['on-top', 'included'] }],
      inForce: { ...starting, values: { commissionTax: 'on-top' } },
      lastId: null,
      hold: null,
    },
    {
      rule: 'commission-returned',
      fields: [
        { name: 'returnedCommission', options: ['own-document', 'next-invoice'] },
        { name: 'maxWaitDays', min: 7, max: 90 },
      ],
      inForce: { ...starting, values: { returnedCommission: 'own-document', maxWaitDays: 28 } },
      lastId: null,
      hold: null,
    },
    {
      rule: 'own-tax-costs',
      fields: [
        { name: 'courierInvoices', options: ['claimed', 'not-claimed'] },
        { name: 'cardFees', options: ['claimed', 'not-claimed'] },
      ],
      inForce: { ...starting, values: { courierInvoices: 'claimed', cardFees: 'claimed' } },
      lastId: null,
      hold: null,
    },
    {
      rule: 'seller-registration-warning',
      fields: [
        { name: 'thresholdMinor', min: 1, max: 1_000_000_000 },
        { name: 'warnFromPercent', min: 50, max: 100 },
        { name: 'refunds', options: ['not-subtracted', 'subtracted'] },
        { name: 'projectionDays', min: 30, max: 365 },
      ],
      inForce: { ...starting, values: WARNING_VALUES },
      lastId: null,
      hold: null,
    },
    {
      rule: 'seller-terms-acceptance',
      fields: [
        { name: 'whenNew', options: ['not-asked', 'remind-only', 'stop-sales'] },
        { name: 'acceptDays', min: 30, max: 365 },
        { name: 'reminderDays', min: 1, max: 29 },
      ],
      inForce: {
        ...starting,
        values: { whenNew: 'not-asked', acceptDays: 30, reminderDays: 7 },
      },
      lastId: null,
      hold: null,
    },
    {
      rule: 'seller-payout-account',
      fields: [
        { name: 'whenMissing', options: ['nothing', 'remind-only', 'stop-sales'] },
        { name: 'stopDays', min: 30, max: 365 },
        { name: 'reminderDays', min: 1, max: 29 },
        { name: 'reviewDays', min: 60, max: 730 },
      ],
      inForce: {
        ...starting,
        values: { whenMissing: 'nothing', stopDays: 30, reminderDays: 7, reviewDays: 60 },
      },
      lastId: null,
      hold: null,
    },
    {
      rule: 'buyer-terms-notice',
      fields: [
        { name: 'whenTermsChange', options: ['not-told', 'email'] },
        { name: 'noticeDays', min: 14, max: 90 },
      ],
      inForce: { ...starting, values: { whenTermsChange: 'not-told', noticeDays: 14 } },
      lastId: null,
      hold: null,
    },
  ],
  ...{ versions: [], holds: [], secondAdminRequired: false, proposals: [] },
  ...patch,
});
/** The page with a change of the tax year waiting. */
const waiting = (one = version()): LawRules => {
  const page = pageOf({ versions: [one] });
  return {
    ...page,
    rules: page.rules.map((row) => (row.rule === one.rule ? { ...row, lastId: one.id } : row)),
  };
};
const preview = (patch: Partial<LawRulePreview> = {}): LawRulePreview => ({
  ...{
    rule: 'tax-status-evidence',
    before: { retentionDays: 2557 },
    after: { retentionDays: 1827 },
  },
  ...{ startsAt: '2027-02-28T14:00:00Z', noticeHours: 720, tooEarly: false },
  cancelNoticeHours: 0,
  ...{ earliestDay: '2027-01-27', subject: 'tax-status-evidence:abc' },
  deletes: { count: 12, more: false },
  ...patch,
});
const ok = <T,>(body: T) => ({ ok: true as const, status: 200, body });
const fail = (status: number, code: string, details?: object) => ({
  ok: false as const,
  failure: { status, code, ...(details === undefined ? {} : { details }) },
});
const mount = (initial = pageOf(), canManage = true) =>
  render(
    <NextIntlClientProvider locale="en-AU" timeZone="UTC" messages={messages}>
      <StepUpProvider>
        <LawRulesPanel initial={initial} canManage={canManage} csrfToken="csrf" />
      </StepUpProvider>
    </NextIntlClientProvider>,
  );
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const sentTo = (path: string) =>
  call.mock.calls.filter(([method, to]) => method === 'POST' && to === path);
const PREVIEW = 'settings/admin/law-rules/preview';
const VERSIONS = 'settings/admin/law-rules/versions';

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

describe('typed values of a rule', () => {
  it('reads an amount in the currency of the Market, and whole numbers in their limits', () => {
    const amount = { name: 'requiredMinor', min: 0, max: 100_000_000 };
    expect(typedValue(amount, '1,000.00', 'AUD')).toBe(100000);
    expect(typedValue(amount, '9000', 'JPY')).toBe(9000);
    expect(typedValue(amount, '9.5', 'JPY')).toBeNull();
    const days = { name: 'retentionDays', min: 1827, max: 7305 };
    expect(typedValue(days, ' 1827 ', 'AUD')).toBe(1827);
    for (const bad of ['1826', '7306', '1827.5', '', 'x']) {
      expect(typedValue(days, bad, 'AUD')).toBeNull();
    }
  });

  it('reads a time of day as minutes after midnight, and writes it back', () => {
    const time = { name: 'quietFrom', min: 0, max: 1439 };
    for (const [text, minutes] of [
      ['00:00', 0],
      ['20:30', 1230],
      ['23:59', 1439],
    ] as const) {
      expect(typedValue(time, text, 'AUD')).toBe(minutes);
      expect(inputText('quietFrom', minutes, 'AUD')).toBe(text);
    }
    for (const bad of ['', '24:00', '1200', '20:60']) {
      expect(typedValue(time, bad, 'AUD')).toBeNull();
    }
  });
});

describe('the Rules page', () => {
  it('shows every rule in force, in the currency of the Market', () => {
    mount();
    expect(screen.getByText('Tax invoice needed from: $82.50')).toBeTruthy();
    expect(screen.getByText('Buyer named from: $1,000.00')).toBeTruthy();
    expect(screen.getByText('July')).toBeTruthy();
    expect(screen.getByText('2,557 days')).toBeTruthy();
    expect(screen.getByText("On the price before Mondapac's discount")).toBeTruthy();
    expect(screen.getByText('Days sold at the price: 28 days')).toBeTruthy();
    expect(screen.getByText('Most messages: 2 messages')).toBeTruthy();
    expect(screen.getByText('Quiet hours start: 8:00 pm')).toBeTruthy();
    expect(screen.getByText('Quiet hours end: 9:00 am')).toBeTruthy();
    expect(screen.getByText('When a new version is published: Ask nobody')).toBeTruthy();
    expect(screen.getByText('Days to accept: 30 days')).toBeTruthy();
    expect(screen.getAllByText('Starting value')).toHaveLength(15);
    expect(screen.getByText('No rule has been changed yet.')).toBeTruthy();
    cleanup();
    mount(pageOf({}, 'ZZ'));
    expect(screen.getByText(/^Tax invoice needed from: .*9,000$/)).toBeTruthy();
    expect(screen.getByText('No rule')).toBeTruthy();
  });

  it('only shows without the manage key', () => {
    mount(waiting(), false);
    expect(screen.queryByRole('button', { name: /^Change/ })).toBeNull();
    expect(screen.getByText(/^You can see the rules/)).toBeTruthy();
    press(/^Actions for First month/);
    expect(screen.queryByRole('menuitem', { name: /Cancel change/ })).toBeNull();
    fireEvent.click(screen.getByRole('menuitem', { name: 'View' }));
    expect(within(screen.getByRole('dialog')).getByText(REASON)).toBeTruthy();
  });

  it('says so when a rule in force cannot be read', () => {
    const page = pageOf();
    mount({
      ...page,
      rules: page.rules.map((row) => ({
        ...row,
        inForce: { ...row.inForce, values: null, unreadable: true },
      })),
    });
    expect(screen.getAllByText('Not readable')).toHaveLength(15);
    expect(screen.getByText(/cannot be read. Until it is corrected/)).toBeTruthy();
  });

  it('names days that records are kept for, and days of notice, in their own words', () => {
    const days = { fields: [{ name: 'days', min: 30, max: 730 }], lastId: null };
    const inForce = { ...pageOf().rules[0]!.inForce, values: { days: 90 } };
    const hold = { held: false, until: null, seq: 0 };
    mount({
      ...pageOf(),
      rules: [
        { ...days, inForce, rule: 'sign-in-records', hold },
        { ...days, inForce, rule: 'points-notice', hold: null },
      ],
    });
    press('Change How long sign-in records are kept');
    expect(screen.getByLabelText('Keep for (days)')).toBeTruthy();
    cleanup();
    mount({ ...pageOf(), rules: [{ ...days, inForce, rule: 'points-notice', hold: null }] });
    fireEvent.click(screen.getByRole('button', { name: /^Change / }));
    expect(screen.getByLabelText('Notice (days)')).toBeTruthy();
  });

  it('schedules exactly the change that was checked, with a code for it', async () => {
    mount();
    press('Change How long GST evidence is kept');
    type('Keep for (days)', '1827');
    type('Start day', '2027-03-01');
    call.mockResolvedValueOnce(ok(preview()));
    press('Check change');
    expect(await screen.findByText('Keep for: from 2,557 days to 1,827 days.')).toBeTruthy();
    const change = {
      ...{ rule: 'tax-status-evidence', values: { retentionDays: 1827 }, followsId: null },
      ...{ startsNow: false, startsOn: '2027-03-01' },
    };
    expect(sentTo(PREVIEW).map(([, , body]) => body)).toEqual([change]);
    expect(screen.getByText(/This cannot be undone/)).toBeTruthy();
    expect(
      screen.getByText(/^On its first day it deletes 12 of the records there now/),
    ).toBeTruthy();
    expect(screen.getByText('1 Mar 2027, 00:00 Brisbane')).toBeTruthy();

    press('Schedule');
    expect(screen.getByText('Write at least 10 characters.')).toBeTruthy();
    expect(sentTo(VERSIONS)).toEqual([]);
    type(/^Reason/, ` ${REASON} `);
    call.mockResolvedValueOnce(ok({ id: 'v2' }));
    call.mockResolvedValueOnce(ok(waiting()));
    press('Schedule');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sentTo(VERSIONS)[0]).toEqual([
      'POST',
      VERSIONS,
      { ...change, reason: REASON },
      ...sentTo(VERSIONS)[0]!.slice(3),
    ]);
    // The answer of the server drives the page.
    expect(await screen.findAllByText('April')).toHaveLength(2);
  });

  it('asks the code for the subject of the preview', async () => {
    mount();
    press('Change First month of the tax year');
    type('First month', '4');
    fireEvent.click(screen.getByRole('radio', { name: 'As soon as I confirm it' }));
    call.mockResolvedValueOnce(
      ok(
        preview({
          ...{ rule: 'tax-year', before: { startMonth: 7 }, after: { startMonth: 4 } },
          ...{ startsAt: null, noticeHours: 0, subject: 'tax-year:abc' },
        }),
      ),
    );
    press('Check change');
    expect(await screen.findByText('First month: from July to April.')).toBeTruthy();
    expect(sentTo(PREVIEW)[0]?.[2]).toMatchObject({ startsNow: true });
    type(/^Reason/, REASON);
    call.mockResolvedValueOnce(
      fail(403, 'second-factor.required', { actionKey: 'settings.law-rule.schedule' }),
    );
    press('Change now');
    expect(await screen.findByText(/schedule this rule change/)).toBeTruthy();
    call.mockResolvedValue(fail(503, 'access.unavailable'));
    fireEvent.paste(screen.getAllByRole('textbox', { name: /Digit 1 of 6/ })[0]!, {
      clipboardData: { getData: () => '123456' },
    });
    await waitFor(() =>
      expect(call.mock.calls.map(([, , body]) => body)).toContainEqual({
        ...{ actionKey: 'settings.law-rule.schedule', code: '123456' },
        subject: 'tax-year:abc',
      }),
    );
  });

  it('changes a choice from a list, and sends the option', async () => {
    mount();
    press('Change GST when Mondapac pays a discount');
    const before = screen.getByRole<HTMLInputElement>('radio', { name: /before Mondapac/ });
    expect(before.checked).toBe(true);
    expect(screen.getByText('Less GST for the seller to pay.')).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: /after Mondapac/ }));
    type('Start day', '2027-03-01');
    call.mockResolvedValueOnce(
      ok(
        preview({
          ...{ rule: 'platform-discount-tax', noticeHours: 72 },
          ...{ before: { taxableAmount: 'does-not-reduce' }, after: { taxableAmount: 'reduces' } },
        }),
      ),
    );
    press('Check change');
    expect(
      await screen.findByText(
        /: “On the price after Mondapac's discount” instead of “On the price before/,
      ),
    ).toBeTruthy();
    expect(screen.getByText(/Earlier orders keep their GST/)).toBeTruthy();
    expect(sentTo(PREVIEW)[0]?.[2]).toMatchObject({ values: { taxableAmount: 'reduces' } });
  });

  it.each([
    ['warn', ok({ approved: 40, closedWhen: { warn: 3, close: 5 } }), /from 3 of 40 approved/],
    ['close', ok({ approved: 40, closedWhen: { warn: 3, close: 5 } }), /from 5 of 40 approved/],
    ['warn', ok({ approved: 4, closedWhen: { warn: 0, close: 0 } }), /still buy from all/],
    ['warn', ok({ approved: 0, closedWhen: { warn: 0, close: 0 } }), /no approved sellers yet/],
    ['warn', ok({}), /could not be read/],
    ['warn', fail(503, 'sellers.unavailable'), /could not be read/],
    ['warn', fail(403, 'access.denied'), /needs the permission "Sellers' GST details: view"/],
  ])('says how many sellers the buying rule closes (%s)', async (difference, answer, words) => {
    mount();
    press('Change Sellers closed for buying over GST');
    fireEvent.click(screen.getByRole('radio', { name: /^Buyers can't buy/ }));
    if (difference === 'close')
      fireEvent.click(screen.getByRole('radio', { name: /^Stop buying/ }));
    type('Start day', '2027-03-01');
    call.mockResolvedValueOnce(
      ok(
        preview({
          ...{ rule: 'buying-gate', noticeHours: 72 },
          ...{ before: { gate: 'off', difference: 'warn' }, after: { gate: 'on', difference } },
        }),
      ),
    );
    let answered: (value: typeof answer) => void = () => undefined;
    call.mockReturnValueOnce(new Promise((resolve) => (answered = resolve)));
    press('Check change');
    // Nobody confirms it before the number is known, or known to be unreadable.
    expect(await screen.findByText('Counting the sellers it closes…')).toBeTruthy();
    const confirm = screen.getByRole<HTMLButtonElement>('button', { name: 'Schedule' });
    expect(confirm.disabled).toBe(true);
    answered(answer);
    expect(await screen.findByText(words)).toBeTruthy();
    expect(confirm.disabled).toBe(false);
    expect(sentTo(PREVIEW)[0]?.[2]).toMatchObject({ values: { gate: 'on', difference } });
  });

  it('says that switching the buying rule off closes nobody, without counting', async () => {
    const page = pageOf();
    const on = { gate: 'on', difference: 'warn' } as const;
    mount({
      ...page,
      rules: page.rules.map((row) =>
        row.rule === 'buying-gate' ? { ...row, inForce: { ...row.inForce, values: on } } : row,
      ),
    });
    press('Change Sellers closed for buying over GST');
    fireEvent.click(screen.getByRole('radio', { name: /^Buyers can buy/ }));
    fireEvent.click(screen.getByRole('radio', { name: 'As soon as I confirm it' }));
    const after = { gate: 'off', difference: 'warn' } as const;
    call.mockResolvedValueOnce(
      ok(preview({ rule: 'buying-gate', noticeHours: 0, startsAt: null, before: on, after })),
    );
    press('Check change');
    expect(await screen.findByText('With this choice, the rule closes no seller.')).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Change now' }).disabled).toBe(
      false,
    );
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('says what a missing payout account leads to, and keeps the review after the stop', async () => {
    const before = { whenMissing: 'nothing', stopDays: 30, reminderDays: 7, reviewDays: 60 };
    mount();
    press('Change Sellers without a payout account');
    fireEvent.click(screen.getByRole('radio', { name: /then stop their sales/ }));
    type('Days until sales stop', '60');
    type('Start day', '2027-03-01');
    press('Check change');
    expect(screen.getByText('This must be more than "Days until sales stop".')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
    type('Days until sales stop', '30');
    call.mockResolvedValueOnce(
      ok(
        preview({
          ...{ rule: 'seller-payout-account', noticeHours: 72, before },
          after: { ...before, whenMissing: 'stop-sales' },
        }),
      ),
    );
    press('Check change');
    expect(await screen.findByText(/its payouts are held for your review/)).toBeTruthy();
  });

  it('asks for a choice where the Market has no rule yet', () => {
    const page = pageOf();
    mount({
      ...page,
      rules: page.rules.map((row) => ({ ...row, inForce: { ...row.inForce, values: null } })),
    });
    press('Change GST when Mondapac pays a discount');
    press('Check change');
    const [first, ...others] = screen.getAllByRole<HTMLInputElement>('radio', { name: /Mondapac/ });
    expect([first!, ...others].some(({ checked }) => checked)).toBe(false);
    expect(first!.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText('Choose one of these.')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
  });

  it('changes how GST is worked out on the commission', async () => {
    mount();
    press('Change GST on commission');
    expect(screen.getByRole<HTMLInputElement>('radio', { name: /Added to the/ }).checked).toBe(
      true,
    );
    expect(screen.getByText(/the seller pays 16\.50/)).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: /Inside the commission/ }));
    type('Start day', '2027-03-01');
    call.mockResolvedValueOnce(
      ok(
        preview({
          ...{ rule: 'commission-tax', noticeHours: 72 },
          ...{ before: { commissionTax: 'on-top' }, after: { commissionTax: 'included' } },
        }),
      ),
    );
    press('Check change');
    expect(
      await screen.findByText(/: “Inside the commission” instead of “Added to the commission”/),
    ).toBeTruthy();
    expect(screen.getByText(/Earlier orders keep theirs/)).toBeTruthy();
    expect(sentTo(PREVIEW)[0]?.[2]).toMatchObject({ values: { commissionTax: 'included' } });
  });

  it('changes the seller warning: an amount, a share, a choice and days in one form', async () => {
    mount();
    expect(screen.getByText('Warn from: 80%')).toBeTruthy();
    expect(screen.getByText('Days used to estimate the next 12 months: 90 days')).toBeTruthy();
    press('Change Warning near the GST registration limit');
    type('Warn from (% of the limit)', '49');
    type('Start day', '2027-03-01');
    press('Check change');
    expect(screen.getByText('Enter a value from 50% to 100%.')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
    type('Warn from (% of the limit)', '90');
    fireEvent.click(screen.getByRole('radio', { name: /^Taken off/ }));
    const after = { ...WARNING_VALUES, warnFromPercent: 90, refunds: 'subtracted' };
    call.mockResolvedValueOnce(
      ok(
        preview({
          ...{ rule: 'seller-registration-warning', noticeHours: 72 },
          ...{ before: WARNING_VALUES, after },
        }),
      ),
    );
    press('Check change');
    expect(await screen.findByText('Warn from: from 80% to 90%.')).toBeTruthy();
    expect(screen.getByText(/No email is sent/)).toBeTruthy();
    expect(sentTo(PREVIEW)[0]?.[2]).toMatchObject({ values: after });
  });

  it('changes whether the GST in Mondapac`s own costs is claimed back', async () => {
    mount();
    expect(screen.getByText('Courier invoices: Claimed back')).toBeTruthy();
    press("Change GST in Mondapac's own costs");
    const fees = screen.getByRole('group', { name: /^GST in card and dispute fees/ });
    fireEvent.click(within(fees).getByRole('radio', { name: /^Not claimed back/ }));
    type('Start day', '2027-07-01');
    const before = { courierInvoices: 'claimed', cardFees: 'claimed' };
    const after = { ...before, cardFees: 'not-claimed' };
    call.mockResolvedValueOnce(
      ok(preview({ rule: 'own-tax-costs', noticeHours: 0, before, after })),
    );
    press('Check change');
    expect(
      await screen.findByText(
        /^Card and dispute fees: “Not claimed back” instead of “Claimed back”/,
      ),
    ).toBeTruthy();
    expect(screen.getByText(/No order, payout or invoice changes/)).toBeTruthy();
    expect(sentTo(PREVIEW)[0]?.[2]).toMatchObject({ values: after });
  });

  it('says what each choice about new Terms of use does to buyers', async () => {
    for (const [after, text] of [
      ['email', /announced by email to registered buyers/],
      ['not-told', /Buyers get no email about a new version/],
    ] as const) {
      mount();
      press('Change Tell buyers about new Terms of use');
      fireEvent.click(screen.getByRole('radio', { name: /Send an email/ }));
      type('Start day', '2027-03-01');
      call.mockResolvedValueOnce(
        ok(
          preview({
            ...{ rule: 'buyer-terms-notice', noticeHours: 72 },
            before: { whenTermsChange: 'not-told', noticeDays: 14 },
            after: { whenTermsChange: after, noticeDays: 14 },
          }),
        ),
      );
      press('Check change');
      expect(await screen.findByText(text)).toBeTruthy();
      cleanup();
    }
  });

  it('asks for a choice where the Market has no rule yet', () => {
    const page = pageOf();
    mount({
      ...page,
      rules: page.rules.map((row) => ({ ...row, inForce: { ...row.inForce, values: null } })),
    });
    press('Change GST when Mondapac pays a discount');
    press('Check change');
    const [first, ...others] = screen.getAllByRole<HTMLInputElement>('radio', { name: /Mondapac/ });
    expect([first!, ...others].some(({ checked }) => checked)).toBe(false);
    expect(first!.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText('Choose one of these.')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
  });

  it('offers the first possible day when a change needs notice, and never schedules it early', async () => {
    mount();
    press('Change How long GST evidence is kept');
    type('Keep for (days)', '1827');
    fireEvent.click(screen.getByRole('radio', { name: 'As soon as I confirm it' }));
    call.mockResolvedValueOnce(ok(preview({ startsAt: null, tooEarly: true })));
    press('Check change');
    expect(await screen.findByText(/needs 30 days of notice/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Change now' })).toBeNull();
    call.mockResolvedValueOnce(ok(preview({ startsAt: '2027-01-26T14:00:00Z' })));
    press('Start on 27 January 2027');
    expect(await screen.findByRole('button', { name: 'Schedule' })).toBeTruthy();
    expect(sentTo(PREVIEW)[1]?.[2]).toMatchObject({ startsNow: false, startsOn: '2027-01-27' });
    // The way back keeps what was typed.
    press('Back');
    expect(screen.getByLabelText<HTMLInputElement>('Keep for (days)').value).toBe('1827');
    expect(screen.getByLabelText<HTMLInputElement>('Start day').value).toBe('2027-01-27');
  });

  it('sends nothing for values it would refuse', () => {
    mount();
    press('Change Tax invoice limits');
    press('Check change');
    expect(screen.getByText(/already the values/)).toBeTruthy();
    expect(screen.getByText('Choose the start day.')).toBeTruthy();
    type('Tax invoice needed from (AUD)', 'x');
    expect(screen.getByText('Enter a value from $0.00 to $1,000,000.00.')).toBeTruthy();
    type('Tax invoice needed from (AUD)', '2000');
    expect(screen.getByText('This cannot be less than "Tax invoice needed from".')).toBeTruthy();
    type('Start day', '2026-12-27');
    expect(screen.getByText('Choose a day after today.')).toBeTruthy();
    press('Check change');
    expect(call).not.toHaveBeenCalled();
  });

  it('keeps the values of one rule in line with each other', () => {
    mount();
    press('Change Earlier prices of discounts');
    press('Check change');
    type('Days sold at the price', '91');
    expect(screen.getByText('This cannot be more than "Days looked back".')).toBeTruthy();
    press('Close');
    press('Change Marketing messages to buyers');
    press('Check change');
    expect(screen.getByText(/leaves from this time, Brisbane time/)).toBeTruthy();
    type('Quiet hours end', '20:00');
    expect(screen.getByText('This cannot be the same as "Quiet hours start".')).toBeTruthy();
    type('Quiet hours end', '');
    expect(screen.getByText('Choose a time.')).toBeTruthy();
    type('Most messages to one buyer', '3');
    expect(screen.getByText('Enter a value from 1 message to 2 messages.')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
  });

  it('sends a changed time as minutes', async () => {
    mount();
    press('Change Marketing messages to buyers');
    type('Quiet hours start', '19:30');
    fireEvent.click(screen.getByRole('radio', { name: 'As soon as I confirm it' }));
    const before = { maxMessages: 2, perDays: 7, quietFrom: 1200, quietUntil: 540 };
    const after = { ...before, quietFrom: 1170 };
    const shown = { rule: 'marketing-mail', before, after, startsAt: null } as const;
    call.mockResolvedValueOnce(ok(preview({ ...shown, noticeHours: 0 })));
    press('Check change');
    expect(await screen.findByText('Quiet hours start: from 8:00 pm to 7:30 pm.')).toBeTruthy();
    expect(sentTo(PREVIEW)[0]?.[2]).toMatchObject({ values: after });
  });

  it('starts from the change that waits, and reads the page again when another admin was first', async () => {
    mount(waiting());
    press('Change First month of the tax year');
    expect(screen.getByLabelText<HTMLSelectElement>('First month').value).toBe('4');
    expect(screen.getByText(/already scheduled for 1 July 2027/)).toBeTruthy();
    type('First month', '5');
    type('Start day', '2027-08-01');
    call.mockResolvedValueOnce(fail(409, 'settings.conflict'));
    press('Check change');
    expect(await screen.findByText(/Another admin changed this setting/)).toBeTruthy();
    expect(sentTo(PREVIEW)[0]?.[2]).toMatchObject({ followsId: 'v1' });
    call.mockResolvedValueOnce(ok(pageOf()));
    press('Show it as it is now');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByText('No rule has been changed yet.')).toBeTruthy();
  });

  it('cancels a change with a reason, and shows why it could not', async () => {
    mount(waiting());
    press(/^Actions for First month/);
    fireEvent.click(screen.getByRole('menuitem', { name: /Cancel change/ }));
    press('Cancel change');
    expect(screen.getByText('Write at least 10 characters.')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
    type(/^Reason/, REASON);
    call.mockResolvedValueOnce(fail(409, 'settings.law-rule-started'));
    press('Cancel change');
    expect(await screen.findByText(/so it cannot be cancelled/)).toBeTruthy();
    expect(sentTo(`${VERSIONS}/v1/cancel`)[0]?.[2]).toEqual({ reason: REASON });
    expect(screen.getByRole('button', { name: 'Show it as it is now' })).toBeTruthy();
  });

  it('reads the page again when a second admin was required meanwhile', async () => {
    mount();
    press('Change First month of the tax year');
    type('First month', '4');
    type('Start day', '2027-07-01');
    call.mockResolvedValueOnce(fail(409, 'tax.second-admin-no-step'));
    press('Check change');
    expect(await screen.findByText(/you cannot decide this alone/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Show it as it is now' })).toBeTruthy();
  });

  it('shows months and days, and says what a change of a retention rule does', async () => {
    mount();
    expect(screen.getByText('Signed-in buyers: 12 months')).toBeTruthy();
    expect(screen.getByText('Guests: 30 days')).toBeTruthy();
    press('Change How long browsing history is kept');
    type('Keep for signed-in buyers (months)', '6');
    type('Keep for guests (days)', '40');
    type('Start day', '2027-03-01');
    const both = {
      ...{ rule: 'behaviour' as const, before: { accountMonths: 12, guestDays: 30 } },
      after: { accountMonths: 6, guestDays: 40 },
    };
    const looks: readonly [LawRulePreview['deletes'], RegExp][] = [
      [{ count: 10_000, more: true }, /deletes more than 10,000 of the records there now/],
      [{ count: null, more: false }, /How many of the records there now it deletes is not known/],
      [{ count: 0, more: false }, /deletes none of the records there now/],
    ];
    for (const [deletes, words] of looks) {
      call.mockResolvedValueOnce(ok(preview({ ...both, deletes })));
      press('Check change');
      expect(await screen.findByText(words)).toBeTruthy();
      // One part is kept longer: the Privacy page has to say so first.
      expect(screen.getByText(/Check the Privacy page/)).toBeTruthy();
      press('Back');
    }
    call.mockResolvedValueOnce(
      ok(preview({ ...both, after: { accountMonths: 24, guestDays: 30 }, deletes: null })),
    );
    press('Check change');
    expect(await screen.findByText(/Check the Privacy page/)).toBeTruthy();
    expect(screen.queryByText(/cannot be undone/)).toBeNull();
  });

  describe('legal hold', () => {
    const HOLDS = 'settings/admin/law-rules/holds';
    const held = (hold: LawRules['rules'][number]['hold']): LawRules => {
      const page = pageOf();
      return {
        ...page,
        rules: page.rules.map((row) => (row.rule === 'behaviour' ? { ...row, hold } : row)),
      };
    };
    const toggle = () => screen.getByRole('switch', { name: 'Browsing history' });
    const LATER = '2027-01-26T00:00:00Z';

    it('is a switch per retention rule, and only shows without the manage key', () => {
      mount(pageOf(), false);
      expect(screen.getAllByRole('switch')).toHaveLength(2);
      expect(toggle().getAttribute('aria-checked')).toBe('false');
      expect(toggle()).toHaveProperty('disabled', true);
      expect(screen.queryByRole('table', { name: 'Legal hold decisions' })).toBeNull();
    });

    it('places one with a reason and a code for exactly that', async () => {
      mount();
      fireEvent.click(toggle());
      // Nothing changes before the decision.
      expect(toggle().getAttribute('aria-checked')).toBe('false');
      press('Put on hold');
      expect(screen.getByText('Write at least 10 characters.')).toBeTruthy();
      expect(call).not.toHaveBeenCalled();
      type(/^Reason/, REASON);
      call.mockResolvedValueOnce(
        fail(403, 'second-factor.required', { actionKey: 'settings.law-rule.hold' }),
      );
      press('Put on hold');
      expect(await screen.findByText(/decide about this legal hold/)).toBeTruthy();
      expect(sentTo(HOLDS)[0]?.[2]).toEqual({
        ...{ rule: 'behaviour', held: true, seq: 0, reason: REASON },
      });
      call.mockResolvedValue(fail(503, 'access.unavailable'));
      fireEvent.paste(screen.getAllByRole('textbox', { name: /Digit 1 of 6/ })[0]!, {
        clipboardData: { getData: () => '123456' },
      });
      await waitFor(() =>
        expect(call.mock.calls.map(([, , body]) => body)).toContainEqual({
          ...{ actionKey: 'settings.law-rule.hold', code: '123456' },
          subject: 'behaviour:0:hold',
        }),
      );
    });

    it('ends one in 30 days, can be put back until then, and keeps every decision', async () => {
      mount(held({ held: true, until: null, seq: 1 }));
      expect(toggle().getAttribute('aria-checked')).toBe('true');
      fireEvent.click(toggle());
      expect(screen.getByText(/starts again 30 days from now/)).toBeTruthy();
      type(/^Reason/, REASON);
      call.mockResolvedValueOnce(ok({ id: 'h2', effectiveAt: LATER }));
      const decision = { rule: 'behaviour', reason: REASON, decidedAt: NOW } as const;
      call.mockResolvedValueOnce(
        ok<LawRules>({
          ...held({ held: true, until: LATER, seq: 2 }),
          holds: [
            { ...decision, id: 'h2', held: false, effectiveAt: LATER, decidedBy: 'Sara' },
            { ...decision, id: 'h1', held: true, effectiveAt: NOW, decidedBy: null },
          ],
        }),
      );
      press('End hold');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(sentTo(HOLDS)[0]?.[2]).toMatchObject({ held: false, seq: 1 });
      expect(toggle().getAttribute('aria-checked')).toBe('false');
      expect(
        screen.getByText(/^The hold ends on 26 January 2027|^The hold ends on 26 Jan/),
      ).toBeTruthy();
      const history = within(screen.getByRole('table', { name: 'Legal hold decisions' }));
      expect(history.getByText('Placed')).toBeTruthy();
      expect(history.getByText('Ending')).toBeTruthy();
      expect(history.getByText('Unknown admin')).toBeTruthy();
      fireEvent.click(toggle());
      // The hold never stopped: turning it on again only takes the planned end back.
      expect(screen.getByText(/^The planned end on 26 Jan 2027.* is cancelled/)).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Keep the hold' })).toBeTruthy();
    });

    it('names an end that was taken back, and one that has come', () => {
      const one = { rule: 'behaviour', reason: REASON, decidedBy: 'Sara' } as const;
      const at = (day: string) => `2026-${day}T00:00:00Z`;
      mount({
        ...pageOf(),
        holds: [
          { ...one, id: 'h4', held: false, decidedAt: at('11-20'), effectiveAt: at('12-20') },
          { ...one, id: 'h3', held: true, decidedAt: at('11-10'), effectiveAt: at('11-10') },
          { ...one, id: 'h2', held: false, decidedAt: at('11-02'), effectiveAt: at('12-02') },
          { ...one, id: 'h1', held: true, decidedAt: at('11-01'), effectiveAt: at('11-01') },
        ],
      });
      const rows = within(screen.getByRole('table', { name: 'Legal hold decisions' }));
      expect(rows.getAllByText('Placed')).toHaveLength(2);
      expect(rows.getAllByText('Ended')).toHaveLength(1);
      expect(rows.getAllByText('End cancelled')).toHaveLength(1);
    });

    it('says that a shorter period deletes only after the hold, unless the hold ends before', async () => {
      const looks = [
        [null, /their clean-up deletes nothing while the hold is on. After it, 12 of the records/],
        [LATER, /^On its first day it deletes 12/],
      ] as const;
      for (const [until, words] of looks) {
        mount(held({ held: true, until, seq: 2 }));
        press('Change How long browsing history is kept');
        type('Keep for guests (days)', '10');
        type('Start day', '2027-03-01');
        call.mockResolvedValueOnce(
          ok(
            preview({
              ...{ rule: 'behaviour', before: { accountMonths: 12, guestDays: 30 } },
              after: { accountMonths: 12, guestDays: 10 },
            }),
          ),
        );
        press('Check change');
        expect(await screen.findByText(words)).toBeTruthy();
        expect(screen.queryAllByText(/^From the start/)).toHaveLength(until === null ? 0 : 1);
        cleanup();
      }
    });

    it('reads the page again when another admin decided first', async () => {
      mount();
      fireEvent.click(toggle());
      type(/^Reason/, REASON);
      call.mockResolvedValueOnce(fail(409, 'settings.conflict'));
      press('Put on hold');
      expect(await screen.findByText(/Another admin changed this setting/)).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Show it as it is now' })).toBeTruthy();
    });
  });

  describe('while a second admin is required', () => {
    const PROPOSALS = 'settings/admin/law-rules/proposals';
    const proposal = (patch: Partial<LawRuleProposal> = {}): LawRuleProposal => ({
      ...{ id: 'p1', rule: 'tax-status-evidence', kind: 'schedule' },
      ...{ values: { retentionDays: 1827 }, startsOn: '2027-03-01', followsId: null },
      ...{ versionId: null, reason: REASON, proposedAt: NOW, proposedBy: 'Omar' },
      ...{ stale: false, blockedBy: null },
      ...patch,
    });
    const second = (patch: Partial<LawRules> = {}) =>
      pageOf({ secondAdminRequired: true, ...patch });
    const waits = (patch?: Partial<LawRuleProposal>) => second({ proposals: [proposal(patch)] });
    const region = () => within(screen.getByRole('region', { name: 'Waiting for approval' }));

    it('sends a checked change for approval without a code, and shows that it waits', async () => {
      mount(second());
      press('Change How long GST evidence is kept');
      type('Keep for (days)', '1827');
      type('Start day', '2027-03-01');
      call.mockResolvedValueOnce(ok(preview()));
      press('Check change');
      expect(await screen.findByText(/Another admin approves it on this page/)).toBeTruthy();
      expect(screen.getByText(/The notice is counted from the approval/)).toBeTruthy();
      type(/^Reason/, REASON);
      call.mockResolvedValueOnce(ok({ id: 'p1' }));
      call.mockResolvedValueOnce(ok(waits({ blockedBy: 'tax.second-admin-required' })));
      press('Send for approval');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(sentTo(VERSIONS)).toEqual([]);
      expect(sentTo(PROPOSALS).map(([, , body]) => body)).toEqual([
        {
          ...{ kind: 'schedule', rule: 'tax-status-evidence', values: { retentionDays: 1827 } },
          ...{ followsId: null, startsNow: false, startsOn: '2027-03-01', reason: REASON },
        },
      ]);
      expect(region().getByText('1,827 days')).toBeTruthy();
      expect(region().getByText('From 1 March 2027.')).toBeTruthy();
      // The one who made it is told why they cannot approve it, and may take it back.
      expect(region().getByText(/another admin has to approve it/)).toBeTruthy();
      expect(region().queryByRole('button', { name: /^Approve/ })).toBeNull();
      expect(region().getByRole('button', { name: /^Withdraw/ })).toBeTruthy();
      press('Change How long GST evidence is kept');
      expect(screen.getByText(/already under Waiting for approval/)).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Check change' })).toBeNull();
      expect(screen.queryByLabelText('Start day')).toBeNull();
    });

    it('shows the other admin what it deletes before the code for that proposal', async () => {
      mount(waits());
      call.mockResolvedValueOnce(fail(503, 'access.unavailable'));
      press('Approve: Change: How long GST evidence is kept');
      expect(await screen.findByRole('button', { name: 'Try again' })).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
      call.mockResolvedValueOnce(ok(preview()));
      press('Try again');
      expect(await screen.findByText(/^On its first day it deletes 12/)).toBeTruthy();
      expect(sentTo(PREVIEW)[1]?.[2]).toEqual({
        ...{ rule: 'tax-status-evidence', values: { retentionDays: 1827 }, followsId: null },
        ...{ startsNow: false, startsOn: '2027-03-01' },
      });
      call.mockResolvedValueOnce(
        fail(403, 'second-factor.required', { actionKey: 'settings.law-rule.approve' }),
      );
      press('Approve');
      expect(await screen.findByText(/approve this change of a law or tax rule/)).toBeTruthy();
      expect(sentTo(`${PROPOSALS}/p1/approve`)[0]?.[2]).toEqual({});
      call.mockResolvedValue(fail(503, 'access.unavailable'));
      fireEvent.paste(screen.getAllByRole('textbox', { name: /Digit 1 of 6/ })[0]!, {
        clipboardData: { getData: () => '123456' },
      });
      await waitFor(() =>
        expect(call.mock.calls.map(([, , body]) => body)).toContainEqual({
          ...{ actionKey: 'settings.law-rule.approve', code: '123456', subject: 'p1' },
        }),
      );
    });

    it('approves a change of the buying rule only after its sellers are counted', async () => {
      const values = { gate: 'on', difference: 'warn' } as const;
      mount(waits({ rule: 'buying-gate', values }));
      const before = { gate: 'off', difference: 'warn' } as const;
      call.mockResolvedValueOnce(ok(preview({ rule: 'buying-gate', before, after: values })));
      let answered: (value: ReturnType<typeof ok>) => void = () => undefined;
      call.mockReturnValueOnce(new Promise((resolve) => (answered = resolve)));
      press(/^Approve: /);
      expect(await screen.findByText('Counting the sellers it closes…')).toBeTruthy();
      const approve = screen.getByRole<HTMLButtonElement>('button', { name: 'Approve' });
      expect(approve.disabled).toBe(true);
      answered(ok({ approved: 40, closedWhen: { warn: 3, close: 5 } }));
      expect(await screen.findByText(/from 3 of 40 approved/)).toBeTruthy();
      expect(approve.disabled).toBe(false);
    });

    it('does not offer the approval of a change that would start too early', async () => {
      mount(waits());
      call.mockResolvedValueOnce(ok(preview({ tooEarly: true })));
      press(/^Approve: /);
      expect(await screen.findByRole('button', { name: 'Show it as it is now' })).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
      expect(screen.getByText(/too late to approve this/)).toBeTruthy();
      call.mockResolvedValueOnce(ok(waits({ stale: true })));
      press('Show it as it is now');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await waitFor(() => expect(document.activeElement?.id).toBe('law-rules-that-wait'));
      expect(region().getByText(/Withdraw it and make it again/)).toBeTruthy();
      expect(region().queryByRole('button', { name: /^Approve/ })).toBeNull();
    });

    it('withdraws after a question', async () => {
      mount(waits());
      press(/^Withdraw: /);
      expect(sentTo(`${PROPOSALS}/p1/withdraw`)).toEqual([]);
      call.mockResolvedValueOnce(ok({ id: 'p1' }));
      call.mockResolvedValueOnce(ok(second()));
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Withdraw' }));
      await waitFor(() =>
        expect(screen.queryByRole('region', { name: 'Waiting for approval' })).toBeNull(),
      );
      expect(sentTo(`${PROPOSALS}/p1/withdraw`)).toHaveLength(1);
    });

    it('sends only a cancellation that takes something away, and the end of a hold', async () => {
      const cancel = () => {
        press(/^Actions for First month/);
        fireEvent.click(screen.getByRole('menuitem', { name: /Cancel change/ }));
      };
      mount({ ...waiting(), secondAdminRequired: true });
      cancel();
      expect(screen.getByRole('button', { name: 'Cancel change' })).toBeTruthy();
      cleanup();
      mount({ ...waiting(version({ cancelNeedsSecond: true })), secondAdminRequired: true });
      cancel();
      type(/^Reason/, REASON);
      call.mockResolvedValueOnce(fail(409, 'settings.law-rule-proposal-open'));
      press('Send for approval');
      expect(await screen.findByText(/Approve or withdraw it first/)).toBeTruthy();
      expect(sentTo(PROPOSALS)[0]?.[2]).toEqual({
        kind: 'cancel',
        versionId: 'v1',
        reason: REASON,
      });
      cleanup();

      const page = second();
      mount({
        ...page,
        rules: page.rules.map((row) =>
          row.rule === 'behaviour' ? { ...row, hold: { held: true, until: null, seq: 1 } } : row,
        ),
      });
      fireEvent.click(screen.getByRole('switch', { name: 'Browsing history' }));
      type(/^Reason/, REASON);
      call.mockResolvedValueOnce(ok({ id: 'p2' }));
      call.mockResolvedValueOnce(ok(waits({ kind: 'release', rule: 'behaviour', values: null })));
      press('Send for approval');
      expect(await screen.findByText('End the legal hold: Browsing history')).toBeTruthy();
      expect(sentTo(PROPOSALS)[1]?.[2]).toEqual({
        ...{ kind: 'release', rule: 'behaviour', seq: 1, reason: REASON },
      });
    });
  });
});
