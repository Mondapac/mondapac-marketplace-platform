// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const refresh = vi.fn();
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

import { callApi } from '../api/client.ts';
import { DeliveryCheckButton, hasCheckableFlag } from './delivery-check-action.tsx';
import { order, part, wrap } from './orders-test-kit.tsx';

// "Mark as checked…" (Fulfilment phase 6): only on a part flagged carrier-unknown or cancel-unknown,
// only with ordering.order.delivery-check; a reason is required; one POST, then a refresh.

const call = vi.mocked(callApi);
const flagged = part({ deliveryAttention: 'carrier-unknown' });
const base = order({ status: 'confirmed', sellerOrders: [flagged] });

const show = (canCheck = true, over = flagged) =>
  render(
    wrap(<DeliveryCheckButton order={base} part={over} canCheck={canCheck} csrfToken="csrf" />),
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

describe('hasCheckableFlag', () => {
  it('is true only for the two flags the system could not settle', () => {
    expect(hasCheckableFlag(part({ deliveryAttention: 'carrier-unknown' }))).toBe(true);
    expect(hasCheckableFlag(part({ deliveryAttention: 'cancel-unknown' }))).toBe(true);
    expect(hasCheckableFlag(part({ deliveryAttention: 'no-carrier' }))).toBe(false);
    expect(hasCheckableFlag(part({ deliveryAttention: 'carrier-exception' }))).toBe(false);
    expect(hasCheckableFlag(part({ deliveryAttention: null }))).toBe(false);
  });
});

describe('DeliveryCheckButton', () => {
  it('shows nothing without the key or for another flag', () => {
    show(false);
    expect(screen.queryByRole('button')).toBeNull();
    cleanup();
    show(true, part({ deliveryAttention: 'no-carrier' }));
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('needs a reason, posts it with the CSRF token, then refreshes', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: {} });
    show();
    fireEvent.click(screen.getByRole('button', { name: /mark as checked/i }));
    const confirm = screen.getByRole('button', { name: 'Mark as checked' });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'handled-outside' } });
    fireEvent.click(confirm);
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(call).toHaveBeenCalledTimes(1);
    expect(call).toHaveBeenCalledWith(
      'POST',
      `ordering/admin/orders/${base.orderId}/seller-orders/${flagged.sellerOrderId}/delivery-check`,
      { reason: 'handled-outside' },
      'csrf',
    );
    expect(await screen.findByText(/marked as checked/i)).toBeTruthy();
  });

  it('keeps the confirmation after the refresh took the flag away', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: {} });
    const view = (over: typeof flagged) => (
      <DeliveryCheckButton order={base} part={over} canCheck csrfToken="csrf" />
    );
    const { rerender } = render(wrap(view(flagged)));
    fireEvent.click(screen.getByRole('button', { name: /mark as checked/i }));
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'false-alarm' } });
    fireEvent.click(screen.getByRole('button', { name: 'Mark as checked' }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    rerender(wrap(view({ ...flagged, deliveryAttention: null })));
    expect(screen.getByText(/marked as checked/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /mark as checked/i })).toBeNull();
  });

  it('offers "no booking" only when the courier is in doubt, warns, and says what comes next', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: {} });
    const view = (over: typeof flagged) => (
      <DeliveryCheckButton order={base} part={over} canCheck csrfToken="csrf" />
    );
    const { rerender } = render(wrap(view({ ...flagged, deliveryAttention: 'cancel-unknown' })));
    fireEvent.click(screen.getByRole('button', { name: /mark as checked/i }));
    expect(screen.queryByRole('option', { name: /has no booking/i })).toBeNull();
    rerender(wrap(view({ ...flagged, deliveryAttention: 'carrier-unknown' })));
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'not-booked' } });
    expect(screen.getByText(/two couriers may come/i)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Mark as checked' }));
    expect(await screen.findByText(/use Book another courier/i)).toBeTruthy();
    expect(call.mock.calls[0]![2]).toEqual({ reason: 'not-booked' });
  });

  it('names the courier to ask, and confirms for that try only', async () => {
    const open = (fleet: string, askedAt: string) => ({
      ok: false as const,
      failure: {
        status: 409,
        code: 'ordering.carrier-try-open',
        details: { openTry: { fleet, askedAt } },
      },
    });
    call
      .mockResolvedValueOnce(open('zoom2u', '2026-12-30T01:00:00Z'))
      .mockResolvedValueOnce(open('uber_direct', '2026-12-30T02:00:00Z'))
      .mockResolvedValue({ ok: true, status: 200, body: {} });
    show();
    fireEvent.click(screen.getByRole('button', { name: /mark as checked/i }));
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'not-booked' } });
    fireEvent.click(screen.getByRole('button', { name: 'Mark as checked' }));
    expect(await screen.findByText(/Zoom2u is the courier to ask/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Zoom2u has no booking' }));
    // Another try took its place meanwhile: the admin is asked about that one.
    expect(await screen.findByText(/sent again in the meantime: Uber/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Uber.* has no booking$/ }));
    expect(await screen.findByText(/use Book another courier/i)).toBeTruthy();
    expect(call.mock.calls.map((args) => args[2])).toEqual([
      { reason: 'not-booked' },
      { reason: 'not-booked', attempt: { fleet: 'zoom2u', askedAt: '2026-12-30T01:00:00Z' } },
      { reason: 'not-booked', attempt: { fleet: 'uber_direct', askedAt: '2026-12-30T02:00:00Z' } },
    ]);
  });

  it('explains a conflict and keeps the dialog open', async () => {
    call.mockResolvedValue({
      ok: false,
      failure: { status: 409, code: 'ordering.fulfilment-conflict' },
    });
    show();
    fireEvent.click(screen.getByRole('button', { name: /mark as checked/i }));
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'false-alarm' } });
    fireEvent.click(screen.getByRole('button', { name: 'Mark as checked' }));
    expect(await screen.findByText(/no flag to check any more/i)).toBeTruthy();
    expect(refresh).not.toHaveBeenCalled();
  });
});
