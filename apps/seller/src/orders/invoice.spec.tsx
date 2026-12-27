// @vitest-environment jsdom
import type { Invoice, InvoiceNote } from '@mondapac/ui';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';
import { SellerInvoice } from './invoice.tsx';

// The shop's copy of an invoice (tax 3.1): the same figures, without the buyer's name.

afterEach(cleanup);
const aud = (amount: string) => ({ amount, currency: 'AUD' });
const invoice: Invoice = {
  invoiceId: 'i1',
  kind: 'tax-document',
  documentNumber: 'INV-000012',
  sellerOrderId: 's1',
  reference: 'MP-7K3D-9QXA-1',
  issuedOn: '2026-12-28',
  seller: { legalName: 'Al Noor Pty Ltd', storeName: 'Al Noor', taxNumber: null },
  buyer: { state: 'withheld', name: null },
  lines: [
    {
      position: 1,
      productName: 'Olive oil',
      variantLabel: null,
      quantity: 2,
      unitPrice: aud('3300'),
      discount: aud('1100'),
      tax: aud('500'),
      total: aud('5500'),
    },
  ],
  total: aud('5500'),
  tax: aud('500'),
  platformPaid: aud('0'),
  buyerPaid: aud('5500'),
  delivery: aud('0'),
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
  platformPaid: aud('0'),
  buyerRefunded: aud('3300'),
  delivery: aud('0'),
};

it('shows the invoice, says where the buyer’s name is, and prints', () => {
  const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
      <SellerInvoice invoice={invoice} />
    </NextIntlClientProvider>,
  );
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Tax invoice');
  expect(screen.getByText(/Only the buyer's own copy/)).toBeTruthy();
  expect(screen.getByRole('columnheader', { name: 'Discount' })).toBeTruthy();
  expect(screen.queryByText('Paid by Mondapac')).toBeNull();
  expect(screen.getByRole('link', { name: /Back to order/ }).getAttribute('href')).toBe(
    '/orders/s1',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Print or save as PDF' }));
  expect(print).toHaveBeenCalledTimes(1);
});

it('shows the note of a refund after the invoice, under a title of the page', () => {
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
      <SellerInvoice invoice={{ ...invoice, notes: [note] }} />
    </NextIntlClientProvider>,
  );
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Invoice and refunds');
  const [first, second] = screen.getAllByRole('article');
  expect(first!.textContent).toContain('Tax invoice');
  expect(second!.textContent).toContain('Adjustment note');
  expect(second!.textContent).toContain('lowers the total of invoice INV-000012 by $33.00');
  expect(second!.textContent).not.toContain('Part that Mondapac had paid');
});
