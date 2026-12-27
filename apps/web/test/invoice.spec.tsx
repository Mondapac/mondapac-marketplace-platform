// @vitest-environment jsdom
import type { Invoice, InvoiceNote } from '@mondapac/ui';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { OrderInvoices } from '../src/account/invoice.tsx';

// The buyer's invoices of one order (tax 3.1).

vi.mock('next/navigation', () => ({ usePathname: () => '/account/orders/o1/invoice' }));
afterEach(cleanup);

const aud = (amount: string) => ({ amount, currency: 'AUD' });
const taxInvoice: Invoice = {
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
  buyer: { state: 'named', name: 'Maryam Rahimi' },
  lines: [
    {
      position: 1,
      productName: 'Olive oil',
      variantLabel: null,
      quantity: 1,
      unitPrice: aud('3300'),
      discount: aud('0'),
      tax: aud('300'),
      total: aud('3300'),
    },
  ],
  total: aud('3300'),
  tax: aud('300'),
  platformPaid: aud('800'),
  buyerPaid: aud('2500'),
  delivery: aud('990'),
  notes: [],
};
const note: InvoiceNote = {
  noteId: 'n1',
  documentNumber: 'ADJ-000003',
  issuedOn: '2027-01-04',
  lines: [
    {
      position: 1,
      productName: 'Olive oil',
      variantLabel: null,
      quantity: 1,
      tax: aud('300'),
      total: aud('3300'),
    },
  ],
  total: aud('3300'),
  tax: aud('300'),
  platformPaid: aud('800'),
  buyerRefunded: aud('2500'),
  delivery: aud('990'),
};
const plain: Invoice = {
  ...taxInvoice,
  invoiceId: 'i2',
  kind: 'plain-document',
  buyer: { state: 'not-needed', name: null },
  lines: taxInvoice.lines.map((line) => ({ ...line, tax: null })),
  tax: null,
  platformPaid: aud('0'),
  buyerPaid: aud('3300'),
  delivery: aud('0'),
};
const show = (invoices: readonly Invoice[] | null) =>
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <OrderInvoices orderId="o1" reference="MP-7K3D-9QXA" invoices={invoices} />
    </NextIntlClientProvider>,
  );

describe('the invoices of an order', () => {
  it('shows the sale whole and what the buyer paid, and prints', () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    show([taxInvoice]);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain(
      'Invoice for order MP-7K3D-9QXA',
    );
    const paper = screen.getByRole('region', { name: 'Tax invoice INV-000012' });
    const sum = (label: string) => within(paper).getByText(label).nextElementSibling?.textContent;
    expect(sum('Total (including GST)')).toContain('33.00');
    expect(sum('GST in this total')).toContain('3.00');
    expect(sum('Paid by Mondapac')).toContain('8.00');
    expect(sum('You paid for these items')).toContain('25.00');
    expect(paper.textContent).toContain('Maryam Rahimi');
    expect(paper.textContent).toContain('ABN 51 824 753 556');
    fireEvent.click(screen.getByRole('button', { name: 'Print or save as PDF' }));
    expect(print).toHaveBeenCalledTimes(1);
  });

  it('keeps the invoice of an unregistered seller free of GST', () => {
    show([taxInvoice, plain]);
    expect(screen.getByText('Each seller has its own invoice.')).toBeTruthy();
    const paper = screen.getByRole('region', { name: 'Invoice INV-000012' });
    expect(paper.textContent).not.toMatch(/tax invoice/iu);
    expect(within(paper).queryByRole('columnheader', { name: 'GST' })).toBeNull();
    expect(paper.textContent).toContain('was not registered for GST');
  });

  it('puts the note of a refund after its invoice, with the GST that is given back', () => {
    show([{ ...taxInvoice, notes: [note] }]);
    expect(screen.getByText(/When items are refunded, you get a note/)).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Invoice and refunds');
    const [first, paper] = screen.getAllByRole('region');
    expect(first!.textContent).toContain('Tax invoice');
    expect(paper).toBe(screen.getByRole('region', { name: 'Adjustment note ADJ-000003' }));
    const sum = (label: string) => within(paper!).getByText(label).nextElementSibling?.textContent;
    expect(sum('For invoice')).toContain('INV-000012');
    expect(sum('Total (including GST)')).toContain('33.00');
    expect(sum('GST in this total')).toContain('3.00');
    expect(sum('Refunded to you for these items')).toContain('25.00');
    expect(paper!.textContent).toMatch(/9\.90 was also refunded for your delivery/u);
    expect(paper!.textContent).toContain('ABN 51 824 753 556');
  });

  it('calls the note of a plain invoice a refund note, without GST', () => {
    const free = {
      ...note,
      tax: null,
      platformPaid: aud('0'),
      lines: note.lines.map((line) => ({ ...line, tax: null })),
    };
    show([{ ...plain, notes: [free] }]);
    const paper = screen.getByRole('region', { name: 'Refund note ADJ-000003' });
    expect(within(paper).queryByRole('columnheader', { name: 'GST' })).toBeNull();
    expect(paper.textContent).not.toMatch(/adjustment|Mondapac had paid/iu);
  });

  it('says so when the invoices cannot be read', () => {
    show(null);
    expect(screen.getByRole('status').textContent).toContain(
      "can't show the invoices for this order",
    );
    expect(screen.queryByRole('button', { name: /Print/ })).toBeNull();
  });
});
