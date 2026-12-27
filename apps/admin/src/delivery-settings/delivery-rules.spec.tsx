// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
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
import type { Limit } from '../limits/types.ts';
import { DeliveryRules } from './delivery-rules.tsx';
import type { DeliverySettings } from './types.ts';

const call = vi.mocked(callApi);
const ok = (body: unknown) => ({ ok: true as const, status: 200, body });

const settings: DeliverySettings = {
  enabled: { pickup: true, instant: true, same_day: true, scheduled: true },
  sameDayCutoff: '12:00',
  scheduledDaysAhead: 7,
  scheduledWindowMinutes: 120,
  margin: { kind: 'none' },
  roundingStepMinor: 1,
  version: 1,
  currency: 'AUD',
  marketZone: 'Australia/Brisbane',
  roundingSteps: [1, 5, 10, 50, 100],
};
const limit = (over: Partial<Limit>): Limit => ({
  setting: 'fallback-cap',
  unit: 'money',
  amount: '1000',
  min: '0',
  max: '5000',
  waits: 'raise',
  secondAdmin: false,
  since: null,
  followsId: null,
  pending: null,
  ...over,
});
const FLEETS = 'Limits for fleets';
const MINIMUM = 'Minimum order of sellers';
const REASON = 'Agreed with finance today';

const mount = (over: Partial<Parameters<typeof DeliveryRules>[0]> = {}) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <DeliveryRules
        initial={settings}
        canManage
        canSeeMinimumOrder
        canManageMinimumOrder
        csrfToken="csrf"
        {...over}
      />
    </NextIntlClientProvider>,
  );
const section = (name: string) => screen.findByRole('region', { name });

/** Types another amount in the dialog of one limit and confirms it. */
async function change(name: string, amount: string, confirm: string) {
  fireEvent.click(await screen.findByRole('button', { name: `Change: ${name}` }));
  const dialog = screen.getByRole('dialog');
  fireEvent.change(within(dialog).getByLabelText(/^New amount/), { target: { value: amount } });
  fireEvent.change(within(dialog).getByLabelText(/^Reason/), { target: { value: REASON } });
  await act(async () => {
    fireEvent.click(within(dialog).getByRole('button', { name: confirm }));
    await Promise.resolve();
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
  };
  call.mockImplementation((_method, path) =>
    Promise.resolve(
      ok({
        currency: 'AUD',
        limits:
          path === 'sellers/admin/minimum-order-limit'
            ? [
                limit({
                  setting: 'minimum-order-max',
                  amount: '100000',
                  min: '1000',
                  max: '1000000',
                }),
              ]
            : [
                limit({}),
                limit({
                  setting: 'quote-min',
                  amount: '500',
                  min: '100',
                  waits: 'lower',
                }),
              ],
      }),
    ),
  );
  guarded.mockResolvedValue(ok(undefined));
});
afterEach(cleanup);

describe('the limits on the Delivery rules page', () => {
  it('shows the limits of both modules, each in its own section', async () => {
    mount();
    const fleets = await section(FLEETS);
    expect(await within(fleets).findByText('$10.00')).toBeTruthy();
    expect(within(fleets).getByText('Lowest price a fleet may quote')).toBeTruthy();
    const minimum = await section(MINIMUM);
    expect(await within(minimum).findByText('$1,000.00')).toBeTruthy();
    // The settings of the page and their save bar are still there.
    expect(screen.getByText('Same-day cut-off', { exact: false })).toBeTruthy();
  });

  it('has a name and a help text for every limit of the API', () => {
    const { limits, 'minimum-order': minimum } = messages.deliverySettings;
    expect(Object.keys(limits.setting)).toEqual([
      'fallback-cap',
      'quote-min',
      'quote-max',
      'uber-direct-max-order',
      'zoom2u-max-order',
      'doordash-drive-max-order',
      'auspost-max-order',
    ]);
    expect(Object.keys(minimum.setting)).toEqual(['minimum-order-max']);
  });

  it('asks nothing about the minimum order for an admin who may not see sellers', async () => {
    mount({ canSeeMinimumOrder: false });
    await section(FLEETS);
    expect(screen.queryByRole('region', { name: MINIMUM })).toBeNull();
    expect(call.mock.calls.map(([, path]) => path)).toEqual(['shipping/admin/delivery-limits']);
  });

  it('lets each key change its own limits only', async () => {
    mount({ canManageMinimumOrder: false });
    expect(
      await within(await section(FLEETS)).findAllByRole('button', { name: /^Change:/ }),
    ).toHaveLength(2);
    const minimum = await section(MINIMUM);
    await within(minimum).findByText('$1,000.00');
    expect(within(minimum).queryByRole('button', { name: /^Change:/ })).toBeNull();
  });

  it('sends a change to the module that owns the limit, with a code for that change', async () => {
    mount();
    await change('Highest minimum order', '1500', 'Schedule change');
    expect(guarded).toHaveBeenLastCalledWith(
      'POST',
      'sellers/admin/minimum-order-limit',
      { setting: 'minimum-order-max', amount: '150000', followsId: null, reason: REASON },
      'csrf',
      {
        actionKey: 'sellers.minimum-order-limit.change',
        subject: 'minimum-order-max:150000:file',
      },
    );
    await change('Extra delivery cost before admins are alerted', '5', 'Change now');
    expect(guarded).toHaveBeenLastCalledWith(
      'POST',
      'shipping/admin/delivery-limits',
      { setting: 'fallback-cap', amount: '500', followsId: null, reason: REASON },
      'csrf',
      { actionKey: 'shipping.delivery-limit.change', subject: 'fallback-cap:500:file' },
    );
  });

  it('says it when the lowest price would pass the highest one', async () => {
    guarded.mockResolvedValue({
      ok: false,
      failure: {
        status: 400,
        code: 'validation.failed',
        details: { fields: [{ path: 'amount', code: 'order' }] },
      },
    });
    mount();
    await change('Lowest price a fleet may quote', '45', 'Change now');
    expect(screen.getByRole('alert').textContent).toContain(
      'The lowest value must stay below the highest value',
    );
  });
});
