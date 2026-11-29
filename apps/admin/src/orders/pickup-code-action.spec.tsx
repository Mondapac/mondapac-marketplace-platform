// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const refresh = vi.fn();
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

import { callApi } from '../api/client.ts';
import { order, part, wrap } from './orders-test-kit.tsx';
import { PickupCodeButton, hasLivePickupCode } from './pickup-code-action.tsx';

// "Issue a new pickup code…" (BUG-016, test G-41): only on a ready, uncollected pickup part, only
// with ordering.order.pickup-code-reissue; one confirmation, then the POST; the code is never shown.

const call = vi.mocked(callApi);
const ready = part({ deliveryMethod: 'pickup', readyAt: '2026-11-29T01:00:00Z' });
const base = order({ status: 'confirmed', sellerOrders: [ready] });

const show = (canReissue = true, over = ready) =>
  render(
    wrap(<PickupCodeButton order={base} part={over} canReissue={canReissue} csrfToken="csrf" />),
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

describe('hasLivePickupCode', () => {
  it('is true only for a ready, uncollected, uncancelled pickup part of a paid order', () => {
    expect(hasLivePickupCode(base, ready)).toBe(true);
    expect(hasLivePickupCode(base, part({ deliveryMethod: 'pickup' }))).toBe(false);
    expect(hasLivePickupCode(base, { ...ready, deliveryMethod: 'scheduled' })).toBe(false);
    expect(hasLivePickupCode(base, { ...ready, fulfilment: 'delivered' })).toBe(false);
    expect(hasLivePickupCode(base, { ...ready, cancelledAt: '2026-11-29T02:00:00Z' })).toBe(false);
    expect(hasLivePickupCode(order({ status: 'pending' }), ready)).toBe(false);
  });
});

describe('PickupCodeButton', () => {
  it('shows nothing without the key or for a part with no live code', () => {
    show(false);
    expect(screen.queryByRole('button')).toBeNull();
    cleanup();
    show(true, part({ deliveryMethod: 'pickup' }));
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('asks once, posts an empty body with the CSRF token, then refreshes the page', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: { sellerOrderId: ready.sellerOrderId } });
    show();
    fireEvent.click(screen.getByRole('button', { name: /issue a new pickup code/i }));
    expect(call).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Issue new code' }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(call).toHaveBeenCalledTimes(1);
    expect(call).toHaveBeenCalledWith(
      'POST',
      `ordering/admin/orders/${base.orderId}/seller-orders/${ready.sellerOrderId}/pickup-code/reissue`,
      {},
      'csrf',
    );
    expect(await screen.findByText(/new pickup code was issued/i)).toBeTruthy();
  });

  it('explains a conflict and keeps the dialog open', async () => {
    call.mockResolvedValue({
      ok: false,
      failure: { status: 409, code: 'ordering.fulfilment-conflict' },
    });
    show();
    fireEvent.click(screen.getByRole('button', { name: /issue a new pickup code/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Issue new code' }));
    expect(await screen.findByText(/no longer waiting for pickup/i)).toBeTruthy();
    expect(refresh).not.toHaveBeenCalled();
  });
});
