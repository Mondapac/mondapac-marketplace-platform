// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { useLayoutEffect } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { CheckoutPage } from '../src/checkout/checkout-page.tsx';
import { StoreProvider, useStore } from '../src/shell/store-context.tsx';
import { SAMPLE_CART_SOURCE, SAMPLE_CHECKOUT } from '../src/storefront/sample-cart.ts';

// Checkout while the shop has no Stripe keys (Connections page, ADR-0080): said once, before the buyer
// fills anything in.

const payOrder = vi.hoisted(() => vi.fn());
vi.mock('../src/checkout/actions.ts', () => ({
  deliveryAreaFor: () => Promise.resolve({ kind: 'off' }),
  deliveryOptionsFor: async (request: { sellerIds: string[] }) => ({
    kind: 'ok',
    sellers: (await import('../src/storefront/sample-delivery-options.ts')).sampleDeliveryOptions(
      request.sellerIds,
    ),
  }),
  payOrder,
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(cleanup);

function SignIn() {
  const { setCustomer } = useStore();
  useLayoutEffect(() => setCustomer(SAMPLE_CHECKOUT.customer), [setCustomer]);
  return null;
}

async function mount(signedIn: boolean) {
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <StoreProvider
        cartSource={SAMPLE_CART_SOURCE}
        initialCart={{
          brisket: { quantity: 1, unitPrice: SAMPLE_CART_SOURCE.items.brisket!.price, limit: 12 },
        }}
      >
        {signedIn ? <SignIn /> : null}
        <CheckoutPage source={{ ...SAMPLE_CHECKOUT, card: { kind: 'off' } }} />
      </StoreProvider>
    </NextIntlClientProvider>,
  );
  await act(async () => {});
}

const NOTICE = messages.checkout['card-off'];

it('tells a guest before the log-in that no card can be used', async () => {
  await mount(false);
  expect(screen.getByText(NOTICE)).toBeTruthy();
});

it('says it once to a buyer, and Pay leads back to it without a payment', async () => {
  await mount(true);
  expect(screen.getAllByText(NOTICE)).toHaveLength(1);
  const pay = screen.getAllByRole('button', { name: /^Pay/ });
  fireEvent.click(pay[pay.length - 1]!);
  expect(document.activeElement).toBe(screen.getByText(NOTICE).parentElement);
  expect(payOrder).not.toHaveBeenCalled();
});
