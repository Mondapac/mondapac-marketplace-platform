// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { StepUpProvider } from '../step-up/step-up.tsx';
import type { DisputeCaseWork } from './case-types.ts';
import { DisputeDetailView } from './dispute-detail.tsx';
import { evidenceDue, reasonText } from './evidence.ts';
import { type DisputeDetail } from './types.ts';
import { expectToast } from '../../test/toast-spy.ts';

const call = vi.mocked(callApi);
const ZONE = 'Australia/Brisbane';
const NOW = Date.parse('2026-10-27T00:00:00.000Z');
const ORDER = '0190a000-0000-7000-8000-0000000000a1';
const SELLER_ORDER = '0190a000-0000-7000-8000-0000000000b1';
const SELLER = '0190a000-0000-7000-8000-0000000000c1';
const ME = '0190a000-0000-7000-8000-0000000000f1';
const aud = (amountMinor: string) => ({ amountMinor, currency: 'AUD' });
const wrap = (node: React.ReactNode) => (
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <StepUpProvider>{node}</StepUpProvider>
  </NextIntlClientProvider>
);
const detail = (over: Partial<DisputeDetail> = {}): DisputeDetail => ({
  disputeId: '0190a000-0000-7000-8000-000000000d01',
  orderId: ORDER,
  orderReference: 'MP-7K3D-9QXA',
  providerDisputeId: 'dp_1ABC',
  amount: aud('12500'),
  status: 'lost',
  inquiry: false,
  closed: true,
  outcome: 'lost',
  reason: 'product_not_received',
  evidenceDueBy: null,
  moneyState: 'withdrawn',
  bucket: 'decision-needed',
  needsReview: false,
  openedAt: '2026-10-20T01:00:00.000Z',
  sellerOrders: [
    {
      sellerOrderId: SELLER_ORDER,
      reference: 'MP-7K3D-9QXA-2',
      sellerId: SELLER,
      storeName: 'Cedar Lane Halal Meats',
      sellerShare: aud('10000'),
      recoverableCap: aud('9000'),
      holdActive: true,
      decision: 'allowed',
      decided: null,
    },
  ],
  timeline: [
    { kind: 'opened', at: '2026-10-20T01:00:00.000Z', sellerOrderId: null },
    { kind: 'funds-withdrawn', at: '2026-10-20T01:05:00.000Z', sellerOrderId: null },
  ],
  ...over,
});
const mountDetail = (
  view: DisputeDetail,
  canDecide = true,
  canOpen = true,
  work: DisputeCaseWork | null = null,
) =>
  render(
    wrap(
      <DisputeDetailView
        initial={view}
        initialWork={work}
        zone={ZONE}
        canDecide={canDecide}
        canOpenOrders={canOpen}
        canOpenSellers={canOpen}
        accountId={ME}
        csrfToken="csrf-1"
      />,
    ),
  );

beforeEach(() => {
  call.mockReset();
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

describe('evidence deadline', () => {
  it('is the absolute date, flagged within three days and once overdue', () => {
    expect(evidenceDue('2026-11-04T01:00:00.000Z', NOW, 'en-AU', ZONE)).toEqual({
      kind: 'later',
      date: '4 Nov',
    });
    expect(evidenceDue('2026-10-29T10:00:00.000Z', NOW, 'en-AU', ZONE)).toEqual({
      kind: 'soon',
      days: 3,
      date: '29 Oct',
    });
    expect(evidenceDue('2026-10-26T10:00:00.000Z', NOW, 'en-AU', ZONE)).toEqual({
      kind: 'overdue',
      date: '26 Oct',
    });
    expect(evidenceDue('nope', NOW, 'en-AU', ZONE)).toBeNull();
  });

  it('reads the date in the admin zone, not UTC', () => {
    // 23:00 UTC on the 3rd is already the 4th in Brisbane (UTC+10).
    expect(evidenceDue('2026-11-03T23:00:00.000Z', NOW, 'en-AU', ZONE)?.date).toBe('4 Nov');
    expect(evidenceDue('2026-11-03T23:00:00.000Z', NOW, 'en-AU', 'UTC')?.date).toBe('3 Nov');
  });

  it('writes a Stripe reason as readable text', () => {
    expect(reasonText('product_not_received')).toBe('Product not received');
  });
});

describe('dispute detail', () => {
  it('opens the case in the mode of Stripe the server names, never a guess of the browser', () => {
    const href = () =>
      screen.getByRole('link', { name: /Open in Stripe Dashboard/ }).getAttribute('href');
    mountDetail(detail({ providerMode: 'live' }));
    expect(href()).toBe('https://dashboard.stripe.com/disputes/dp_1ABC');
    cleanup();
    mountDetail(detail({ providerMode: 'test' }));
    expect(href()).toBe('https://dashboard.stripe.com/test/disputes/dp_1ABC');
  });

  it('shows the summary, the Stripe link, the seller part and the timeline', () => {
    mountDetail(detail());
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'Disputes' }).getAttribute('href')).toBe('/disputes');
    expect(screen.getByText('$125.00')).toBeTruthy();
    expect(screen.getByText('Taken by bank')).toBeTruthy();
    const link = screen.getByRole('link', { name: /Open in Stripe Dashboard/ });
    expect(link.getAttribute('href')).toBe('https://dashboard.stripe.com/test/disputes/dp_1ABC');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(link.textContent).toContain('(opens in a new tab)');
    expect(screen.getByText('$100.00')).toBeTruthy();
    expect(screen.getByText('$90.00')).toBeTruthy();
    expect(screen.getByText('Dispute opened')).toBeTruthy();
    expect(screen.getByText('The bank took the money')).toBeTruthy();
    // The zone is no longer written on the page: it is in the Help panel, the account menu and the row times.
    expect(
      screen.queryByText(/(Times|Dates)( and days)?( are shown)?( are)? in [A-Z]/u),
    ).toBeNull();
  });

  it('orders the cards and offers the evidence pack only to who may open it', () => {
    const work: DisputeCaseWork = {
      disputeId: detail().disputeId,
      canFollowUp: false,
      canOpenEvidence: true,
      owner: { accountId: null, name: null, isYou: false, version: 0 },
      notes: [],
      evidence: {
        order: { state: 'ready', paidAt: null },
        delivery: null,
        emails: { state: 'missing', count: 0, lastSentAt: null },
        answers: [],
      },
    };
    mountDetail(detail(), true, true, work);
    expect(screen.getAllByRole('heading', { level: 2 }).map((each) => each.textContent)).toEqual([
      'Summary',
      'Evidence',
      'Seller parts',
      'Owner and notes',
      'Timeline',
    ]);
    expect(screen.getByRole('link', { name: 'Open evidence pack' }).getAttribute('href')).toBe(
      `/disputes/${detail().disputeId}/evidence`,
    );
    cleanup();
    mountDetail(detail(), true, true, { ...work, canOpenEvidence: false });
    expect(screen.queryByRole('link', { name: 'Open evidence pack' })).toBeNull();
    cleanup();
    // The work could not be read: the rest of the case still shows.
    mountDetail(detail());
    expect(screen.getByText(/The evidence, the owner and the notes could not be/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Decide' })).toBeTruthy();
  });

  it('offers Decide only with the permission and an allowed decision', () => {
    mountDetail(detail(), false);
    expect(screen.queryByRole('button', { name: 'Decide' })).toBeNull();
    cleanup();
    mountDetail(
      detail({ sellerOrders: [{ ...detail().sellerOrders[0]!, decision: 'not-allowed' }] }),
    );
    expect(screen.queryByRole('button', { name: 'Decide' })).toBeNull();
    cleanup();
    mountDetail(detail());
    expect(screen.getByRole('button', { name: 'Decide' })).toBeTruthy();
  });

  it('shows who, when, option, reason and amount instead of Decide once decided', () => {
    const base = detail().sellerOrders[0]!;
    mountDetail(
      detail({
        sellerOrders: [
          {
            ...base,
            decision: 'not-allowed',
            decided: {
              bearer: 'seller',
              amount: aud('4000'),
              reasonCode: 'no-delivery-proof',
              decidedBy: ME,
              decidedByName: 'Dana Ali',
              decidedAt: '2026-10-22T02:00:00.000Z',
              reversal: null,
            },
          },
        ],
      }),
    );
    expect(screen.queryByRole('button', { name: 'Decide' })).toBeNull();
    expect(screen.getByText('You')).toBeTruthy();
    expect(screen.getByText('Recovered from the seller')).toBeTruthy();
    expect(screen.getByText('No proof of delivery')).toBeTruthy();
    expect(screen.getByText('$40.00')).toBeTruthy();
    expect(screen.getByText(/22 Oct/)).toBeTruthy();
  });

  it('names another admin by a short id instead of showing a bare id', () => {
    const base = detail().sellerOrders[0]!;
    mountDetail(
      detail({
        sellerOrders: [
          {
            ...base,
            decision: 'not-allowed',
            decided: {
              bearer: 'platform',
              amount: null,
              reasonCode: 'other',
              decidedBy: '0190a000-0000-7000-8000-0000000000e7',
              decidedByName: null,
              decidedAt: '2026-10-22T02:00:00.000Z',
              reversal: null,
            },
          },
        ],
      }),
    );
    expect(screen.getByText('Another admin (000000E7)')).toBeTruthy();
    expect(screen.queryByText('You')).toBeNull();
  });

  it('names the order, its parts and the stores, with links to each', () => {
    mountDetail(detail());
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain(
      'Dispute on order MP-7K3D-9QXA',
    );
    const order = screen.getByRole('link', { name: 'MP-7K3D-9QXA' });
    expect(order.getAttribute('href')).toBe(`/orders/${ORDER}`);
    expect(order.title).toBe(ORDER);
    expect(screen.getByText('MP-7K3D-9QXA-2')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Cedar Lane Halal Meats' }).getAttribute('href')).toBe(
      `/sellers/${SELLER}`,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Decide' }));
    expect(screen.getByRole('dialog').textContent).toContain(
      'Cedar Lane Halal Meats, order MP-7K3D-9QXA-2.',
    );
  });

  it('shows plain text to an admin who may open neither, and short ids without references', () => {
    mountDetail(detail(), true, false);
    expect(screen.queryByRole('link', { name: 'MP-7K3D-9QXA' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Cedar Lane Halal Meats' })).toBeNull();
    // In the title and in the summary.
    expect(screen.getAllByText('MP-7K3D-9QXA')).toHaveLength(2);
    cleanup();
    mountDetail(
      detail({
        orderReference: null,
        sellerOrders: [{ ...detail().sellerOrders[0]!, reference: null }],
      }),
    );
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain(
      'Dispute on order 000000A1',
    );
    expect(screen.getByRole('link', { name: '000000A1' }).getAttribute('href')).toBe(
      `/orders/${ORDER}`,
    );
    expect(screen.getByText('Seller order 000000B1')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Decide' }));
    expect(screen.getByRole('dialog').textContent).toContain(
      'Cedar Lane Halal Meats, seller order 000000B1.',
    );
  });

  it('names who decided and who returned the money', () => {
    const base = detail().sellerOrders[0]!;
    const other = '0190a000-0000-7000-8000-0000000000e7';
    mountDetail(
      detail({
        sellerOrders: [
          {
            ...base,
            decision: 'not-allowed',
            decided: {
              bearer: 'seller',
              amount: aud('4000'),
              reasonCode: 'other',
              decidedBy: other,
              decidedByName: 'Dana Ali',
              decidedAt: '2026-10-22T02:00:00.000Z',
              reversal: {
                reasonCode: 'other',
                decidedBy: '0190a000-0000-7000-8000-0000000000e8',
                decidedByName: 'Sam Lee',
                decidedAt: '2026-10-23T02:00:00.000Z',
              },
            },
          },
        ],
      }),
    );
    expect(screen.getByText('Dana Ali').title).toBe(other);
    expect(screen.getByText('Sam Lee').parentElement!.textContent).toMatch(/^Sam Lee, 23 Oct/);
  });

  it('flags a case that needs review and offers to return the recovered amount', () => {
    const base = detail().sellerOrders[0]!;
    mountDetail(
      detail({
        needsReview: true,
        moneyState: 'reinstated',
        sellerOrders: [
          {
            ...base,
            decision: 'reversal-allowed',
            decided: {
              bearer: 'seller',
              amount: aud('4000'),
              reasonCode: 'other',
              decidedBy: ME,
              decidedByName: 'Dana Ali',
              decidedAt: '2026-10-22T02:00:00.000Z',
              reversal: null,
            },
          },
        ],
      }),
    );
    expect(screen.getByText('Needs review')).toBeTruthy();
    expect(
      screen.getByText("The bank returned the money after the loss. Check each seller's decision."),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Return recovered amount' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/\$40.00 recovered from the seller/)).toBeTruthy();
    expect(within(dialog).queryByLabelText(/Amount/)).toBeNull();
    fireEvent.change(within(dialog).getByLabelText('Reason'), {
      target: { value: 'card-fraud-not-seller' },
    });
    call.mockResolvedValueOnce({ ok: true, status: 201, body: {} });
    call.mockResolvedValueOnce({ ok: true, status: 200, body: detail() });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save decision' }));
    return waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'POST',
        `commission-payouts/admin/disputes/${detail().disputeId}/seller-orders/${SELLER_ORDER}/decision`,
        { bearer: 'platform', reasonCode: 'card-fraud-not-seller' },
        'csrf-1',
      ),
    );
  });
});

describe('decision dialog', () => {
  const open = () => {
    mountDetail(detail());
    fireEvent.click(screen.getByRole('button', { name: 'Decide' }));
    return screen.getByRole('dialog');
  };

  it('has no code field, a reason that cannot be left unchosen and a Save that waits for it', () => {
    const dialog = open();
    expect(within(dialog).queryByLabelText(/code/i)).toBeNull();
    const reason = within(dialog).getByLabelText<HTMLSelectElement>('Reason');
    const placeholder = within(reason).getByRole('option', { name: 'Choose a reason' });
    expect((placeholder as HTMLOptionElement).disabled).toBe(true);
    expect(
      within(reason)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual([
      'Choose a reason',
      'No proof of delivery',
      'Item not as described',
      "Card fraud, not the seller's fault",
      'Other',
    ]);
    const save = within(dialog).getByRole('button', { name: 'Save decision' });
    expect((save as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(dialog).getByLabelText('Mondapac bears the loss'));
    expect((save as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(reason, { target: { value: 'other' } });
    expect((save as HTMLButtonElement).disabled).toBe(false);
  });

  it('offers the bearer as a labelled group of radios and explains the disabled Save', () => {
    const dialog = open();
    const group = within(dialog).getByRole('group', { name: 'Who bears the loss' });
    expect(within(group).getAllByRole('radio')).toHaveLength(2);
    const save = within(dialog).getByRole('button', { name: 'Save decision' });
    const help = within(dialog).getByText('Choose who bears the loss and a reason.');
    expect(save.getAttribute('aria-describedby')).toBe(help.id);
    fireEvent.click(within(dialog).getByLabelText('Mondapac bears the loss'));
    fireEvent.change(within(dialog).getByLabelText('Reason'), { target: { value: 'other' } });
    expect((save as HTMLButtonElement).disabled).toBe(false);
    expect(within(dialog).queryByText('Choose who bears the loss and a reason.')).toBeNull();
    expect(save.getAttribute('aria-describedby')).toBeNull();
  });

  it('works in a zero-decimal currency: whole yen in the field, the hint and the request', async () => {
    const base = detail().sellerOrders[0]!;
    mountDetail(
      detail({
        amount: { amountMinor: '12500', currency: 'JPY' },
        sellerOrders: [
          {
            ...base,
            sellerShare: { amountMinor: '10000', currency: 'JPY' },
            recoverableCap: { amountMinor: '9000', currency: 'JPY' },
          },
        ],
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Decide' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByLabelText('Recover from the seller'));
    const amount = within(dialog).getByLabelText<HTMLInputElement>(/Amount \(JPY\)/);
    expect(amount.value).toBe('9000');
    expect(within(dialog).getByText(/Up to .*9,000/)).toBeTruthy();
    // A decimal part is not a yen amount, and a value over the cap stays out of the request.
    fireEvent.change(within(dialog).getByLabelText('Reason'), { target: { value: 'other' } });
    fireEvent.change(amount, { target: { value: '90.5' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save decision' }));
    expect(amount.getAttribute('aria-invalid')).toBe('true');
    fireEvent.change(amount, { target: { value: '9001' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save decision' }));
    expect(within(dialog).getByText(/The amount can be at most .*9,000/)).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
    call.mockResolvedValueOnce({ ok: true, status: 201, body: {} });
    call.mockResolvedValueOnce({ ok: true, status: 200, body: detail() });
    fireEvent.change(amount, { target: { value: '4500' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save decision' }));
    await waitFor(() =>
      expect(call.mock.calls[0]?.[2]).toEqual({
        bearer: 'seller',
        amountMinor: '4500',
        reasonCode: 'other',
      }),
    );
  });

  it('defaults the amount to the full cap, with the hint, and posts the seller recovery', async () => {
    const dialog = open();
    fireEvent.click(within(dialog).getByLabelText('Recover from the seller'));
    const amount = within(dialog).getByLabelText<HTMLInputElement>(/Amount/);
    expect(amount.value).toBe('90.00');
    expect(within(dialog).getByText('Up to $90.00')).toBeTruthy();
    fireEvent.change(amount, { target: { value: '40.50' } });
    fireEvent.change(within(dialog).getByLabelText('Reason'), {
      target: { value: 'not-as-described' },
    });
    call.mockResolvedValueOnce({ ok: true, status: 201, body: {} });
    call.mockResolvedValueOnce({ ok: true, status: 200, body: detail({ bucket: 'closed' }) });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save decision' }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'POST',
        `commission-payouts/admin/disputes/${detail().disputeId}/seller-orders/${SELLER_ORDER}/decision`,
        { bearer: 'seller', amountMinor: '4050', reasonCode: 'not-as-described' },
        'csrf-1',
      ),
    );
    await expectToast('Decision saved.');
    // The decision buttons are gone and the toast takes no focus: the page heading does.
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 })),
    );
    expect(screen.getByRole('dialog', { hidden: true }).hasAttribute('open')).toBe(false);
  });

  it('posts the platform option without an amount', async () => {
    const dialog = open();
    fireEvent.click(within(dialog).getByLabelText('Mondapac bears the loss'));
    expect(within(dialog).queryByLabelText(/Amount/)).toBeNull();
    fireEvent.change(within(dialog).getByLabelText('Reason'), { target: { value: 'other' } });
    call.mockResolvedValueOnce({ ok: true, status: 201, body: {} });
    call.mockResolvedValueOnce({ ok: true, status: 200, body: detail() });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save decision' }));
    await waitFor(() =>
      expect(call.mock.calls[0]?.[2]).toEqual({ bearer: 'platform', reasonCode: 'other' }),
    );
  });

  it('keeps an amount above the cap out of the request and says so under the field', () => {
    const dialog = open();
    fireEvent.click(within(dialog).getByLabelText('Recover from the seller'));
    fireEvent.change(within(dialog).getByLabelText(/Amount/), { target: { value: '90.01' } });
    fireEvent.change(within(dialog).getByLabelText('Reason'), { target: { value: 'other' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save decision' }));
    expect(within(dialog).getByText('The amount can be at most $90.00.')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
  });

  it('shows the server amount error under the field', async () => {
    const dialog = open();
    fireEvent.click(within(dialog).getByLabelText('Recover from the seller'));
    fireEvent.change(within(dialog).getByLabelText('Reason'), { target: { value: 'other' } });
    call.mockResolvedValueOnce({
      ok: false,
      failure: { status: 400, code: 'commission-payouts.dispute.amount-out-of-range' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save decision' }));
    const error = await within(dialog).findByText('The amount can be at most $90.00.');
    const field = within(dialog).getByLabelText(/Amount/);
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(field.getAttribute('aria-describedby')).toContain(error.id);
  });

  it('asks for the code in the step-up dialog and leaves this dialog open when it is cancelled', async () => {
    const dialog = open();
    fireEvent.click(within(dialog).getByLabelText('Mondapac bears the loss'));
    fireEvent.change(within(dialog).getByLabelText('Reason'), { target: { value: 'other' } });
    call.mockResolvedValueOnce({
      ok: false,
      failure: {
        status: 403,
        code: 'second-factor.required',
        details: { actionKey: 'commission-payouts.dispute.attribute' },
      },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save decision' }));
    expect(await screen.findByText(/record a dispute decision/)).toBeTruthy();
    const stepUp = screen.getAllByRole('dialog').find((d) => d !== dialog)!;
    fireEvent.click(within(stepUp).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByText(/record a dispute decision/)).toBeNull());
    expect(dialog.hasAttribute('open')).toBe(true);
    expect(within(dialog).getByLabelText<HTMLSelectElement>('Reason').value).toBe('other');
    expect(within(dialog).queryByRole('alert')).toBeNull();
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('says the case changed when it was decided meanwhile, and reads it again', async () => {
    const dialog = open();
    fireEvent.click(within(dialog).getByLabelText('Mondapac bears the loss'));
    fireEvent.change(within(dialog).getByLabelText('Reason'), { target: { value: 'other' } });
    call.mockResolvedValueOnce({
      ok: false,
      failure: { status: 409, code: 'commission-payouts.dispute.already-decided' },
    });
    call.mockResolvedValueOnce({ ok: true, status: 200, body: detail() });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save decision' }));
    expect(await within(dialog).findByRole('alert')).toBeTruthy();
    expect(within(dialog).getByText(/already decided/)).toBeTruthy();
    await waitFor(() =>
      expect(call).toHaveBeenLastCalledWith(
        'GET',
        `commission-payouts/admin/disputes/${detail().disputeId}`,
      ),
    );
  });
});
