// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { useLayoutEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { viewCart, type Cart } from '../src/cart/cart.ts';
import type { ApiResult, OrderOutcome, OrderReferences } from '../src/account/customer-api.ts';
import {
  Confirmation,
  OUTCOME_READ_DELAYS_MS,
  useConfirmationState,
  useLateReferences,
} from '../src/checkout/payment-result.tsx';
import { StoreProvider, useStore } from '../src/shell/store-context.tsx';
import { SAMPLE_CART_SOURCE, SAMPLE_CHECKOUT } from '../src/storefront/sample-cart.ts';

// BUG-044: the card holding the money is not the order being paid. Only Stripe's signed event
// confirms the order, so the confirmation page never says "paid" or "a confirmation was sent"
// before the API says the order is confirmed.

vi.mock('next/navigation', () => ({
  usePathname: () => '/checkout/confirmation',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

const ORDER = '0b6f2a4e-8c1d-4f3a-9b2e-5d7c6a1f0e93';
const REFERENCE = 'MP-7K3D-9QXA';

function line(id: string, quantity: number): Cart {
  const item = SAMPLE_CART_SOURCE.items[id]!;
  return { [id]: { quantity, unitPrice: item.price, limit: 12 } };
}

function Placed({
  orderId,
  reference = REFERENCE,
}: {
  readonly orderId: string | null;
  readonly reference?: string | null;
}) {
  const { setCustomer, setPlacedOrder } = useStore();
  useLayoutEffect(() => {
    setCustomer(SAMPLE_CHECKOUT.customer);
    const view = viewCart({ ...line('brisket', 1), ...line('sourdough', 1) }, SAMPLE_CART_SOURCE)!;
    setPlacedOrder({
      reference,
      parts: {},
      orderId,
      view,
      address: 'Home',
      discountCode: null,
      notes: {},
      credit: null,
    });
  }, [orderId, reference, setCustomer, setPlacedOrder]);
  return null;
}

function renderConfirmation(orderId: string | null, reference: string | null = REFERENCE) {
  return render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <StoreProvider cartSource={SAMPLE_CART_SOURCE} initialCart={{}}>
        <Placed orderId={orderId} reference={reference} />
        <Confirmation />
      </StoreProvider>
    </NextIntlClientProvider>,
  );
}

/** The API's answers to `GET orders/:id`, one per read; the last one repeats. */
function answering(...statuses: (string | number)[]) {
  const fetch = vi.fn((url: string) => {
    const next = statuses.length > 1 ? statuses.shift()! : statuses[0]!;
    if (typeof next === 'number')
      return Promise.resolve(new Response(JSON.stringify({ code: 'x' }), { status: next }));
    expect(url).toBe(`/api/orders/${ORDER}`);
    return Promise.resolve(
      new Response(JSON.stringify({ orderId: ORDER, status: next }), { status: 200 }),
    );
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

const paidWords = () => screen.queryByText(/ paid\b|confirmation was sent/u);

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe('confirmation page of a card payment (BUG-044)', () => {
  it('says the payment is being confirmed until Stripe confirms the order, then that it is paid', async () => {
    const fetch = answering('pending-payment', 'pending-payment', 'confirmed');
    renderConfirmation(ORDER);
    expect(
      screen.getByRole('heading', { name: 'Thank you, Alex. We are confirming your payment.' }),
    ).toBeTruthy();
    expect(paidWords()).toBeNull();
    expect(screen.getAllByText('Confirming payment')).toHaveLength(2);
    expect(screen.queryByText('Waiting for the seller to confirm')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Order summary' })).toBeTruthy();

    await wait(OUTCOME_READ_DELAYS_MS[0]!);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(paidWords()).toBeNull();
    await wait(OUTCOME_READ_DELAYS_MS[1]! + OUTCOME_READ_DELAYS_MS[2]!);
    expect(fetch).toHaveBeenCalledTimes(3);

    expect(
      screen.getByRole('heading', { name: 'Thank you, Alex. Your order is placed.' }),
    ).toBeTruthy();
    expect(
      screen.getByText(new RegExp(`^Order ${REFERENCE} · A\\$[\\d.]+ paid\\.`, 'u')),
    ).toBeTruthy();
    expect(screen.getAllByText('Waiting for the seller to confirm')).toHaveLength(2);
    expect(screen.getByRole('heading', { name: 'Payment summary' })).toBeTruthy();
    // Every line shows its product's photo.
    const photos = [...document.querySelectorAll('.dord li img')];
    expect(photos.map((img) => img.getAttribute('src'))).toEqual(
      ['brisket', 'sourdough'].map((id) => SAMPLE_CART_SOURCE.items[id]!.imageUrl),
    );
    // Settled: no more reads.
    await wait(60_000);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('says "Your order" instead of a reference when the reference could not be read', async () => {
    answering('confirmed');
    renderConfirmation(ORDER, null);
    expect(screen.getByText(/^Your order · A\$[\d.]+\. Your card has approved/u)).toBeTruthy();
    await wait(OUTCOME_READ_DELAYS_MS[0]!);
    expect(screen.getByText(/^Your order · A\$[\d.]+ paid\./u)).toBeTruthy();
    expect(screen.getAllByText(/^Your order · Delivery:/u).length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toMatch(/number shown|Order\s*·/u);
  });

  it('says the payment did not go through when the order was cancelled before it was paid', async () => {
    answering('pending-payment', 'cancelled');
    renderConfirmation(ORDER);
    await wait(OUTCOME_READ_DELAYS_MS[0]! + OUTCOME_READ_DELAYS_MS[1]!);
    expect(screen.getByRole('heading', { name: 'Try paying again' })).toBeTruthy();
    expect(paidWords()).toBeNull();
  });

  it('never turns a failed read into "paid" or "not paid", and stops after about a minute', async () => {
    const fetch = answering(503, 'pending-payment');
    renderConfirmation(ORDER);
    const all = OUTCOME_READ_DELAYS_MS.reduce((sum, ms) => sum + ms, 0);
    expect(all).toBeLessThanOrEqual(60_000);
    await wait(all);
    expect(fetch).toHaveBeenCalledTimes(OUTCOME_READ_DELAYS_MS.length);
    expect(screen.getByText(/The confirmation is taking longer than usual\./u)).toBeTruthy();
    expect(screen.getByRole('heading', { name: /We are confirming your payment/u })).toBeTruthy();
    expect(paidWords()).toBeNull();
    await wait(60_000);
    expect(fetch).toHaveBeenCalledTimes(OUTCOME_READ_DELAYS_MS.length);
    expect(screen.getByRole('link', { name: 'View my orders' }).getAttribute('href')).toBe(
      '/account',
    );

    // Check again reads the order again, from the start.
    fetch.mockClear();
    answering('confirmed');
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    expect(screen.queryByRole('button', { name: 'Check again' })).toBeNull();
    expect(screen.getByText(/waiting for the final confirmation/u)).toBeTruthy();
    await wait(OUTCOME_READ_DELAYS_MS[0]!);
    expect(
      screen.getByRole('heading', { name: 'Thank you, Alex. Your order is placed.' }),
    ).toBeTruthy();
  });

  it('stops reading when the session ended, still without saying "paid"', async () => {
    const fetch = answering(401);
    renderConfirmation(ORDER);
    await wait(OUTCOME_READ_DELAYS_MS[0]!);
    expect(screen.getByText(/The confirmation is taking longer than usual\./u)).toBeTruthy();
    await wait(60_000);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(paidWords()).toBeNull();
  });

  it('keeps the sample preview as it was: no order to read', async () => {
    const fetch = answering('pending-payment');
    renderConfirmation(null);
    expect(
      screen.getByRole('heading', { name: 'Thank you, Alex. Your order is placed.' }),
    ).toBeTruthy();
    await wait(60_000);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('useConfirmationState', () => {
  it('stops reading once the page is left', async () => {
    const read = vi.fn<(id: string) => Promise<ApiResult<OrderOutcome>>>(() =>
      Promise.resolve({ kind: 'ok', value: 'pending' }),
    );
    const delays = [10, 10, 10];
    const { result, unmount } = renderHook(() => useConfirmationState(ORDER, read, delays));
    expect(result.current.state).toBe('confirming');
    await wait(10);
    expect(read).toHaveBeenCalledTimes(1);
    unmount();
    await wait(100);
    expect(read).toHaveBeenCalledTimes(1);
  });
});

describe('useLateReferences (BUG-F13)', () => {
  const refs: OrderReferences = { reference: 'MP-7K3D-9QXA', parts: {} };

  it('reads the references again when Pay did not get them, and keeps them', async () => {
    const read = vi
      .fn<(id: string) => Promise<ApiResult<OrderReferences>>>()
      .mockResolvedValueOnce({ kind: 'failed' })
      .mockResolvedValue({ kind: 'ok', value: refs });
    const { result, rerender } = renderHook(
      ({ state }: { state: 'confirming' | 'confirmed' }) =>
        useLateReferences(null, ORDER, state, read),
      { initialProps: { state: 'confirming' } },
    );
    await act(() => wait(0));
    expect(result.current).toBeNull();
    rerender({ state: 'confirmed' });
    await act(() => wait(0));
    expect(result.current).toEqual(refs);
    rerender({ state: 'confirmed' });
    await act(() => wait(0));
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('keeps reading while the payment event is late, without a state change', async () => {
    // The laptop case: the webhook comes ~15 s after Pay, reads fail or are throttled meanwhile.
    const read = vi
      .fn<(id: string) => Promise<ApiResult<OrderReferences>>>()
      .mockResolvedValueOnce({ kind: 'failed' })
      .mockResolvedValueOnce({ kind: 'throttled', retryAfterSeconds: 2 })
      .mockResolvedValueOnce({ kind: 'failed' })
      .mockResolvedValue({ kind: 'ok', value: refs });
    const { result } = renderHook(() =>
      useLateReferences(null, ORDER, 'confirming', read, [10, 10, 10, 10]),
    );
    await act(() => wait(100));
    expect(read).toHaveBeenCalledTimes(4);
    expect(result.current).toEqual(refs);
    await act(() => wait(50));
    expect(read).toHaveBeenCalledTimes(4);
  });

  it('stops reading after its last delay and when the payment failed', async () => {
    const read = vi
      .fn<(id: string) => Promise<ApiResult<OrderReferences>>>()
      .mockResolvedValue({ kind: 'failed' });
    renderHook(() => useLateReferences(null, ORDER, 'slow', read, [5, 5]));
    await act(() => wait(100));
    expect(read).toHaveBeenCalledTimes(3);
    const notPaid = vi.fn<(id: string) => Promise<ApiResult<OrderReferences>>>();
    renderHook(() => useLateReferences(null, ORDER, 'not-paid', notPaid, [5]));
    await act(() => wait(30));
    expect(notPaid).not.toHaveBeenCalled();
  });

  it('reads nothing when Pay already gave the reference', async () => {
    const read = vi.fn<(id: string) => Promise<ApiResult<OrderReferences>>>();
    renderHook(() => useLateReferences('MP-7K3D-9QXA', ORDER, 'confirmed', read));
    await act(() => wait(0));
    expect(read).not.toHaveBeenCalled();
  });
});
