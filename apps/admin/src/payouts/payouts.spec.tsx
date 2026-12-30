// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { StepUpProvider } from '../step-up/step-up.tsx';
import { ApproveDialog } from './approve-dialog.tsx';
import { PayoutDetailView } from './payout-detail.tsx';
import { type PayoutDetail, type PayoutPart, type PayoutRow } from './types.ts';

const call = vi.mocked(callApi);
const ZONE = 'Australia/Brisbane';
const NOW = Date.parse('2026-10-29T00:00:00.000Z');
const PAYOUT = '0190a000-0000-7000-8000-0000000000a1';
const SELLER = '0190a000-0000-7000-8000-0000000000c1';
const ORDER = '0190a000-0000-7000-8000-0000000000d1';
const ME = '0190a000-0000-7000-8000-0000000000f1';
const aud = (amountMinor: string) => ({ amountMinor, currency: 'AUD' });
const wrap = (node: React.ReactNode) => (
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <StepUpProvider>{node}</StepUpProvider>
  </NextIntlClientProvider>
);
const row = (over: Partial<PayoutRow> = {}): PayoutRow => ({
  payoutId: PAYOUT,
  sellerId: SELLER,
  storeName: 'Cedar Lane Halal Meats',
  state: 'awaiting-approval',
  gross: aud('33000'),
  netted: aud('2000'),
  transfer: aud('31000'),
  approvalMode: 'MANUAL',
  approvalReason: 'first-payout',
  slotAt: '2026-10-29T00:00:00.000Z',
  outcomeCode: null,
  createdAt: '2026-10-28T23:00:00.000Z',
  stateChangedAt: '2026-10-28T23:00:00.000Z',
  split: null,
  ...over,
});
const detail = (over: Partial<PayoutDetail> = {}): PayoutDetail => ({
  ...row(),
  approval: null,
  accountReadiness: 'ready',
  lastBankChangeAt: '2026-09-01T02:00:00.000Z',
  bankChangeKnown: true,
  parts: [],
  history: [],
  lateTransfer: null,
  limits: {
    perTransfer: aud('500000'),
    todayTotal: aud('1500000'),
    dailyAlertLevel: aud('2000000'),
    overDailyAlertLevel: false,
    transferAboveLimit: false,
  },
  ...over,
});
const PART_2 = '0190a000-0000-7000-8000-0000000000a2';
const part = (over: Partial<PayoutPart> = {}): PayoutPart => ({
  payoutId: PAYOUT,
  partNo: 1,
  state: 'awaiting-approval',
  netted: aud('0'),
  transfer: aud('480000'),
  orderCount: 3,
  aboveLimit: false,
  aboveLimitReason: null,
  ...over,
});
/** The first part of A$12,000 in two transfers; the second is one order, above the limit if asked. */
const splitDetail = (aboveLimit: boolean, over: Partial<PayoutDetail> = {}) =>
  detail({
    approvalReason: 'above-limit',
    gross: aud('480000'),
    netted: aud('0'),
    transfer: aud('480000'),
    split: { partNo: 1, partCount: 2, total: aud('1200000') },
    parts: [
      part(),
      part({
        payoutId: PART_2,
        partNo: 2,
        state: 'queued',
        transfer: aud('720000'),
        orderCount: 1,
        aboveLimit,
      }),
    ],
    ...over,
  });
const ok = <T,>(body: T) => ({ ok: true as const, status: 200, body });
const refuse = (status: number, code: string, details?: object) => ({
  ok: false as const,
  failure: { status, code, ...(details === undefined ? {} : { details }) },
});
/** Types the payout's reference, the level 3 confirmation of the approve dialog. */
const confirmRef = (dialog: HTMLElement, text = '000000A1') =>
  fireEvent.change(within(dialog).getByLabelText('Type 000000A1 to confirm'), {
    target: { value: text },
  });
const handlers = () => ({ onClose: vi.fn(), onApproved: vi.fn(), onStale: vi.fn() });

beforeEach(() => {
  // The orders under a payout ask for their list and saved filters.
  call.mockReset().mockResolvedValue(refuse(503, 'unavailable'));
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
  };
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe('approve dialog', () => {
  let spies = handlers();
  const open = async (initial: PayoutDetail = detail()) => {
    spies = handlers();
    call.mockResolvedValueOnce(ok(initial));
    render(wrap(<ApproveDialog payoutId={PAYOUT} csrfToken="csrf-1" zone={ZONE} {...spies} />));
    const dialog = await screen.findByRole('dialog', { name: /^Approve payout/ });
    await within(dialog).findByText('Transfer');
    return dialog;
  };

  it('reads the payout, shows what an approver needs and puts focus on Cancel', async () => {
    const dialog = await open();
    expect(call).toHaveBeenLastCalledWith('GET', `commission-payouts/admin/payouts/${PAYOUT}`);
    expect(within(dialog).getByText("This is the seller's first payout")).toBeTruthy();
    expect(within(dialog).getByText('Ready')).toBeTruthy();
    expect(within(dialog).getByText('Bank account last changed')).toBeTruthy();
    expect(within(dialog).getByText('$5,000.00')).toBeTruthy();
    expect(within(dialog).getByText('$15,000.00 of $20,000.00 alert level')).toBeTruthy();
    // Focus starts on Cancel, not on the confirmation field above it.
    expect(document.activeElement?.textContent).toBe('Cancel');
    // No code field in the dialog: the step-up dialog asks for it.
    expect(within(dialog).queryByLabelText(/code/i)).toBeNull();
    // Level 3: the red button waits for the payout's reference to be typed.
    const approve = within(dialog).getByRole('button', { name: 'Approve $310.00' });
    expect(approve.hasAttribute('disabled')).toBe(true);
    expect(within(dialog).getByText(/two-step code/)).toBeTruthy();
    confirmRef(dialog, '000000A2');
    expect(approve.hasAttribute('disabled')).toBe(true);
    // Exact, as in every level 3 confirmation (ConfirmAction): other letter case does not count.
    confirmRef(dialog, '000000a1');
    expect(approve.hasAttribute('disabled')).toBe(true);
    confirmRef(dialog, '000000A1');
    expect(approve.hasAttribute('disabled')).toBe(false);
  });

  it('sends nothing until the reference is typed', async () => {
    const dialog = await open();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Approve $310.00' }));
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('echoes the exact transfer amount and hands the approval back', async () => {
    const dialog = await open();
    call.mockResolvedValueOnce(
      ok({
        payoutId: PAYOUT,
        state: 'approved',
        transfer: aud('31000'),
        approvedBy: ME,
        approvedAt: '2026-10-29T00:01:00.000Z',
      }),
    );
    confirmRef(dialog);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Approve $310.00' }));
    await waitFor(() =>
      expect(call).toHaveBeenLastCalledWith(
        'POST',
        `commission-payouts/admin/payouts/${PAYOUT}/approve`,
        { amountMinor: '31000' },
        'csrf-1',
      ),
    );
    await waitFor(() =>
      expect(spies.onApproved).toHaveBeenCalledWith(expect.objectContaining({ payoutId: PAYOUT })),
    );
  });

  it('formats and echoes a payout of another currency with no minor units (JPY)', async () => {
    const jpy = (amountMinor: string) => ({ amountMinor, currency: 'JPY' });
    const dialog = await open(
      detail({
        transfer: jpy('31000'),
        gross: jpy('33000'),
        netted: jpy('2000'),
        limits: {
          perTransfer: jpy('500000'),
          todayTotal: jpy('1500000'),
          dailyAlertLevel: jpy('2000000'),
          overDailyAlertLevel: false,
          transferAboveLimit: false,
        },
      }),
    );
    // 31000 minor units of JPY are 31,000 yen, not 310.00.
    const button = within(dialog).getByRole('button', { name: /^Approve .*31,000$/ });
    expect(button.textContent).not.toContain('310.00');
    call.mockResolvedValueOnce(
      ok({
        payoutId: PAYOUT,
        state: 'approved',
        transfer: jpy('31000'),
        approvedBy: ME,
        approvedAt: '2026-10-29T00:01:00.000Z',
      }),
    );
    confirmRef(dialog);
    fireEvent.click(button);
    await waitFor(() =>
      expect(call).toHaveBeenLastCalledWith(
        'POST',
        `commission-payouts/admin/payouts/${PAYOUT}/approve`,
        { amountMinor: '31000' },
        'csrf-1',
      ),
    );
  });

  it('asks for the code in the shared step-up dialog and stays as it was when it is cancelled', async () => {
    const dialog = await open();
    call.mockResolvedValueOnce(
      refuse(403, 'second-factor.required', { actionKey: 'commission-payouts.payout.approve' }),
    );
    confirmRef(dialog);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Approve $310.00' }));
    expect(await screen.findByText(/approve a payout/)).toBeTruthy();
    const stepUp = screen.getAllByRole('dialog').find((d) => d !== dialog)!;
    fireEvent.click(within(stepUp).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByText(/approve a payout/)).toBeNull());
    expect(dialog.hasAttribute('open')).toBe(true);
    expect(within(dialog).queryByRole('alert')).toBeNull();
    expect(within(dialog).getByRole('button', { name: 'Approve $310.00' })).toBeTruthy();
  });

  it('says the amount changed, removes the approve button and asks for the list again', async () => {
    const dialog = await open();
    call.mockResolvedValueOnce(refuse(409, 'commission-payouts.payout.amount-changed'));
    confirmRef(dialog);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Approve $310.00' }));
    expect(
      await within(dialog).findByText('The amount changed. Close and review again.'),
    ).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: /^Approve/ })).toBeNull();
    expect(within(dialog).getByRole('button', { name: 'Close' })).toBeTruthy();
    expect(spies.onStale).toHaveBeenCalledTimes(1);
  });

  it('explains a payout that is no longer waiting', async () => {
    const dialog = await open();
    call.mockResolvedValueOnce(refuse(409, 'commission-payouts.payout.not-awaiting-approval'));
    confirmRef(dialog);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Approve $310.00' }));
    expect(await within(dialog).findByText(/no longer waiting for approval/)).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: /^Approve/ })).toBeNull();
  });

  it('names a refusal that comes from acting as a seller', async () => {
    const dialog = await open();
    call.mockResolvedValueOnce(refuse(403, 'access.denied'));
    confirmRef(dialog);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Approve $310.00' }));
    expect(await within(dialog).findByText(/may be acting as a seller/)).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Approve $310.00' })).toBeTruthy();
  });

  it('says what the payout gives back, never as a negative amount kept back', async () => {
    const dialog = await open(
      detail({ gross: aud('0'), netted: aud('-31000'), transfer: aud('31000') }),
    );
    const label = within(dialog).getByText('Given back: we owed the seller this');
    expect(label.parentElement!.textContent).toContain('$310.00');
    expect(dialog.textContent).not.toMatch(/[-−]\$310/);
  });

  it('adds up what the parts of a split give back', async () => {
    const dialog = await open(
      splitDetail(false, {
        parts: [
          part({ netted: aud('-480000') }),
          part({ payoutId: PART_2, partNo: 2, state: 'queued', netted: aud('-2000') }),
        ],
      }),
    );
    const label = within(dialog).getByText('Given back: we owed the seller this');
    expect(label.parentElement!.textContent).toContain('$4,820.00');
  });

  it('approves all parts together for their total', async () => {
    const dialog = await open(
      splitDetail(false, {
        parts: [
          part({ netted: aud('15000') }),
          part({ payoutId: PART_2, partNo: 2, state: 'queued', transfer: aud('720000') }),
        ],
      }),
    );
    expect(within(dialog).getByText('$150.00')).toBeTruthy();
    expect(within(dialog).getByText('It is above the limit per transfer')).toBeTruthy();
    expect(within(dialog).getByText('$12,000.00 in 2 transfers')).toBeTruthy();
    const parts = within(dialog).getByRole('table', { name: 'Parts of this payout' });
    expect(within(parts).getByText('Part 2 of 2')).toBeTruthy();
    expect(within(parts).getByText('$7,200.00')).toBeTruthy();
    // No link: a click must not leave an approval half way.
    expect(within(parts).queryByRole('link')).toBeNull();
    expect(within(dialog).queryByLabelText('What did you check?')).toBeNull();
    call.mockResolvedValueOnce(refuse(409, 'commission-payouts.payout.amount-changed'));
    confirmRef(dialog);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Approve $12,000.00' }));
    await waitFor(() =>
      expect(call).toHaveBeenLastCalledWith(
        'POST',
        `commission-payouts/admin/payouts/${PAYOUT}/approve`,
        { amountMinor: '1200000' },
        'csrf-1',
      ),
    );
  });

  it('needs a reason when one order is above the limit, and says when it is not permitted', async () => {
    const dialog = await open(splitDetail(true));
    expect(within(dialog).getByText(/^One seller order is worth more than the limit/)).toBeTruthy();
    const approve = within(dialog).getByRole('button', { name: 'Approve $12,000.00' });
    confirmRef(dialog);
    expect(approve.hasAttribute('disabled')).toBe(true);
    fireEvent.change(within(dialog).getByLabelText('What did you check?'), {
      target: { value: 'buyer-confirmed' },
    });
    expect(approve.hasAttribute('disabled')).toBe(false);
    call.mockResolvedValueOnce(refuse(403, 'commission-payouts.payout.above-limit-not-allowed'));
    fireEvent.click(approve);
    await waitFor(() =>
      expect(call).toHaveBeenLastCalledWith(
        'POST',
        `commission-payouts/admin/payouts/${PAYOUT}/approve`,
        { amountMinor: '1200000', aboveLimitReason: 'buyer-confirmed' },
        'csrf-1',
      ),
    );
    expect(await within(dialog).findByText(/may not send a transfer above the limit/)).toBeTruthy();
  });

  it('gives the two-step code for the payout, amount and reason the refusal names', async () => {
    const dialog = await open(splitDetail(false));
    const subject = `${PAYOUT}:1200000:none`;
    call.mockResolvedValueOnce(
      refuse(403, 'second-factor.required', {
        actionKey: 'commission-payouts.payout.approve',
        subject,
      }),
    );
    confirmRef(dialog);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Approve $12,000.00' }));
    await screen.findByText(/approve a payout/);
    const stepUp = screen.getAllByRole('dialog').find((d) => d !== dialog)!;
    call
      .mockResolvedValueOnce(ok({}))
      .mockResolvedValueOnce(refuse(409, 'commission-payouts.payout.amount-changed'));
    const digit = within(stepUp).getByRole('textbox', { name: 'Digit 1 of 6' });
    fireEvent.paste(digit, { clipboardData: { getData: () => '123456' } });
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'POST',
        'identity/admin/step-up/verify',
        { actionKey: 'commission-payouts.payout.approve', code: '123456', subject },
        'csrf-1',
      ),
    );
  });

  it('has no approve button when the account is not ready, or a single transfer is above the limit', async () => {
    const dialog = await open(detail({ accountReadiness: 'not-ready' }));
    expect(within(dialog).getByText(/seller account is not ready/)).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: /^Approve/ })).toBeNull();
    cleanup();
    call.mockReset();
    const above = await open(detail({ limits: { ...detail().limits!, transferAboveLimit: true } }));
    expect(within(above).getByText(/above the limit of \$5,000\.00 per transfer/)).toBeTruthy();
    expect(within(above).queryByRole('button', { name: /^Approve/ })).toBeNull();
  });

  it('warns above the daily alert level but still allows the approval', async () => {
    const dialog = await open(
      detail({ limits: { ...detail().limits!, overDailyAlertLevel: true } }),
    );
    expect(within(dialog).getByText(/above the daily alert level/)).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Approve $310.00' })).toBeTruthy();
  });

  it('shows a retry when the payout cannot be read, and a note when it has no bank change on record', async () => {
    call.mockResolvedValueOnce(refuse(503, 'access.unavailable'));
    render(
      wrap(
        <ApproveDialog
          payoutId={PAYOUT}
          csrfToken="csrf-1"
          zone={ZONE}
          onClose={vi.fn()}
          onApproved={vi.fn()}
          onStale={vi.fn()}
        />,
      ),
    );
    expect(await screen.findByText('The payout could not be loaded. Try again.')).toBeTruthy();
    call.mockResolvedValueOnce(ok(detail({ lastBankChangeAt: null })));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No change on record')).toBeTruthy();
  });
});

describe('payout detail', () => {
  const mount = (view: PayoutDetail, canApprove = true, canOpen = true, canSeeOrders = true) =>
    render(
      wrap(
        <PayoutDetailView
          initial={view}
          zone={ZONE}
          canApprove={canApprove}
          canOpenSellers={canOpen}
          canSeeOrders={canSeeOrders}
          accountId={ME}
          marketId="AU"
          paging="pages"
          csrfToken="csrf-1"
        />,
      ),
    );

  it('links to the tax invoice only when there is one', () => {
    mount(detail());
    expect(screen.queryByRole('link', { name: 'Tax invoice' })).toBeNull();
    cleanup();
    mount(detail({ hasTaxInvoice: true }));
    expect(screen.getByRole('link', { name: 'Tax invoice' }).getAttribute('href')).toBe(
      `/payouts/${PAYOUT}/invoice`,
    );
  });

  it('has one heading, the summary, the account, the approval and the orders', () => {
    mount(detail());
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Payout 000000A1');
    expect(screen.getByRole('link', { name: 'Cedar Lane Halal Meats' })).toBeTruthy();
    expect(screen.getByText('Kept against what the seller owes')).toBeTruthy();
    expect(screen.getByText('Nobody has approved this payout yet.')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Orders in this payout' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Approve $310.00' })).toBeTruthy();
  });

  it('shows who approved and how much, and no approve button once approved', () => {
    mount(
      detail({
        state: 'approved',
        approval: {
          approvedBy: ME,
          approvedByName: 'Dana Ali',
          approvedAt: '2026-10-29T00:01:00.000Z',
          approvedTransfer: aud('31000'),
        },
      }),
    );
    expect(screen.getByText('You')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Approve/ })).toBeNull();
  });

  it('lists the orders of the payout from their own route and offers the statement', async () => {
    call.mockImplementation((_method: string, path: string) =>
      Promise.resolve(
        path.startsWith(`commission-payouts/admin/payouts/${PAYOUT}/orders?`)
          ? ok({
              items: [
                {
                  sellerOrderId: '0190a000-0000-7000-8000-0000000000b1',
                  orderId: ORDER,
                  reference: 'MP-7K3D-9QXA-2',
                  paidAt: '2026-10-20T01:00:00.000Z',
                  parts: null,
                  net: '20000',
                  commissionRate: null,
                  actions: ['open-order'],
                },
              ],
              total: 1,
              page: 1,
              pageSize: 25,
              paging: 'pages',
              hasNext: false,
              currency: 'AUD',
              totals: {
                sales: '0',
                delivery: '0',
                commission: '0',
                refunds: '0',
                other: '0',
                net: '33000',
                withoutParts: 1,
              },
              netted: '2000',
              transfer: '31000',
              counts: { all: 1, refunded: 0, other: 0 },
              wholeCounts: { all: 1, refunded: 0, other: 0 },
            })
          : refuse(503, 'unavailable'),
      ),
    );
    mount(detail());
    const link = await screen.findByRole('link', { name: 'MP-7K3D-9QXA-2' });
    expect(link.getAttribute('href')).toBe(`/orders/${ORDER}`);
    fireEvent.click(screen.getByRole('button', { name: 'Download statement' }));
    expect(await screen.findByRole('dialog', { name: 'Download statement' })).toBeTruthy();
  });

  it('keeps the orders and the statement from an admin who may not see ledgers', () => {
    mount(detail(), true, true, false);
    expect(screen.getByText("You don't have access to the orders of this payout.")).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Download statement' })).toBeNull();
    expect(call).not.toHaveBeenCalled();
  });

  it('shows the store without a link to an admin who may not open sellers', () => {
    mount(detail(), true, false);
    expect(screen.getByText('Cedar Lane Halal Meats').closest('a')).toBeNull();
  });

  it('names another admin who approved, or shows the short id', () => {
    const approval = {
      approvedBy: '0190a000-0000-7000-8000-0000000000e7',
      approvedByName: 'Dana Ali',
      approvedAt: '2026-10-29T00:01:00.000Z',
      approvedTransfer: aud('31000'),
    };
    mount(detail({ state: 'approved', approval }));
    expect(screen.getByText('Dana Ali')).toBeTruthy();
    cleanup();
    mount(detail({ state: 'approved', approval: { ...approval, approvedByName: null } }));
    expect(screen.getByText('Another admin (000000E7)')).toBeTruthy();
  });

  it('shows the parts of a payout, with a link to every other one', () => {
    mount(splitDetail(true));
    expect(screen.getByText('1 of 2, $12,000.00 in total')).toBeTruthy();
    const parts = screen.getByRole('table', { name: 'Parts of this payout' });
    expect(within(parts).getByText('This part')).toBeTruthy();
    expect(within(parts).getByText('Above the limit')).toBeTruthy();
    expect(within(parts).getAllByRole('link')).toHaveLength(1);
    expect(within(parts).getByRole('link', { name: 'Part 2 of 2' }).getAttribute('href')).toBe(
      `/payouts/${PART_2}`,
    );
    expect(screen.getByRole('button', { name: 'Approve $12,000.00' })).toBeTruthy();
  });

  it('sends the admin of a later part to part 1, and names what was checked once approved', () => {
    const second = {
      payoutId: PART_2,
      transfer: aud('720000'),
      split: { partNo: 2, partCount: 2, total: aud('1200000') },
    };
    mount(splitDetail(true, { ...second, state: 'queued' }));
    expect(screen.queryByRole('button', { name: /^Approve/ })).toBeNull();
    expect(screen.getByText('This part is approved together with part 1.')).toBeTruthy();
    cleanup();
    mount(
      splitDetail(true, {
        ...second,
        state: 'queued',
        approval: {
          approvedBy: ME,
          approvedByName: null,
          approvedAt: '2026-10-29T00:01:00.000Z',
          approvedTransfer: aud('720000'),
        },
        parts: [
          part({ state: 'instructing' }),
          part({
            payoutId: PART_2,
            partNo: 2,
            state: 'queued',
            aboveLimit: true,
            aboveLimitReason: 'order-checked',
          }),
        ],
      }),
    );
    expect(screen.getByText('I checked the order and delivery')).toBeTruthy();
    expect(screen.getByText('Total approved')).toBeTruthy();
    expect(screen.getByText('Approved for this part')).toBeTruthy();
  });

  it('does not say "no change" when the last bank change is not known', () => {
    mount(detail({ lastBankChangeAt: null, bankChangeKnown: false }));
    expect(screen.getByText(/^Not available/)).toBeTruthy();
  });

  it('has no approve button without the permission', () => {
    mount(detail(), false);
    expect(screen.queryByRole('button', { name: /^Approve/ })).toBeNull();
  });

  it('says what happened to a payout that was not sent, and keeps a code it does not know', () => {
    mount(detail({ state: 'not-sent', outcomeCode: 'payout-unwound' }));
    expect(screen.getByText('Stopped before sending. Nothing was sent.')).toBeTruthy();
    cleanup();
    mount(detail({ state: 'not-sent', outcomeCode: 'payments.transfer.limit' }));
    expect(screen.getByText('Refused by payments (payments.transfer.limit).')).toBeTruthy();
    cleanup();
    mount(detail({ state: 'voided', outcomeCode: 'voided.hold' }));
    expect(screen.getByText('Cancelled because a hold was placed.')).toBeTruthy();
  });

  it('shows what the payout went through, with the time, who approved it and why it ended', () => {
    const step = (state: string, at: string, over = {}) => ({
      state,
      at,
      adminId: null,
      adminName: null,
      outcomeCode: null,
      ...over,
    });
    mount(
      detail({
        state: 'voided',
        outcomeCode: 'voided.approval-expired',
        history: [
          step('awaiting-approval', '2026-10-28T23:00:00.000Z'),
          step('approved', '2026-10-29T01:00:00.000Z', {
            adminId: '0190a000-0000-7000-8000-0000000000ad',
            adminName: 'Dana Ali',
          }),
          step('voided', '2026-11-03T23:00:00.000Z', { outcomeCode: 'voided.approval-expired' }),
        ],
      }),
    );
    const card = screen.getByRole('heading', { name: 'History' }).closest('section')!;
    const steps = within(card).getAllByRole('listitem');
    expect(steps.map((item) => item.querySelector('time')!.dateTime)).toEqual([
      '2026-10-28T23:00:00.000Z',
      '2026-10-29T01:00:00.000Z',
      '2026-11-03T23:00:00.000Z',
    ]);
    expect(steps[0]!.textContent).toContain('Planned, waiting for approval');
    expect(steps[1]!.textContent).toContain('Approved by Dana Ali');
    expect(steps[2]!.textContent).toContain(
      'CancelledCancelled because it was not sent before the approval ended.',
    );
  });

  it('says how long an approval lasts, only while the payout waits to be sent', () => {
    mount(detail({ state: 'approved' }));
    expect(screen.getByText(/^This approval lasts until/)).toBeTruthy();
    cleanup();
    mount(detail({ state: 'paid' }));
    expect(screen.queryByText(/^This approval lasts until/)).toBeNull();
  });

  it('says that a transfer arrived after the payout was stopped, and what happens with it', () => {
    const late = (returned: string, credit: string, accountUnderReview = false) =>
      detail({
        state: 'not-sent',
        outcomeCode: 'payout-unwound',
        lateTransfer: {
          amount: aud('31000'),
          postedAt: '2026-10-29T03:00:00.000Z',
          returned: aud(returned),
          sellerCredit: aud(credit),
          accountUnderReview,
        },
      });
    mount(detail());
    expect(screen.queryByText(/^The transfer arrived/)).toBeNull();
    cleanup();

    mount(late('0', '0'));
    expect(screen.getByText('The transfer arrived after this payout was stopped')).toBeTruthy();
    expect(screen.getByText(/^\$310\.00 was sent after all/)).toBeTruthy();
    expect(screen.getByText(/Do not reverse the transfer in Stripe/)).toBeTruthy();
    expect(screen.queryByText('Stopped before sending. Nothing was sent.')).toBeNull();
    expect(screen.queryByText(/^Stripe took/)).toBeNull();
    cleanup();

    mount(late('0', '0', true));
    expect(screen.getByText(/^The seller's payout account changed/)).toBeTruthy();
    expect(screen.queryByText(/Do not reverse/)).toBeNull();
    cleanup();

    mount(late('10000', '4000'));
    expect(screen.getByText(/^Stripe took back \$100\.00 of it/)).toBeTruthy();
    expect(screen.getByText(/^We owe this seller \$40\.00 in total/)).toBeTruthy();
    cleanup();

    mount(late('31000', '0'));
    expect(screen.getByText(/^Stripe took all of it back/)).toBeTruthy();
    expect(screen.queryByText(/Do not reverse/)).toBeNull();
    expect(screen.queryByText(/^We owe this/)).toBeNull();
    expect(screen.queryByText(/still on hold/)).toBeNull();
    cleanup();

    mount(late('31000', '0', true));
    expect(screen.getByText(/^Stripe took all of it back/)).toBeTruthy();
    expect(screen.getByText(/still on hold\. Check the account change/)).toBeTruthy();
  });

  it('reads the payout again after an approval and says so', async () => {
    mount(detail());
    call.mockResolvedValueOnce(ok(detail()));
    fireEvent.click(screen.getByRole('button', { name: 'Approve $310.00' }));
    const dialog = await screen.findByRole('dialog', { name: /^Approve payout/ });
    await within(dialog).findByText('Transfer');
    call.mockResolvedValueOnce(
      ok({
        payoutId: PAYOUT,
        state: 'approved',
        transfer: aud('31000'),
        approvedBy: ME,
        approvedAt: '2026-10-29T00:01:00.000Z',
      }),
    );
    call.mockResolvedValueOnce(
      ok(
        detail({
          state: 'approved',
          approval: {
            approvedBy: ME,
            approvedByName: 'Dana Ali',
            approvedAt: '2026-10-29T00:01:00.000Z',
            approvedTransfer: aud('31000'),
          },
        }),
      ),
    );
    confirmRef(dialog);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Approve $310.00' }));
    expect(
      await screen.findByText(/Payout approved\. The transfer is sent shortly\./),
    ).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Approve \$/ })).toBeNull());
  });
});
