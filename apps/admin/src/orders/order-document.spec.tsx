// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it } from 'vitest';
import messages from '../../messages/en.json';
import { OrderDocumentView, type OrderDocument } from './order-document.tsx';
import { part } from './orders-test-kit.tsx';
import type { OrderCustomer, SellerPart } from './types.ts';

// The printable order confirmation shows the discounts frozen at placement, in two Markets, and
// no discount row on an order without any; the buyer, the delivery and the paid time on the
// Market's clock; tax once; and never the order's GUID.

afterEach(cleanup);

const SELLER = '0190a000-0000-7000-8000-0000000000a1';

function documentOf(currency: string, off: { line: string; goods: string; delivery: string }) {
  const cash = (amount: string) => ({ amount, currency });
  return {
    kind: 'order-confirmation',
    documentNumber: null,
    orderId: '0190a000-0000-7000-8000-000000000001',
    reference: 'MP-7K3D-9QXA',
    paidAt: '2026-10-13T01:05:00.000Z',
    parts: [
      {
        sellerId: SELLER,
        lines: [
          {
            lineId: '0190a000-0000-7000-8000-0000000000b1',
            variantId: '0190a000-0000-7000-8000-0000000000d1',
            quantity: 2,
            unitPrice: cash('1000'),
            lineAmount: cash('2000'),
            discount: cash(off.line),
            taxInclusive: true,
            tax: cash('155'),
          },
        ],
        subtotal: cash('2000'),
        discount: cash(off.goods),
        shipping: cash('500'),
        shippingDiscount: cash(off.delivery),
        tax: cash('155'),
        total: cash('1700'),
      },
    ],
    total: cash('1700'),
    tax: cash('155'),
  } satisfies OrderDocument;
}

const show = (
  document: OrderDocument,
  more: {
    parts?: readonly SellerPart[];
    customer?: OrderCustomer | null;
    zone?: string;
    collectBy?: Record<string, string | null>;
  } = {},
) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="UTC">
      <OrderDocumentView
        document={document}
        parts={more.parts ?? []}
        customer={more.customer}
        zone={more.zone ?? 'Australia/Brisbane'}
        collectBy={more.collectBy}
      />
    </NextIntlClientProvider>,
  );

const BUYER = { displayName: 'Amina Rahman', email: 'amina@example.test' };
const pickup = (currency: string) =>
  part({
    sellerId: SELLER,
    storeName: 'Halal Pantry',
    deliveryMethod: 'pickup',
    shipping: { amount: '0', currency },
  });
const free = (currency: string): OrderDocument => {
  const base = documentOf(currency, { line: '0', goods: '0', delivery: '0' });
  return {
    ...base,
    parts: base.parts.map((each) => ({ ...each, shipping: { amount: '0', currency } })),
  };
};

describe('order document', () => {
  it.each([
    ['AUD', '$'],
    ['NZD', 'NZD '],
  ])('shows the line, goods and delivery discounts (%s)', (currency, sign) => {
    show(documentOf(currency, { line: '300', goods: '300', delivery: '500' }));
    expect(screen.getByText(`Discount −${sign}3.00`)).toBeTruthy();
    expect(screen.getByText(`−${sign}3.00`)).toBeTruthy();
    expect(screen.getByText('Delivery discount')).toBeTruthy();
    expect(screen.getByText(`−${sign}5.00`)).toBeTruthy();
  });

  it('shows no discount row on an order without discounts', () => {
    show(documentOf('AUD', { line: '0', goods: '0', delivery: '0' }));
    expect(screen.queryByText(/Discount/)).toBeNull();
    expect(screen.queryByText(/−/)).toBeNull();
  });

  it.each([
    ['AUD', 'Australia/Brisbane', '13 Oct 2026, 11:05 am AEST', '5 Dec 2026, 5:00 pm AEST'],
    ['NZD', 'Pacific/Auckland', '13 Oct 2026, 2:05 pm NZDT', '5 Dec 2026, 8:00 pm NZDT'],
  ])('names the buyer and a pickup on the Market clock (%s)', (currency, zone, paid, collect) => {
    show(free(currency), {
      parts: [pickup(currency)],
      customer: BUYER,
      zone,
      collectBy: { [pickup(currency).sellerOrderId]: '2026-12-05T07:00:00.000Z' },
    });
    expect(screen.getByRole('heading', { name: 'Buyer' })).toBeTruthy();
    expect(screen.getByText('Amina Rahman')).toBeTruthy();
    expect(screen.getByText('amina@example.test')).toBeTruthy();
    expect(screen.getByText(`Pickup · collect by ${collect}`)).toBeTruthy();
    expect(screen.getByText(`Paid ${paid}`)).toBeTruthy();
    expect(screen.getByText('Pickup – free')).toBeTruthy();
  });

  it('shows the tax once, in the grand total, and never the order GUID', () => {
    const document = documentOf('AUD', { line: '0', goods: '0', delivery: '0' });
    const { container } = show(document, { customer: BUYER });
    expect(screen.getAllByText(/^GST/)).toHaveLength(1);
    expect(screen.getByText('GST included')).toBeTruthy();
    expect(screen.queryByText('Tax')).toBeNull();
    expect(container.textContent).not.toContain(document.orderId);
  });

  it('puts Back to order, Print and Download PDF in one row', () => {
    show(documentOf('AUD', { line: '0', goods: '0', delivery: '0' }));
    const back = screen.getByRole('link', { name: 'Back to order' });
    expect(back.getAttribute('href')).toBe('/orders/0190a000-0000-7000-8000-000000000001');
    const row = back.parentElement!;
    expect(row.textContent).toContain('Print');
    expect(row.textContent).toContain('Download PDF');
  });

  it('says the buyer is hidden without the customer key, and leaves the block out unloaded', () => {
    show(documentOf('AUD', { line: '0', goods: '0', delivery: '0' }), { customer: null });
    expect(screen.getByText('Buyer details are hidden for your role.')).toBeTruthy();
    cleanup();
    show(documentOf('AUD', { line: '0', goods: '0', delivery: '0' }));
    expect(screen.queryByRole('heading', { name: 'Buyer' })).toBeNull();
  });

  it.each(['AUD', 'EUR'])('shows how an order with store credit was paid, in %s', (currency) => {
    const document = documentOf(currency, { line: '0', goods: '0', delivery: '0' });
    const cash = (amount: string) => ({ amount, currency });
    show({ ...document, payment: { storeCredit: cash('700'), card: cash('1000') } });
    const valueOf = (term: string) => screen.getByText(term).nextElementSibling?.textContent;
    expect(valueOf('Paid with store credit')).toContain('7.00');
    expect(valueOf('Paid by card')).toContain('10.00');
    cleanup();
    show({ ...document, payment: { storeCredit: cash('1700'), card: cash('0') } });
    expect(valueOf('Paid with store credit')).toContain('17.00');
    expect(screen.queryByText('Paid by card')).toBeNull();
    cleanup();
    show({ ...document, payment: { storeCredit: cash('0'), card: cash('1700') } });
    expect(screen.queryByText('Paid with store credit')).toBeNull();
    expect(screen.queryByText('Paid by card')).toBeNull();
  });
});
