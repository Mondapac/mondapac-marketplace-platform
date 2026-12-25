// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
vi.mock('../step-up/step-up.tsx', async () => {
  const api = await import('../api/client.ts');
  return {
    useGuardedCall: () => api.callApi,
    isStepUpCancelled: (result: { ok: boolean; failure?: { code: string } }) =>
      !result.ok && result.failure?.code === 'step-up.cancelled',
  };
});

import { callApi } from '../api/client.ts';
import { expectToast } from '../../test/toast-spy.ts';
import { isHoursOrderFailure, isSpecialPeriodsFailure } from './errors.ts';
import { OrderAcceptancePanel } from './order-acceptance-panel.tsx';
import {
  busyStepsValueOf,
  daysOf,
  daysValueOf,
  numberValueOf,
  orderAcceptanceAnswerOf,
  settingOf,
  timeValueOf,
  type OrderAcceptanceAnswer,
} from './types.ts';

const isOn = (el: HTMLElement) => el.getAttribute('aria-checked') === 'true';

const call = vi.mocked(callApi);
const wrap = (node: ReactNode) => (
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    {node}
  </NextIntlClientProvider>
);
const row = (code: string, value: string, version = 0) => ({
  code,
  value,
  version,
  updatedAt: null,
  review: { reviewed: false, risk: 'low' },
});
const defaults = (): OrderAcceptanceAnswer => ({
  settings: [
    row('order-acceptance-mode', 'manual'),
    row('order-acceptance-fast-minutes', '30'),
    row('order-acceptance-business-minutes', '120'),
    row('order-acceptance-fast-target-minutes', '10'),
    row('order-acceptance-business-target-minutes', '60'),
    row('order-acceptance-business-days', '1,2,3,4,5,6'),
    row('order-acceptance-opens', '09:00'),
    row('order-acceptance-closes', '18:00'),
    row('order-ready-grace-hours', '24'),
    row('order-acceptance-reminder-minutes', '10'),
  ],
});
const mount = (initial = defaults(), canManage = true) =>
  render(wrap(<OrderAcceptancePanel initial={initial} canManage={canManage} csrfToken="csrf" />));
const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
const type = (label: string, value: string) =>
  fireEvent.change(field(label), { target: { value } });
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('order acceptance answers', () => {
  it('falls back to the launch values when the API names no row', () => {
    expect(settingOf({ settings: [] }, 'order-acceptance-mode')).toMatchObject({
      value: 'manual',
      version: 0,
    });
    expect(settingOf({ settings: [] }, 'order-acceptance-business-days').value).toBe('1,2,3,4,5,6');
  });

  it('takes whole numbers within the bounds, times as HH:MM and days in order', () => {
    expect(numberValueOf('order-acceptance-fast-minutes', ' 45 ')).toBe('45');
    for (const typed of ['', '4', '1441', '1.5', '030', 'ten']) {
      expect(numberValueOf('order-acceptance-fast-minutes', typed), typed).toBeNull();
    }
    expect(numberValueOf('order-ready-grace-hours', '169')).toBeNull();
    // 0 turns the reminder off; a day or more is too long.
    expect(numberValueOf('order-acceptance-reminder-minutes', '0')).toBe('0');
    expect(numberValueOf('order-acceptance-reminder-minutes', '1440')).toBeNull();
    expect(timeValueOf('08:30')).toBe('08:30');
    for (const typed of ['8:30', '24:00', '12:60', '']) expect(timeValueOf(typed)).toBeNull();
    expect(daysValueOf(new Set([5, 1, 3]))).toBe('1,3,5');
    expect(daysValueOf(new Set())).toBeNull();
    expect([...daysOf('1,9,x,7')]).toEqual([1, 7]);
  });

  it('refuses an answer that is not a list of rows', () => {
    expect(orderAcceptanceAnswerOf({ settings: [{ code: 'x', value: 1, version: 0 }] })).toBeNull();
    expect(orderAcceptanceAnswerOf(null)).toBeNull();
  });

  it('knows the API refusal of hours that do not open before they close', () => {
    expect(
      isHoursOrderFailure({
        status: 400,
        code: 'validation.failed',
        details: { fields: [{ path: 'order-acceptance-closes', code: 'opens-before-closes' }] },
      }),
    ).toBe(true);
    expect(isHoursOrderFailure({ status: 400, code: 'validation.failed' })).toBe(false);
  });
});

describe('OrderAcceptancePanel', () => {
  it('shows Manual, the times and the business hours in force, with no save bar', () => {
    mount();
    expect(field('Order acceptance').value).toBe('manual');
    expect(field('Instant and Same day orders (minutes)').value).toBe('30');
    expect(field('Scheduled and Pickup orders (business minutes)').value).toBe('120');
    expect(field('Instant and Same day target (minutes)').value).toBe('10');
    expect(field('Scheduled and Pickup target (business minutes)').value).toBe('60');
    expect(isOn(field('Monday'))).toBe(true);
    expect(isOn(field('Saturday'))).toBe(true);
    expect(isOn(field('Sunday'))).toBe(false);
    expect(field('Opens').value).toBe('09:00');
    expect(field('Closes').value).toBe('18:00');
    expect(field('Hours past ready-by before cancelling').value).toBe('24');
    expect(screen.getByText('Not changed yet. The launch values are in force.')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull();
  });

  it('switches to Automatic and saves only what changed, with its version', async () => {
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: {
        settings: [
          { ...row('order-acceptance-mode', 'automatic', 1), request: null },
          { ...row('order-acceptance-business-days', '1,2,3,4,5,6,7', 1), request: null },
        ],
      },
    });
    mount();
    fireEvent.change(field('Order acceptance'), { target: { value: 'automatic' } });
    fireEvent.click(field('Sunday'));
    save();
    await expectToast('Saved.', 'success');
    expect(call.mock.calls[0]?.[0]).toBe('PUT');
    expect(call.mock.calls[0]?.[1]).toBe('settings/admin/order-acceptance');
    expect(call.mock.calls[0]?.[2]).toEqual({
      changes: [
        { code: 'order-acceptance-mode', value: 'automatic', expectedVersion: 0 },
        { code: 'order-acceptance-business-days', value: '1,2,3,4,5,6,7', expectedVersion: 0 },
      ],
    });
  });

  it('keeps a number outside its bounds on the page', async () => {
    mount();
    type('Instant and Same day orders (minutes)', '2');
    save();
    expect(await screen.findAllByText('Enter a whole number from 5 to 1440.')).not.toHaveLength(0);
    expect(call).not.toHaveBeenCalled();
  });

  it('keeps hours that close before they open, and a week with no day, on the page', async () => {
    mount();
    type('Opens', '19:00');
    fireEvent.blur(field('Opens'));
    expect(
      await screen.findAllByText('Business hours must close after they open.'),
    ).not.toHaveLength(0);
    for (const day of ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']) {
      fireEvent.click(field(day));
    }
    expect(screen.getAllByText('Choose at least one business day.')).not.toHaveLength(0);
    save();
    expect(call).not.toHaveBeenCalled();
  });

  it('keeps a target longer than its time to accept on the page, and the API refusal of one', async () => {
    mount();
    type('Scheduled and Pickup orders (business minutes)', '45');
    save();
    expect(
      await screen.findAllByText("A target can't be longer than its time to accept."),
    ).not.toHaveLength(0);
    expect(call).not.toHaveBeenCalled();

    cleanup();
    call.mockResolvedValueOnce({
      ok: false,
      failure: {
        status: 400,
        code: 'validation.failed',
        details: {
          fields: [{ path: 'order-acceptance-fast-minutes', code: 'target-within-time' }],
        },
      },
    });
    mount();
    type('Instant and Same day target (minutes)', '20');
    save();
    expect(
      await screen.findByText("A target can't be longer than its time to accept."),
    ).toBeTruthy();
  });

  it('shows the API refusal of crossed hours when another admin saved first', async () => {
    call.mockResolvedValueOnce({
      ok: false,
      failure: {
        status: 400,
        code: 'validation.failed',
        details: { fields: [{ path: 'order-acceptance-opens', code: 'opens-before-closes' }] },
      },
    });
    mount();
    type('Opens', '17:00');
    save();
    expect(await screen.findByText('Business hours must close after they open.')).toBeTruthy();
  });

  it('keeps a reminder that is not shorter than the acceptance times on the page', async () => {
    mount();
    type('Reminder before the deadline (minutes)', '30');
    fireEvent.blur(field('Reminder before the deadline (minutes)'));
    expect(
      await screen.findAllByText(
        'The reminder must be shorter than both times to accept. Use 0 to turn it off.',
      ),
    ).not.toHaveLength(0);
    save();
    expect(call).not.toHaveBeenCalled();
    // 0 is off and fine.
    type('Reminder before the deadline (minutes)', '0');
    expect(
      screen.queryAllByText(
        'The reminder must be shorter than both times to accept. Use 0 to turn it off.',
      ),
    ).toHaveLength(0);
  });

  it('saves nothing when the two-step code is cancelled', async () => {
    call.mockResolvedValueOnce({
      ok: false,
      failure: { status: 0, code: 'step-up.cancelled' },
    });
    mount();
    type('Hours past ready-by before cancelling', '48');
    save();
    await vi.waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('Saved.')).toBeNull();
  });

  it('is read-only without the manage key', () => {
    mount(defaults(), false);
    expect(field('Order acceptance').disabled).toBe(true);
    expect(field('Monday').disabled).toBe(true);
    expect(field('Closes').disabled).toBe(true);
    expect(screen.getByText('You can view these settings but not change them.')).toBeTruthy();
  });
});

describe("the stores' own opening hours (seller panel upgrade PR 1.7)", () => {
  const withStoreHours = (over: Readonly<Record<string, string>> = {}): OrderAcceptanceAnswer => ({
    settings: [
      ...defaults().settings,
      ...Object.entries({
        'order-acceptance-store-hours': 'off',
        'store-hours-pause-max-hours': '72',
        'store-hours-busy-steps': '15,30,45',
        'store-hours-closed-days-max': '30',
        'store-hours-pickup-days-ahead': '7',
        'store-hours-periods-per-day': '4',
        'store-hours-special-days': '60',
        ...over,
      }).map(([code, value]) => row(code, value, 2)),
    ],
  });
  const SWITCH = "Orders follow each store's hours";
  const BUSY = 'Extra minutes when busy';
  const TOO_MANY =
    "Too many together: special days times opening times per day can't be more than 256.";
  const saved = (code: string, value: string) =>
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: { settings: [{ ...row(code, value, 3), request: null }] },
    });
  // jsdom has no dialog methods.
  beforeEach(() => {
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.open = true;
    };
    HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
      this.open = false;
    };
  });
  const changes = () => (call.mock.calls[0]?.[2] as { changes: unknown[] }).changes;

  it('stays away while the API does not know them', () => {
    mount();
    expect(screen.queryByText("Stores' own opening hours")).toBeNull();
    expect(screen.queryByLabelText(SWITCH)).toBeNull();
  });

  it('shows the switch and the limits in force, the limits editable while it is off', () => {
    mount(withStoreHours());
    expect(isOn(field(SWITCH))).toBe(false);
    expect(field('Pickup from a closed store (days ahead)').value).toBe('7');
    expect(field('Longest pause or busy time (hours)').value).toBe('72');
    expect(field(BUSY).value).toBe('15, 30, 45');
    expect(field('Longest closing (days)').value).toBe('30');
    expect(field('Opening times per day').value).toBe('4');
    expect(field('Special days a store can plan').value).toBe('60');
    expect(field(BUSY).disabled).toBe(false);
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull();
  });

  it('saves the busy minutes as the API stores them, without a question', async () => {
    saved('store-hours-busy-steps', '10,20');
    mount(withStoreHours());
    // The spaces alone are no change.
    type(BUSY, '15,30,45');
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
    type(BUSY, '10, 20');
    save();
    await expectToast('Saved.', 'success');
    expect(changes()).toEqual([
      { code: 'store-hours-busy-steps', value: '10,20', expectedVersion: 2 },
    ]);
    expect(field(BUSY).value).toBe('10, 20');
  });

  it('takes busy minutes in their bounds, smallest first', () => {
    expect(busyStepsValueOf(' 5 ,240')).toBe('5,240');
    for (const typed of ['', '4', '241', '30, 15', '15, 15', '15,', '15 30', '5,6,7,8,9,10,11']) {
      expect(busyStepsValueOf(typed), typed).toBeNull();
    }
  });

  it('keeps a wrong limit on the page', async () => {
    mount(withStoreHours());
    type(BUSY, '45, 30');
    type('Longest closing (days)', '47');
    save();
    expect(
      await screen.findAllByText(
        'Enter up to 6 whole numbers from 5 to 240, smallest first, with commas between them.',
      ),
    ).not.toHaveLength(0);
    expect(screen.getAllByText('Enter a whole number from 1 to 46.')).not.toHaveLength(0);
    expect(call).not.toHaveBeenCalled();
  });

  it('keeps more special hours than a save can hold on the page, and the API refusal of them', async () => {
    mount(withStoreHours());
    type('Opening times per day', '5');
    save();
    expect(await screen.findAllByText(TOO_MANY)).not.toHaveLength(0);
    expect(call).not.toHaveBeenCalled();
    expect(
      isSpecialPeriodsFailure({
        status: 400,
        code: 'validation.failed',
        details: {
          fields: [{ path: 'store-hours-special-days', code: 'too-many-special-periods' }],
        },
      }),
    ).toBe(true);
  });

  it('asks before the switch goes on, and saves only after Turn on', async () => {
    saved('order-acceptance-store-hours', 'on');
    mount(withStoreHours());
    fireEvent.click(field(SWITCH));
    save();
    expect(await screen.findByText("Turn on stores' own opening hours?")).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await vi.waitFor(() =>
      expect(screen.queryByText("Turn on stores' own opening hours?")).toBeNull(),
    );
    expect(call).not.toHaveBeenCalled();
    save();
    fireEvent.click(await screen.findByRole('button', { name: 'Turn on and save' }));
    await expectToast('Saved.', 'success');
    expect(call).toHaveBeenCalledTimes(1);
    expect(changes()).toEqual([
      { code: 'order-acceptance-store-hours', value: 'on', expectedVersion: 2 },
    ]);
  });

  it('switches off without a question', async () => {
    saved('order-acceptance-store-hours', 'off');
    mount(withStoreHours({ 'order-acceptance-store-hours': 'on' }));
    fireEvent.click(field(SWITCH));
    save();
    await expectToast('Saved.', 'success');
    expect(changes()).toEqual([
      { code: 'order-acceptance-store-hours', value: 'off', expectedVersion: 2 },
    ]);
  });
});
