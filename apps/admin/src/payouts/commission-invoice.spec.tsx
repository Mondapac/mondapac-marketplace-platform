// @vitest-environment jsdom
import type { CommissionInvoice } from '@mondapac/ui';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';
import { CommissionInvoiceView } from './commission-invoice.tsx';

// Mondapac's tax invoice for the commission of one payout, and the notes of later refunds (tax 3.5).

afterEach(cleanup);
const parties = {
  issuer: {
    legalName: 'Mondapac Pty Ltd',
    businessNumber: { scheme: 'abn', number: '51 824 753 556' },
  },
  recipient: { legalName: 'Al Noor Pty Ltd', businessNumber: null },
};
const note: CommissionInvoice['notes'][number] = {
  noteId: 'n1',
  documentNumber: 'CMA-7KQ4M-000003',
  issuedOn: '2027-01-04',
  orderReference: 'MP-7K3D-9QXA-1',
  parties,
  returned: { commission: '600', tax: '60', total: '660' },
};
const invoice: CommissionInvoice = {
  payoutId: '0190a000-0000-7000-8000-0000000000a1',
  documentNumber: 'COM-7KQ4M-000001',
  issuedOn: '2026-12-28',
  currency: 'AUD',
  parties,
  lines: [
    {
      kind: 'charge',
      basis: 'payout',
      commissionRateBps: 1500,
      taxRateBps: 1000,
      count: 12,
      base: '220000',
      commission: '33000',
      tax: '3300',
    },
    {
      kind: 'charge',
      basis: 'outside',
      commissionRateBps: null,
      taxRateBps: 1000,
      count: 1,
      base: '1000',
      commission: '110',
      tax: '11',
    },
    {
      kind: 'return',
      basis: 'earlier',
      commissionRateBps: 1500,
      taxRateBps: 1000,
      count: 2,
      base: '10000',
      commission: '1500',
      tax: '150',
    },
  ],
  total: { commission: '31610', tax: '3161', total: '34771' },
  notes: [],
  noteCount: 0,
};
const mount = (over: Partial<CommissionInvoice> = {}) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
      <CommissionInvoiceView invoice={{ ...invoice, ...over }} />
    </NextIntlClientProvider>,
  );

it('shows the commission and its GST as two rows, takes returns off, and prints', () => {
  const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
  mount();
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Tax invoice');
  expect(screen.getByText('COM-7KQ4M-000001')).toBeTruthy();
  expect(screen.getByText('000000A1')).toBeTruthy();
  expect(screen.getByText('Mondapac Pty Ltd')).toBeTruthy();
  expect(screen.getAllByText(/^ABN/)).toHaveLength(1);
  const rows = screen.getAllByRole('row').map((row) => row.textContent);
  expect(rows).toHaveLength(7);
  expect(rows[1]).toContain('Commission (15%)');
  expect(rows[1]).toContain('12 orders in this payout, $2,200.00 of goods');
  expect(rows[2]).toBe('GST on commission (10%)$33.00');
  expect(rows[3]).toContain('Commission (several rates)');
  expect(rows[3]).toContain('1 order that brought no payout');
  expect(rows[5]).toContain('Commission returned (15%)');
  expect(rows[5]).toContain('2 refunds of orders on earlier invoices');
  expect(rows[5]).toMatch(/−\$15\.00/);
  expect(screen.getByText('Total (including GST)').nextSibling!.textContent).toBe('$347.71');
  expect(screen.getByRole('link', { name: /Back to payout/ }).getAttribute('href')).toBe(
    `/payouts/${invoice.payoutId}`,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Print or save as PDF' }));
  expect(print).toHaveBeenCalledTimes(1);
});

it('shows each note on a sheet of its own, and says when there are more', () => {
  mount({ notes: [note], noteCount: 61 });
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
    'Invoice and adjustment notes',
  );
  expect(screen.getByText(/^This page shows the newest 1 of 61 adjustment notes\./)).toBeTruthy();
  const [, sheet] = screen.getAllByRole('article');
  expect(sheet!.textContent).toContain('Adjustment note');
  expect(sheet!.textContent).toContain('CMA-7KQ4M-000003');
  expect(sheet!.textContent).toContain('MP-7K3D-9QXA-1');
  expect(sheet!.textContent).toContain('lowers the total of that invoice by $6.60');
});

it('says so when the names were removed', () => {
  mount({ parties: null });
  expect(screen.getByText(/^The names on this document were removed/)).toBeTruthy();
  expect(screen.queryByText('Mondapac Pty Ltd')).toBeNull();
});

it('prints in the light theme and goes back to the dark one', () => {
  const root = document.documentElement;
  root.dataset['theme'] = 'dark';
  mount({ notes: [note], noteCount: 1 });
  fireEvent(window, new Event('beforeprint'));
  expect(root.dataset['theme']).toBe('light');
  fireEvent(window, new Event('afterprint'));
  expect(root.dataset['theme']).toBe('dark');
  delete root.dataset['theme'];
});

it('says so when the role may not see who the seller is', () => {
  mount({ parties: { ...parties, recipient: null } });
  expect(screen.getByText("Your role can't see the business details of sellers.")).toBeTruthy();
  expect(screen.getByText('Mondapac Pty Ltd')).toBeTruthy();
  expect(screen.queryByText('Al Noor Pty Ltd')).toBeNull();
});
