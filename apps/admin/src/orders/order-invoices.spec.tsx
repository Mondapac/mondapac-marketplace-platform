// @vitest-environment jsdom
import type { Invoice } from '@mondapac/ui';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { OrderInvoicesView } from './order-invoices.tsx';
import { wrap } from './orders-test-kit.tsx';

// The printable invoices of an order (tax 3.1): the tax adviser's example of a discount that Mondapac
// pays, a seller that was not registered, and the names that a role may not see. Two Markets.

afterEach(cleanup);

const invoice = (currency: string, over: Partial<Invoice> = {}): Invoice => {
  const money = (amount: string) => ({ amount, currency });
  return {
    invoiceId: 'i1',
    kind: 'tax-document',
    documentNumber: 'INV-000012',
    sellerOrderId: 's1',
    reference: 'MP-7K3D-9QXA-1',
    issuedOn: '2026-12-28',
    seller: {
      legalName: 'Al Noor Pty Ltd',
      storeName: 'Al Noor',
      taxNumber: { scheme: 'abn', number: '51 824 753 556' },
    },
    buyer: { state: 'not-needed', name: null },
    lines: [
      {
        position: 1,
        productName: 'Olive oil',
        variantLabel: '500 ml',
        quantity: 1,
        unitPrice: money('3300'),
        discount: money('0'),
        tax: money('300'),
        total: money('3300'),
      },
    ],
    total: money('3300'),
    tax: money('300'),
    platformPaid: money('800'),
    buyerPaid: money('2500'),
    delivery: money('990'),
    notes: [],
    ...over,
  };
};
const show = (...invoices: Invoice[]) =>
  render(wrap(<OrderInvoicesView orderId="o1" invoices={invoices} />));
const sum = (sheet: HTMLElement, label: string) =>
  within(sheet).getByText(label).nextElementSibling?.textContent;

describe('the invoices of an order', () => {
  it.each([
    ['AUD', '$'],
    ['NZD', 'NZD '],
  ])('shows GST of 3.00 on 33.00 when Mondapac pays 8.00 of it (%s)', (currency, sign) => {
    show(invoice(currency));
    const sheet = screen.getByRole('article', { name: 'Tax invoice INV-000012' });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Tax invoice');
    expect(sum(sheet, 'Invoice number')).toBe('INV-000012');
    expect(sum(sheet, 'Date of issue')).toBe('28 Dec 2026');
    expect(sum(sheet, 'Total (including GST)')?.replace(/\s/gu, ' ')).toBe(`${sign}33.00`);
    expect(sum(sheet, 'GST in this total')?.replace(/\s/gu, ' ')).toBe(`${sign}3.00`);
    expect(sum(sheet, 'Paid by Mondapac')?.replace(/\s/gu, ' ')).toContain(`${sign}8.00`);
    expect(sum(sheet, 'Paid by the buyer for these items')?.replace(/\s/gu, ' ')).toBe(
      `${sign}25.00`,
    );
    expect(sheet.textContent).toContain('ABN 51 824 753 556');
    expect(sheet.textContent).toMatch(/The delivery \(.*9\.90\) is supplied by Mondapac/u);
    expect(within(sheet).queryByText('Buyer')).toBeNull();
    expect(within(sheet).queryByRole('columnheader', { name: 'Discount' })).toBeNull();
  });

  it('never calls the invoice of a seller that was not registered a tax invoice', () => {
    const plain = invoice('AUD');
    show({
      ...plain,
      kind: 'plain-document',
      tax: null,
      platformPaid: { amount: '0', currency: 'AUD' },
      delivery: { amount: '0', currency: 'AUD' },
      lines: plain.lines.map((line) => ({ ...line, tax: null })),
    });
    const sheet = screen.getByRole('article', { name: 'Invoice INV-000012' });
    expect(sheet.textContent).not.toMatch(/tax invoice/iu);
    expect(within(sheet).queryByRole('columnheader', { name: 'GST' })).toBeNull();
    expect(within(sheet).queryByText('GST in this total')).toBeNull();
    expect(sheet.textContent).toContain('was not registered for GST');
    expect(sheet.textContent).not.toContain('is supplied by Mondapac');
  });

  it('puts the note of a refund after its own invoice', () => {
    const money = (amount: string) => ({ amount, currency: 'AUD' });
    const note = {
      noteId: 'n1',
      documentNumber: 'ADJ-000003',
      issuedOn: '2027-01-04',
      lines: [
        {
          position: 1,
          productName: 'Olive oil',
          variantLabel: '500 ml',
          quantity: 1,
          tax: money('300'),
          total: money('3300'),
        },
      ],
      total: money('3300'),
      tax: money('300'),
      platformPaid: money('800'),
      buyerRefunded: money('2500'),
      delivery: money('990'),
    };
    show(
      invoice('AUD', { notes: [note] }),
      invoice('AUD', { invoiceId: 'i2', sellerOrderId: 's2' }),
    );
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Invoices and refunds');
    const sheet = screen.getByRole('article', { name: 'Adjustment note ADJ-000003' });
    expect(screen.getAllByRole('article')[1]).toBe(sheet);
    expect(sum(sheet, 'For invoice')).toBe('INV-00001228 Dec 2026');
    expect(sum(sheet, 'Date of issue')).toBe('4 Jan 2027');
    expect(sheet.textContent).toContain('lowers the total of invoice INV-000012 by $33.00');
    expect(sum(sheet, 'Part that Mondapac had paid')).toBe('−$8.00');
    expect(sum(sheet, 'GST in this total')).toBe('$3.00');
    expect(sum(sheet, 'Refunded to the buyer for these items')).toBe('$25.00');
    expect(sheet.textContent).toMatch(/9\.90 was also refunded for the delivery/u);
  });

  it('shows only the store name to a role that may not see business details', () => {
    show(invoice('AUD', { seller: { legalName: null, storeName: 'Al Noor', taxNumber: null } }));
    const sheet = screen.getByRole('article');
    expect(sheet.textContent).toContain('Al Noor');
    expect(sheet.textContent).toContain("your role can't see them");
    expect(sheet.textContent).not.toMatch(/Pty Ltd|51 824/u);
  });

  it('names the buyer, or says that the name is hidden or removed', () => {
    show(
      invoice('AUD', { invoiceId: 'a', buyer: { state: 'named', name: 'Maryam Rahimi' } }),
      invoice('AUD', { invoiceId: 'b', buyer: { state: 'withheld', name: null } }),
      invoice('AUD', { invoiceId: 'c', seller: null, buyer: { state: 'removed', name: null } }),
    );
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Invoices');
    const [named, withheld, removed] = screen.getAllByRole('article');
    expect(named!.textContent).toContain('Maryam Rahimi');
    expect(withheld!.textContent).toContain('hidden for your role');
    expect(removed!.textContent).toContain('names on this document were removed');
    expect(removed!.textContent).toContain('INV-000012');
  });
});
