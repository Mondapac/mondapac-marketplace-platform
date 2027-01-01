// @vitest-environment jsdom
import { windowRange } from '../catalog/format.ts';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';
import { sellerNav } from '../nav.ts';
import { visibleNavItems } from '@mondapac/ui';

// The saved-filter routes have a mock of their own, so the order-list tests below count only the
// calls the list itself makes.
const { ordersMock, savedMock, answeredMock } = vi.hoisted(() => ({
  // Stops the order ring at once (panel sound); its own effect is tested in notifications/.
  answeredMock: vi.fn<() => void>(),
  ordersMock: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  savedMock: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('../notifications/orders-answered.ts', () => ({ ordersAnswered: answeredMock }));
vi.mock('../api/client.ts', () => ({
  callApi: (method: string, path: string, ...rest: unknown[]) =>
    path.startsWith('ordering/seller/saved-filters')
      ? savedMock(method, path, ...rest)
      : ordersMock(method, path, ...rest),
}));

import type { callApi } from '../api/client.ts';
import { orderProblemOf } from './errors.ts';
import { OrderDetail } from './order-detail.tsx';
import { SellerOrders } from './seller-orders.tsx';
import type { OrderLineView, SellerOrderPage, SellerOrderView } from './types.ts';
import { expectToast } from '../../test/toast-spy.ts';

const call = ordersMock as unknown as ReturnType<typeof vi.mocked<typeof callApi>>;
const savedCall = savedMock;
const wrap = (node: ReactNode) => (
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    {node}
  </NextIntlClientProvider>
);

const aud = (amount: string) => ({ amount, currency: 'AUD' });
const line = (over: Partial<OrderLineView> = {}): OrderLineView => ({
  lineId: '0190a000-0000-7000-8000-0000000000c1',
  offerId: '0190a000-0000-7000-8000-0000000000d1',
  variantId: '0190a000-0000-7000-8000-0000000000e1',
  productName: 'Aged Basmati Rice',
  variantLabel: '5 kg',
  quantity: 2,
  unitPrice: aud('1500'),
  lineAmount: aud('3000'),
  discount: aud('0'),
  taxInclusive: true,
  ...over,
});
// The stage the API derives from the order's times, unless a test names it.
const stageOf = (over: Partial<SellerOrderView>): SellerOrderView['stage'] =>
  over.cancelledAt != null
    ? 'cancelled'
    : over.fulfilment === 'shipped' || over.fulfilment === 'delivered'
      ? over.fulfilment
      : over.acceptedAt === null
        ? 'awaiting-acceptance'
        : over.readyAt != null
          ? 'ready'
          : 'preparing';
const order = (over: Partial<SellerOrderView> = {}): SellerOrderView => ({
  sellerOrderId: '0190a000-0000-7000-8000-0000000000a1',
  reference: 'MP-7K3D-9QXA-1',
  orderId: '0190a000-0000-7000-8000-0000000000b1',
  paidAt: '2026-10-14T10:00:00.000Z',
  subtotal: aud('3000'),
  shipping: aud('500'),
  discount: aud('0'),
  shippingDiscount: aud('0'),
  total: aud('3500'),
  fulfilment: 'to-ship',
  carrier: null,
  trackingRef: null,
  shippedAt: null,
  deliveredAt: null,
  deliveryMethod: 'instant',
  deliveryWindowStart: null,
  deliveryWindowEnd: null,
  readyAt: null,
  acceptedAt: '2026-05-01T09:00:00.000Z',
  acceptBy: null,
  stage: stageOf(over),
  cancelKind: null,
  rejectReason: null,
  cancelledAt: null,
  deliveryAttention: null,
  lines: [line()],
  ...over,
});
const page = (orders: SellerOrderView[], nextCursor: string | null = null): SellerOrderPage => ({
  sellerOrders: orders.map((entry) => ({ ...entry, actions: ['open'] })),
  nextCursor,
});
const mountList = (initial = page([order()])) => render(wrap(<SellerOrders initial={initial} />));

const mountDetail = (
  initial = order(),
  {
    canMarkReady = true,
    canDeliver = true,
    canConfirmPickup = true,
    canMarkUnavailable = false,
  } = {},
) =>
  render(
    wrap(
      <OrderDetail
        initial={initial}
        csrfToken="csrf"
        canMarkReady={canMarkReady}
        canDeliver={canDeliver}
        canConfirmPickup={canConfirmPickup}
        canMarkUnavailable={canMarkUnavailable}
      />,
    ),
  );

/** A window names its year only when that is not the year of today: these tests set the day. */
const IN_OCTOBER = new Date('2026-10-15T00:00:00.000Z');

beforeEach(() => {
  // jsdom has no modal dialogs: open and close the element as the browser would.
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  vi.clearAllMocks();
  // Saved filters that cannot be read: the list works without them.
  savedCall.mockResolvedValue({ ok: false, status: 500, body: null });
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

const shippedOrder = (over: Partial<SellerOrderView> = {}) =>
  order({
    fulfilment: 'shipped',
    carrier: 'Post',
    shippedAt: '2026-10-14T12:00:00.000Z',
    ...over,
  });

const awaitingOrder = (over: Partial<SellerOrderView> = {}) =>
  order({
    acceptedAt: null,
    acceptBy: new Date(Date.now() + 25 * 60_000).toISOString(),
    stage: 'awaiting-acceptance',
    ...over,
  });

describe("OrderDetail waiting for the shop's answer", () => {
  it('shows the status, the deadline with its countdown and Accept, with no Mark ready yet', () => {
    mountDetail(awaitingOrder());
    // The tag leaves the header: the strip above the cards says it.
    expect(screen.queryByText('Needs your answer', { selector: 'span' })).toBeNull();
    expect(screen.getByTestId('accept-strip')).toBeTruthy();
    expect(screen.getByTestId('accept-deadline').textContent).toMatch(/Answer within 2[45] min/);
    expect(screen.getByRole('button', { name: 'Accept order' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Mark ready' })).toBeNull();
    // Rejecting moves money: it needs the protected permission.
    expect(screen.queryByRole('button', { name: 'Reject order' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Mark unavailable' })).toBeNull();
  });

  it('says so when the deadline has passed', () => {
    mountDetail(awaitingOrder({ acceptBy: new Date(Date.now() - 60_000).toISOString() }));
    expect(screen.getByTestId('accept-deadline').textContent).toMatch(/Overdue/);
  });

  it('accepts with an empty body and then offers Mark ready', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: order() });
    mountDetail(awaitingOrder());
    fireEvent.click(screen.getByRole('button', { name: 'Accept order' }));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(call).toHaveBeenCalledWith(
      'POST',
      'ordering/seller/orders/0190a000-0000-7000-8000-0000000000a1/accept',
      {},
      'csrf',
    );
    expect(await screen.findByRole('button', { name: 'Mark ready' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Accept order' })).toBeNull();
    expect(answeredMock).toHaveBeenCalledTimes(1);
  });

  it('keeps the order and shows the reason when accepting is refused', async () => {
    call.mockResolvedValue({
      ok: false,
      failure: { status: 409, code: 'ordering.seller-order-refunded' },
    });
    mountDetail(awaitingOrder());
    fireEvent.click(screen.getByRole('button', { name: 'Accept order' }));
    expect(await screen.findByText(/This order has already moved on/)).toBeTruthy();
    expect(answeredMock).not.toHaveBeenCalled();
  });

  it('rejects with a reason from the fixed list, after the shop picks one', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: {} });
    mountDetail(awaitingOrder(), { canMarkUnavailable: true });
    fireEvent.click(screen.getByRole('button', { name: 'Reject order' }));
    const confirm = await screen.findByRole('button', { name: 'Reject and refund' });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: 'The store is closed' }));
    expect((confirm as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(confirm);
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(call).toHaveBeenCalledWith(
      'POST',
      'ordering/seller/orders/0190a000-0000-7000-8000-0000000000a1/reject',
      { reason: 'closed' },
      'csrf',
    );
    await expectToast('Order MP-7K3D-9QXA-1 rejected. The customer is being refunded.', 'success');
    expect(answeredMock).toHaveBeenCalledTimes(1);
  });

  it('keeps the dialog open and says why when rejecting fails', async () => {
    call.mockResolvedValue({
      ok: false,
      failure: { status: 409, code: 'ordering.refund-disabled' },
    });
    mountDetail(awaitingOrder(), { canMarkUnavailable: true });
    fireEvent.click(screen.getByRole('button', { name: 'Reject order' }));
    fireEvent.click(await screen.findByRole('radio', { name: 'Another reason' }));
    fireEvent.click(screen.getByRole('button', { name: 'Reject and refund' }));
    expect(await screen.findByText(/Refunds are switched off right now/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reject and refund' })).toBeTruthy();
  });

  it('does not offer Mark unavailable before the order is accepted', () => {
    mountDetail(awaitingOrder(), { canMarkUnavailable: true });
    expect(screen.queryByText('Cannot supply an item?')).toBeNull();
  });

  it("tells how a rejected order ended, with the shop's reason", () => {
    mountDetail(
      order({
        stage: 'rejected',
        cancelledAt: '2026-10-14T10:20:00.000Z',
        cancelKind: 'seller-rejected',
        rejectReason: 'over-capacity',
      }),
    );
    expect(screen.getByText('Rejected', { selector: 'span' })).toBeTruthy();
    expect(
      screen.getByText(/You rejected this order.*Reason: Too many orders to prepare\./),
    ).toBeTruthy();
  });

  it('tells an order the shop did not answer in time was cancelled and refunded', () => {
    mountDetail(
      order({
        stage: 'expired',
        cancelledAt: '2026-10-14T10:40:00.000Z',
        cancelKind: 'expired',
      }),
    );
    expect(screen.getByText('Expired', { selector: 'span' })).toBeTruthy();
    expect(screen.getByText(/not answered in time/)).toBeTruthy();
  });

  it('tells a ready pickup the customer did not collect in time was cancelled and its code no longer works', () => {
    mountDetail(
      order({
        deliveryMethod: 'pickup',
        stage: 'expired',
        readyAt: '2026-10-14T10:00:00.000Z',
        cancelledAt: '2026-10-15T10:00:00.000Z',
        cancelKind: 'uncollected',
      }),
    );
    expect(screen.getByText('Expired', { selector: 'span' })).toBeTruthy();
    expect(
      screen.getByText(/did not collect it in time.*pickup code no longer works/),
    ).toBeTruthy();
    expect(screen.queryByText('Hand over')).toBeNull();
  });

  it('uses the pickup hint for Mark ready on a pickup order', () => {
    mountDetail(order({ deliveryMethod: 'pickup' }));
    expect(screen.getByText(/The customer collects it from you/)).toBeTruthy();
  });
});

describe('OrderDetail', () => {
  it('shows the product name and variant for a line, its money and the totals', () => {
    mountDetail();
    expect(screen.getByRole('heading', { level: 1, name: /Order MP-7K3D-9QXA-1/ })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Back to orders' }).getAttribute('href')).toBe(
      '/orders',
    );
    expect(screen.getByText('Aged Basmati Rice · 5 kg')).toBeTruthy();
    expect(screen.getByText('$15.00')).toBeTruthy();
    expect(screen.getAllByText('$30.00').length).toBeGreaterThan(0);
    expect(screen.getByText('$35.00')).toBeTruthy();
    expect(screen.getByText('Paid 14 Oct 2026, 10:00 am UTC · 2 items')).toBeTruthy();
  });

  it('shows times in the seller zone the provider carries', () => {
    render(
      <NextIntlClientProvider locale="en-AU" timeZone="Australia/Brisbane" messages={messages}>
        <OrderDetail initial={order()} csrfToken="csrf" canMarkReady={true} canDeliver={true} />
      </NextIntlClientProvider>,
    );
    expect(screen.getByText(/^Paid 14 Oct 2026, 8:00 pm AEST · 2 items$/)).toBeTruthy();
  });

  it('shows the product name alone for a line with no variant label', () => {
    mountDetail(order({ lines: [line({ variantLabel: null })] }));
    expect(screen.getByText('Aged Basmati Rice')).toBeTruthy();
    expect(screen.queryByText(/·/, { selector: 'div' })).toBeNull();
  });

  it('treats a blank variant label as none', () => {
    mountDetail(order({ lines: [line({ variantLabel: '  ' })] }));
    expect(screen.getByText('Aged Basmati Rice')).toBeTruthy();
  });

  it('falls back to a short id for a line the API could not name', () => {
    mountDetail(order({ lines: [line({ productName: null, variantLabel: null })] }));
    expect(screen.getByText('Item 000000D1')).toBeTruthy();
  });

  it('shows each line of an order with its own name and variant', () => {
    mountDetail(
      order({
        lines: [
          line(),
          line({
            lineId: '0190a000-0000-7000-8000-0000000000c2',
            offerId: '0190a000-0000-7000-8000-0000000000d2',
            productName: 'Red Split Lentils',
            variantLabel: null,
          }),
        ],
      }),
    );
    expect(screen.getByText('Aged Basmati Rice · 5 kg')).toBeTruthy();
    expect(screen.getByText('Red Split Lentils')).toBeTruthy();
  });

  it('shows money and dates in a second Market (NZD, en-NZ, Pacific/Auckland)', () => {
    const nzd = (amount: string) => ({ amount, currency: 'NZD' });
    render(
      <NextIntlClientProvider locale="en-NZ" timeZone="Pacific/Auckland" messages={messages}>
        <OrderDetail
          initial={order({
            subtotal: nzd('3000'),
            shipping: nzd('500'),
            discount: nzd('0'),
            shippingDiscount: nzd('0'),
            total: nzd('3500'),
            lines: [line({ unitPrice: nzd('1500'), lineAmount: nzd('3000'), discount: nzd('0') })],
          })}
          csrfToken="csrf"
          canMarkReady={true}
          canDeliver={true}
        />
      </NextIntlClientProvider>,
    );
    expect(screen.getByText('Aged Basmati Rice · 5 kg')).toBeTruthy();
    expect(screen.getByText('$35.00')).toBeTruthy();
    expect(screen.getByText(/^Paid 14 Oct 2026, 11:00 pm NZDT · 2 items$/)).toBeTruthy();
  });

  it('shows the discounts of the lines and the delivery only when there are any', () => {
    for (const [currency, locale] of [
      ['AUD', 'en-AU'],
      ['NZD', 'en-NZ'],
    ] as const) {
      const cash = (amount: string) => ({ amount, currency });
      render(
        <NextIntlClientProvider locale={locale} timeZone="UTC" messages={messages}>
          <OrderDetail
            initial={order({
              subtotal: cash('3000'),
              shipping: cash('500'),
              discount: cash('450'),
              shippingDiscount: cash('500'),
              total: cash('2550'),
              lines: [
                line({ unitPrice: cash('1500'), lineAmount: cash('3000'), discount: cash('450') }),
              ],
            })}
            csrfToken="csrf"
            canMarkReady={true}
            canDeliver={true}
          />
        </NextIntlClientProvider>,
      );
      expect(screen.getByText('Discount: $4.50')).toBeTruthy();
      expect(screen.getByText('−$4.50')).toBeTruthy();
      expect(screen.getByText('Delivery discount')).toBeTruthy();
      expect(screen.getByText('−$5.00')).toBeTruthy();
      expect(screen.getByText('$25.50')).toBeTruthy();
      cleanup();
    }
    mountDetail();
    expect(screen.queryByText(/Discount/)).toBeNull();
  });

  it('shows each line with its product photo, or the package tile without one', () => {
    const productId = '0192b3c4-d5e6-7f80-91a2-b3c4d5e6f708';
    const imageId = '0192b3c4-d5e6-7f80-91a2-b3c4d5e6f709';
    const { container } = render(
      wrap(
        <OrderDetail
          initial={order({
            lines: [
              line({ lineId: 'l1', productId, primaryImageId: imageId }),
              line({ lineId: 'l2', productId, primaryImageId: null }),
            ],
          })}
          marketId="AU"
          csrfToken="csrf"
          canMarkReady
          canDeliver
        />,
      ),
    );
    const photos = container.querySelectorAll('tbody img');
    expect(photos).toHaveLength(1);
    expect(photos[0]?.getAttribute('src')).toBe(
      `/api/catalog/public-images/AU/${productId}/${imageId}/thumb`,
    );
    // The second line has no photo: the tile stands in, with the same fixed size.
    expect(container.querySelectorAll('tbody tr')).toHaveLength(2);
    expect(container.querySelectorAll('tbody span.size-10')).toHaveLength(1);
  });

  it('puts the next step in its own card above the lines', () => {
    mountDetail();
    const card = screen.getByRole('heading', { name: 'Next step' }).closest('section');
    expect(card?.contains(screen.getByRole('button', { name: 'Mark ready' }))).toBe(true);
    const lines = screen.getByRole('heading', { name: 'Items in this order' }).closest('section');
    expect(card?.compareDocumentPosition(lines as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('copies the order reference', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    mountDetail();
    fireEvent.click(screen.getByRole('button', { name: 'Copy order reference' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText.mock.calls[0]?.[0]).toBe('MP-7K3D-9QXA-1');
  });

  it('shows an order an admin cancelled as Cancelled, with nothing to prepare', () => {
    mountDetail(order({ cancelledAt: '2026-10-14T12:00:00.000Z' }));
    expect(screen.getByText('Cancelled', { selector: 'span' })).toBeTruthy();
    expect(
      screen.getByText(/An admin cancelled this order and refunded the customer/),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Mark ready' })).toBeNull();
    expect(screen.queryByText('Next step')).toBeNull();
  });

  it('has one action on a paid order, "Mark ready", and no carrier or tracking form', () => {
    mountDetail();
    expect(screen.getByRole('button', { name: 'Mark ready' })).toBeTruthy();
    expect(screen.queryByLabelText('Carrier')).toBeNull();
    expect(screen.queryByLabelText(/Tracking reference/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Mark as shipped' })).toBeNull();
    expect(screen.getByText('Delivery chosen by the customer')).toBeTruthy();
    expect(screen.getByText('Instant, under 2 hours')).toBeTruthy();
  });

  it('marks the order ready with an empty body, then shows it as ready and arranged by Mondapac', async () => {
    call.mockResolvedValue({
      ok: true,
      status: 200,
      body: order({ readyAt: '2026-10-14T11:00:00.000Z' }),
    });
    mountDetail();
    fireEvent.click(screen.getByRole('button', { name: 'Mark ready' }));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(call).toHaveBeenCalledWith(
      'POST',
      'ordering/seller/orders/0190a000-0000-7000-8000-0000000000a1/ready',
      {},
      'csrf',
    );
    expect(await screen.findByText('Ready', { selector: 'span' })).toBeTruthy();
    expect(screen.getByText(/You marked this order ready 14 Oct.*11:00 am/)).toBeTruthy();
    expect(screen.getByText(/Mondapac is arranging the delivery/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Mark ready' })).toBeNull();
    // Focus moves to the announced result instead of being lost with the button.
    const result = screen.getByRole('status');
    expect(result.textContent).toMatch(/You marked this order ready/);
    expect(document.activeElement).toBe(result);
  });

  it('describes the button by its hint and calls the order awaiting the shop', () => {
    mountDetail();
    const button = screen.getByRole('button', { name: 'Mark ready' });
    const hint = document.getElementById(button.getAttribute('aria-describedby') ?? '');
    expect(hint?.textContent).toBe(
      "Tell Mondapac this order is packed. Mondapac chooses the courier and delivers it, so you don't need to.",
    );
    expect(screen.getByText('Preparing', { selector: 'span' })).toBeTruthy();
  });

  it('spells a window out in full when it crosses midnight', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: IN_OCTOBER });
    expect(
      windowRange(
        '2026-10-16T13:00:00.000Z',
        '2026-10-16T15:00:00.000Z',
        'en-AU',
        'Australia/Sydney',
      ),
    ).toMatch(/^17 Oct, 12:00\D+2:00\s+am AEDT$/);
    expect(
      windowRange(
        '2026-10-16T12:00:00.000Z',
        '2026-10-16T15:00:00.000Z',
        'en-AU',
        'Australia/Sydney',
      ),
    ).toMatch(/^16 Oct, 11:00\s+pm\D+17 Oct, 2:00\s+am AEDT$/);
    // The year shows once it is not the one of today in the seller's zone.
    vi.setSystemTime(new Date('2026-12-31T13:00:00.000Z'));
    expect(
      windowRange(
        '2026-10-16T13:00:00.000Z',
        '2026-10-16T15:00:00.000Z',
        'en-AU',
        'Australia/Sydney',
      ),
    ).toMatch(/^17 Oct 2026, 12:00\D+2:00\s+am AEDT$/);
  });

  it('tells a seller of a pickup order that the customer collects it', () => {
    mountDetail(order({ deliveryMethod: 'pickup', readyAt: '2026-10-14T11:00:00.000Z' }));
    expect(screen.getByText('Pickup in person')).toBeTruthy();
    expect(screen.getByText(/The customer collects it from you in person/)).toBeTruthy();
    expect(screen.queryByText(/arranging the delivery/)).toBeNull();
  });

  it('shows a scheduled window in the seller zone and never asks the seller to deliver when no carrier is found', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: IN_OCTOBER });
    render(
      <NextIntlClientProvider locale="en-AU" timeZone="Australia/Brisbane" messages={messages}>
        <OrderDetail
          initial={order({
            deliveryMethod: 'scheduled',
            deliveryWindowStart: '2026-10-16T01:00:00.000Z',
            deliveryWindowEnd: '2026-10-16T03:00:00.000Z',
            readyAt: '2026-10-14T11:00:00.000Z',
            deliveryAttention: 'no-carrier',
          })}
          csrfToken="csrf"
          canMarkReady={true}
          canDeliver={true}
        />
      </NextIntlClientProvider>,
    );
    expect(screen.getByText('Scheduled')).toBeTruthy();
    expect(screen.getByText('Window')).toBeTruthy();
    // One day: the date once, the times collapsed, in the seller's zone (not UTC).
    expect(screen.getByText(/^16 Oct, 11:00\D+1:00\s+pm AEST$/)).toBeTruthy();
    expect(screen.queryByText(/UTC/)).toBeNull();
    expect(
      screen.getByText(
        'Mondapac is still assigning a courier. Keep the order packed and ready. No action needed.',
      ),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^(Mark|Confirm)/ })).toBeNull();
  });

  it('shows carrier, tracking and timestamps once shipped and marks it delivered', async () => {
    call.mockResolvedValue({
      ok: true,
      status: 200,
      body: shippedOrder({ deliveredAt: '2026-10-15T01:00:00.000Z', fulfilment: 'delivered' }),
    });
    mountDetail(shippedOrder({ trackingRef: 'AP9' }));
    expect(screen.getByText('Post')).toBeTruthy();
    expect(screen.getByText('AP9')).toBeTruthy();
    expect(screen.getAllByText(/14 Oct.*12:00 pm/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/15 Oct.*1:00 am/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Mark as delivered' }));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(call.mock.calls[0]?.slice(0, 3)).toEqual([
      'POST',
      'ordering/seller/orders/0190a000-0000-7000-8000-0000000000a1/deliver',
      {},
    ]);
    expect((await screen.findAllByText(/15 Oct.*1:00 am/)).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Mark as delivered' })).toBeNull();
  });

  it('shows a conflict in words and keeps the button', async () => {
    call.mockResolvedValue({
      ok: false,
      failure: { status: 409, code: 'ordering.fulfilment-conflict' },
    });
    mountDetail();
    fireEvent.click(screen.getByRole('button', { name: 'Mark ready' }));
    expect(await screen.findByText(/already moved on/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Mark ready' })).toBeTruthy();
  });

  it('sends one request for a double click', async () => {
    call.mockResolvedValue({
      ok: true,
      status: 200,
      body: order({ readyAt: '2026-10-14T11:00:00.000Z' }),
    });
    mountDetail();
    const button = screen.getByRole('button', { name: 'Mark ready' });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
  });

  it('shows a ready order as Ready in the list', () => {
    mountList(page([order({ readyAt: '2026-10-14T11:00:00.000Z' })]));
    expect(screen.getAllByText('Ready').length).toBeGreaterThan(0);
  });

  it('hides the actions without the permissions', () => {
    const { unmount } = mountDetail(order(), { canMarkReady: false, canDeliver: false });
    expect(screen.queryByRole('button', { name: /^(Mark|Confirm)/ })).toBeNull();
    expect(screen.getByText('This order is not marked ready yet.')).toBeTruthy();
    unmount();
    mountDetail(shippedOrder(), { canMarkReady: false, canDeliver: false });
    expect(screen.queryByRole('button', { name: /^(Mark|Confirm)/ })).toBeNull();
  });
});

describe('orderProblemOf and the nav', () => {
  it('names the problems and falls back by status', () => {
    expect(orderProblemOf({ status: 409, code: 'ordering.fulfilment-conflict' })).toBe('conflict');
    expect(orderProblemOf({ status: 404, code: 'ordering.seller-order-not-found' })).toBe(
      'not-found',
    );
    expect(orderProblemOf({ status: 503, code: 'x' })).toBe('unavailable');
    expect(orderProblemOf({ status: 500, code: 'x' })).toBe('unknown');
  });

  it('shows Orders only with the view permission', () => {
    const ids = (keys: string[]) =>
      visibleNavItems(sellerNav, new Set(keys)).map((item) => item.id);
    expect(ids(['ordering.seller-order.view'])).toContain('s_orders');
    expect(ids([])).not.toContain('s_orders');
  });
});

describe('Pickup handover', () => {
  const readyPickup = (over: Partial<SellerOrderView> = {}) =>
    order({
      deliveryMethod: 'pickup',
      readyAt: '2026-10-14T11:00:00.000Z',
      pickup: { attemptsLeft: 5, locked: false },
      ...over,
    });
  const boxes = () => screen.getAllByRole<HTMLInputElement>('textbox');
  const type = (code: string) =>
    [...code].forEach((digit, i) => fireEvent.change(boxes()[i]!, { target: { value: digit } }));

  it('shows four boxes and a Confirm button that stays off until the code is complete', () => {
    mountDetail(readyPickup());
    expect(boxes()).toHaveLength(4);
    const confirm = screen.getByRole<HTMLButtonElement>('button', { name: 'Confirm pickup' });
    expect(confirm.disabled).toBe(true);
    expect(screen.getByText('5 tries left')).toBeTruthy();
    type('042');
    expect(confirm.disabled).toBe(true);
    type('0427');
    expect(confirm.disabled).toBe(false);
  });

  it('sends the code once and shows the order as handed over', async () => {
    call.mockResolvedValue({
      ok: true,
      status: 200,
      body: readyPickup({
        fulfilment: 'delivered',
        shippedAt: '2026-10-14T12:00:00.000Z',
        deliveredAt: '2026-10-14T12:00:00.000Z',
        pickup: null,
      }),
    });
    mountDetail(readyPickup());
    type('0427');
    fireEvent.click(screen.getByRole('button', { name: 'Confirm pickup' }));
    await expectToast(/Handed over to the customer/);
    expect(call).toHaveBeenCalledWith(
      'POST',
      'ordering/seller/orders/0190a000-0000-7000-8000-0000000000a1/confirm-pickup',
      { code: '0427' },
      'csrf',
    );
    expect(screen.queryByRole('button', { name: 'Confirm pickup' })).toBeNull();
    expect(screen.queryByText('Carrier')).toBeNull();
  });

  it('tells the shop when the customer must collect by, and not on other methods', () => {
    mountDetail(readyPickup({ collectBy: '2026-10-15T11:00:00.000Z' }));
    expect(
      screen.getByText(/The customer must collect it by .* Mondapac cancels the order/),
    ).toBeTruthy();
    cleanup();
    mountDetail(readyPickup({ collectBy: null }));
    expect(screen.queryByText(/must collect it by/)).toBeNull();
  });

  it("says a late courier's new time on the delivery's own clock, until it is delivered", () => {
    const deliveryDelay = {
      dueAt: '2026-10-14T12:00:00.000Z',
      estimatedArrivalAt: '2026-10-14T12:25:00.000Z',
      lateMinutes: 25,
      zone: 'Pacific/Chatham',
    };
    const late = /The courier is running late\. New expected time: .*2:10/;
    mountDetail(readyPickup({ deliveryDelay, pickup: null }));
    expect(screen.getByText(late)).toBeTruthy();
    for (const over of [
      { fulfilment: 'delivered' as const },
      { cancelledAt: '2026-10-14T12:10:00.000Z' },
      { deliveryDelay: null },
    ]) {
      cleanup();
      mountDetail(readyPickup({ deliveryDelay, pickup: null, ...over }));
      expect(screen.queryByText(/running late/)).toBeNull();
    }
  });

  it('spreads a pasted code over the boxes', () => {
    mountDetail(readyPickup());
    fireEvent.paste(boxes()[0]!, { clipboardData: { getData: () => '1 2-3 4' } });
    expect(boxes().map((box) => box.value)).toEqual(['1', '2', '3', '4']);
  });

  it('says a wrong code is wrong, how many tries are left, and clears the boxes', async () => {
    call.mockResolvedValue({
      ok: false,
      failure: { status: 422, code: 'ordering.pickup-code-invalid', details: { attemptsLeft: 2 } },
    });
    mountDetail(readyPickup({ pickup: { attemptsLeft: 3, locked: false } }));
    type('9999');
    fireEvent.click(screen.getByRole('button', { name: 'Confirm pickup' }));
    await waitFor(() => expect(screen.getByText(/That code is not right/)).toBeTruthy());
    expect(screen.getAllByText(/2 tries left/)).toHaveLength(1);
    expect(
      screen.queryAllByRole('status').filter((node) => /tries left/.test(node.textContent ?? '')),
    ).toHaveLength(0);
    const banner = screen.getByText(/That code is not right/).closest('div[id]')!;
    for (const box of boxes()) {
      expect(box.getAttribute('aria-describedby')).toContain(banner.id);
    }
    expect(boxes().every((box) => box.value === '')).toBe(true);
  });

  it('locks the form when the API says the order is locked', () => {
    call.mockResolvedValue({
      ok: false,
      failure: { status: 423, code: 'ordering.pickup-code-locked' },
    });
    mountDetail(readyPickup({ pickup: { attemptsLeft: 1, locked: true } }));
    expect(screen.getByText(/This order is locked/)).toBeTruthy();
    expect(screen.getByText(/old code stops working/)).toBeTruthy();
    expect(boxes().every((box) => box.disabled)).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Confirm pickup' }).disabled).toBe(
      true,
    );
  });

  it('turns to locked after the fifth wrong code', async () => {
    call.mockResolvedValue({
      ok: false,
      failure: { status: 423, code: 'ordering.pickup-code-locked' },
    });
    mountDetail(readyPickup({ pickup: { attemptsLeft: 1, locked: false } }));
    type('1111');
    fireEvent.click(screen.getByRole('button', { name: 'Confirm pickup' }));
    await waitFor(() => expect(screen.getByText(/This order is locked/)).toBeTruthy());
  });

  it('is hidden without the permission, before ready, and for other methods', () => {
    mountDetail(readyPickup(), { canConfirmPickup: false });
    expect(screen.queryByRole('button', { name: 'Confirm pickup' })).toBeNull();
    cleanup();
    mountDetail(readyPickup({ readyAt: null, pickup: null }));
    expect(screen.queryByRole('button', { name: 'Confirm pickup' })).toBeNull();
    cleanup();
    mountDetail(order({ readyAt: '2026-10-14T11:00:00.000Z' }));
    expect(screen.queryByRole('button', { name: 'Confirm pickup' })).toBeNull();
  });
});

describe('SellerOrders board', () => {
  const soon = () => new Date(Date.now() + 25 * 60_000).toISOString();
  const waiting = () => order({ acceptedAt: null, acceptBy: soon(), stage: 'awaiting-acceptance' });
  const preparing = order({
    sellerOrderId: '0190a000-0000-7000-8000-0000000000a4',
    reference: 'MP-7K3D-9QXA-4',
  });
  const shipped = order({
    sellerOrderId: '0190a000-0000-7000-8000-0000000000a2',
    reference: 'MP-7K3D-9QXA-2',
    fulfilment: 'shipped',
  });
  const readyOne = order({
    sellerOrderId: '0190a000-0000-7000-8000-0000000000a3',
    reference: 'MP-7K3D-9QXA-3',
    readyAt: '2026-10-14T11:00:00.000Z',
  });
  /** A page whose rows carry the given row actions (the server lists them per caller and row). */
  const pageWith = (
    rows: SellerOrderView[],
    actions: string[],
    nextCursor: string | null = null,
  ): SellerOrderPage => ({
    ...page(rows, nextCursor),
    sellerOrders: rows.map((entry) => ({ ...entry, actions })),
  });
  const answer = (status: string): SellerOrderPage => {
    if (status === 'awaiting-acceptance') {
      return pageWith([waiting()], ['open', 'accept', 'reject'], '1.more');
    }
    if (status === 'preparing') return pageWith([preparing], ['open', 'ready']);
    if (status === 'ready') return pageWith([readyOne], ['open', 'hand-over']);
    if (status === 'shipped') return page([shipped]);
    return page([]);
  };
  const mockApi = () =>
    call.mockImplementation((_method, path) => {
      const status = new URL(path, 'http://x').searchParams.get('status') ?? '';
      return Promise.resolve({ ok: true, status: 200, body: answer(status) });
    });
  const column = (stage: string) =>
    document.querySelector(`section[data-stage="${stage}"]`) as HTMLElement;
  const body = (stage: string) => document.getElementById(`board-body-${stage}`) as HTMLElement;
  const openBoard = async (cards = 4) => {
    mountList();
    fireEvent.click(screen.getByRole('button', { name: 'Board' }));
    await waitFor(() => expect(screen.getAllByRole('link', { name: /^MP-/ })).toHaveLength(cards));
  };

  afterEach(() => {
    window.history.replaceState(null, '', '/');
  });

  it('opens the board and asks for each stage by its own status, by cursor', async () => {
    mockApi();
    await openBoard();
    const asked = call.mock.calls
      .map((c) => String(c[1]).replace(/&from=[^&]+/, '&from=30-days-ago'))
      .sort();
    expect(asked).toEqual([
      'ordering/seller/orders?limit=20&status=awaiting-acceptance',
      'ordering/seller/orders?limit=20&status=delivered&from=30-days-ago',
      'ordering/seller/orders?limit=20&status=preparing',
      'ordering/seller/orders?limit=20&status=ready',
      'ordering/seller/orders?limit=20&status=shipped',
    ]);
    expect(window.location.search).toBe('?view=board');
  });

  it('shows the stages as the list tabs, each order in its own column', async () => {
    mockApi();
    await openBoard();
    const headings = screen
      .getAllByRole('heading', { level: 2 })
      .map((h) => h.textContent?.replace(/[0-9+]+$/, ''));
    expect(headings).toEqual(['New orders', 'Preparing', 'Ready', 'Shipped', 'Delivered']);
    expect(column('awaiting-acceptance').textContent).toContain('MP-7K3D-9QXA-1');
    expect(column('preparing').textContent).toContain('MP-7K3D-9QXA-4');
    expect(column('ready').textContent).toContain('MP-7K3D-9QXA-3');
    expect(column('shipped').textContent).toContain('MP-7K3D-9QXA-2');
    expect(column('delivered').textContent).toContain('No orders at this stage.');
  });

  it('gives a new order its time left with Accept and Reject, and a preparing one Mark ready', async () => {
    mockApi();
    await openBoard();
    const fresh = within(column('awaiting-acceptance'));
    expect(fresh.getByText(/^2[45] min left$/)).toBeTruthy();
    expect(fresh.getByRole('button', { name: 'Accept…' })).toBeTruthy();
    expect(fresh.getByRole('button', { name: 'Reject…' })).toBeTruthy();
    expect(within(column('preparing')).getByRole('button', { name: 'Mark ready…' })).toBeTruthy();
    expect(within(column('preparing')).queryByText(/min left/)).toBeNull();
    // Only the step of the card's own stage: a ready card's further steps are on its page.
    expect(within(body('ready')).queryByRole('button')).toBeNull();
    expect(within(body('shipped')).queryByRole('button')).toBeNull();
  });

  it('accepts from a card after asking, then reads the working stages again', async () => {
    mockApi();
    await openBoard();
    call.mockClear();
    mockApi();
    fireEvent.click(within(column('awaiting-acceptance')).getByRole('button', { name: 'Accept…' }));
    const dialog = await screen.findByRole('dialog');
    expect(call.mock.calls.some(([m]) => m === 'POST')).toBe(false);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Accept order' }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'POST',
        'ordering/seller/orders/0190a000-0000-7000-8000-0000000000a1/accept',
        {},
        '',
      ),
    );
    await waitFor(() =>
      expect(call.mock.calls.filter(([m]) => m === 'GET').map((c) => c[1])).toHaveLength(3),
    );
    expect(answeredMock).toHaveBeenCalledTimes(1);
    const read = call.mock.calls.filter(([m]) => m === 'GET').map((c) => String(c[1]));
    // Shipped and Delivered keep the pages already loaded.
    expect(read.some((path) => /status=(shipped|delivered)/.test(path))).toBe(false);
  });

  it('shows more of a stage by its cursor and returns to the table', async () => {
    mockApi();
    await openBoard();
    call.mockClear();
    fireEvent.click(screen.getAllByRole('button', { name: 'Show more' })[0]!);
    await waitFor(() =>
      expect(call.mock.calls[0]?.[1]).toBe(
        'ordering/seller/orders?limit=20&status=awaiting-acceptance&cursor=1.more',
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Table' }));
    expect(window.location.search).toBe('');
    expect(screen.getByRole('navigation', { name: 'Filter orders by fulfilment' })).toBeTruthy();
  });

  it('says so when a stage cannot be loaded and offers Try again', async () => {
    call.mockResolvedValue({
      ok: false,
      failure: { status: 503, kind: 'unavailable' },
    } as never);
    render(wrap(<SellerOrders initial={page([order()])} initialView="board" />));
    await waitFor(() => expect(screen.getAllByText(/not available right now/).length).toBe(5));
    expect(screen.getAllByRole('button', { name: 'Try again' }).length).toBe(5);
  });

  it('shows the stages as an accordion on a phone: New orders open, one open at a time', async () => {
    mockApi();
    render(wrap(<SellerOrders initial={page([order()])} initialView="board" />));
    await waitFor(() => expect(screen.getAllByRole('link', { name: /^MP-/ })).toHaveLength(4));
    const header = (name: RegExp) =>
      within(column('awaiting-acceptance').parentElement as HTMLElement).getByRole('button', {
        name,
        expanded: undefined,
      });
    const newOrders = header(/^New orders/);
    const shipped = header(/^Shipped/);
    expect(newOrders.getAttribute('aria-expanded')).toBe('true');
    expect(shipped.getAttribute('aria-expanded')).toBe('false');
    expect(newOrders.textContent).toContain('1+');
    fireEvent.click(shipped);
    expect(shipped.getAttribute('aria-expanded')).toBe('true');
    expect(newOrders.getAttribute('aria-expanded')).toBe('false');
    expect(body('shipped').className).not.toContain('max-md:hidden');
    expect(body('awaiting-acceptance').className).toContain('max-md:hidden');
    fireEvent.click(shipped);
    expect(shipped.getAttribute('aria-expanded')).toBe('false');
  });

  it('appends the next page of a stage under the first', async () => {
    const more = order({
      sellerOrderId: '0190a000-0000-7000-8000-0000000000a9',
      reference: 'MP-7K3D-9QXA-9',
      acceptedAt: null,
      stage: 'awaiting-acceptance',
    });
    call.mockImplementation((_method, path) => {
      const url = new URL(path, 'http://x').searchParams;
      const status = url.get('status') ?? '';
      if (status === 'awaiting-acceptance' && url.get('cursor') === '1.more') {
        return Promise.resolve({ ok: true, status: 200, body: page([more]) });
      }
      return Promise.resolve({ ok: true, status: 200, body: answer(status) });
    });
    await openBoard();
    fireEvent.click(screen.getAllByRole('button', { name: 'Show more' })[0]!);
    await waitFor(() => expect(screen.getAllByRole('link', { name: /^MP-/ })).toHaveLength(5));
    expect(column('awaiting-acceptance').textContent).toContain('MP-7K3D-9QXA-1');
    expect(column('awaiting-acceptance').textContent).toContain('MP-7K3D-9QXA-9');
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
  });

  it('does not say a stage is empty while more pages may hold orders for it', async () => {
    call.mockImplementation((_method, path) => {
      const status = new URL(path, 'http://x').searchParams.get('status') ?? '';
      return Promise.resolve({
        ok: true,
        status: 200,
        body:
          status === 'awaiting-acceptance'
            ? page([order()], '1.more')
            : status === 'ready'
              ? page([], '2.more')
              : page([]),
      });
    });
    await openBoard(1);
    expect(column('ready').textContent).not.toContain('No orders at this stage.');
    expect(column('shipped').textContent).toContain('No orders at this stage.');
  });

  it('retries a failed Show more with the same cursor and keeps the rows shown', async () => {
    const more = order({
      sellerOrderId: '0190a000-0000-7000-8000-0000000000a9',
      reference: 'MP-7K3D-9QXA-9',
    });
    let failNext = true;
    call.mockImplementation((_method, path) => {
      const url = new URL(path, 'http://x').searchParams;
      const status = url.get('status') ?? '';
      if (status === 'awaiting-acceptance' && url.get('cursor') === '1.more') {
        if (failNext) {
          failNext = false;
          return Promise.resolve({
            ok: false,
            failure: { status: 503, kind: 'unavailable' },
          } as never);
        }
        return Promise.resolve({ ok: true, status: 200, body: page([more]) });
      }
      return Promise.resolve({ ok: true, status: 200, body: answer(status) });
    });
    await openBoard();
    fireEvent.click(screen.getAllByRole('button', { name: 'Show more' })[0]!);
    await waitFor(() => screen.getAllByRole('button', { name: 'Try again' }));
    expect(screen.getAllByRole('link', { name: /^MP-/ })).toHaveLength(4);
    call.mockClear();
    fireEvent.click(screen.getAllByRole('button', { name: 'Try again' })[0]!);
    await waitFor(() => expect(screen.getAllByRole('link', { name: /^MP-/ })).toHaveLength(5));
    expect(call.mock.calls[0]?.[1]).toContain('cursor=1.more');
  });

  it('sends a signed-out seller to the session-ended page', async () => {
    const assign = vi.fn();
    const original = window.location;
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...original, assign, search: '' },
    });
    call.mockResolvedValue({ ok: false, failure: { status: 401, kind: 'signed-out' } } as never);
    render(wrap(<SellerOrders initial={page([order()])} initialView="board" />));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/session-ended'));
    Object.defineProperty(window, 'location', { configurable: true, value: original });
  });

  it('shows the other stages when one fails', async () => {
    call.mockImplementation((_method, path) => {
      const status = new URL(path, 'http://x').searchParams.get('status') ?? '';
      if (status === 'shipped') {
        return Promise.resolve({
          ok: false,
          failure: { status: 503, kind: 'unavailable' },
        } as never);
      }
      return Promise.resolve({ ok: true, status: 200, body: answer(status) });
    });
    render(wrap(<SellerOrders initial={page([order()])} initialView="board" />));
    await waitFor(() => expect(screen.getAllByRole('link', { name: /^MP-/ })).toHaveLength(3));
    expect(column('shipped').textContent).toContain('not available right now');
    expect(screen.getAllByText(/not available right now/)).toHaveLength(1);
  });

  it('shows the empty state when the shop has no paid orders at any stage', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: page([]) });
    render(wrap(<SellerOrders initial={page([])} initialView="board" />));
    await waitFor(() => screen.getByRole('heading', { name: 'No paid orders yet' }));
  });
});

describe('OrderDetail answer strip, quantity and photo', () => {
  const MARKET = 'AU';
  const PRODUCT_ID = '0190a000-0000-7000-8000-0000000000f1';
  const IMAGE_ID = '0190a000-0000-7000-8000-0000000000f2';
  const mountWithPhoto = (initial: SellerOrderView) =>
    render(
      wrap(
        <OrderDetail
          initial={initial}
          marketId={MARKET}
          csrfToken="csrf"
          canMarkReady
          canDeliver
          canMarkUnavailable
        />,
      ),
    );

  it('colours the strip bar by the share of the order own window left, with text always shown', () => {
    const paidAt = new Date(Date.now() - 5 * 60_000).toISOString();
    mountWithPhoto(
      awaitingOrder({ paidAt, acceptBy: new Date(Date.now() + 25 * 60_000).toISOString() }),
    );
    expect(screen.getByTestId('accept-strip').getAttribute('data-band')).toBe('green');
    expect(screen.getByTestId('accept-deadline').textContent).toMatch(/Answer within/);
    cleanup();
    mountWithPhoto(
      awaitingOrder({
        paidAt: new Date(Date.now() - 50 * 60_000).toISOString(),
        acceptBy: new Date(Date.now() + 5 * 60_000).toISOString(),
      }),
    );
    expect(screen.getByTestId('accept-strip').getAttribute('data-band')).toBe('red');
  });

  it('shows a full red bar and Overdue once the deadline passed', () => {
    mountWithPhoto(awaitingOrder({ acceptBy: new Date(Date.now() - 60_000).toISOString() }));
    expect(screen.getByTestId('accept-strip').getAttribute('data-band')).toBe('red');
    expect(screen.getByTestId('accept-bar').getAttribute('style')).toContain('100%');
    expect(screen.getByTestId('accept-deadline').textContent).toBe('Overdue');
  });

  it('shows a quantity above one as a bold badge, and one as a plain number', () => {
    mountWithPhoto(
      order({
        lines: [
          line({ lineId: '0190a000-0000-7000-8000-0000000000c1', quantity: 3 }),
          line({ lineId: '0190a000-0000-7000-8000-0000000000c2', quantity: 1 }),
        ],
      }),
    );
    const badges = screen.getAllByTestId('qty-badge');
    expect(badges.length).toBeGreaterThan(0);
    expect(badges[0]?.textContent).toMatch(/×\s*3/);
    expect(badges.every((badge) => !/×\s*1$/.test(badge.textContent ?? ''))).toBe(true);
  });

  it('opens the medium photo in a modal that closes again; a line without a photo is not clickable', () => {
    mountWithPhoto(
      order({
        lines: [
          line({ productId: PRODUCT_ID, primaryImageId: IMAGE_ID }),
          line({
            lineId: '0190a000-0000-7000-8000-0000000000c2',
            productName: 'No photo',
            productId: PRODUCT_ID,
            primaryImageId: null,
          }),
        ],
      }),
    );
    const opens = screen.getAllByRole('button', { name: /View photo of/ });
    expect(opens).toHaveLength(1);
    fireEvent.click(opens[0] as HTMLElement);
    const img = screen.getAllByRole('img', { name: 'Aged Basmati Rice' })[0] as HTMLImageElement;
    expect(img.getAttribute('src')).toBe(
      `/api/catalog/public-images/${MARKET}/${PRODUCT_ID}/${IMAGE_ID}/medium`,
    );
    // Escape and the backdrop use the shared Dialog (its own specs); the Close button is the same path.
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('img', { name: 'Aged Basmati Rice' })).toBeNull();
  });
});

describe('OrderDetail step bar', () => {
  it('takes the current step from the last step with a time, even across a gap', () => {
    mountDetail(
      order({
        acceptedAt: '2026-10-14T09:00:00.000Z',
        shippedAt: null,
        deliveredAt: '2026-10-15T09:00:00.000Z',
      }),
    );
    const current = screen.getByTestId('order-steps').querySelector('[aria-current="step"]');
    expect(current?.textContent).toContain('Delivered');
  });

  it('shows Paid to Delivered with the current step marked and each time that happened', () => {
    mountDetail(order({ acceptedAt: '2026-10-14T09:00:00.000Z' }));
    const bar = screen.getByTestId('order-steps');
    const items = within(bar).getAllByRole('listitem');
    expect(items.map((item) => item.textContent?.replace(/\(.*?\)/, ''))).toHaveLength(5);
    expect(items[0]?.textContent).toContain('Paid');
    expect(items[4]?.textContent).toContain('Delivered');
    expect(bar.querySelectorAll('[aria-current="step"]')).toHaveLength(1);
  });

  it('marks the last step with a time as current', () => {
    mountDetail(
      order({
        acceptedAt: '2026-10-14T09:00:00.000Z',
        readyAt: '2026-10-14T10:00:00.000Z',
      }),
    );
    const current = screen.getByTestId('order-steps').querySelector('[aria-current="step"]');
    expect(current?.textContent).toContain('Ready');
  });

  it('has no Shipped step for a pickup order, and is hidden for a cancelled one', () => {
    mountDetail(order({ deliveryMethod: 'pickup' }));
    const bar = screen.getByTestId('order-steps');
    expect(within(bar).queryByText('Shipped')).toBeNull();
    expect(within(bar).getAllByRole('listitem')).toHaveLength(4);
    expect(within(bar).getByText('Collected')).toBeTruthy();
    cleanup();
    mountDetail(order({ cancelledAt: '2026-10-14T09:00:00.000Z', cancelKind: 'admin' }));
    expect(screen.queryByTestId('order-steps')).toBeNull();
  });
});
