// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const refresh = vi.fn();
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

import { callApi } from '../api/client.ts';
import { DeliveryRebookButton, canRebookPart } from './delivery-rebook-action.tsx';
import { order, part, wrap } from './orders-test-kit.tsx';

// "Book another courier…" (Fulfilment phase 6): only on a paid, open, carried part flagged
// no-carrier, carrier-exception or carrier-cancelled, only with ordering.order.delivery-rebook;
// one confirmation, then the POST; the answer stays after the refresh took the flag away.

const call = vi.mocked(callApi);
const flagged = part({ deliveryAttention: 'carrier-cancelled', fulfilment: 'to-ship' });
const base = order({ status: 'confirmed', sellerOrders: [flagged] });

const view = (over = flagged, canRebook = true) => (
  <DeliveryRebookButton order={base} part={over} canRebook={canRebook} csrfToken="csrf" />
);

beforeEach(() => {
  call.mockReset();
  refresh.mockReset();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('canRebookPart', () => {
  it('is true only for a paid, open, carried part with a flag that can be rebooked', () => {
    expect(canRebookPart(base, flagged)).toBe(true);
    expect(canRebookPart(base, { ...flagged, deliveryAttention: 'no-carrier' })).toBe(true);
    expect(canRebookPart(base, { ...flagged, deliveryAttention: 'carrier-exception' })).toBe(true);
    expect(canRebookPart(base, { ...flagged, deliveryAttention: 'carrier-unknown' })).toBe(false);
    expect(canRebookPart(base, { ...flagged, deliveryAttention: null })).toBe(false);
    expect(canRebookPart(base, { ...flagged, deliveryMethod: 'pickup' })).toBe(false);
    expect(canRebookPart(base, { ...flagged, fulfilment: 'delivered' })).toBe(false);
    expect(canRebookPart(base, { ...flagged, cancelledAt: '2026-12-04T01:00:00Z' })).toBe(false);
    expect(canRebookPart(order({ status: 'pending' }), flagged)).toBe(false);
  });
});

describe('DeliveryRebookButton', () => {
  it('shows nothing without the key or for a part with no rebookable flag', () => {
    render(wrap(view(flagged, false)));
    expect(screen.queryByRole('button')).toBeNull();
    cleanup();
    render(wrap(view({ ...flagged, deliveryAttention: 'carrier-unknown' })));
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('asks once, posts an empty body with the CSRF token, refreshes and keeps the answer', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: { outcome: 'booked' } });
    const { rerender } = render(wrap(view()));
    fireEvent.click(screen.getByRole('button', { name: /book another courier/i }));
    expect(call).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Book another courier' }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(call).toHaveBeenCalledTimes(1);
    expect(call).toHaveBeenCalledWith(
      'POST',
      `ordering/admin/orders/${base.orderId}/seller-orders/${flagged.sellerOrderId}/delivery-rebook`,
      {},
      'csrf',
    );
    rerender(wrap(view({ ...flagged, deliveryAttention: null })));
    expect(screen.getByText(/another courier has the delivery now/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /book another courier/i })).toBeNull();
  });

  it('says so when no other fleet could take it', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: { outcome: 'no-carrier' } });
    render(wrap(view()));
    fireEvent.click(screen.getByRole('button', { name: /book another courier/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Book another courier' }));
    expect(await screen.findByText(/no other fleet could take this delivery/i)).toBeTruthy();
  });

  it('explains a conflict and keeps the dialog open', async () => {
    call.mockResolvedValue({
      ok: false,
      failure: { status: 409, code: 'ordering.fulfilment-conflict' },
    });
    render(wrap(view()));
    fireEvent.click(screen.getByRole('button', { name: /book another courier/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Book another courier' }));
    expect(await screen.findByText(/can no longer be rebooked/i)).toBeTruthy();
    expect(refresh).not.toHaveBeenCalled();
  });
});
