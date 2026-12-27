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
import type { Limit, LimitPending } from '../limits/types.ts';
import { PromotionRules } from './promotion-rules.tsx';

const call = vi.mocked(callApi);
const ok = (body: unknown) => ({ ok: true as const, status: 200, body });

const PATH = 'promotions/admin/limits';
const SECTION = 'Limits for discounts, rewards and coupons';
const STAFF = 'Coupon value one admin can give a month';
const REASON = 'Agreed with finance today';
const CHANGE_ID = '0190a000-0000-7000-8000-0000000000c1';

const limit = (over: Partial<Limit>): Limit => ({
  setting: 'line-discount-cap',
  unit: 'bps',
  amount: '7000',
  min: '1000',
  max: '9000',
  waits: 'raise',
  secondAdmin: false,
  since: null,
  followsId: null,
  pending: null,
  ...over,
});
const staff = (pending: LimitPending | null = null) =>
  limit({
    setting: 'staff-month',
    unit: 'money',
    amount: '20000',
    min: '0',
    max: '100000',
    secondAdmin: true,
    pending,
  });
const asked = (over: Partial<LimitPending> = {}): LimitPending => ({
  id: CHANGE_ID,
  amount: '30000',
  reason: REASON,
  requestedAt: '2026-12-26T02:00:00Z',
  requestedBy: 'Sara Karimi',
  approvedBy: null,
  startsAt: null,
  cancellable: true,
  blockedBy: null,
  ...over,
});

const mount = (limits: readonly Limit[], canManageSwitch = true) => {
  call.mockResolvedValue(ok({ currency: 'AUD', limits }));
  // The switch is off here: the limits do not wait for it.
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <PromotionRules
        initial={{ status: 'off', updatedAt: null }}
        canManageSwitch={canManageSwitch}
        canManagePromotions
        csrfToken="csrf"
      />
    </NextIntlClientProvider>,
  );
};
const section = () => screen.findByRole('region', { name: SECTION });

/** Types another amount in the dialog of one limit and confirms it. */
async function change(name: string, amount: string, confirm: string) {
  fireEvent.click(await screen.findByRole('button', { name: `Change: ${name}` }));
  const dialog = screen.getByRole('dialog');
  fireEvent.change(within(dialog).getByLabelText(/^New (amount|rate)/), {
    target: { value: amount },
  });
  fireEvent.change(within(dialog).getByLabelText(/^Reason/), { target: { value: REASON } });
  await act(async () => {
    fireEvent.click(within(dialog).getByRole('button', { name: confirm }));
    await Promise.resolve();
  });
}

/** Opens the waiting change of the staff limit. */
const openPending = async () => {
  fireEvent.click(await screen.findByRole('button', { name: `View the next change: ${STAFF}` }));
  return screen.getByRole('dialog');
};

beforeEach(() => {
  vi.resetAllMocks();
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
  };
  guarded.mockResolvedValue(ok(undefined));
});
afterEach(cleanup);

describe('the limits on the Promotion rules page', () => {
  it('shows them under the settings of the page, also while promotions are off', async () => {
    mount([limit({}), staff()]);
    const limits = await section();
    expect(await within(limits).findByText('70%')).toBeTruthy();
    expect(within(limits).getByText('$200.00')).toBeTruthy();
    expect(screen.getByLabelText('Promotions')).toBeTruthy();
    expect(call.mock.calls.map(([, path]) => path)).toEqual([PATH]);
  });

  it('has a name and a help text for every limit of the API', () => {
    expect(Object.keys(messages.promotionsSettings.limits.setting)).toEqual([
      'line-discount-cap',
      'seller-max-discount',
      'approval-above-discount',
      'new-seller-days',
      'referral-max-reward',
      'referral-max-friends',
      'referral-days',
      'payment-fee-rate',
      'payment-fee-fixed',
      'cashback-max-rate',
      'cashback-max-amount',
      'cashback-seller-min-rate',
      'apology-per-order',
      'staff-month',
      'gift-per-customer-month',
    ]);
  });

  it('puts them under four headings, and one it does not know under a last one', async () => {
    mount([staff(), limit({}), limit({ setting: 'brand-new-limit' })]);
    const limits = await section();
    await within(limits).findByText('$200.00');
    const headings = within(limits).getAllByRole('rowheader');
    expect(headings.map(({ textContent }) => textContent)).toEqual([
      'Discounts',
      'Coupons',
      'Other',
    ]);
    expect(within(limits).getByText('brand-new-limit')).toBeTruthy();
  });

  it('sends a share in basis points, with a code for that change', async () => {
    mount([limit({})]);
    await change('Highest discount on one item', '72.5', 'Schedule change');
    expect(guarded).toHaveBeenLastCalledWith(
      'POST',
      PATH,
      { setting: 'line-discount-cap', amount: '7250', followsId: null, reason: REASON },
      'csrf',
      {
        actionKey: 'promotions.promotion-limit.change',
        subject: 'line-discount-cap:7250:file',
      },
    );
  });

  it('asks a second admin for more staff coupons, and nobody for less', async () => {
    mount([staff()]);
    await change(STAFF, '300', 'Ask for approval');
    await change(STAFF, '100', 'Change now');
    expect(guarded.mock.calls.map(([, , body]) => body as unknown)).toMatchObject([
      { setting: 'staff-month', amount: '30000' },
      { setting: 'staff-month', amount: '10000' },
    ]);
  });

  it('lets another admin approve, with a code for exactly that change', async () => {
    mount([staff(asked())]);
    const dialog = await openPending();
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Approve' }));
      await Promise.resolve();
    });
    expect(guarded).toHaveBeenLastCalledWith('POST', `${PATH}/${CHANGE_ID}/approve`, {}, 'csrf', {
      actionKey: 'promotions.promotion-limit.approve',
      subject: CHANGE_ID,
    });
  });

  it('offers no approval to the admin who asked, and says who has to', async () => {
    mount([staff(asked({ blockedBy: 'limit.second-admin-required' }))]);
    const dialog = await openPending();
    expect(within(dialog).queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(dialog.textContent).toContain('another Platform Administrator has to approve it');
    expect(within(dialog).getByRole('button', { name: 'Cancel this change' })).toBeTruthy();
  });

  it('only shows them to an admin who may not change the promotion rules', async () => {
    mount([limit({}), staff(asked())], false);
    const limits = await section();
    await within(limits).findByText('70%');
    expect(within(limits).queryByRole('button', { name: /^Change:/ })).toBeNull();
    const dialog = await openPending();
    expect(within(dialog).queryByRole('button', { name: /Approve|Cancel this change/ })).toBeNull();
  });
});
