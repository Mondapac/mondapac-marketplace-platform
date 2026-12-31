// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { visibleNavItems } from '@mondapac/ui';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { adminNav } from '../nav.ts';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { PanelZoneProvider } from '../shared/panel-zone.tsx';
import { OrderDetail } from './order-detail.tsx';
import { money, order, part, DETAIL_PROPS, wrap } from './orders-test-kit.tsx';

afterEach(cleanup);

describe('order detail', () => {
  it('lists the refunds with their state and reason, and a refused one as not refunded', () => {
    const refund = {
      refundId: '0190a000-0000-7000-8000-0000000000f1',
      sellerOrderId: '0190a000-0000-7000-8000-0000000000b1',
      reason: 'damaged',
      lossBearer: 'seller',
      lossReasonCode: null,
      amount: money('1000'),
      tax: money('91'),
      shipping: null,
      lines: [
        {
          orderLineId: '0190a000-0000-7000-8000-0000000000b1',
          quantity: 1,
          amount: money('1000'),
          tax: money('91'),
        },
      ],
      requestedAt: '2026-10-14T01:00:00.000Z',
      settledAt: null,
      creditNoteId: null,
    };
    render(
      wrap(
        <OrderDetail
          {...DETAIL_PROPS}
          canViewCustomer={false}
          order={order({
            refundsEnabled: true,
            refunds: [
              { ...refund, state: 'failed' },
              {
                ...refund,
                refundId: '0190a000-0000-7000-8000-0000000000f2',
                state: 'pending',
                reason: 'item-unavailable',
              },
            ],
          })}
        />,
      ),
    );
    expect(screen.getByText('Refused by Stripe')).toBeTruthy();
    expect(screen.getByText('Waiting for Stripe')).toBeTruthy();
    expect(screen.getByText(/Not refunded/)).toBeTruthy();
    // The seller's own reason (row 40) has its own label, not "Other".
    expect(screen.getByText(/^Item unavailable ·/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Order confirmation' }).getAttribute('href')).toBe(
      '/orders/0190a000-0000-7000-8000-000000000001/document',
    );
  });

  it('links the order, each seller part and each refund to the Audit log, only with its key', () => {
    const REFUND = '0190a000-0000-7000-8000-0000000000f1';
    const cash = { amount: '700', currency: 'AUD' };
    const value = order({
      refunds: [
        {
          refundId: REFUND,
          sellerOrderId: order().sellerOrders[0]!.sellerOrderId,
          state: 'succeeded',
          reason: 'other',
          lossBearer: 'seller',
          lossReasonCode: null,
          amount: cash,
          tax: cash,
          shipping: null,
          lines: [],
          requestedAt: '2026-10-14T01:00:00.000Z',
          settledAt: null,
          creditNoteId: null,
        },
      ],
    });
    const show = (auditLog: boolean) =>
      render(
        wrap(
          <OrderDetail
            {...DETAIL_PROPS}
            canViewCustomer={false}
            order={value}
            auditLog={auditLog}
          />,
        ),
      );
    const links = () =>
      screen
        .getAllByRole('link')
        .map((link) => link.getAttribute('href'))
        .filter((href) => href?.startsWith('/security/activity'));
    show(false);
    expect(links()).toEqual([]);
    cleanup();
    show(true);
    expect(links()).toEqual(
      [value.orderId, value.sellerOrders[0]!.sellerOrderId, REFUND].map(
        (id) => `/security/activity?target=${id}`,
      ),
    );
  });

  it('shows the summary, the seller part, its lines and totals', () => {
    render(wrap(<OrderDetail {...DETAIL_PROPS} canViewCustomer={false} order={order()} />));
    expect(screen.getByRole('heading', { name: 'Order MP-7K3D-9QXA' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Back to orders' }).getAttribute('href')).toBe(
      '/orders',
    );
    expect(screen.getByText('Captured')).toBeTruthy();
    expect(screen.getByText('pi_123')).toBeTruthy();
    expect(screen.getByText('000000C1').getAttribute('title')).toContain('0000000000c1');
    expect(screen.getByRole('heading', { name: 'Seller 000000A1' })).toBeTruthy();
    expect(screen.queryByText('Customer email')).toBeNull();
    expect(screen.getByTestId('qty-badge').textContent).toContain('2');
    expect(screen.getByText(/\$10\.00/)).toBeTruthy();
    expect(screen.getByText(/Tax included/)).toBeTruthy();
    expect(screen.getByText('To ship')).toBeTruthy();
    expect(screen.getByText('$5.00')).toBeTruthy();
  });

  it('shows what store credit and the card paid, and what a refund gives back as credit', () => {
    const cash = (amount: string) => ({ amount, currency: 'AUD' });
    const refund = {
      refundId: '0190a000-0000-7000-8000-0000000000f1',
      sellerOrderId: part().sellerOrderId,
      state: 'pending',
      reason: 'damaged',
      lossBearer: 'seller',
      lossReasonCode: null,
      amount: cash('1000'),
      storeCredit: cash('321'),
      tax: cash('91'),
      shipping: null,
      lines: [],
      requestedAt: '2026-10-14T01:00:00.000Z',
      settledAt: null,
      creditNoteId: null,
    };
    render(
      wrap(
        <OrderDetail
          {...DETAIL_PROPS}
          canViewCustomer={false}
          order={order({
            storeCredit: cash('1234'),
            cardAmount: cash('766'),
            refundsEnabled: true,
            refunds: [refund],
          })}
        />,
      ),
    );
    expect(screen.getByText('Paid with store credit')).toBeTruthy();
    expect(screen.getByText('$12.34')).toBeTruthy();
    expect(screen.getByText('$7.66')).toBeTruthy();
    expect(screen.getByText(/\$3\.21 as store credit/)).toBeTruthy();
    // Its credit part does not wait for Stripe.
    expect(screen.getByText('Not finished yet')).toBeTruthy();
    expect(screen.queryByText('Waiting for Stripe')).toBeNull();
  });

  it('says that no card was used when store credit paid the whole order', () => {
    const cash = (amount: string) => ({ amount, currency: 'AUD' });
    render(
      wrap(
        <OrderDetail
          {...DETAIL_PROPS}
          canViewCustomer={false}
          order={order({
            paymentIntentId: null,
            storeCredit: cash('2000'),
            cardAmount: cash('0'),
          })}
        />,
      ),
    );
    expect(screen.getByText('None: no card was used')).toBeTruthy();
    expect(screen.queryByText('Paid by card')).toBeNull();
  });

  it('shows names for the customer, the shop and each line when present', () => {
    render(
      wrap(
        <OrderDetail
          {...DETAIL_PROPS}
          canViewCustomer={false}
          order={order({
            customer: { displayName: 'Amira Haddad', email: 'amira@example.com' },
            sellerOrders: [
              part({
                storeName: 'Al Noor Butchery',
                lines: [
                  {
                    ...part().lines[0]!,
                    productName: 'Lamb shoulder',
                    variantLabel: '1 kg',
                  },
                ],
              }),
            ],
          })}
        />,
      ),
    );
    expect(screen.getByText('Amira Haddad')).toBeTruthy();
    expect(screen.getByText('amira@example.com')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Al Noor Butchery' })).toBeTruthy();
    expect(screen.getByText('Lamb shoulder · 1 kg')).toBeTruthy();
    expect(screen.queryByText('0190a000-0000-7000-8000-0000000000a1')).toBeNull();
    expect(screen.queryByText('0190a000-0000-7000-8000-0000000000e1')).toBeNull();
    expect(screen.getByRole('link', { name: 'Al Noor Butchery' }).getAttribute('href')).toBe(
      '/sellers/0190a000-0000-7000-8000-0000000000a1',
    );
    // Without the customer-view key the name is plain text: no link to a page they cannot open.
    expect(screen.queryByRole('link', { name: 'Amira Haddad' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Copy customer ID' })).toBeNull();
    expect(screen.queryByText(order().accountId)).toBeNull();
    expect(screen.getByRole('button', { name: 'Copy seller ID' })).toBeTruthy();
  });

  it('links the customer name to the customer page when the admin may view customers', () => {
    render(
      wrap(
        <OrderDetail
          {...DETAIL_PROPS}
          canViewCustomer
          order={order({ customer: { displayName: 'Amira Haddad', email: 'amira@example.com' } })}
        />,
      ),
    );
    expect(screen.getByRole('link', { name: 'Amira Haddad' }).getAttribute('href')).toBe(
      `/customers/${order().accountId}`,
    );
    expect(screen.queryByText(order().accountId)).toBeNull();
    expect(screen.getByRole('button', { name: 'Copy customer ID' })).toBeTruthy();
  });

  it('shows a null customer name as not set, and a null variant label as the product only', () => {
    render(
      wrap(
        <OrderDetail
          {...DETAIL_PROPS}
          canViewCustomer={false}
          order={order({
            customer: { displayName: null, email: 'a@example.com' },
            sellerOrders: [
              part({
                lines: [{ ...part().lines[0]!, productName: 'Dates', variantLabel: null }],
              }),
            ],
          })}
        />,
      ),
    );
    expect(screen.getByText('Dates')).toBeTruthy();
    expect(screen.getByText('Customer name').nextElementSibling?.textContent).toBe('Not set');
  });

  it('shows the product photo of a line through the admin relay, or the tile without one', () => {
    const productId = '0192b3c4-d5e6-7f80-91a2-b3c4d5e6f708';
    const imageId = '0192b3c4-d5e6-7f80-91a2-b3c4d5e6f709';
    const base = part().lines[0]!;
    const { container } = render(
      wrap(
        <OrderDetail
          {...DETAIL_PROPS}
          canViewCustomer
          order={order({
            sellerOrders: [
              part({
                lines: [
                  { ...base, lineId: 'p1', productId, primaryImageId: imageId },
                  { ...base, lineId: 'p2', productId, primaryImageId: null },
                ],
              }),
            ],
          })}
        />,
      ),
    );
    const photos = container.querySelectorAll('li img');
    expect(photos).toHaveLength(1);
    expect(photos[0]?.getAttribute('src')).toBe(
      `/api/catalog/admin/products/${productId}/images/${imageId}/thumb`,
    );
  });

  it('shows carrier, tracking and times once shipped, and the cancel reason when cancelled', () => {
    render(
      wrap(
        <OrderDetail
          {...DETAIL_PROPS}
          canViewCustomer={false}
          order={order({
            status: 'cancelled',
            cancelReason: 'payment-failed',
            cancelledAt: '2026-10-13T02:00:00.000Z',
            paymentState: 'voided',
            sellerOrders: [
              part({
                fulfilment: 'delivered',
                carrier: 'Australia Post',
                trackingRef: 'AP123',
                shippedAt: '2026-10-14T01:00:00.000Z',
                deliveredAt: '2026-10-15T01:00:00.000Z',
              }),
            ],
          })}
        />,
      ),
    );
    expect(screen.getByText(/This order was cancelled: Payment failed\./)).toBeTruthy();
    expect(screen.getByText('Australia Post')).toBeTruthy();
    expect(screen.getByText('AP123')).toBeTruthy();
    expect(screen.getAllByText('Delivered')).toHaveLength(1);
    expect(screen.getByText('Voided')).toBeTruthy();
  });
});

describe('order detail layout', () => {
  it('shows the fulfilment steps, the delivery method and the activity from recorded times', () => {
    render(
      wrap(
        <OrderDetail
          {...DETAIL_PROPS}
          canViewCustomer={false}
          order={order({
            sellerOrders: [
              part({
                storeName: 'Al Noor Butchery',
                fulfilment: 'shipped',
                deliveryMethod: 'same_day',
                readyAt: '2026-10-13T02:00:00.000Z',
                shippedAt: '2026-10-13T03:00:00.000Z',
              }),
            ],
          })}
        />,
      ),
    );
    const steps = screen.getByRole('list', { name: 'Order progress' });
    expect(within(steps).getAllByRole('listitem')).toHaveLength(5);
    // Paid, Ready and Shipped have a time; Shipped is the current step.
    expect(within(steps).getAllByText(/Oct/)).toHaveLength(3);
    expect(steps.querySelector('[aria-current="step"]')?.textContent).toContain('Shipped');
    expect(screen.getByText('Same-day delivery')).toBeTruthy();
    const activity = screen.getByRole('heading', { name: 'Activity' }).parentElement!;
    const items = within(activity).getAllByRole('listitem');
    expect(items.map((item) => item.firstElementChild?.textContent)).toEqual([
      'Order placed',
      'Payment confirmed',
      'Al Noor Butchery marked ready',
      'Al Noor Butchery shipped',
    ]);
  });

  it('shows a delivery problem the platform must look at', () => {
    render(
      wrap(
        <OrderDetail
          {...DETAIL_PROPS}
          canViewCustomer={false}
          order={order({ sellerOrders: [part({ deliveryAttention: 'carrier-unknown' })] })}
        />,
      ),
    );
    expect(screen.getByText(/Delivery needs a look/)).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('gives a pickup part its own steps and activity wording, with no shipping', () => {
    render(
      wrap(
        <OrderDetail
          {...DETAIL_PROPS}
          canViewCustomer={false}
          order={order({
            sellerOrders: [
              part({
                storeName: 'Al Noor Butchery',
                fulfilment: 'delivered',
                deliveryMethod: 'pickup',
                readyAt: '2026-10-13T02:00:00.000Z',
                deliveredAt: '2026-10-13T03:00:00.000Z',
              }),
            ],
          })}
        />,
      ),
    );
    const steps = screen.getByRole('list', { name: 'Order progress' });
    expect(
      within(steps)
        .getAllByRole('listitem')
        .map((li) => li.querySelector('p')?.firstChild?.textContent),
    ).toEqual(['Paid', 'Accepted', 'Ready', 'Collected']);
    expect(within(steps).queryByText('Shipped')).toBeNull();
    expect(screen.getByText('Al Noor Butchery handed over for pickup')).toBeTruthy();
    expect(screen.getByText('Al Noor Butchery marked ready for pickup')).toBeTruthy();
  });

  it('shows a paid order an admin cancelled as Cancelled, with its reason and no steps', () => {
    const at = '2026-10-13T03:00:00.000Z';
    render(
      wrap(
        <OrderDetail
          {...DETAIL_PROPS}
          canViewCustomer={false}
          order={order({
            cancelReason: 'admin-cancelled',
            cancelledAt: at,
            sellerOrders: [part({ cancelledAt: at })],
          })}
        />,
      ),
    );
    expect(screen.getAllByText('Cancelled', { selector: 'span' }).length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText('Confirmed', { selector: 'span' })).toBeNull();
    expect(
      screen.getByText(
        'This order was cancelled: An admin cancelled it and refunded the customer.',
      ),
    ).toBeTruthy();
    expect(screen.queryByRole('list', { name: 'Order progress' })).toBeNull();
  });

  it.each([
    ['customer-cancelled', 'The customer cancelled it'],
    ['seller-rejected', 'The seller couldn’t fill it'],
    ['acceptance-expired', 'The seller didn’t answer in time'],
    ['not-ready-in-time', 'It wasn’t ready in time'],
    ['not-collected', 'It wasn’t collected in time'],
    ['cancelled-in-parts', 'Its parts were cancelled for different reasons'],
  ])('says why a paid order was cancelled: %s', (cancelReason, words) => {
    const at = '2026-10-13T03:00:00.000Z';
    render(
      wrap(
        <OrderDetail
          {...DETAIL_PROPS}
          canViewCustomer={false}
          order={order({
            cancelReason,
            cancelledAt: at,
            sellerOrders: [part({ cancelledAt: at })],
          })}
        />,
      ),
    );
    expect(screen.getByText(`This order was cancelled: ${words}.`)).toBeTruthy();
  });

  it('writes the times on the clock of the panel', () => {
    render(
      wrap(
        <PanelZoneProvider zone="Australia/Brisbane">
          <OrderDetail
            {...DETAIL_PROPS}
            canViewCustomer={false}
            order={order({ cancelledAt: '2026-10-13T03:00:00.000Z' })}
          />
        </PanelZoneProvider>,
      ),
    );
    expect(screen.getAllByText(/13 Oct 2026, 1:00\s?pm AEST/i).length).toBeGreaterThan(0);
    expect(screen.queryByText(/UTC/)).toBeNull();
  });

  it('shows no steps before payment or after a cancel', () => {
    render(
      wrap(
        <OrderDetail
          {...DETAIL_PROPS}
          canViewCustomer={false}
          order={order({ status: 'cancelled', cancelReason: 'expired', confirmedAt: null })}
        />,
      ),
    );
    expect(screen.queryByRole('list', { name: 'Order progress' })).toBeNull();
  });

  it('shows the customer window with an en dash, and a step reached without a time', () => {
    render(
      wrap(
        <OrderDetail
          {...DETAIL_PROPS}
          canViewCustomer={false}
          order={order({
            sellerOrders: [
              part({
                fulfilment: 'delivered',
                deliveryWindowStart: '2026-10-13T05:00:00.000Z',
                deliveryWindowEnd: '2026-10-13T07:00:00.000Z',
              }),
            ],
          })}
        />,
      ),
    );
    expect(screen.getByText(/ \u2013 /)).toBeTruthy();
    expect(
      within(screen.getByRole('list', { name: 'Order progress' }))
        .getAllByRole('listitem')
        .filter((li) => li.querySelector('.sr-only')?.textContent === ' (done)'),
    ).toHaveLength(4);
  });

  it('keeps both ends of the customer window whole on a right-to-left page', () => {
    const deliveryWindowStart = '2026-10-13T05:00:00.000Z';
    const deliveryWindowEnd = '2026-10-13T07:00:00.000Z';
    render(
      wrap(
        <OrderDetail
          {...DETAIL_PROPS}
          canViewCustomer={false}
          order={order({ sellerOrders: [part({ deliveryWindowStart, deliveryWindowEnd })] })}
        />,
        'fa-AU',
      ),
    );
    expect(screen.getByText(/^\u2068.+\u2069 \u2013 \u2068.+\u2069$/u)).toBeTruthy();
  });

  it('shows Not recorded for an unknown delivery method', () => {
    render(
      wrap(
        <OrderDetail
          {...DETAIL_PROPS}
          canViewCustomer={false}
          order={order({ sellerOrders: [part({ deliveryMethod: 'drone' })] })}
        />,
      ),
    );
    expect(screen.getByText('Not recorded')).toBeTruthy();
  });

  it('tells a failed customer lookup from hidden details', () => {
    const { unmount } = render(
      wrap(<OrderDetail {...DETAIL_PROPS} canViewCustomer={true} order={order()} />),
    );
    expect(screen.getByText(/couldn't be loaded/)).toBeTruthy();
    expect(screen.queryByText(/hidden for your role/)).toBeNull();
    unmount();
    render(wrap(<OrderDetail {...DETAIL_PROPS} canViewCustomer={false} order={order()} />));
    expect(screen.getByText(/hidden for your role/)).toBeTruthy();
    expect(screen.queryByText(/couldn't be loaded/)).toBeNull();
  });

  it('says so when copying fails', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn().mockRejectedValue(new Error('no')) },
      configurable: true,
    });
    render(wrap(<OrderDetail {...DETAIL_PROPS} canViewCustomer={false} order={order()} />));
    fireEvent.click(screen.getByRole('button', { name: 'Copy order ID' }));
    await waitFor(() => expect(screen.getByText(/Couldn't copy/)).toBeTruthy());
  });

  it('says when the customer details are hidden, and copies the order id', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(wrap(<OrderDetail {...DETAIL_PROPS} canViewCustomer={false} order={order()} />));
    expect(screen.getByText(/hidden for your role/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Copy order ID' }));
    await waitFor(() => expect(screen.getByText('Copied')).toBeTruthy());
    expect(writeText).toHaveBeenCalledWith('0190a000-0000-7000-8000-000000000001');
  });
});

describe('order tax', () => {
  it('shows the tax of the order, of each seller and of each line, and the rate version', () => {
    render(wrap(<OrderDetail {...DETAIL_PROPS} canViewCustomer={false} order={order()} />));
    expect(screen.getByText('Tax')).toBeTruthy();
    expect(screen.getByText('Market default')).toBeTruthy();
    expect(screen.getByText('Tax in prices')).toBeTruthy();
    expect(screen.getAllByText('$1.82')).toHaveLength(2);
    expect(screen.getByText(/Tax 10%: \$1\.82/)).toBeTruthy();
  });

  it('shows a version set by an admin, with its id only behind a copy button, and labels tax added on top of the prices', () => {
    const exclusive = part({
      lines: part().lines.map((line) => ({ ...line, taxInclusive: false, tax: money('200') })),
      tax: money('200'),
    });
    render(
      wrap(
        <OrderDetail
          {...DETAIL_PROPS}
          canViewCustomer={false}
          order={order({
            tax: money('200'),
            taxStrategyId: '0190a000-0000-7000-8000-0000000000f1',
            sellerOrders: [exclusive],
          })}
        />,
      ),
    );
    expect(screen.queryByText('Market default')).toBeNull();
    expect(screen.queryByText('0190a000-0000-7000-8000-0000000000f1')).toBeNull();
    expect(screen.getByText('Set by an admin')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Copy the ID of the tax rate version' }),
    ).toBeTruthy();
    expect(screen.getByText('Tax added')).toBeTruthy();
    expect(screen.queryByText(/Tax included/)).toBeNull();
  });

  it('says the tax was not recorded on an older order, never zero', () => {
    const old = part({
      lines: part().lines.map((line) => ({ ...line, taxRateBps: null, tax: null })),
      tax: null,
    });
    render(
      wrap(
        <OrderDetail
          {...DETAIL_PROPS}
          canViewCustomer={false}
          order={order({ tax: null, sellerOrders: [old] })}
        />,
      ),
    );
    expect(screen.getAllByText('Not recorded')).toHaveLength(2);
    expect(screen.queryByText('Market default')).toBeNull();
    expect(screen.queryByText(/Tax 10%/)).toBeNull();
  });
});

describe('orders nav', () => {
  it('shows the entry only with the view key', () => {
    const ids = (keys: string[]) => visibleNavItems(adminNav, new Set(keys)).map((item) => item.id);
    expect(ids([])).not.toContain('orders');
    expect(ids(['ordering.order.view'])).toContain('orders');
  });
});

describe('order discounts (promotions T2)', () => {
  it.each([
    ['AUD', '$'],
    ['NZD', 'NZD '],
  ])(
    'shows the discounts of a line and a seller part only when there are any (%s)',
    (currency, sign) => {
      const cash = (amount: string) => ({ amount, currency });
      const discounted = part({
        subtotal: cash('2000'),
        shipping: cash('500'),
        shippingGross: cash('0'),
        discount: cash('300'),
        shippingDiscount: cash('500'),
        tax: cash('155'),
        total: cash('1700'),
        lines: part().lines.map((line) => ({
          ...line,
          unitPrice: cash('1000'),
          lineAmount: cash('2000'),
          discount: cash('300'),
          tax: cash('155'),
        })),
      });
      render(
        wrap(
          <OrderDetail
            {...DETAIL_PROPS}
            canViewCustomer={false}
            order={order({ total: cash('1700'), tax: cash('155'), sellerOrders: [discounted] })}
          />,
        ),
      );
      expect(screen.getByText((text) => text.includes(`Discount: ${sign}3.00`))).toBeTruthy();
      expect(screen.getByText('Discount')).toBeTruthy();
      expect(screen.getByText(`−${sign}3.00`)).toBeTruthy();
      expect(screen.getByText('Delivery discount')).toBeTruthy();
      expect(screen.getByText(`−${sign}5.00`)).toBeTruthy();
      cleanup();
      render(wrap(<OrderDetail {...DETAIL_PROPS} canViewCustomer={false} order={order()} />));
      expect(screen.queryByText(/Discount/)).toBeNull();
      expect(screen.queryByText('Delivery discount')).toBeNull();
    },
  );

  it('names the discount-changed cancel reason', () => {
    render(
      wrap(
        <OrderDetail
          {...DETAIL_PROPS}
          canViewCustomer={false}
          order={order({
            status: 'cancelled',
            cancelReason: 'discount-changed',
            cancelledAt: '2026-10-13T02:00:00.000Z',
            confirmedAt: null,
            paymentState: 'none',
          })}
        />,
      ),
    );
    expect(
      screen.getByText(/This order was cancelled: A discount no longer applied\./),
    ).toBeTruthy();
  });
});

describe('order detail photo zoom', () => {
  beforeEach(() => {
    // jsdom has no modal dialogs: open and close the element as the browser would.
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
      this.removeAttribute('open');
    };
  });

  it('opens the large photo of a line in a modal that closes again', () => {
    const ids = {
      productId: '0190a000-0000-7000-8000-0000000000d1',
      primaryImageId: '0190a000-0000-7000-8000-0000000000f1',
    };
    render(
      wrap(
        <OrderDetail
          {...DETAIL_PROPS}
          canViewCustomer={false}
          order={order({
            sellerOrders: [part({ lines: [{ ...part().lines[0]!, ...ids }] })],
          })}
        />,
      ),
    );
    const open = screen.getByRole('button', { name: /View photo of/ });
    fireEvent.click(open);
    const big = screen
      .getAllByRole('img')
      .find((img) => img.getAttribute('src')?.endsWith('/large'));
    expect(big?.getAttribute('src')).toBe(
      `/api/catalog/admin/products/${ids.productId}/images/${ids.primaryImageId}/large`,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(
      screen.queryAllByRole('img').some((img) => img.getAttribute('src')?.endsWith('/large')),
    ).toBe(false);
  });

  it('leaves a line without a photo unclickable', () => {
    render(wrap(<OrderDetail {...DETAIL_PROPS} canViewCustomer={false} order={order()} />));
    expect(screen.queryByRole('button', { name: /View photo of/ })).toBeNull();
  });
});

describe('order detail step times', () => {
  it('lights a delivered part with no delivery time but shows no made-up time under it', () => {
    render(
      wrap(
        <OrderDetail
          {...DETAIL_PROPS}
          canViewCustomer={false}
          order={order({ sellerOrders: [part({ fulfilment: 'delivered' })] })}
        />,
      ),
    );
    const steps = screen.getByRole('list', { name: 'Order progress' });
    const delivered = within(steps)
      .getAllByRole('listitem')
      .find((li) => li.textContent?.startsWith('Delivered'))!;
    expect(delivered.querySelector('.sr-only')?.textContent).toBe(' (done)');
    expect(delivered.textContent).not.toMatch(/Oct|UTC/);
  });

  it('labels a recorded time as UTC', () => {
    render(
      wrap(
        <OrderDetail
          {...DETAIL_PROPS}
          canViewCustomer={false}
          order={order({ sellerOrders: [part({ readyAt: '2026-10-13T02:00:00.000Z' })] })}
        />,
      ),
    );
    expect(
      within(screen.getByRole('list', { name: 'Order progress' })).getAllByText(/UTC/).length,
    ).toBeGreaterThan(0);
  });

  it('shows a quantity above one as one badge, not a badge plus "x"', () => {
    render(wrap(<OrderDetail {...DETAIL_PROPS} canViewCustomer={false} order={order()} />));
    const badge = screen.getByTestId('qty-badge');
    expect(badge.parentElement?.textContent).toMatch(/×\u00a02 \$10\.00 each/);
    expect(badge.parentElement?.textContent).not.toMatch(/ x /);
  });
});
