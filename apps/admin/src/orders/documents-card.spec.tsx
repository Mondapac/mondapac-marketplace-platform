// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { DocumentRow } from '../sales/invoices/invoices-types.ts';
import { DocumentsCard, type OrderDocuments } from './documents-card.tsx';
import { order, wrap } from './orders-test-kit.tsx';
import type { AdminOrderDetail, Refund } from './types.ts';

// The Documents card of the order page lists every document of the order with its date and
// status, in two Markets: a View and a Download PDF per order confirmation, a credit note per
// succeeded refund, and greyed rows for what is not issued yet.

afterEach(cleanup);

const ORDER = '0190a000-0000-7000-8000-000000000001';

const row = (currency: string, over: Partial<DocumentRow> = {}): DocumentRow => ({
  kind: 'order-confirmation',
  documentId: '0190a000-0000-7000-8000-0000000000b1',
  documentNumber: null,
  orderId: ORDER,
  sellerOrderId: '0190a000-0000-7000-8000-0000000000b1',
  reference: 'MP-7K3D-9QXA-1',
  sellerId: '0190a000-0000-7000-8000-0000000000a1',
  storeName: 'Halal Pantry',
  accountId: '0190a000-0000-7000-8000-0000000000e1',
  customer: null,
  issuedAt: '2026-10-13T01:05:00.000Z',
  total: { amount: '2500', currency },
  tax: { amount: '227', currency },
  shipping: { amount: '500', currency },
  refundId: null,
  refundReason: null,
  actions: ['view-order', 'download-order-document'],
  ...over,
});

const refund = (currency: string, over: Partial<Refund> = {}): Refund => ({
  refundId: '0190a000-0000-7000-8000-0000000000f1',
  sellerOrderId: '0190a000-0000-7000-8000-0000000000b1',
  state: 'pending',
  reason: 'damaged',
  lossBearer: 'seller',
  lossReasonCode: null,
  amount: { amount: '700', currency },
  tax: { amount: '64', currency },
  shipping: null,
  lines: [],
  requestedAt: '2026-10-14T01:00:00.000Z',
  settledAt: null,
  creditNoteId: null,
  ...over,
});

const show = (
  detail: AdminOrderDetail,
  documents: OrderDocuments | null,
  zone = 'Australia/Brisbane',
) => render(wrap(<DocumentsCard order={detail} documents={documents} zone={zone} />));

describe('documents card', () => {
  it('links the invoice that was issued for a seller, and announces none before', () => {
    const issued = row('AUD', { documentNumber: 'INV-000012' });
    const other = row('AUD', { documentId: 'b2', reference: 'MP-7K3D-9QXA-2' });
    show(order(), { confirmations: [issued, other], creditNotes: [] });
    const links = screen.getAllByRole('link', { name: /^View invoice/ });
    expect(
      links.map((link) => [link.getAttribute('aria-label'), link.getAttribute('href')]),
    ).toEqual([
      [
        'View invoice INV-000012 of MP-7K3D-9QXA-1',
        `/orders/${ORDER}/invoices#${issued.sellerOrderId}`,
      ],
    ]);
  });

  it.each([
    ['AUD', 'Australia/Brisbane', '13 Oct 2026, 11:05 am AEST', '$4.00'],
    ['NZD', 'Pacific/Auckland', '13 Oct 2026, 2:05 pm NZDT', 'NZD 4.00'],
  ])('lists each confirmation and credit note with date and status (%s)', (cur, zone, at, cash) => {
    show(
      order(),
      {
        confirmations: [
          row(cur, {
            documentId: '0190a000-0000-7000-8000-0000000000b2',
            reference: 'MP-7K3D-9QXA-2',
            storeName: 'Corner Butcher',
          }),
          row(cur),
        ],
        creditNotes: [
          row(cur, {
            kind: 'credit-note',
            documentId: '0190a000-0000-7000-8000-0000000000c9',
            total: { amount: '400', currency: cur },
            refundId: '0190a000-0000-7000-8000-0000000000f9',
            actions: ['view-order'],
          }),
        ],
      },
      zone,
    );
    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(3);
    // Seller orders in reference order, then the credit note.
    expect(items[0]!.textContent).toContain(`MP-7K3D-9QXA-1 · Halal Pantry · Issued ${at}`);
    expect(items[1]!.textContent).toContain('MP-7K3D-9QXA-2 · Corner Butcher');
    expect(within(items[0]!).getByText('Issued')).toBeTruthy();
    expect(
      within(items[0]!)
        .getByRole('link', { name: 'View order confirmation MP-7K3D-9QXA-1' })
        .getAttribute('href'),
    ).toBe(`/orders/${ORDER}/document`);
    expect(
      within(items[0]!)
        .getByRole('link', { name: 'Download order confirmation MP-7K3D-9QXA-1 as PDF' })
        .getAttribute('href'),
    ).toBe(`/orders/${ORDER}/document?print=1`);
    expect(items[2]!.textContent).toContain('Credit note');
    expect(items[2]!.textContent).toContain(`MP-7K3D-9QXA-1 · ${cash} · Issued ${at}`);
    expect(within(items[2]!).getByText('No printable copy yet.')).toBeTruthy();
    expect(within(items[2]!).queryByRole('link')).toBeNull();
  });

  it('greys the confirmation of an unpaid order and the credit note of a waiting refund', () => {
    show(
      order({
        status: 'pending-payment',
        confirmedAt: null,
        refunds: [refund('AUD'), refund('AUD', { refundId: 'x', state: 'failed' })],
      }),
      { confirmations: [], creditNotes: [] },
    );
    const items = screen.getAllByRole('listitem');
    // The failed refund issues nothing, so it has no row.
    expect(items).toHaveLength(2);
    expect(items[0]!.textContent).toContain('Issued when the order is paid.');
    expect(items[1]!.textContent).toContain('$7.00 · Issued when the refund goes through.');
    for (const item of items) {
      expect(within(item).getByText('Not issued')).toBeTruthy();
      expect(item.className).toContain('opacity-70');
      expect(within(item).queryByRole('link')).toBeNull();
    }
  });

  it('says a cancelled unpaid order has no confirmation', () => {
    show(order({ status: 'cancelled', confirmedAt: null }), { confirmations: [], creditNotes: [] });
    expect(screen.getByText('Not issued: the order was never paid.')).toBeTruthy();
  });

  it('says when the list did not load, and still offers the confirmation of a paid order', () => {
    show(order(), null);
    expect(screen.getByText(/document list didn't load/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Order confirmation' }).getAttribute('href')).toBe(
      `/orders/${ORDER}/document`,
    );
    cleanup();
    show(order({ status: 'pending-payment', confirmedAt: null }), null);
    expect(screen.queryByRole('link')).toBeNull();
  });
});
