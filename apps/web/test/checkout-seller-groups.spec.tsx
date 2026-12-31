// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { SummaryTotals } from '../src/cart/cart-parts.tsx';
import { viewCart, type Cart } from '../src/cart/cart.ts';
import { SellerGroups } from '../src/checkout/seller-groups.tsx';
import { StoreProvider } from '../src/shell/store-context.tsx';
import { SAMPLE_CART_SOURCE } from '../src/storefront/sample-cart.ts';

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

afterEach(cleanup);

const aud = (amount: number) => ({ amount, currency: 'AUD' });
const line = (id: string, quantity: number): Cart => {
  const item = SAMPLE_CART_SOURCE.items[id]!;
  return { [id]: { quantity, unitPrice: item.price, limit: 12 } };
};
const TWO: Cart = { ...line('brisket', 1), ...line('sourdough', 1) };
const ONE: Cart = { ...line('brisket', 1) };

function show(cart: Cart, delivery = {}, props: { delivery?: boolean } = {}) {
  const view = viewCart(cart, SAMPLE_CART_SOURCE, null, delivery)!;
  return render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <StoreProvider cartSource={SAMPLE_CART_SOURCE} initialCart={cart}>
        <SellerGroups view={view} delivery={props.delivery ?? true} />
        <SummaryTotals view={view} progress />
      </StoreProvider>
    </NextIntlClientProvider>,
  );
}

describe('checkout summary grouped by seller', () => {
  it("shows each line's product photo", () => {
    const { container } = show(TWO);
    const photos = [...container.querySelectorAll('.sgl li img')];
    expect(photos.map((img) => img.getAttribute('src'))).toEqual(
      ['brisket', 'sourdough'].map((id) => SAMPLE_CART_SOURCE.items[id]!.imageUrl),
    );
  });

  it('names the sellers and shows each one its delivery and subtotal', () => {
    show(TWO, {
      kedron: { method: 'instant', quoteId: 'q', total: aud(1290), tax: aud(117), window: null },
    });
    expect(screen.getByText('Your order comes from 2 sellers')).toBeTruthy();
    const kedron = screen.getByRole('region', { name: 'Kedron Halal Butchers' });
    expect(within(kedron).getByText('Delivery: Instant')).toBeTruthy();
    expect(within(kedron).getByText('A$12.90')).toBeTruthy();
    expect(within(kedron).getByText('Subtotal')).toBeTruthy();
    const paddington = screen.getByRole('region', { name: 'Paddington Bakehouse' });
    expect(within(paddington).getByText('Choose a delivery method')).toBeTruthy();
    expect(screen.getByText('Delivery (1 of 2 chosen)')).toBeTruthy();
    expect(screen.getByText('Total so far')).toBeTruthy();
  });

  it('shows no band, header or subtotal for one seller', () => {
    show(ONE, {
      kedron: { method: 'pickup', quoteId: null, total: aud(0), tax: aud(0), window: null },
    });
    expect(screen.queryByText(/comes from/)).toBeNull();
    expect(screen.queryByRole('region')).toBeNull();
    expect(screen.queryByText('Subtotal')).toBeNull();
    expect(screen.getByText('Delivery: Pickup')).toBeTruthy();
  });

  it('leaves out the delivery rows for a guest', () => {
    show(TWO, {}, { delivery: false });
    expect(screen.getByText('Your order comes from 2 sellers')).toBeTruthy();
    expect(screen.queryByText('Choose a delivery method')).toBeNull();
  });
});
